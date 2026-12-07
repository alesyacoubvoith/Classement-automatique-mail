import { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FolderOpen,
  Laptop,
  Play,
  Plus,
  RotateCcw,
  Server,
  Trash2,
  Upload,
  WifiOff,
} from 'lucide-react';
import type { DashboardMetrics, ProcessedEmail, RetryQueueItem, Rule } from '../types.ts';

interface DashboardViewProps {
  metrics: DashboardMetrics | null;
  rules: Rule[];
  retryQueue: RetryQueueItem[];
  loading: boolean;
  onQuickAddClient: (clientEmail: string, folderPath: string) => Promise<void>;
  onQuickTestRule: (rule: Rule) => Promise<void>;
  onImportEmlFiles: (files: FileList | File[]) => Promise<void>;
  onToggleRule: (rule: Rule) => Promise<void>;
  onDeleteRule: (id: number) => Promise<void>;
  onRetryQueue: () => void;
  onToggleSimulateOffline: (offline: boolean) => void;
  onOpenHistoryDetail: (item: ProcessedEmail) => void;
  onNavigate: (tab: 'dashboard' | 'rules' | 'history' | 'settings' | 'windows') => void;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return 'Jamais';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function suggestFolderFromClient(input: string, rootPath: string): string {
  const cleanRoot = rootPath.trim().replace(/\//g, '\\').replace(/\\+$/, '');
  const cleaned = input.trim().toLowerCase();
  if (!cleaned) return '';

  let slug = '';
  if (cleaned.includes('@')) {
    const domainPart = cleaned.split('@')[1] || '';
    const base = domainPart.split('.')[0] || cleaned.split('@')[0];
    slug = base;
  } else {
    slug = cleaned.split('.')[0];
  }
  const safeSlug = slug.replace(/[^a-z0-9_-]/gi, '_').toUpperCase();
  return safeSlug ? `${cleanRoot}\\${safeSlug}\\` : '';
}

function formatRuleMatcher(rule: Rule): string {
  if (rule.senderEmail) return rule.senderEmail;
  if (rule.senderDomain) {
    return rule.senderDomain
      .split(',')
      .map((d) => `@${d.trim().replace(/^@+/, '')}`)
      .join(', ');
  }
  return rule.companyName || rule.name;
}

function StatusLabel({ status }: { status: ProcessedEmail['status'] }) {
  if (status === 'success') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        Trié
      </span>
    );
  }
  if (status === 'pending_retry') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
        En attente
      </span>
    );
  }
  if (status === 'no_rule') {
    return <span className="text-xs font-medium text-slate-500">Non classé</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
      Erreur
    </span>
  );
}

