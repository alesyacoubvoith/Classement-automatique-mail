import fs from 'fs';
import path from 'path';
import type { AppSettings, Rule, SavedFileRecord } from '../src/types.ts';
import {
  addLog,
  enqueueRetry,
  getRetryQueue,
  getRules,
  getSettings,
  isMessageProcessed,
  recordProcessedEmail,
  removeRetryItem,
} from './db.ts';

export const STORAGE_BASE_DIR = path.resolve(process.cwd(), 'storage');

if (!fs.existsSync(STORAGE_BASE_DIR)) {
  fs.mkdirSync(STORAGE_BASE_DIR, { recursive: true });
}

const FRENCH_MONTHS = [
  '01-JANVIER',
  '02-FEVRIER',
  '03-MARS',
  '04-AVRIL',
  '05-MAI',
  '06-JUIN',
  '07-JUILLET',
  '08-AOUT',
  '09-SEPTEMBRE',
  '10-OCTOBRE',
  '11-NOVEMBRE',
  '12-DECEMBRE',
];

export interface IncomingAttachment {
  filename: string;
  contentType: string;
  contentBase64: string;
}

export interface IncomingEmailPayload {
  accountId: number | null;
  accountEmail: string | null;
  messageKey: string;
  senderName: string;
  senderEmail: string;
  recipientEmail: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  receivedAt: string;
  rawEmlBase64?: string;
  attachments: IncomingAttachment[];
  isSimulated?: boolean;
}

