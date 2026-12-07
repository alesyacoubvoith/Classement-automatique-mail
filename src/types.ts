export interface Rule {
  id: number;
  name: string;
  companyName: string;
  senderEmail: string;
  senderDomain: string;
  subjectKeywords: string;
  bodyKeywords: string;
  destinationPath: string;
  enabled: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
}

export interface OutlookAccount {
  id: number;
  email: string;
  displayName: string;
  tenantId: string;
  status: 'connected' | 'expired' | 'error' | 'disconnected';
  lastSyncAt: string | null;
  lastError: string | null;
  expiresAt: string | null;
  isActive: boolean;
}

export interface SavedFileRecord {
  filename: string;
  relativePath: string;
  sizeBytes: number;
  kind: 'eml' | 'attachment';
  blocked?: boolean;
  blockReason?: string;
}

export type ProcessingStatus = 'success' | 'pending_retry' | 'error' | 'duplicate' | 'no_rule';

export interface ProcessedEmail {
  id: number;
  accountId: number | null;
  accountEmail: string | null;
  messageKey: string;
  senderName: string;
  senderEmail: string;
  recipientEmail: string;
  companyDetected: string;
  subject: string;
  receivedAt: string;
  processedAt: string;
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
}

export interface RetryQueueItem {
  id: number;
  messageKey: string;
  senderEmail: string;
  subject: string;
  ruleName: string | null;
  targetPath: string;
  attempts: number;
  lastAttemptAt: string | null;
  lastError: string;
  createdAt: string;
}

export interface AppSettings {
  networkRootPath: string;
  syncIntervalSeconds: number;
  organizeByYearMonth: boolean;
  allowedExtensions: string;
  blockedExtensions: string;
  backupEnabled: boolean;
  backupPath: string;
  errorNotificationEmail: string;
  errorWebhookUrl: string;
  fallbackUnmatchedToFolder: boolean;
  unmatchedFolderName: string;
  simulateNetworkOffline: boolean;
  autoBackgroundSync: boolean;
}

export interface SystemLog {
  id: number;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
  details: string | null;
  createdAt: string;
}

export interface DashboardMetrics {
  totalReceived: number;
  totalProcessed: number;
  totalDocumentsSaved: number;
  totalErrors: number;
  pendingRetryCount: number;
  activeRulesCount: number;
  outlookStatus: {
    configured: boolean;
    connectedCount: number;
    accounts: OutlookAccount[];
    oauthRedirectUri: string;
  };
  networkStatus: {
    reachable: boolean;
    simulatedOffline: boolean;
    rootPath: string;
    resolvedStorageDir: string;
    lastCheckedAt: string;
    message: string;
  };
  workerStatus: {
    running: boolean;
    syncIntervalSeconds: number;
    lastTickAt: string | null;
    nextTickInSeconds: number | null;
  };
  recentEmails: ProcessedEmail[];
}
