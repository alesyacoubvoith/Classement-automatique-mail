import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  addLog,
  createRule,
  deleteAccount,
  deleteRule,
  getDashboardStats,
  getLogs,
  getProcessedEmails,
  getPublicAccounts,
  getRetryQueue,
  getRules,
  getSettings,
  initDatabase,
  updateRule,
  updateSettings,
} from './server/db.ts';
import {
  STORAGE_BASE_DIR,
  checkNetworkStorageHealth,
  matchRule,
  processIncomingEmail,
  processRetryQueue,
} from './server/engine.ts';
import {
  consumeOAuthState,
  createMicrosoftAuthUrl,
  exchangeCodeForMicrosoftTokens,
  getOAuthRedirectUri,
  isMicrosoftOAuthConfigured,
  syncAllOutlookAccounts,
} from './server/microsoftGraph.ts';
import { parseRawEml } from './server/emlParser.ts';
import { streamLocalAgentZip } from './server/windowsLocalAgent.ts';
import { streamWindowsPackageZip } from './server/windowsPackage.ts';

initDatabase();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));

let workerTimer: ReturnType<typeof setInterval> | null = null;
let lastTickAt: string | null = null;
let isTickRunning = false;

async function runBackgroundTick(source: 'auto' | 'manual'): Promise<{
  accountsSynced: number;
  newEmailsProcessed: number;
  retrySucceeded: number;
  retryRemaining: number;
  errors: string[];
}> {
  if (isTickRunning) {
    return {
      accountsSynced: 0,
      newEmailsProcessed: 0,
      retrySucceeded: 0,
      retryRemaining: getRetryQueue().length,
      errors: ['Une synchronisation est déjà en cours.'],
    };
  }

  isTickRunning = true;
  lastTickAt = new Date().toISOString();
  try {
    const retryRes = await processRetryQueue();
    const syncRes = await syncAllOutlookAccounts();
    if (source === 'manual') {
      addLog(
        'info',
        'synchronisation',
        `Synchronisation manuelle terminée : ${syncRes.newEmailsProcessed} nouveau(x) mail(s), ${retryRes.succeeded} reprise(s).`
      );
    }
    return {
      accountsSynced: syncRes.accountsSynced,
      newEmailsProcessed: syncRes.newEmailsProcessed,
      retrySucceeded: retryRes.succeeded,
      retryRemaining: retryRes.remaining,
      errors: syncRes.errors,
    };
  } finally {
    isTickRunning = false;
  }
}

function restartBackgroundWorker(): void {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
  const settings = getSettings();
  if (!settings.autoBackgroundSync) {
    return;
  }
  const intervalMs = Math.max(10, Math.min(3600, settings.syncIntervalSeconds)) * 1000;
  workerTimer = setInterval(() => {
    void runBackgroundTick('auto');
  }, intervalMs);
}

// --- Dashboard & Health ---
app.get('/api/dashboard', (_req, res) => {
  const stats = getDashboardStats();
  const settings = getSettings();
  const accounts = getPublicAccounts();
  const network = checkNetworkStorageHealth(settings);
  const recentEmails = getProcessedEmails({ limit: 8 });

  let nextTickInSeconds: number | null = null;
  if (settings.autoBackgroundSync && lastTickAt) {
    const elapsed = Math.floor((Date.now() - new Date(lastTickAt).getTime()) / 1000);
    nextTickInSeconds = Math.max(0, settings.syncIntervalSeconds - elapsed);
  } else if (settings.autoBackgroundSync) {
    nextTickInSeconds = settings.syncIntervalSeconds;
  }

  res.json({
    ...stats,
    outlookStatus: {
      configured: isMicrosoftOAuthConfigured(),
      connectedCount: accounts.filter((a) => a.status === 'connected').length,
      accounts,
      oauthRedirectUri: getOAuthRedirectUri(),
    },
    networkStatus: {
      reachable: network.reachable,
      simulatedOffline: settings.simulateNetworkOffline,
      rootPath: settings.networkRootPath,
      resolvedStorageDir: network.resolvedStorageDir,
      lastCheckedAt: new Date().toISOString(),
      message: network.message,
    },
    workerStatus: {
      running: settings.autoBackgroundSync,
      syncIntervalSeconds: settings.syncIntervalSeconds,
      lastTickAt,
      nextTickInSeconds,
    },
    recentEmails,
  });
});