function splitTokens(raw: string): string[] {
  return raw
    .split(/[,;\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function extractDomain(email: string): string {
  const idx = email.lastIndexOf('@');
  if (idx === -1) return '';
  return email.slice(idx + 1).trim().toLowerCase();
}

export function inferCompanyFromSender(senderName: string, senderEmail: string): string {
  const domain = extractDomain(senderEmail);
  if (domain) {
    const base = domain.split('.')[0];
    if (base && !['gmail', 'outlook', 'hotmail', 'yahoo', 'orange', 'free', 'icloud'].includes(base)) {
      return base.charAt(0).toUpperCase() + base.slice(1);
    }
  }
  if (senderName.trim()) {
    return senderName.trim();
  }
  return domain || 'Inconnu';
}

export function matchRule(
  email: Pick<IncomingEmailPayload, 'senderName' | 'senderEmail' | 'subject' | 'bodyText'>,
  rules: Rule[]
): Rule | null {
  const senderLower = email.senderEmail.toLowerCase();
  const senderNameLower = email.senderName.toLowerCase();
  const domainLower = extractDomain(email.senderEmail);
  const subjectLower = email.subject.toLowerCase();
  const bodyLower = email.bodyText.toLowerCase();

  const activeRules = rules
    .filter((r) => r.enabled)
    .sort((a, b) => a.priority - b.priority || a.id - b.id);

  for (const rule of activeRules) {
    let hasAnyCondition = false;
    let matched = true;

    // 1. Sender email exact/substring
    const emailTokens = splitTokens(rule.senderEmail);
    if (emailTokens.length > 0) {
      hasAnyCondition = true;
      const ok = emailTokens.some((tok) => senderLower.includes(tok));
      if (!ok) matched = false;
    }

    // 2. Sender domain
    const domainTokens = splitTokens(rule.senderDomain).map((d) => d.replace(/^@+/, ''));
    if (matched && domainTokens.length > 0) {
      hasAnyCondition = true;
      const ok = domainTokens.some(
        (tok) => domainLower === tok || domainLower.endsWith('.' + tok) || senderLower.includes(tok)
      );
      if (!ok) matched = false;
    }

    // 3. Company name (matches senderName, senderEmail, or subject)
    const companyTokens = splitTokens(rule.companyName);
    if (
      matched &&
      companyTokens.length > 0 &&
      emailTokens.length === 0 &&
      domainTokens.length === 0
    ) {
      hasAnyCondition = true;
      const ok = companyTokens.some(
        (tok) =>
          senderNameLower.includes(tok) ||
          senderLower.includes(tok) ||
          subjectLower.includes(tok)
      );
      if (!ok) matched = false;
    }

    // 4. Subject keywords
    const subjectTokens = splitTokens(rule.subjectKeywords);
    if (matched && subjectTokens.length > 0) {
      hasAnyCondition = true;
      // If domain/email already matched, subject keywords refine ONLY if subjectKeywords are specified AND we check whether any keyword matches
      const ok = subjectTokens.some((tok) => subjectLower.includes(tok));
      if (!ok) matched = false;
    }

    // 5. Body keywords
    const bodyTokens = splitTokens(rule.bodyKeywords);
    if (matched && bodyTokens.length > 0) {
      hasAnyCondition = true;
      const ok = bodyTokens.some((tok) => bodyLower.includes(tok));
      if (!ok) matched = false;
    }

    if (hasAnyCondition && matched) {
      return rule;
    }
  }

  return null;
}

export function sanitizeSegment(segment: string): string {
  return segment
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.\./g, '_')
    .trim()
    .slice(0, 120) || 'ELEMENT';
}

export function buildYearMonthSuffix(receivedAtIso: string): { year: string; monthFolder: string } {
  const d = new Date(receivedAtIso);
  const validDate = Number.isNaN(d.getTime()) ? new Date() : d;
  const year = String(validDate.getUTCFullYear());
  const monthFolder = FRENCH_MONTHS[validDate.getUTCMonth()] || '01-JANVIER';
  return { year, monthFolder };
}

/**
 * Formats the human-readable Windows/SMB display path and safely resolves
 * a real writable directory on disk.
 * On Windows, UNC paths like \\SERVEUR\PARTAGE\EMAILS\ write directly to UNC.
 * On Linux preview, UNC paths are safely confined under ./storage/...
 */
export function resolveDestinationPaths(
  baseConfiguredPath: string,
  receivedAtIso: string,
  organizeByYearMonth: boolean
): { displayPath: string; resolvedDir: string } {
  const normalizedInput = baseConfiguredPath.trim().replace(/\//g, '\\');
  const trimmedNoTrailing = normalizedInput.replace(/\\+$/, '');

  let displayPath = trimmedNoTrailing;
  let year = '';
  let monthFolder = '';

  if (organizeByYearMonth) {
    const ym = buildYearMonthSuffix(receivedAtIso);
    year = ym.year;
    monthFolder = ym.monthFolder;
    displayPath = `${trimmedNoTrailing}\\${year}\\${monthFolder}\\`;
  } else {
    displayPath = `${trimmedNoTrailing}\\`;
  }

  if (process.platform === 'win32') {
    const winSegments = trimmedNoTrailing;
    const resolvedDir = organizeByYearMonth
      ? path.win32.join(winSegments, year, monthFolder)
      : winSegments;
    return { displayPath, resolvedDir };
  }

  // On Linux/macOS preview: map UNC or drive-letter path cleanly inside STORAGE_BASE_DIR
  const segments = trimmedNoTrailing
    .replace(/^\\\\+/, '')
    .replace(/^[a-zA-Z]:\\*/, '')
    .split('\\')
    .filter(Boolean)
    .map(sanitizeSegment);

  if (organizeByYearMonth) {
    segments.push(year, monthFolder);
  }

  const resolvedDir = path.resolve(STORAGE_BASE_DIR, ...segments);
  if (resolvedDir !== STORAGE_BASE_DIR && !resolvedDir.startsWith(STORAGE_BASE_DIR + path.sep)) {
    throw new Error('Chemin de destination hors périmètre autorisé.');
  }

  return { displayPath, resolvedDir };
}

export function resolveUniqueFilePath(dir: string, desiredFilename: string): {
  filename: string;
  fullPath: string;
} {
  const safeName = sanitizeSegment(desiredFilename);
  const ext = path.extname(safeName);
  const base = path.basename(safeName, ext) || 'fichier';

  let candidate = `${base}${ext}`;
  let fullPath = path.join(dir, candidate);
  let counter = 1;

  while (fs.existsSync(fullPath)) {
    candidate = `${base}_${counter}${ext}`;
    fullPath = path.join(dir, candidate);
    counter += 1;
  }

  return { filename: candidate, fullPath };
}

export function validateAttachment(
  filename: string,
  settings: AppSettings
): { allowed: boolean; reason?: string } {
  const ext = path.extname(filename).toLowerCase();
  const blocked = splitTokens(settings.blockedExtensions);
  const allowed = splitTokens(settings.allowedExtensions);

  if (ext && blocked.includes(ext)) {
    return {
      allowed: false,
      reason: `Extension bloquée par la politique de sécurité (${ext})`,
    };
  }

  if (allowed.length > 0 && ext && !allowed.includes(ext)) {
    return {
      allowed: false,
      reason: `Extension non incluse dans les formats autorisés (${ext})`,
    };
  }

  return { allowed: true };
}

function encodeRfc2047(text: string): string {
  if (/^[\x20-\x7E]*$/.test(text)) {
    return text;
  }
  const b64 = Buffer.from(text, 'utf8').toString('base64');
  return `=?UTF-8?B?${b64}?=`;
}

export function buildRfc2822Eml(
  payload: IncomingEmailPayload,
  safeAttachments: IncomingAttachment[]
): Buffer {
  const boundary = `----=_MailFlow_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const altBoundary = `----=_MailFlow_Alt_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const dateHeader = new Date(payload.receivedAt).toUTCString();
  const fromHeader = payload.senderName
    ? `${encodeRfc2047(payload.senderName)} <${payload.senderEmail}>`
    : `<${payload.senderEmail}>`;

  const lines: string[] = [
    `From: ${fromHeader}`,
    `To: <${payload.recipientEmail || 'boite@entreprise.local'}>`,
    `Subject: ${encodeRfc2047(payload.subject || '(Sans objet)')}`,
    `Date: ${dateHeader}`,
    `Message-ID: <${payload.messageKey.replace(/[^a-zA-Z0-9._@-]/g, '')}@mailflow.local>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    '',
    `--${altBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(payload.bodyText || '', 'utf8')
      .toString('base64')
      .replace(/(.{76})/g, '$1\r\n'),
    '',
    `--${altBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(
      payload.bodyHtml ||
        `<html><body><pre style="font-family:sans-serif">${(payload.bodyText || '')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')}</pre></body></html>`,
      'utf8'
    )
      .toString('base64')
      .replace(/(.{76})/g, '$1\r\n'),
    '',
    `--${altBoundary}--`,
  ];

  for (const att of safeAttachments) {
    const safeName = sanitizeSegment(att.filename);
    lines.push(
      `--${boundary}`,
      `Content-Type: ${att.contentType || 'application/octet-stream'}; name="${safeName}"`,
      `Content-Disposition: attachment; filename="${safeName}"`,
      'Content-Transfer-Encoding: base64',
      '',
      att.contentBase64.replace(/(.{76})/g, '$1\r\n')
    );
  }

  lines.push(`--${boundary}--`, '');
  return Buffer.from(lines.join('\r\n'), 'utf8');
}

export function checkNetworkStorageHealth(settings: AppSettings): {
  reachable: boolean;
  resolvedStorageDir: string;
  message: string;
} {
  if (settings.simulateNetworkOffline) {
    return {
      reachable: false,
      resolvedStorageDir: STORAGE_BASE_DIR,
      message: 'Serveur réseau simulé hors ligne — mise en file d’attente active.',
    };
  }

  try {
    const { resolvedDir } = resolveDestinationPaths(
      settings.networkRootPath,
      new Date().toISOString(),
      false
    );
    fs.mkdirSync(resolvedDir, { recursive: true });
    fs.accessSync(resolvedDir, fs.constants.W_OK);
    return {
      reachable: true,
      resolvedStorageDir: resolvedDir,
      message:
        process.platform === 'win32'
          ? `Partage SMB accessible (${resolvedDir})`
          : `Dépôt actif et accessible (${resolvedDir})`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur d’accès disque';
    return {
      reachable: false,
      resolvedStorageDir: STORAGE_BASE_DIR,
      message: `Partage réseau inaccessible : ${msg}`,
    };
  }
}

export async function processIncomingEmail(
  payload: IncomingEmailPayload,
  options?: { isRetry?: boolean }
): Promise<{
  status: 'success' | 'duplicate' | 'pending_retry' | 'no_rule' | 'error';
  message: string;
}> {
  const settings = getSettings();
  const rules = getRules();

  if (!options?.isRetry && isMessageProcessed(payload.messageKey)) {
    addLog('info', 'deduplication', `Doublon ignoré : ${payload.subject}`, payload.messageKey);
    return { status: 'duplicate', message: 'E-mail déjà traité précédemment (doublon évité).' };
  }

  const matchedRule = matchRule(payload, rules);
  const companyDetected =
    matchedRule?.companyName ||
    matchedRule?.name ||
    inferCompanyFromSender(payload.senderName, payload.senderEmail);

  let baseTargetPath = matchedRule?.destinationPath || '';
  if (!matchedRule) {
    if (!settings.fallbackUnmatchedToFolder) {
      recordProcessedEmail({
        accountId: payload.accountId,
        accountEmail: payload.accountEmail,
        messageKey: payload.messageKey,
        senderName: payload.senderName,
        senderEmail: payload.senderEmail,
        recipientEmail: payload.recipientEmail,
        companyDetected,
        subject: payload.subject,
        receivedAt: payload.receivedAt,
        ruleId: null,
        ruleName: null,
        destinationDisplayPath: 'Aucune règle correspondante',
        destinationResolvedPath: '',
        files: [],
        emlFilename: null,
        attachmentCount: 0,
        status: 'no_rule',
        errorMessage: 'Aucune règle active ne correspond à cet expéditeur.',
        isSimulated: Boolean(payload.isSimulated),
      });
      addLog('warn', 'moteur-regles', `Aucune règle trouvée pour ${payload.senderEmail}`);
      return { status: 'no_rule', message: 'Aucune règle correspondante.' };
    }

    const rootTrimmed = settings.networkRootPath.trim().replace(/\//g, '\\').replace(/\\+$/, '');
    baseTargetPath = `${rootTrimmed}\\${sanitizeSegment(settings.unmatchedFolderName)}\\`;
  }

  const { displayPath, resolvedDir } = resolveDestinationPaths(
    baseTargetPath,
    payload.receivedAt,
    settings.organizeByYearMonth
  );

  // Check network availability (real or simulated offline)
  if (settings.simulateNetworkOffline) {
    const errMsg = 'Serveur réseau indisponible (mode hors ligne). Mise en attente pour reprise.';
    enqueueRetry({
      messageKey: payload.messageKey,
      payloadJson: JSON.stringify(payload),
      senderEmail: payload.senderEmail,
      subject: payload.subject,
      ruleName: matchedRule?.name ?? settings.unmatchedFolderName,
      targetPath: displayPath,
      lastError: errMsg,
    });
    recordProcessedEmail({
      accountId: payload.accountId,
      accountEmail: payload.accountEmail,
      messageKey: payload.messageKey,
      senderName: payload.senderName,
      senderEmail: payload.senderEmail,
      recipientEmail: payload.recipientEmail,
      companyDetected,
      subject: payload.subject,
      receivedAt: payload.receivedAt,
      ruleId: matchedRule?.id ?? null,
      ruleName: matchedRule?.name ?? `${settings.unmatchedFolderName} (Défaut)`,
      destinationDisplayPath: displayPath,
      destinationResolvedPath: resolvedDir,
      files: [],
      emlFilename: null,
      attachmentCount: 0,
      status: 'pending_retry',
      errorMessage: errMsg,
      isSimulated: Boolean(payload.isSimulated),
    });
    addLog('warn', 'reseau', errMsg, `${payload.senderEmail} -> ${displayPath}`);
    return { status: 'pending_retry', message: errMsg };
  }

  try {
    fs.mkdirSync(resolvedDir, { recursive: true });
    fs.accessSync(resolvedDir, fs.constants.W_OK);

    const savedFiles: SavedFileRecord[] = [];
    const safeAttachmentsForEml: IncomingAttachment[] = [];

    for (const att of payload.attachments) {
      const check = validateAttachment(att.filename, settings);
      if (!check.allowed) {
        savedFiles.push({
          filename: att.filename,
          relativePath: '',
          sizeBytes: Buffer.from(att.contentBase64, 'base64').length,
          kind: 'attachment',
          blocked: true,
          blockReason: check.reason,
        });
        addLog('warn', 'securite-pj', `Pièce jointe bloquée : ${att.filename}`, check.reason);
        continue;
      }

      safeAttachmentsForEml.push(att);
      const { filename, fullPath } = resolveUniqueFilePath(resolvedDir, att.filename);
      const buf = Buffer.from(att.contentBase64, 'base64');
      fs.writeFileSync(fullPath, buf);

      savedFiles.push({
        filename,
        relativePath: path.relative(STORAGE_BASE_DIR, fullPath),
        sizeBytes: buf.length,
        kind: 'attachment',
      });
    }

    // Save complete .eml message
    const datePrefix = new Date(payload.receivedAt).toISOString().slice(0, 10);
    const subjectSlug = sanitizeSegment(payload.subject || 'email').slice(0, 60);
    const desiredEmlName = `${datePrefix}_${subjectSlug}.eml`;
    const { filename: emlFilename, fullPath: emlFullPath } = resolveUniqueFilePath(
      resolvedDir,
      desiredEmlName
    );

    const emlBuffer = payload.rawEmlBase64
      ? Buffer.from(payload.rawEmlBase64, 'base64')
      : buildRfc2822Eml(payload, safeAttachmentsForEml);

    fs.writeFileSync(emlFullPath, emlBuffer);
    savedFiles.unshift({
      filename: emlFilename,
      relativePath: path.relative(STORAGE_BASE_DIR, emlFullPath),
      sizeBytes: emlBuffer.length,
      kind: 'eml',
    });

    // Optional backup copy
    if (settings.backupEnabled && settings.backupPath.trim()) {
      try {
        const backupSub = matchedRule?.name || settings.unmatchedFolderName;
        const backupBase = settings.backupPath.trim().replace(/\//g, '\\').replace(/\\+$/, '');
        const { resolvedDir: backupDir } = resolveDestinationPaths(
          `${backupBase}\\${sanitizeSegment(backupSub)}\\`,
          payload.receivedAt,
          settings.organizeByYearMonth
        );
        fs.mkdirSync(backupDir, { recursive: true });
        fs.writeFileSync(path.join(backupDir, emlFilename), emlBuffer);
      } catch (backupErr) {
        addLog(
          'warn',
          'sauvegarde',
          'Échec de la copie de sauvegarde secondaire.',
          backupErr instanceof Error ? backupErr.message : String(backupErr)
        );
      }
    }

    const attachmentCount = savedFiles.filter((f) => f.kind === 'attachment' && !f.blocked).length;

    recordProcessedEmail({
      accountId: payload.accountId,
      accountEmail: payload.accountEmail,
      messageKey: payload.messageKey,
      senderName: payload.senderName,
      senderEmail: payload.senderEmail,
      recipientEmail: payload.recipientEmail,
      companyDetected,
      subject: payload.subject,
      receivedAt: payload.receivedAt,
      ruleId: matchedRule?.id ?? null,
      ruleName: matchedRule?.name ?? `${settings.unmatchedFolderName} (Défaut)`,
      destinationDisplayPath: displayPath,
      destinationResolvedPath: resolvedDir,
      files: savedFiles,
      emlFilename,
      attachmentCount,
      status: 'success',
      errorMessage: null,
      isSimulated: Boolean(payload.isSimulated),
    });

    removeRetryItem(payload.messageKey);
    addLog(
      'info',
      'archivage',
      `E-mail archivé (${emlFilename} + ${attachmentCount} PJ) -> ${displayPath}`,
      `Expéditeur : ${payload.senderEmail}`
    );

    return { status: 'success', message: `Archivé dans ${displayPath}` };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Erreur d’écriture sur le dossier cible';
    enqueueRetry({
      messageKey: payload.messageKey,
      payloadJson: JSON.stringify(payload),
      senderEmail: payload.senderEmail,
      subject: payload.subject,
      ruleName: matchedRule?.name ?? null,
      targetPath: displayPath,
      lastError: errMsg,
    });
    recordProcessedEmail({
      accountId: payload.accountId,
      accountEmail: payload.accountEmail,
      messageKey: payload.messageKey,
      senderName: payload.senderName,
      senderEmail: payload.senderEmail,
      recipientEmail: payload.recipientEmail,
      companyDetected,
      subject: payload.subject,
      receivedAt: payload.receivedAt,
      ruleId: matchedRule?.id ?? null,
      ruleName: matchedRule?.name ?? null,
      destinationDisplayPath: displayPath,
      destinationResolvedPath: resolvedDir,
      files: [],
      emlFilename: null,
      attachmentCount: 0,
      status: 'pending_retry',
      errorMessage: errMsg,
      isSimulated: Boolean(payload.isSimulated),
    });
    addLog('error', 'archivage', `Échec d'enregistrement (mis en file de reprise) : ${errMsg}`);
    return { status: 'pending_retry', message: errMsg };
  }
}

export async function processRetryQueue(): Promise<{
  processed: number;
  succeeded: number;
  remaining: number;
}> {
  const settings = getSettings();
  const queue = getRetryQueue();
  if (queue.length === 0 || settings.simulateNetworkOffline) {
    return { processed: 0, succeeded: 0, remaining: queue.length };
  }

  let succeeded = 0;
  for (const item of queue) {
    try {
      const payload = JSON.parse(item.payloadJson) as IncomingEmailPayload;
      const res = await processIncomingEmail(payload, { isRetry: true });
      if (res.status === 'success') {
        succeeded += 1;
      }
    } catch (err) {
      addLog(
        'error',
        'reprise',
        `Erreur lors de la reprise de ${item.messageKey}`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  const remaining = getRetryQueue().length;
  if (succeeded > 0) {
    addLog('info', 'reprise', `${succeeded} e-mail(s) en attente archivé(s) avec succès.`);
  }
  return { processed: queue.length, succeeded, remaining };
}
