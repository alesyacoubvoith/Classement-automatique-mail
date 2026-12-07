import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import type {
  AppSettings,
  OutlookAccount,
  ProcessedEmail,
  ProcessingStatus,
  RetryQueueItem,
  Rule,
  SavedFileRecord,
  SystemLog,
} from '../src/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'mailflow.db');
export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      tenant_id TEXT NOT NULL DEFAULT 'common',
      access_token TEXT,
      refresh_token TEXT,
      expires_at TEXT,
      status TEXT NOT NULL DEFAULT 'disconnected',
      last_sync_at TEXT,
      last_error TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      company_name TEXT NOT NULL DEFAULT '',
      sender_email TEXT NOT NULL DEFAULT '',
      sender_domain TEXT NOT NULL DEFAULT '',
      subject_keywords TEXT NOT NULL DEFAULT '',
      body_keywords TEXT NOT NULL DEFAULT '',
      destination_path TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 10,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS processed_emails (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER,
      account_email TEXT,
      message_key TEXT NOT NULL UNIQUE,
      sender_name TEXT NOT NULL DEFAULT '',
      sender_email TEXT NOT NULL,
      recipient_email TEXT NOT NULL DEFAULT '',
      company_detected TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      received_at TEXT NOT NULL,
      processed_at TEXT NOT NULL DEFAULT (datetime('now')),
      rule_id INTEGER,
      rule_name TEXT,
      destination_display_path TEXT NOT NULL DEFAULT '',
      destination_resolved_path TEXT NOT NULL DEFAULT '',
      files_json TEXT NOT NULL DEFAULT '[]',
      eml_filename TEXT,
      attachment_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      error_message TEXT,
      is_simulated INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS retry_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_key TEXT NOT NULL UNIQUE,
      payload_json TEXT NOT NULL,
      sender_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      rule_name TEXT,
      target_path TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 1,
      last_attempt_at TEXT,
      last_error TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level TEXT NOT NULL DEFAULT 'info',
      source TEXT NOT NULL DEFAULT 'system',
      message TEXT NOT NULL,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const defaultSettings: Record<string, string> = {
    networkRootPath: '\\\\SERVEUR\\PARTAGE\\EMAILS\\',
    syncIntervalSeconds: '30',
    organizeByYearMonth: 'true',
    allowedExtensions: '.pdf,.docx,.xlsx,.csv,.png,.jpg,.jpeg,.zip,.txt,.xml',
    blockedExtensions: '.exe,.bat,.cmd,.vbs,.ps1,.scr,.msi,.dll,.js,.hta,.com,.pif',
    backupEnabled: 'true',
    backupPath: '\\\\SERVEUR\\PARTAGE\\SAUVEGARDE_EMAILS\\',
    errorNotificationEmail: 'it-exploitation@entreprise.local',
    errorWebhookUrl: '',
    fallbackUnmatchedToFolder: 'true',
    unmatchedFolderName: 'DIVERS_NON_CLASSES',
    simulateNetworkOffline: 'false',
    autoBackgroundSync: 'true',
  };

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
  );
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v);
  }

  // Seed starter automation rules matching the specification only if table is empty
  const ruleCount = db.prepare('SELECT COUNT(*) as c FROM rules').get() as { c: number };
  if (ruleCount.c === 0) {
    const insertRule = db.prepare(`
      INSERT INTO rules (
        name, company_name, sender_email, sender_domain,
        subject_keywords, body_keywords, destination_path, enabled, priority
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertRule.run(
      'AMAZON',
      'Amazon Business',
      '',
      'amazon.fr,amazon.com',
      'commande,facture,expédition',
      '',
      '\\\\SERVEUR\\PARTAGE\\EMAILS\\AMAZON\\',
      1,
      1
    );
    insertRule.run(
      'DELL',
      'Dell Technologies',
      '',
      'dell.com,dell.fr',
      'devis,facture,matériel,livraison',
      '',
      '\\\\SERVEUR\\PARTAGE\\EMAILS\\DELL\\',
      1,
      2
    );
    insertRule.run(
      'DHL',
      'DHL Express',
      '',
      'dhl.com,dhl.fr',
      'bordereau,suivi,colis,douane',
      '',
      '\\\\SERVEUR\\PARTAGE\\EMAILS\\DHL\\',
      1,
      3
    );

    addLog('info', 'initialisation', 'Base SQLite initialisée avec 3 règles de démarrage (Amazon, Dell, DHL).');
  }

  // Ensure user-requested direct rule for imam.chawki@voith.com -> J:\Turbo\VTFV\IT\Projets IT\
  const voithExists = db
    .prepare("SELECT id FROM rules WHERE LOWER(sender_email) = 'imam.chawki@voith.com'")
    .get();
  if (!voithExists) {
    db.prepare(`
      INSERT INTO rules (
        name, company_name, sender_email, sender_domain,
        subject_keywords, body_keywords, destination_path, enabled, priority
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'IMAM CHAWKI (VOITH)',
      'Voith',
      'imam.chawki@voith.com',
      '',
      '',
      '',
      'J:\\Turbo\\VTFV\\IT\\Projets IT\\',
      1,
      1
    );
    addLog(
      'info',
      'regles',
      'Règle ajoutée : tous les e-mails de imam.chawki@voith.com -> J:\\Turbo\\VTFV\\IT\\Projets IT\\'
    );
  }
}

