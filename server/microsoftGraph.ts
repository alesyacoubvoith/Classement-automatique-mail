import crypto from 'crypto';
import {
  addLog,
  getStoredAccounts,
  isMessageProcessed,
  updateAccountStatus,
  upsertAccountTokens,
  type StoredAccountRow,
} from './db.ts';
import { processIncomingEmail, type IncomingAttachment } from './engine.ts';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const SCOPES = 'openid profile email offline_access User.Read Mail.Read';

const pendingStates = new Map<string, { createdAt: number; redirectUri: string }>();

function cleanupExpiredStates(): void {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (now - v.createdAt > 10 * 60 * 1000) {
      pendingStates.delete(k);
    }
  }
}

export function isMicrosoftOAuthConfigured(): boolean {
  return Boolean(
    process.env.MICROSOFT_CLIENT_ID?.trim() && process.env.MICROSOFT_CLIENT_SECRET?.trim()
  );
}

export function getAppBaseUrl(): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    return envUrl.replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

export function getOAuthRedirectUri(): string {
  return `${getAppBaseUrl()}/auth/microsoft/callback`;
}

export function createMicrosoftAuthUrl(clientOrigin?: string): {
  url: string;
  redirectUri: string;
} {
  const clientId = process.env.MICROSOFT_CLIENT_ID?.trim();
  if (!clientId) {
    throw new Error(
      'MICROSOFT_CLIENT_ID non configuré dans les variables d’environnement.'
    );
  }

  cleanupExpiredStates();
  const tenantId = process.env.MICROSOFT_TENANT_ID?.trim() || 'common';
  // Prefer APP_URL from environment per OAuth guidelines; fall back to validated origin only if APP_URL unset
  const baseUrl =
    process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
      ? getAppBaseUrl()
      : clientOrigin?.replace(/\/+$/, '') || getAppBaseUrl();
  const redirectUri = `${baseUrl}/auth/microsoft/callback`;

  const state = crypto.randomBytes(24).toString('hex');
  pendingStates.set(state, { createdAt: Date.now(), redirectUri });

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    response_mode: 'query',
    scope: SCOPES,
    state,
    prompt: 'select_account',
  });

  const url = `https://login.microsoftonline.com/${encodeURIComponent(
    tenantId
  )}/oauth2/v2.0/authorize?${params.toString()}`;

  return { url, redirectUri };
}

export function consumeOAuthState(state: string): { redirectUri: string } | null {
  cleanupExpiredStates();
  const entry = pendingStates.get(state);
  if (!entry) return null;
  pendingStates.delete(state);
  return { redirectUri: entry.redirectUri };
}

export async function exchangeCodeForMicrosoftTokens(
  code: string,
  redirectUri: string
): Promise<{ email: string; displayName: string }> {
  const clientId = process.env.MICROSOFT_CLIENT_ID?.trim();
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET?.trim();
  const tenantId = process.env.MICROSOFT_TENANT_ID?.trim() || 'common';

  if (!clientId || !clientSecret) {
    throw new Error('Identifiants Microsoft OAuth manquants côté serveur.');
  }

  const tokenRes = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        scope: SCOPES,
      }),
    }
  );

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };

  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      tokenData.error_description || tokenData.error || 'Échec de l’échange de jeton Microsoft.'
    );
  }

  const profileRes = await fetch(`${GRAPH_BASE}/me`, {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const profile = (await profileRes.json()) as {
    mail?: string;
    userPrincipalName?: string;
    displayName?: string;
  };

  if (!profileRes.ok) {
    throw new Error('Impossible de lire le profil Microsoft Graph (/me).');
  }

  const email = profile.mail || profile.userPrincipalName;
  if (!email) {
    throw new Error('Adresse e-mail Microsoft introuvable sur le profil.');
  }

  const expiresAt = new Date(
    Date.now() + (tokenData.expires_in ?? 3600) * 1000
  ).toISOString();

  upsertAccountTokens({
    email,
    displayName: profile.displayName || email,
    tenantId,
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token ?? null,
    expiresAt,
  });

  addLog('info', 'outlook-oauth', `Compte Microsoft connecté : ${email}`);
  return { email, displayName: profile.displayName || email };
}

async function ensureValidAccessToken(account: StoredAccountRow): Promise<string> {
  if (!account.access_token) {
    throw new Error('Jeton d’accès manquant. Reconnexion requise.');
  }

  const expiresMs = account.expires_at ? new Date(account.expires_at).getTime() : 0;
  const needsRefresh = !expiresMs || expiresMs - Date.now() < 5 * 60 * 1000;

  if (!needsRefresh) {
    return account.access_token;
  }

  if (!account.refresh_token) {
    updateAccountStatus(account.id, 'expired', 'Jeton expiré. Veuillez reconnecter ce compte.');
    throw new Error('Jeton expiré sans refresh_token.');
  }

  const clientId = process.env.MICROSOFT_CLIENT_ID?.trim();
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('Configuration OAuth serveur manquante pour le rafraîchissement.');
  }

  const res = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(
      account.tenant_id || 'common'
    )}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: account.refresh_token,
        grant_type: 'refresh_token',
        scope: SCOPES,
      }),
    }
  );

  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    const err = data.error_description || 'Échec du rafraîchissement de session OAuth.';
    updateAccountStatus(account.id, 'expired', err);
    throw new Error(err);
  }

  const expiresAt = new Date(Date.now() + (data.expires_in ?? 3600) * 1000).toISOString();
  upsertAccountTokens({
    email: account.email,
    displayName: account.display_name,
    tenantId: account.tenant_id,
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? account.refresh_token,
    expiresAt,
  });

  return data.access_token;
}