// --- Microsoft 365 OAuth 2.0 ---
app.get('/api/auth/microsoft/url', (req, res) => {
  try {
    const originHeader = req.get('origin');
    const { url, redirectUri } = createMicrosoftAuthUrl(originHeader);
    res.json({ url, redirectUri });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Configuration OAuth Microsoft requise.',
    });
  }
});

async function handleMicrosoftCallback(req: express.Request, res: express.Response) {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const oauthError = typeof req.query.error_description === 'string'
    ? req.query.error_description
    : typeof req.query.error === 'string'
      ? req.query.error
      : '';

  if (oauthError) {
    addLog('error', 'outlook-oauth', 'Connexion Microsoft refusée ou annulée.', oauthError);
    res.status(400).send(`<!doctype html><html lang="fr"><body style="font-family:sans-serif;padding:24px">
      <h3>Connexion Microsoft interrompue</h3>
      <p id="err"></p>
      <script>
        document.getElementById('err').textContent = ${JSON.stringify(oauthError)};
        if (window.opener) {
          window.opener.postMessage({ type: 'OAUTH_AUTH_ERROR', error: ${JSON.stringify(oauthError)} }, '*');
        }
      </script>
    </body></html>`);
    return;
  }

  const stateEntry = consumeOAuthState(state);
  if (!code || !stateEntry) {
    res.status(400).send(`<!doctype html><html lang="fr"><body style="font-family:sans-serif;padding:24px">
      <h3>Session OAuth invalide ou expirée</h3>
      <p>Veuillez relancer la connexion depuis MailFlow Pro.</p>
    </body></html>`);
    return;
  }

  try {
    const account = await exchangeCodeForMicrosoftTokens(code, stateEntry.redirectUri);
    res.send(`<!doctype html><html lang="fr"><body style="font-family:sans-serif;padding:24px">
      <h3>Connexion Microsoft Outlook réussie</h3>
      <p id="info"></p>
      <script>
        document.getElementById('info').textContent = "Compte connecté : " + ${JSON.stringify(account.email)};
        if (window.opener) {
          window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS', email: ${JSON.stringify(account.email)} }, '*');
          window.close();
        } else {
          window.location.href = '/';
        }
      </script>
    </body></html>`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur d’authentification Microsoft';
    addLog('error', 'outlook-oauth', msg);
    res.status(500).send(`<!doctype html><html lang="fr"><body style="font-family:sans-serif;padding:24px">
      <h3>Erreur lors de la connexion Microsoft</h3>
      <p id="err"></p>
      <script>
        document.getElementById('err').textContent = ${JSON.stringify(msg)};
        if (window.opener) {
          window.opener.postMessage({ type: 'OAUTH_AUTH_ERROR', error: ${JSON.stringify(msg)} }, '*');
        }
      </script>
    </body></html>`);
  }
}

app.get(['/auth/microsoft/callback', '/auth/microsoft/callback/'], (req, res) => {
  void handleMicrosoftCallback(req, res);
});

app.get('/api/accounts', (_req, res) => {
  res.json({
    configured: isMicrosoftOAuthConfigured(),
    oauthRedirectUri: getOAuthRedirectUri(),
    accounts: getPublicAccounts(),
  });
});

app.delete('/api/accounts/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: 'Identifiant invalide.' });
    return;
  }
  const deleted = deleteAccount(id);
  if (!deleted) {
    res.status(404).json({ error: 'Compte introuvable.' });
    return;
  }
  addLog('info', 'comptes', `Compte Outlook #${id} déconnecté et retiré.`);
  res.json({ ok: true });
});