export function addLog(
  level: 'info' | 'warn' | 'error',
  source: string,
  message: string,
  details?: string
): void {
  db.prepare(
    'INSERT INTO system_logs (level, source, message, details, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(level, source, message, details ?? null, new Date().toISOString());
}

export function getLogs(limit = 100): SystemLog[] {
  const rows = db
    .prepare('SELECT * FROM system_logs ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<{
    id: number;
    level: 'info' | 'warn' | 'error';
    source: string;
    message: string;
    details: string | null;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    level: r.level,
    source: r.source,
    message: r.message,
    details: r.details,
    createdAt: r.created_at,
  }));
}

export function getSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));

  return {
    networkRootPath: map.get('networkRootPath') ?? '\\\\SERVEUR\\PARTAGE\\EMAILS\\',
    syncIntervalSeconds: Number(map.get('syncIntervalSeconds') ?? '30'),
    organizeByYearMonth: map.get('organizeByYearMonth') !== 'false',
    allowedExtensions: map.get('allowedExtensions') ?? '',
    blockedExtensions: map.get('blockedExtensions') ?? '.exe,.bat,.vbs,.ps1,.js',
    backupEnabled: map.get('backupEnabled') === 'true',
    backupPath: map.get('backupPath') ?? '',
    errorNotificationEmail: map.get('errorNotificationEmail') ?? '',
    errorWebhookUrl: map.get('errorWebhookUrl') ?? '',
    fallbackUnmatchedToFolder: map.get('fallbackUnmatchedToFolder') !== 'false',
    unmatchedFolderName: map.get('unmatchedFolderName') ?? 'DIVERS_NON_CLASSES',
    simulateNetworkOffline: map.get('simulateNetworkOffline') === 'true',
    autoBackgroundSync: map.get('autoBackgroundSync') !== 'false',
  };
}

export function updateSettings(partial: Partial<AppSettings>): AppSettings {
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  const tx = db.transaction((entries: Array<[string, string]>) => {
    for (const [k, v] of entries) {
      upsert.run(k, v);
    }
  });

  const entries: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(partial)) {
    if (v !== undefined) {
      entries.push([k, String(v)]);
    }
  }
  tx(entries);
  return getSettings();
}