interface GraphMessage {
  id: string;
  internetMessageId?: string;
  subject?: string;
  receivedDateTime?: string;
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  from?: { emailAddress?: { name?: string; address?: string } };
  toRecipients?: Array<{ emailAddress?: { address?: string } }>;
  hasAttachments?: boolean;
}

export async function syncAllOutlookAccounts(): Promise<{
  accountsSynced: number;
  newEmailsProcessed: number;
  errors: string[];
}> {
  const accounts = getStoredAccounts().filter((a) => a.is_active === 1);
  let accountsSynced = 0;
  let newEmailsProcessed = 0;
  const errors: string[] = [];

  for (const account of accounts) {
    if (account.status === 'disconnected') continue;

    try {
      const token = await ensureValidAccessToken(account);
      const url = `${GRAPH_BASE}/me/mailFolders/inbox/messages?$top=20&$orderby=receivedDateTime desc&$select=id,internetMessageId,subject,receivedDateTime,bodyPreview,body,from,toRecipients,hasAttachments`;
      const msgRes = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!msgRes.ok) {
        const text = await msgRes.text();
        throw new Error(`Graph API ${msgRes.status}: ${text.slice(0, 180)}`);
      }

      const data = (await msgRes.json()) as { value?: GraphMessage[] };
      const messages = data.value ?? [];

      for (const msg of messages) {
        const msgKey = `graph:${account.id}:${msg.internetMessageId || msg.id}`;
        if (isMessageProcessed(msgKey)) {
          continue;
        }

        // Fetch raw RFC 2822 .eml MIME content directly from Microsoft Graph
        let rawEmlBase64: string | undefined;
        try {
          const mimeRes = await fetch(`${GRAPH_BASE}/me/messages/${encodeURIComponent(msg.id)}/$value`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (mimeRes.ok) {
            const arrayBuf = await mimeRes.arrayBuffer();
            rawEmlBase64 = Buffer.from(arrayBuf).toString('base64');
          }
        } catch {
          // Fallback to generated RFC2822 .eml in engine.ts
        }

        // Fetch attachments if present
        const attachments: IncomingAttachment[] = [];
        if (msg.hasAttachments) {
          const attRes = await fetch(
            `${GRAPH_BASE}/me/messages/${encodeURIComponent(msg.id)}/attachments`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (attRes.ok) {
            const attJson = (await attRes.json()) as {
              value?: Array<{
                '@odata.type'?: string;
                name?: string;
                contentType?: string;
                contentBytes?: string;
                isInline?: boolean;
              }>;
            };
            for (const att of attJson.value ?? []) {
              if (att['@odata.type'] === '#microsoft.graph.fileAttachment' && att.contentBytes) {
                attachments.push({
                  filename: att.name || 'piece_jointe.bin',
                  contentType: att.contentType || 'application/octet-stream',
                  contentBase64: att.contentBytes,
                });
              }
            }
          }
        }

        const senderEmail = msg.from?.emailAddress?.address || 'expediteur-inconnu@inconnu.local';
        const senderName = msg.from?.emailAddress?.name || '';
        const recipientEmail =
          msg.toRecipients?.[0]?.emailAddress?.address || account.email;

        const bodyHtml = msg.body?.contentType === 'html' ? msg.body.content : undefined;
        const bodyText =
          msg.body?.contentType === 'text'
            ? msg.body.content || msg.bodyPreview || ''
            : msg.bodyPreview || '';

        const result = await processIncomingEmail({
          accountId: account.id,
          accountEmail: account.email,
          messageKey: msgKey,
          senderName,
          senderEmail,
          recipientEmail,
          subject: msg.subject || '(Sans objet)',
          bodyText,
          bodyHtml,
          receivedAt: msg.receivedDateTime || new Date().toISOString(),
          rawEmlBase64,
          attachments,
          isSimulated: false,
        });

        if (result.status === 'success') {
          newEmailsProcessed += 1;
        }
      }

      updateAccountStatus(account.id, 'connected', null, new Date().toISOString());
      accountsSynced += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      updateAccountStatus(account.id, 'error', msg);
      addLog('error', 'outlook-sync', `Erreur de synchronisation (${account.email})`, msg);
      errors.push(`${account.email}: ${msg}`);
    }
  }

  return { accountsSynced, newEmailsProcessed, errors };
}