// --- Quick Client Email -> Network Folder Mapping ---
app.post('/api/quick-sort', (req, res) => {
  const body = req.body as { clientEmail?: string; folderPath?: string };
  const rawClient = (body.clientEmail || '').trim().toLowerCase();
  const rawFolder = (body.folderPath || '').trim();

  if (!rawClient || !rawFolder) {
    res.status(400).json({ error: 'Veuillez indiquer l’e-mail du client et le dossier réseau.' });
    return;
  }

  const settings = getSettings();
  const rootTrimmed = settings.networkRootPath.trim().replace(/\//g, '\\').replace(/\\+$/, '');

  // If user typed just a folder name (e.g. "DUPONT"), automatically prepend network root path
  const isFullOrRelativePath =
    rawFolder.startsWith('\\\\') ||
    /^[a-zA-Z]:\\/.test(rawFolder) ||
    rawFolder.startsWith('/') ||
    rawFolder.includes('\\');

  const destinationPath = isFullOrRelativePath
    ? rawFolder.replace(/\//g, '\\').replace(/\\+$/, '') + '\\'
    : `${rootTrimmed}\\${rawFolder.replace(/[<>:"/\\|?*]/g, '_')}\\`;

  const isDomainOnly = rawClient.startsWith('@') || !rawClient.includes('@');
  const cleanDomain = rawClient.replace(/^@+/, '');

  const labelSource = isDomainOnly
    ? cleanDomain.split('.')[0]
    : rawClient.split('@')[0];
  const ruleName = (labelSource || 'CLIENT').toUpperCase().slice(0, 32);

  const rule = createRule({
    name: ruleName,
    companyName: isDomainOnly ? cleanDomain : rawClient,
    senderEmail: isDomainOnly ? '' : rawClient,
    senderDomain: isDomainOnly ? cleanDomain : '',
    subjectKeywords: '',
    bodyKeywords: '',
    destinationPath,
    enabled: true,
    priority: isDomainOnly ? 5 : 1,
  });

  addLog('info', 'tri-rapide', `Tri direct configuré : ${rawClient} -> ${destinationPath}`);
  res.status(201).json(rule);
});

// --- Rules CRUD & Tester ---
app.get('/api/rules', (_req, res) => {
  res.json(getRules());
});

app.post('/api/rules', (req, res) => {
  const body = req.body as Record<string, unknown>;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const destinationPath =
    typeof body.destinationPath === 'string' ? body.destinationPath.trim() : '';

  if (!name || !destinationPath) {
    res.status(400).json({ error: 'Le nom de la règle et le chemin de destination sont obligatoires.' });
    return;
  }

  const rule = createRule({
    name,
    companyName: typeof body.companyName === 'string' ? body.companyName : name,
    senderEmail: typeof body.senderEmail === 'string' ? body.senderEmail : '',
    senderDomain: typeof body.senderDomain === 'string' ? body.senderDomain : '',
    subjectKeywords: typeof body.subjectKeywords === 'string' ? body.subjectKeywords : '',
    bodyKeywords: typeof body.bodyKeywords === 'string' ? body.bodyKeywords : '',
    destinationPath,
    enabled: body.enabled !== false,
    priority: Number(body.priority) || 10,
  });

  addLog('info', 'regles', `Règle créée : ${rule.name} -> ${rule.destinationPath}`);
  res.status(201).json(rule);
});

app.put('/api/rules/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: 'Identifiant de règle invalide.' });
    return;
  }
  const body = req.body as Record<string, unknown>;
  const updated = updateRule(id, {
    name: typeof body.name === 'string' ? body.name : undefined,
    companyName: typeof body.companyName === 'string' ? body.companyName : undefined,
    senderEmail: typeof body.senderEmail === 'string' ? body.senderEmail : undefined,
    senderDomain: typeof body.senderDomain === 'string' ? body.senderDomain : undefined,
    subjectKeywords: typeof body.subjectKeywords === 'string' ? body.subjectKeywords : undefined,
    bodyKeywords: typeof body.bodyKeywords === 'string' ? body.bodyKeywords : undefined,
    destinationPath: typeof body.destinationPath === 'string' ? body.destinationPath : undefined,
    enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
    priority: body.priority !== undefined ? Number(body.priority) : undefined,
  });

  if (!updated) {
    res.status(404).json({ error: 'Règle introuvable.' });
    return;
  }
  addLog('info', 'regles', `Règle mise à jour : ${updated.name}`);
  res.json(updated);
});