function mapRuleRow(r: Record<string, unknown>): Rule {
  return {
    id: Number(r.id),
    name: String(r.name),
    companyName: String(r.company_name ?? ''),
    senderEmail: String(r.sender_email ?? ''),
    senderDomain: String(r.sender_domain ?? ''),
    subjectKeywords: String(r.subject_keywords ?? ''),
    bodyKeywords: String(r.body_keywords ?? ''),
    destinationPath: String(r.destination_path),
    enabled: Number(r.enabled) === 1,
    priority: Number(r.priority ?? 10),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function getRules(): Rule[] {
  const rows = db
    .prepare('SELECT * FROM rules ORDER BY priority ASC, id ASC')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapRuleRow);
}

export function createRule(input: Omit<Rule, 'id' | 'createdAt' | 'updatedAt'>): Rule {
  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO rules (
        name, company_name, sender_email, sender_domain,
        subject_keywords, body_keywords, destination_path,
        enabled, priority, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.name.trim(),
      input.companyName.trim(),
      input.senderEmail.trim(),
      input.senderDomain.trim(),
      input.subjectKeywords.trim(),
      input.bodyKeywords.trim(),
      input.destinationPath.trim(),
      input.enabled ? 1 : 0,
      Number(input.priority || 10),
      now,
      now
    );

  const row = db.prepare('SELECT * FROM rules WHERE id = ?').get(info.lastInsertRowid) as Record<
    string,
    unknown
  >;
  return mapRuleRow(row);
}

export function updateRule(
  id: number,
  input: Partial<Omit<Rule, 'id' | 'createdAt' | 'updatedAt'>>
): Rule | null {
  const existing = db.prepare('SELECT * FROM rules WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return null;

  const current = mapRuleRow(existing);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE rules SET
      name = ?, company_name = ?, sender_email = ?, sender_domain = ?,
      subject_keywords = ?, body_keywords = ?, destination_path = ?,
      enabled = ?, priority = ?, updated_at = ?
    WHERE id = ?`
  ).run(
    input.name !== undefined ? input.name.trim() : current.name,
    input.companyName !== undefined ? input.companyName.trim() : current.companyName,
    input.senderEmail !== undefined ? input.senderEmail.trim() : current.senderEmail,
    input.senderDomain !== undefined ? input.senderDomain.trim() : current.senderDomain,
    input.subjectKeywords !== undefined ? input.subjectKeywords.trim() : current.subjectKeywords,
    input.bodyKeywords !== undefined ? input.bodyKeywords.trim() : current.bodyKeywords,
    input.destinationPath !== undefined ? input.destinationPath.trim() : current.destinationPath,
    input.enabled !== undefined ? (input.enabled ? 1 : 0) : current.enabled ? 1 : 0,
    input.priority !== undefined ? Number(input.priority) : current.priority,
    now,
    id
  );

  const updated = db.prepare('SELECT * FROM rules WHERE id = ?').get(id) as Record<string, unknown>;
  return mapRuleRow(updated);
}

export function deleteRule(id: number): boolean {
  const info = db.prepare('DELETE FROM rules WHERE id = ?').run(id);
  return info.changes > 0;
}

export interface StoredAccountRow {
  id: number;
  email: string;
  display_name: string;
  tenant_id: string;
  access_token: string | null;
  refresh_token: string | null;
  expires_at: string | null;
  status: 'connected' | 'expired' | 'error' | 'disconnected';
  last_sync_at: string | null;
  last_error: string | null;
  is_active: number;
}

export function getPublicAccounts(): OutlookAccount[] {
  const rows = db.prepare('SELECT * FROM accounts ORDER BY id ASC').all() as StoredAccountRow[];
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    displayName: r.display_name,
    tenantId: r.tenant_id,
    status: r.status,
    lastSyncAt: r.last_sync_at,
    lastError: r.last_error,
    expiresAt: r.expires_at,
    isActive: r.is_active === 1,
  }));
}

export function getStoredAccounts(): StoredAccountRow[] {
  return db.prepare('SELECT * FROM accounts ORDER BY id ASC').all() as StoredAccountRow[];
}

export function upsertAccountTokens(params: {
  email: string;
  displayName: string;
  tenantId: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string;
}): OutlookAccount {
  db.prepare(
    `INSERT INTO accounts (
      email, display_name, tenant_id, access_token, refresh_token, expires_at, status, last_error, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, 'connected', NULL, 1)
    ON CONFLICT(email) DO UPDATE SET
      display_name = excluded.display_name,
      tenant_id = excluded.tenant_id,
      access_token = excluded.access_token,
      refresh_token = COALESCE(excluded.refresh_token, accounts.refresh_token),
      expires_at = excluded.expires_at,
      status = 'connected',
      last_error = NULL,
      is_active = 1`
  ).run(
    params.email,
    params.displayName,
    params.tenantId,
    params.accessToken,
    params.refreshToken,
    params.expiresAt
  );

  const row = db
    .prepare('SELECT * FROM accounts WHERE email = ?')
    .get(params.email) as StoredAccountRow;
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    tenantId: row.tenant_id,
    status: row.status,
    lastSyncAt: row.last_sync_at,
    lastError: row.last_error,
    expiresAt: row.expires_at,
    isActive: row.is_active === 1,
  };
}

export function updateAccountStatus(
  id: number,
  status: OutlookAccount['status'],
  lastError: string | null,
  lastSyncAt?: string
): void {
  if (lastSyncAt) {
    db.prepare(
      'UPDATE accounts SET status = ?, last_error = ?, last_sync_at = ? WHERE id = ?'
    ).run(status, lastError, lastSyncAt, id);
  } else {
    db.prepare('UPDATE accounts SET status = ?, last_error = ? WHERE id = ?').run(
      status,
      lastError,
      id
    );
  }
}

export function deleteAccount(id: number): boolean {
  const info = db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
  return info.changes > 0;
}

export function isMessageProcessed(messageKey: string): boolean {
  const row = db
    .prepare("SELECT id, status FROM processed_emails WHERE message_key = ? AND status IN ('success', 'duplicate', 'no_rule')")
    .get(messageKey);
  return Boolean(row);
}

export function recordProcessedEmail(entry: {
  accountId: number | null;
  accountEmail: string | null;
  messageKey: string;
  senderName: string;
  senderEmail: string;
  recipientEmail: string;
  companyDetected: string;
  subject: string;
  receivedAt: string;
  ruleId: number | null;
  ruleName: string | null;
  destinationDisplayPath: string;
  destinationResolvedPath: string;
  files: SavedFileRecord[];
  emlFilename: string | null;
  attachmentCount: number;
  status: ProcessingStatus;
  errorMessage: string | null;
  isSimulated: boolean;
}): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO processed_emails (
      account_id, account_email, message_key, sender_name, sender_email,
      recipient_email, company_detected, subject, received_at, processed_at,
      rule_id, rule_name, destination_display_path, destination_resolved_path,
      files_json, eml_filename, attachment_count, status, error_message, is_simulated
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(message_key) DO UPDATE SET
      processed_at = excluded.processed_at,
      rule_id = excluded.rule_id,
      rule_name = excluded.rule_name,
      destination_display_path = excluded.destination_display_path,
      destination_resolved_path = excluded.destination_resolved_path,
      files_json = excluded.files_json,
      eml_filename = excluded.eml_filename,
      attachment_count = excluded.attachment_count,
      status = excluded.status,
      error_message = excluded.error_message`
  ).run(
    entry.accountId,
    entry.accountEmail,
    entry.messageKey,
    entry.senderName,
    entry.senderEmail,
    entry.recipientEmail,
    entry.companyDetected,
    entry.subject,
    entry.receivedAt,
    now,
    entry.ruleId,
    entry.ruleName,
    entry.destinationDisplayPath,
    entry.destinationResolvedPath,
    JSON.stringify(entry.files),
    entry.emlFilename,
    entry.attachmentCount,
    entry.status,
    entry.errorMessage,
    entry.isSimulated ? 1 : 0
  );
}

export function getProcessedEmails(filters?: {
  search?: string;
  company?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
}): ProcessedEmail[] {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters?.search) {
    where.push(
      '(sender_email LIKE ? OR sender_name LIKE ? OR subject LIKE ? OR company_detected LIKE ?)'
    );
    const term = `%${filters.search}%`;
    params.push(term, term, term, term);
  }
  if (filters?.company && filters.company !== 'all') {
    where.push('(company_detected = ? OR rule_name = ?)');
    params.push(filters.company, filters.company);
  }
  if (filters?.status && filters.status !== 'all') {
    where.push('status = ?');
    params.push(filters.status);
  }
  if (filters?.dateFrom) {
    where.push('received_at >= ?');
    params.push(filters.dateFrom);
  }
  if (filters?.dateTo) {
    where.push('received_at <= ?');
    params.push(filters.dateTo + 'T23:59:59.999Z');
  }

  const sql = `
    SELECT * FROM processed_emails
    ${where.length > 0 ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY id DESC
    LIMIT ?
  `;
  params.push(filters?.limit ?? 200);

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    let files: SavedFileRecord[] = [];
    try {
      files = JSON.parse(String(r.files_json || '[]')) as SavedFileRecord[];
    } catch {
      files = [];
    }
    return {
      id: Number(r.id),
      accountId: r.account_id ? Number(r.account_id) : null,
      accountEmail: r.account_email ? String(r.account_email) : null,
      messageKey: String(r.message_key),
      senderName: String(r.sender_name ?? ''),
      senderEmail: String(r.sender_email),
      recipientEmail: String(r.recipient_email ?? ''),
      companyDetected: String(r.company_detected ?? ''),
      subject: String(r.subject ?? ''),
      receivedAt: String(r.received_at),
      processedAt: String(r.processed_at),
      ruleId: r.rule_id ? Number(r.rule_id) : null,
      ruleName: r.rule_name ? String(r.rule_name) : null,
      destinationDisplayPath: String(r.destination_display_path ?? ''),
      destinationResolvedPath: String(r.destination_resolved_path ?? ''),
      files,
      emlFilename: r.eml_filename ? String(r.eml_filename) : null,
      attachmentCount: Number(r.attachment_count ?? 0),
      status: String(r.status) as ProcessingStatus,
      errorMessage: r.error_message ? String(r.error_message) : null,
      isSimulated: Number(r.is_simulated) === 1,
    };
  });
}