export function DashboardView({
  metrics,
  rules,
  retryQueue,
  loading,
  onQuickAddClient,
  onQuickTestRule,
  onImportEmlFiles,
  onToggleRule,
  onDeleteRule,
  onRetryQueue,
  onToggleSimulateOffline,
  onOpenHistoryDetail,
  onNavigate,
}: DashboardViewProps) {
  const [clientEmail, setClientEmail] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [folderEditedManually, setFolderEditedManually] = useState(false);
  const [adding, setAdding] = useState(false);
  const [testingRuleId, setTestingRuleId] = useState<number | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (loading && !metrics) {
    return (
      <div className="space-y-6">
        <div className="h-56 bg-white border border-slate-200 rounded-lg animate-pulse" />
        <div className="h-28 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (!metrics) return null;

  const rootPath = metrics.networkStatus.rootPath || '\\\\SERVEUR\\PARTAGE\\EMAILS\\';

  const handleClientInputChange = (val: string) => {
    setClientEmail(val);
    if (!folderEditedManually) {
      setFolderPath(suggestFolderFromClient(val, rootPath));
    }
  };

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientEmail.trim() || !folderPath.trim()) return;
    setAdding(true);
    try {
      await onQuickAddClient(clientEmail.trim(), folderPath.trim());
      setClientEmail('');
      setFolderPath('');
      setFolderEditedManually(false);
    } finally {
      setAdding(false);
    }
  };

  const handleTestRow = async (rule: Rule) => {
    setTestingRuleId(rule.id);
    try {
      await onQuickTestRule(rule);
    } finally {
      setTestingRuleId(null);
    }
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setImporting(true);
    try {
      await onImportEmlFiles(files);
    } finally {
      setImporting(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  return (
    <div className="space-y-6">
      {/* PRIMARY WORKFLOW: Direct Client Email -> Network Folder */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-base font-semibold text-slate-900">
                Tri direct par e-mail client
              </h1>
              <p className="mt-1 text-xs text-slate-600">
                Indiquez l’e-mail (ou le domaine) d’un client et le dossier réseau cible : tous ses e-mails et pièces jointes y sont enregistrés automatiquement.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('rules')}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              Options avancées
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <form
            onSubmit={(e) => void handleQuickSubmit(e)}
            className="mt-4 grid grid-cols-1 lg:grid-cols-12 gap-3 items-end"
          >
            <div className="lg:col-span-5">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                1. E-mail du client (ou @domaine)
              </label>
              <input
                type="text"
                required
                placeholder="ex : jean.dupont@client.fr ou @amazon.fr"
                value={clientEmail}
                onChange={(e) => handleClientInputChange(e.target.value)}
                className="w-full px-3 py-2.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div className="hidden lg:flex lg:col-span-1 justify-center pb-2.5 text-slate-400">
              <ArrowRight className="w-4 h-4" />
            </div>

            <div className="lg:col-span-4">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                2. Dossier réseau de destination
              </label>
              <input
                type="text"
                required
                placeholder={`${rootPath.replace(/\\+$/, '')}\\CLIENT\\`}
                value={folderPath}
                onChange={(e) => {
                  setFolderEditedManually(true);
                  setFolderPath(e.target.value);
                }}
                className="w-full px-3 py-2.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <div className="lg:col-span-2">
              <button
                type="submit"
                disabled={adding}
                className="w-full px-4 py-2.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                {adding ? 'Ajout...' : 'Ajouter ce tri'}
              </button>
            </div>
          </form>
        </div>

        {/* Active Client -> Folder Mappings List */}
        <div className="border-t border-slate-200">
          <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-500">
            <span className="font-medium text-slate-700">
              Clients configurés ({rules.length})
            </span>
            <span>Cliquez sur « Tester » pour vérifier immédiatement l’archivage .eml</span>
          </div>

          {rules.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              Aucun client enregistré. Saisissez un e-mail client ci-dessus pour démarrer.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {rules.map((rule) => (
                <div
                  key={rule.id}
                  className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 transition-colors text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                    <span className="font-semibold text-slate-900">
                      {formatRuleMatcher(rule)}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="font-mono text-[11px] text-slate-700 truncate">
                      {rule.destinationPath}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleTestRow(rule)}
                      disabled={testingRuleId === rule.id}
                      className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      title="Simuler la réception d’un e-mail de ce client"
                    >
                      <Play className="w-3 h-3" />
                      {testingRuleId === rule.id ? 'Test...' : 'Tester'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void onToggleRule(rule)}
                      className={`px-2.5 py-1 text-xs font-medium rounded border cursor-pointer ${
                        rule.enabled
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                          : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                      }`}
                    >
                      {rule.enabled ? 'Actif' : 'Pause'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void onDeleteRule(rule.id)}
                      title="Supprimer ce tri"
                      className="p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ZERO-IT-ADMIN MODES: Drag & Drop .eml OR Local PC Outlook Agent */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Mode A: Drag & Drop .eml directly from Outlook */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void handleFilesSelected(e.dataTransfer.files);
          }}
          className={`bg-white border rounded-lg p-5 transition-colors flex flex-col justify-between gap-4 ${
            dragActive ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200'
          }`}
        >
          <div className="flex items-start gap-3">
            <Upload className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Déposer des e-mails Outlook (.eml) ici
              </h2>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Sans aucun compte Azure ni droit IT : faites glisser vos fichiers <code className="font-mono">.eml</code> enregistrés depuis Outlook. L’outil lit l’expéditeur, trie dans le dossier client et extrait les pièces jointes.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <input
              ref={fileInputRef}
              type="file"
              accept=".eml,message/rfc822"
              multiple
              className="hidden"
              onChange={(e) => void handleFilesSelected(e.target.files)}
            />
            <span className="text-[11px] text-slate-500">
              {importing ? 'Analyse et classement en cours...' : 'Glissez-déposez un ou plusieurs .eml'}
            </span>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              className="px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              Choisir des .eml
            </button>
          </div>
        </div>

        {/* Mode B: Automatic PC Outlook Watcher (No Admin, No Azure Client ID) */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start gap-3">
            <Laptop className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Tri 100% automatique sur votre PC (Sans droits IT)
              </h2>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                Pas d’accès Azure / Client ID ? Téléchargez le petit script Windows qui lit directement votre Outlook ouvert sur le PC (zéro droit admin, zéro mot de passe) et trie en continu dans vos dossiers réseau.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <span className="text-[11px] text-slate-500">
              Inclut vos {rules.length} règle(s) client actuelle(s)
            </span>
            <a
              href="/api/windows-local-agent/download"
              className="px-3.5 py-2 text-xs font-medium text-slate-900 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Télécharger l’agent PC (.zip)
            </a>
          </div>
        </div>
      </section>

      {/* Compact Network Status + 4 Counters */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {metrics.networkStatus.reachable ? (
                <Server className="w-4 h-4 text-emerald-700 shrink-0" />
              ) : (
                <WifiOff className="w-4 h-4 text-red-700 shrink-0" />
              )}
              <span className="font-medium text-slate-900">Dossier réseau :</span>
              <span className="text-slate-600 truncate font-mono text-[11px]">
                {metrics.networkStatus.rootPath}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-blue-700 hover:text-blue-800 font-medium whitespace-nowrap cursor-pointer"
            >
              Modifier
            </button>
          </div>

          <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="text-slate-500">
              {metrics.networkStatus.reachable ? 'Prêt à archiver' : 'Mode hors ligne simulé'}
            </span>
            <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={metrics.networkStatus.simulatedOffline}
                onChange={(e) => onToggleSimulateOffline(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              Simuler coupure réseau
            </label>
          </div>
        </div>

        <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-[11px] text-slate-500">Reçus</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {metrics.totalReceived}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-[11px] text-slate-500">Triés</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-emerald-700">
              {metrics.totalProcessed}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-[11px] text-slate-500">Fichiers</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-blue-700">
              {metrics.totalDocumentsSaved}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-[11px] text-slate-500">En attente</div>
            <div
              className={`mt-1 text-2xl font-semibold font-mono tabular-nums ${
                metrics.pendingRetryCount > 0 || metrics.totalErrors > 0
                  ? 'text-amber-700'
                  : 'text-slate-900'
              }`}
            >
              {metrics.pendingRetryCount + metrics.totalErrors}
            </div>
          </div>
        </div>
      </section>

      {/* Retry Queue Banner if items are waiting */}
      {retryQueue.length > 0 && (
        <section className="bg-white border border-amber-300 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs">
            <span className="font-semibold text-amber-900">
              {retryQueue.length} e-mail(s) en file d’attente réseau
            </span>
            <span className="text-amber-800 ml-2">
              — Ils seront enregistrés dès que le dossier réseau sera de nouveau accessible.
            </span>
          </div>
          <button
            type="button"
            onClick={onRetryQueue}
            className="px-3 py-1.5 text-xs font-medium text-white bg-amber-700 rounded hover:bg-amber-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Relancer maintenant
          </button>
        </section>
      )}

      {/* Recent Sorted Emails */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Derniers e-mails triés
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="text-xs font-medium text-blue-700 hover:text-blue-800 inline-flex items-center gap-1 cursor-pointer"
          >
            Tout l’historique
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {metrics.recentEmails.length === 0 ? (
          <div className="p-8 text-center">
            <FolderOpen className="w-7 h-7 text-slate-300 mx-auto" />
            <p className="mt-2 text-xs text-slate-600">
              Aucun e-mail trié pour le moment. Déposez un fichier <code className="font-mono">.eml</code> ou cliquez sur « Tester » à côté d’un client.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Réception</th>
                  <th className="py-2.5 px-4 font-medium">Client / Expéditeur</th>
                  <th className="py-2.5 px-4 font-medium">Objet</th>
                  <th className="py-2.5 px-4 font-medium">Dossier enregistré</th>
                  <th className="py-2.5 px-4 font-medium text-right">Fichiers</th>
                  <th className="py-2.5 px-4 font-medium">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {metrics.recentEmails.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => onOpenHistoryDetail(row)}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDateTime(row.receivedAt)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900 max-w-[200px] truncate">
                      {row.senderEmail}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 max-w-[230px] truncate">
                      {row.subject}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 max-w-[260px] truncate">
                      {row.destinationDisplayPath}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700 whitespace-nowrap">
                      {row.files.filter((f) => !f.blocked).length}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <StatusLabel status={row.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