app.delete('/api/rules/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: 'Identifiant de règle invalide.' });
    return;
  }
  const deleted = deleteRule(id);
  if (!deleted) {
    res.status(404).json({ error: 'Règle introuvable.' });
    return;
  }
  addLog('info', 'regles', `Règle #${id} supprimée.`);
  res.json({ ok: true });
});

app.post('/api/rules/test', (req, res) => {
  const body = req.body as {
    senderName?: string;
    senderEmail?: string;
    subject?: string;
    bodyText?: string;
  };
  const rules = getRules();
  const matched = matchRule(
    {
      senderName: body.senderName || '',
      senderEmail: body.senderEmail || '',
      subject: body.subject || '',
      bodyText: body.bodyText || '',
    },
    rules
  );
  res.json({ matched });
});

// --- History, Retry Queue, File Download ---
app.get('/api/history', (req, res) => {
  const items = getProcessedEmails({
    search: typeof req.query.search === 'string' ? req.query.search : undefined,
    company: typeof req.query.company === 'string' ? req.query.company : undefined,
    status: typeof req.query.status === 'string' ? req.query.status : undefined,
    dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
    dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
    limit: req.query.limit ? Number(req.query.limit) : 200,
  });
  res.json(items);
});

app.get('/api/retry-queue', (_req, res) => {
  const queue = getRetryQueue().map(({ payloadJson: _ignored, ...rest }) => rest);
  res.json(queue);
});

app.post('/api/retry-queue/run', async (_req, res) => {
  const result = await processRetryQueue();
  res.json(result);
});