export function enqueueRetry(params: {
  messageKey: string;
  payloadJson: string;
  senderEmail: string;
  subject: string;
  ruleName: string | null;
  targetPath: string;
  lastError: string;
}): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO retry_queue (
      message_key, payload_json, sender_email, subject, rule_name,
      target_path, attempts, last_attempt_at, last_error, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT(message_key) DO UPDATE SET
      attempts = retry_queue.attempts + 1,
      last_attempt_at = excluded.last_attempt_at,
      last_error = excluded.last_error`
  ).run(
    params.messageKey,
    params.payloadJson,
    params.senderEmail,
    params.subject,
    params.ruleName,
    params.targetPath,
    now,
    params.lastError,
    now
  );
}

export function getRetryQueue(): Array<RetryQueueItem & { payloadJson: string }> {
  const rows = db.prepare('SELECT * FROM retry_queue ORDER BY id ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: Number(r.id),
    messageKey: String(r.message_key),
    payloadJson: String(r.payload_json),
    senderEmail: String(r.sender_email),
    subject: String(r.subject),
    ruleName: r.rule_name ? String(r.rule_name) : null,
    targetPath: String(r.target_path),
    attempts: Number(r.attempts),
    lastAttemptAt: r.last_attempt_at ? String(r.last_attempt_at) : null,
    lastError: String(r.last_error),
    createdAt: String(r.created_at),
  }));
}

export function removeRetryItem(messageKey: string): void {
  db.prepare('DELETE FROM retry_queue WHERE message_key = ?').run(messageKey);
}

export function getDashboardStats() {
  const totals = db
    .prepare(
      `SELECT
        COUNT(*) as totalReceived,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as totalProcessed,
        SUM(CASE WHEN status IN ('error', 'pending_retry') THEN 1 ELSE 0 END) as totalErrors,
        SUM(CASE WHEN status = 'success' THEN (attachment_count + CASE WHEN eml_filename IS NOT NULL THEN 1 ELSE 0 END) ELSE 0 END) as totalDocumentsSaved
      FROM processed_emails`
    )
    .get() as {
    totalReceived: number;
    totalProcessed: number;
    totalErrors: number;
    totalDocumentsSaved: number;
  };

  const pendingRetry = db
    .prepare('SELECT COUNT(*) as c FROM retry_queue')
    .get() as { c: number };
  const activeRules = db
    .prepare('SELECT COUNT(*) as c FROM rules WHERE enabled = 1')
    .get() as { c: number };

  return {
    totalReceived: Number(totals.totalReceived || 0),
    totalProcessed: Number(totals.totalProcessed || 0),
    totalDocumentsSaved: Number(totals.totalDocumentsSaved || 0),
    totalErrors: Number(totals.totalErrors || 0),
    pendingRetryCount: Number(pendingRetry.c || 0),
    activeRulesCount: Number(activeRules.c || 0),
  };
}
