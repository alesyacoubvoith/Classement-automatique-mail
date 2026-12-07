import { useCallback, useEffect, useState } from 'react';
import {
  FlaskConical,
  GitBranch,
  History,
  LayoutDashboard,
  Menu,
  RefreshCw,
  Server,
  Settings,
  X,
} from 'lucide-react';
import { DashboardView } from './components/DashboardView.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { RulesView } from './components/RulesView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { TestEmailModal } from './components/TestEmailModal.tsx';
import { WindowsDeployView } from './components/WindowsDeployView.tsx';
import type {
  AppSettings,
  DashboardMetrics,
  ProcessedEmail,
  RetryQueueItem,
  Rule,
  SystemLog,
} from './types.ts';

type ActiveTab = 'dashboard' | 'rules' | 'history' | 'settings' | 'windows';

const TAB_LABELS: Record<ActiveTab, string> = {
  dashboard: 'Tri rapide client',
  rules: 'Règles avancées',
  history: 'Historique & Fichiers',
  settings: 'Paramètres',
  windows: 'Service Windows',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [history, setHistory] = useState<ProcessedEmail[]>([]);
  const [retryQueue, setRetryQueue] = useState<RetryQueueItem[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [logs, setLogs] = useState<SystemLog[]>([]);

  const [selectedHistoryItem, setSelectedHistoryItem] = useState<ProcessedEmail | null>(null);
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [dashRes, rulesRes, histRes, queueRes, setRes, logsRes] = await Promise.all([
        fetch('/api/dashboard'),
        fetch('/api/rules'),
        fetch('/api/history'),
        fetch('/api/retry-queue'),
        fetch('/api/settings'),
        fetch('/api/logs'),
      ]);

      if (dashRes.ok) setMetrics((await dashRes.json()) as DashboardMetrics);
      if (rulesRes.ok) setRules((await rulesRes.json()) as Rule[]);
      if (histRes.ok) setHistory((await histRes.json()) as ProcessedEmail[]);
      if (queueRes.ok) setRetryQueue((await queueRes.json()) as RetryQueueItem[]);
      if (setRes.ok) setSettings((await setRes.json()) as AppSettings);
      if (logsRes.ok) setLogs((await logsRes.json()) as SystemLog[]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    const timer = setInterval(() => {
      void loadAll();
    }, 10000);
    return () => clearInterval(timer);
  }, [loadAll]);

  // Listen for OAuth popup cross-origin message
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost') &&
        origin !== window.location.origin
      ) {
        return;
      }
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        setNotice({
          kind: 'info',
          text: `Compte Microsoft connecté : ${event.data.email || 'succès'}`,
        });
        void loadAll();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setNotice({
          kind: 'error',
          text: `Connexion Microsoft interrompue : ${event.data.error || 'erreur inconnue'}`,
        });
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [loadAll]);

  const handleConnectOutlook = async () => {
    try {
      const res = await fetch('/api/auth/microsoft/url');
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setNotice({
          kind: 'error',
          text:
            data.error ||
            'Configurez MICROSOFT_CLIENT_ID et MICROSOFT_CLIENT_SECRET dans les secrets avant de connecter Outlook.',
        });
        return;
      }
      const popup = window.open(data.url, 'microsoft_oauth_popup', 'width=600,height=720');
      if (!popup) {
        setNotice({
          kind: 'error',
          text: 'Veuillez autoriser l’ouverture des fenêtres pop-up pour la connexion Microsoft 365.',
        });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Impossible de contacter le serveur d’authentification.' });
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/sync/run', { method: 'POST' });
      const data = (await res.json()) as {
        newEmailsProcessed: number;
        retrySucceeded: number;
        errors: string[];
      };
      if (data.errors?.length) {
        setNotice({ kind: 'error', text: data.errors.join(' | ') });
      } else {
        setNotice({
          kind: 'info',
          text: `Synchronisation terminée : ${data.newEmailsProcessed} nouveau(x) mail(s) traité(s), ${data.retrySucceeded} reprise(s).`,
        });
      }
      await loadAll();
    } finally {
      setSyncing(false);
    }
  };

  const handleRetryQueue = async () => {
    const res = await fetch('/api/retry-queue/run', { method: 'POST' });
    const data = (await res.json()) as { succeeded: number; remaining: number };
    setNotice({
      kind: data.remaining > 0 ? 'error' : 'info',
      text: `Reprise exécutée : ${data.succeeded} archivé(s), ${data.remaining} encore en attente.`,
    });
    await loadAll();
  };

  const handleCreateRule = async (rule: Omit<Rule, 'id' | 'createdAt' | 'updatedAt'>) => {
    const res = await fetch('/api/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rule),
    });
    if (res.ok) {
      setNotice({ kind: 'info', text: `Règle « ${rule.name} » créée.` });
      await loadAll();
    }
  };

  const handleQuickAddClient = async (clientEmail: string, folderPath: string) => {
    const res = await fetch('/api/quick-sort', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientEmail, folderPath }),
    });
    const data = (await res.json()) as { name?: string; destinationPath?: string; error?: string };
    if (res.ok) {
      setNotice({
        kind: 'info',
        text: `Tri actif : ${clientEmail} → ${data.destinationPath || folderPath}`,
      });
      await loadAll();
    } else {
      setNotice({ kind: 'error', text: data.error || 'Impossible d’ajouter ce client.' });
    }
  };

  const handleQuickTestRule = async (rule: Rule) => {
    const domain = rule.senderDomain.split(',')[0]?.trim().replace(/^@+/, '') || 'client.fr';
    const testEmail = rule.senderEmail.split(',')[0]?.trim() || `contact@${domain}`;
    const res = await fetch('/api/simulate-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderName: rule.companyName || rule.name,
        senderEmail: testEmail,
        subject: `Document client ${rule.name} — ${new Date().toLocaleTimeString('fr-FR')}`,
        bodyText: `Test automatique de classement pour ${testEmail} vers ${rule.destinationPath}.`,
        attachmentName: `Document_${rule.name}.pdf`,
      }),
    });
    const data = (await res.json()) as { message?: string; error?: string };
    setNotice({
      kind: res.ok ? 'info' : 'error',
      text: data.message || data.error || 'Test terminé.',
    });
    await loadAll();
  };

  const handleImportEmlFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    const payloadFiles: Array<{ filename: string; contentBase64: string }> = [];

    for (const f of arr) {
      const buf = await f.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      payloadFiles.push({
        filename: f.name,
        contentBase64: btoa(binary),
      });
    }

    const res = await fetch('/api/import-eml', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: payloadFiles }),
    });
    const data = (await res.json()) as {
      importedCount?: number;
      results?: Array<{ filename: string; senderEmail: string; message: string }>;
      error?: string;
    };

    if (res.ok) {
      const summary = (data.results || [])
        .map((r) => `${r.filename} (${r.senderEmail}) → ${r.message}`)
        .join(' | ');
      setNotice({
        kind: 'info',
        text: `${data.importedCount ?? 0} e-mail(s) classé(s). ${summary}`,
      });
      await loadAll();
    } else {
      setNotice({ kind: 'error', text: data.error || 'Erreur lors de l’import .eml.' });
    }
  };

  const handleUpdateRule = async (id: number, patch: Partial<Rule>) => {
    const res = await fetch(`/api/rules/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      await loadAll();
    }
  };

  const handleDeleteRule = async (id: number) => {
    const res = await fetch(`/api/rules/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setNotice({ kind: 'info', text: 'Règle supprimée.' });
      await loadAll();
    }
  };

  const handleSaveSettings = async (patch: Partial<AppSettings>) => {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      await loadAll();
    }
  };

  const handleDisconnectAccount = async (id: number) => {
    const res = await fetch(`/api/accounts/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setNotice({ kind: 'info', text: 'Compte Outlook déconnecté.' });
      await loadAll();
    }
  };

  const handleRefreshHistory = async (filters?: {
    search?: string;
    company?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
  }) => {
    const params = new URLSearchParams();
    if (filters?.search) params.set('search', filters.search);
    if (filters?.company && filters.company !== 'all') params.set('company', filters.company);
    if (filters?.status && filters.status !== 'all') params.set('status', filters.status);
    if (filters?.dateFrom) params.set('dateFrom', filters.dateFrom);
    if (filters?.dateTo) params.set('dateTo', filters.dateTo);

    const res = await fetch(`/api/history?${params.toString()}`);
    if (res.ok) {
      setHistory((await res.json()) as ProcessedEmail[]);
    }
  };

  const navItems: Array<{ id: ActiveTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Tri client', icon: LayoutDashboard },
    { id: 'rules', label: 'Règles avancées', icon: GitBranch },
    { id: 'history', label: 'Historique', icon: History },
    { id: 'settings', label: 'Paramètres', icon: Settings },
    { id: 'windows', label: 'Service Windows', icon: Server },
  ];

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Left Sidebar (256px) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white border-r border-slate-200 flex flex-col justify-between transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="h-16 px-6 flex items-center justify-between border-b border-slate-200">
            <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              MailFlow Pro
            </span>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="lg:hidden p-1 text-slate-500 hover:text-slate-900"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileNavOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-blue-50 text-blue-800'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200 text-[11px] text-slate-500 space-y-1">
          <div className="font-medium text-slate-700">Stockage réseau</div>
          <div>
            Dossier :{' '}
            <span className={metrics?.networkStatus.reachable ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'}>
              {metrics?.networkStatus.reachable ? 'Accessible' : 'Hors ligne'}
            </span>
          </div>
          <div>
            Règles actives : <span className="font-mono text-slate-800">{metrics?.activeRulesCount ?? 0}</span>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md hover:bg-slate-100"
              aria-label="Ouvrir le menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="font-medium text-slate-900">MailFlow Pro</span>
              <span aria-hidden="true">/</span>
              <span className="truncate">{TAB_LABELS[activeTab]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleSyncNow()}
              disabled={syncing}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Synchroniser
            </button>
            <button
              type="button"
              onClick={() => setTestModalOpen(true)}
              className="px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              Tester un e-mail
            </button>
          </div>
        </header>

        {/* Inline Notice */}
        {notice && (
          <div
            className={`px-6 py-2.5 text-xs flex items-center justify-between gap-4 border-b ${
              notice.kind === 'error'
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-blue-50 border-blue-200 text-blue-900'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Viewport Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              metrics={metrics}
              rules={rules}
              retryQueue={retryQueue}
              loading={loading}
              onQuickAddClient={handleQuickAddClient}
              onQuickTestRule={handleQuickTestRule}
              onImportEmlFiles={handleImportEmlFiles}
              onToggleRule={(rule) => handleUpdateRule(rule.id, { enabled: !rule.enabled })}
              onDeleteRule={handleDeleteRule}
              onRetryQueue={() => void handleRetryQueue()}
              onToggleSimulateOffline={(offline) =>
                void handleSaveSettings({ simulateNetworkOffline: offline })
              }
              onOpenHistoryDetail={(item) => {
                setSelectedHistoryItem(item);
                setActiveTab('history');
              }}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'rules' && (
            <RulesView
              rules={rules}
              networkRootPath={settings?.networkRootPath || '\\\\SERVEUR\\PARTAGE\\EMAILS\\'}
              organizeByYearMonth={settings?.organizeByYearMonth ?? true}
              onCreateRule={handleCreateRule}
              onUpdateRule={handleUpdateRule}
              onDeleteRule={handleDeleteRule}
            />
          )}

          {activeTab === 'history' && (
            <HistoryView
              history={history}
              logs={logs}
              selectedItem={selectedHistoryItem}
              onSelectItem={setSelectedHistoryItem}
              onRefresh={handleRefreshHistory}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              accounts={metrics?.outlookStatus.accounts ?? []}
              oauthConfigured={metrics?.outlookStatus.configured ?? false}
              oauthRedirectUri={
                metrics?.outlookStatus.oauthRedirectUri ??
                `${window.location.origin}/auth/microsoft/callback`
              }
              onSaveSettings={handleSaveSettings}
              onConnectOutlook={() => void handleConnectOutlook()}
              onDisconnectAccount={handleDisconnectAccount}
            />
          )}

          {activeTab === 'windows' && <WindowsDeployView />}
        </main>
      </div>

      <TestEmailModal
        open={testModalOpen}
        onClose={() => setTestModalOpen(false)}
        onSubmitted={(msg) => {
          setNotice({ kind: 'info', text: msg });
          void loadAll();
        }}
      />
    </div>
  );
}