app.get('/api/files/download', (req, res) => {
  const rel = typeof req.query.path === 'string' ? req.query.path : '';
  if (!rel) {
    res.status(400).json({ error: 'Paramètre path manquant.' });
    return;
  }
  const resolved = path.resolve(STORAGE_BASE_DIR, rel);
  if (!resolved.startsWith(STORAGE_BASE_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Fichier introuvable ou chemin non autorisé.' });
    return;
  }
  res.download(resolved);
});

app.get('/api/files/preview', (req, res) => {
  const rel = typeof req.query.path === 'string' ? req.query.path : '';
  if (!rel) {
    res.status(400).json({ error: 'Paramètre path manquant.' });
    return;
  }
  const resolved = path.resolve(STORAGE_BASE_DIR, rel);
  if (!resolved.startsWith(STORAGE_BASE_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Fichier introuvable ou chemin non autorisé.' });
    return;
  }
  const stat = fs.statSync(resolved);
  if (stat.size > 512 * 1024) {
    res.status(400).json({ error: 'Fichier trop volumineux pour l’aperçu direct.' });
    return;
  }
  const content = fs.readFileSync(resolved, 'utf8');
  res.json({ filename: path.basename(resolved), content });
});

// --- Sync & Test Email Pipeline ---
app.post('/api/sync/run', async (_req, res) => {
  const result = await runBackgroundTick('manual');
  res.json(result);
});

app.post('/api/simulate-email', async (req, res) => {
  const body = req.body as {
    senderName?: string;
    senderEmail?: string;
    recipientEmail?: string;
    subject?: string;
    bodyText?: string;
    receivedAt?: string;
    attachmentName?: string;
    attachmentContent?: string;
    extraAttachmentName?: string;
  };

  if (!body.senderEmail || !body.subject) {
    res.status(400).json({ error: 'Expéditeur et objet requis pour le test de réception.' });
    return;
  }

  const attachments = [];
  if (body.attachmentName?.trim()) {
    const sampleContent =
      body.attachmentContent ||
      `Document généré pour test d'automatisation MailFlow Pro\nExpéditeur: ${body.senderEmail}\nObjet: ${body.subject}\nDate: ${new Date().toISOString()}\n`;
    attachments.push({
      filename: body.attachmentName.trim(),
      contentType: body.attachmentName.endsWith('.pdf')
        ? 'application/pdf'
        : 'application/octet-stream',
      contentBase64: Buffer.from(sampleContent, 'utf8').toString('base64'),
    });
  }
  if (body.extraAttachmentName?.trim()) {
    attachments.push({
      filename: body.extraAttachmentName.trim(),
      contentType: 'application/octet-stream',
      contentBase64: Buffer.from('Test fichier secondaire', 'utf8').toString('base64'),
    });
  }

  const messageKey = `sim:${Date.now()}:${Math.random().toString(36).slice(2, 9)}`;
  const result = await processIncomingEmail({
    accountId: null,
    accountEmail: body.recipientEmail || 'boite@entreprise.local',
    messageKey,
    senderName: body.senderName || '',
    senderEmail: body.senderEmail.trim(),
    recipientEmail: body.recipientEmail || 'achats@entreprise.fr',
    subject: body.subject.trim(),
    bodyText:
      body.bodyText ||
      'Bonjour,\n\nVeuillez trouver ci-joint les documents relatifs à votre commande.\n\nCordialement.',
    receivedAt: body.receivedAt || new Date().toISOString(),
    attachments,
    isSimulated: true,
  });

  res.json({ ...result, messageKey });
});

// --- Import real .eml files directly (drag-and-drop without OAuth) ---
app.post('/api/import-eml', async (req, res) => {
  const body = req.body as {
    files?: Array<{ filename?: string; contentBase64?: string }>;
  };

  if (!Array.isArray(body.files) || body.files.length === 0) {
    res.status(400).json({ error: 'Aucun fichier .eml fourni.' });
    return;
  }

  const results: Array<{
    filename: string;
    senderEmail: string;
    subject: string;
    status: string;
    message: string;
  }> = [];

  for (const file of body.files.slice(0, 30)) {
    const filename = (file.filename || 'email.eml').trim();
    const contentBase64 = (file.contentBase64 || '').trim();
    if (!contentBase64) continue;

    const rawBuf = Buffer.from(contentBase64, 'base64');
    const parsed = parseRawEml(rawBuf, filename);
    const hash = crypto.createHash('sha256').update(rawBuf).digest('hex').slice(0, 24);
    const messageKey = parsed.messageId ? `eml:${parsed.messageId}` : `eml:sha256:${hash}`;

    const outcome = await processIncomingEmail({
      accountId: null,
      accountEmail: parsed.recipientEmail || 'import-local@outlook',
      messageKey,
      senderName: parsed.senderName,
      senderEmail: parsed.senderEmail,
      recipientEmail: parsed.recipientEmail,
      subject: parsed.subject,
      bodyText: parsed.bodyText,
      bodyHtml: parsed.bodyHtml,
      receivedAt: parsed.receivedAt,
      rawEmlBase64: contentBase64,
      attachments: parsed.attachments,
      isSimulated: false,
    });

    results.push({
      filename,
      senderEmail: parsed.senderEmail,
      subject: parsed.subject,
      status: outcome.status,
      message: outcome.message,
    });
  }

  res.json({
    importedCount: results.filter((r) => r.status === 'success').length,
    results,
  });
});

// --- Settings & Logs ---
app.get('/api/settings', (_req, res) => {
  res.json(getSettings());
});

app.put('/api/settings', (req, res) => {
  const body = req.body as Record<string, unknown>;
  const updated = updateSettings({
    networkRootPath: typeof body.networkRootPath === 'string' ? body.networkRootPath : undefined,
    syncIntervalSeconds:
      body.syncIntervalSeconds !== undefined ? Number(body.syncIntervalSeconds) : undefined,
    organizeByYearMonth:
      typeof body.organizeByYearMonth === 'boolean' ? body.organizeByYearMonth : undefined,
    allowedExtensions:
      typeof body.allowedExtensions === 'string' ? body.allowedExtensions : undefined,
    blockedExtensions:
      typeof body.blockedExtensions === 'string' ? body.blockedExtensions : undefined,
    backupEnabled: typeof body.backupEnabled === 'boolean' ? body.backupEnabled : undefined,
    backupPath: typeof body.backupPath === 'string' ? body.backupPath : undefined,
    errorNotificationEmail:
      typeof body.errorNotificationEmail === 'string' ? body.errorNotificationEmail : undefined,
    errorWebhookUrl: typeof body.errorWebhookUrl === 'string' ? body.errorWebhookUrl : undefined,
    fallbackUnmatchedToFolder:
      typeof body.fallbackUnmatchedToFolder === 'boolean'
        ? body.fallbackUnmatchedToFolder
        : undefined,
    unmatchedFolderName:
      typeof body.unmatchedFolderName === 'string' ? body.unmatchedFolderName : undefined,
    simulateNetworkOffline:
      typeof body.simulateNetworkOffline === 'boolean' ? body.simulateNetworkOffline : undefined,
    autoBackgroundSync:
      typeof body.autoBackgroundSync === 'boolean' ? body.autoBackgroundSync : undefined,
  });

  restartBackgroundWorker();
  addLog('info', 'parametres', 'Paramètres système mis à jour.');
  res.json(updated);
});

app.get('/api/logs', (req, res) => {
  const limit = req.query.limit ? Number(req.query.limit) : 100;
  res.json(getLogs(limit));
});

// --- Download Windows Service Package (.zip) ---
app.get('/api/windows-package/download', (_req, res) => {
  const settings = getSettings();
  const rules = getRules();
  const configExport = {
    oauth: {
      clientId: 'REMPLACER_PAR_VOTRE_CLIENT_ID_ENTRA_ID',
      clientSecret: 'REMPLACER_PAR_VOTRE_CLIENT_SECRET',
      tenantId: process.env.MICROSOFT_TENANT_ID || 'common',
      refreshToken: 'OBTENU_LORS_DE_LA_PREMIERE_AUTHENTIFICATION',
    },
    networkRootPath: settings.networkRootPath,
    syncIntervalSeconds: settings.syncIntervalSeconds,
    organizeByYearMonth: settings.organizeByYearMonth,
    blockedExtensions: settings.blockedExtensions
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    rules: rules.map((r) => ({
      name: r.name,
      companyName: r.companyName,
      senderEmail: r.senderEmail,
      senderDomain: r.senderDomain,
      subjectKeywords: r.subjectKeywords,
      bodyKeywords: r.bodyKeywords,
      destinationPath: r.destinationPath,
      enabled: r.enabled,
      priority: r.priority,
    })),
  };
  streamWindowsPackageZip(res, configExport);
});

// --- Download Zero-IT-Admin Local Outlook Agent (.zip) ---
app.get('/api/windows-local-agent/download', (_req, res) => {
  const settings = getSettings();
  const rules = getRules();
  streamLocalAgentZip(res, rules, settings);
});

async function startServer() {
  const PORT = 3000;

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  restartBackgroundWorker();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MailFlow Pro server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
