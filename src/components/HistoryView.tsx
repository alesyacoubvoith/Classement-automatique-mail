import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Paperclip,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { ProcessedEmail, SystemLog } from '../types.ts';

interface HistoryViewProps {
  history: ProcessedEmail[];
  logs: SystemLog[];
  selectedItem: ProcessedEmail | null;
  onSelectItem: (item: ProcessedEmail | null) => void;
  onRefresh: (filters?: {
    search?: string;
    company?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
  }) => Promise<void>;
}

function formatDate(iso: string): string {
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function HistoryView({
  history,
  logs,
  selectedItem,
  onSelectItem,
  onRefresh,
}: HistoryViewProps) {
  const [subTab, setSubTab] = useState<'emails' | 'logs'>('emails');
  const [search, setSearch] = useState('');
  const [company, setCompany] = useState('all');
  const [status, setStatus] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [emlPreview, setEmlPreview] = useState<{ filename: string; content: string } | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const companies = Array.from(
    new Set(
      history
        .map((h) => h.ruleName || h.companyDetected)
        .filter(Boolean)
    )
  ).sort();

  useEffect(() => {
    const timer = setTimeout(() => {
      void onRefresh({ search, company, status, dateFrom, dateTo });
    }, 200);
    return () => clearTimeout(timer);
  }, [search, company, status, dateFrom, dateTo]);

  const handlePreviewFile = async (relativePath: string) => {
    setPreviewError(null);
    setEmlPreview(null);
    const res = await fetch(`/api/files/preview?path=${encodeURIComponent(relativePath)}`);
    if (!res.ok) {
      const err = (await res.json()) as { error?: string };
      setPreviewError(err.error || 'Impossible d’afficher l’aperçu.');
      return;
    }
    const data = (await res.json()) as { filename: string; content: string };
    setEmlPreview(data);
  };

  return (
    <div className="space-y-5">
      {/* Segmented View Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('emails')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'emails'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Historique des traitements ({history.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('logs')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'logs'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Journal système ({logs.length})
          </button>
        </div>
      </div>

      {subTab === 'emails' ? (
        <>
          {/* Filters */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-5 gap-3">
            <div className="md:col-span-2 relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Rechercher par expéditeur, objet, entreprise..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>

            <select
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="all">Toutes les entreprises / règles</option>
              {companies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value="all">Tous les statuts</option>
              <option value="success">Archivé</option>
              <option value="pending_retry">En attente de reprise</option>
              <option value="no_rule">Aucune règle</option>
              <option value="error">Erreur</option>
            </select>

            <div className="flex items-center gap-2">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="Date de début"
                className="w-full px-2 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="Date de fin"
                className="w-full px-2 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          {/* History Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {history.length === 0 ? (
              <div className="p-10 text-center">
                <FileText className="w-8 h-8 text-slate-300 mx-auto" />
                <h3 className="mt-3 text-sm font-medium text-slate-900">
                  Aucun enregistrement trouvé
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Modifiez vos filtres ou déclenchez une synchronisation / un test d’e-mail entrant.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">Date réception</th>
                      <th className="py-2.5 px-4 font-medium">Expéditeur</th>
                      <th className="py-2.5 px-4 font-medium">Objet</th>
                      <th className="py-2.5 px-4 font-medium">Règle</th>
                      <th className="py-2.5 px-4 font-medium">Dossier de destination</th>
                      <th className="py-2.5 px-4 font-medium">Fichiers enregistrés</th>
                      <th className="py-2.5 px-4 font-medium">Statut</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {history.map((item) => (
                      <tr
                        key={item.id}
                        onClick={() => {
                          setEmlPreview(null);
                          setPreviewError(null);
                          onSelectItem(item);
                        }}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatDate(item.receivedAt)}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900 truncate max-w-[180px]">
                            {item.senderName || item.companyDetected}
                          </div>
                          <div className="text-slate-500 truncate max-w-[180px]">
                            {item.senderEmail}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-800 max-w-[220px] truncate">
                          {item.subject}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-800 whitespace-nowrap">
                          {item.ruleName || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 max-w-[230px] truncate">
                          {item.destinationDisplayPath}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                          {item.emlFilename ? (
                            <span className="font-mono text-[11px]">
                              .eml + {item.attachmentCount} PJ
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          {item.status === 'success' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Archivé
                            </span>
                          )}
                          {item.status === 'pending_retry' && (
                            <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                              <RotateCcw className="w-3.5 h-3.5" />
                              En attente
                            </span>
                          )}
                          {item.status === 'no_rule' && (
                            <span className="text-slate-600">Aucune règle</span>
                          )}
                          {item.status === 'error' && (
                            <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Erreur
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        /* System Logs Table */
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Horodatage</th>
                  <th className="py-2.5 px-4 font-medium">Niveau</th>
                  <th className="py-2.5 px-4 font-medium">Module</th>
                  <th className="py-2.5 px-4 font-medium">Événement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="py-2 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDate(log.createdAt)}
                    </td>
                    <td className="py-2 px-4 whitespace-nowrap font-medium">
                      <span
                        className={
                          log.level === 'error'
                            ? 'text-red-700'
                            : log.level === 'warn'
                              ? 'text-amber-700'
                              : 'text-slate-700'
                        }
                      >
                        {log.level === 'error'
                          ? 'Erreur'
                          : log.level === 'warn'
                            ? 'Avertissement'
                            : 'Info'}
                      </span>
                    </td>
                    <td className="py-2 px-4 font-mono text-slate-600 whitespace-nowrap">
                      {log.source}
                    </td>
                    <td className="py-2 px-4 text-slate-800">
                      <div>{log.message}</div>
                      {log.details && (
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                          {log.details}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detail Inspection Modal */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-3xl w-full max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 truncate">
                  {selectedItem.subject}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  De : {selectedItem.senderName ? `${selectedItem.senderName} <${selectedItem.senderEmail}>` : selectedItem.senderEmail}
                  {' · '}
                  Reçu le {formatDate(selectedItem.receivedAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSelectItem(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-4 border-b border-slate-100">
                <div>
                  <div className="text-slate-500">Entreprise / Règle appliquée</div>
                  <div className="mt-1 font-medium text-slate-900">
                    {selectedItem.companyDetected} · {selectedItem.ruleName || 'Aucune'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Destinataire</div>
                  <div className="mt-1 font-mono text-slate-800">
                    {selectedItem.recipientEmail || '—'}
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <div className="text-slate-500">Chemin de destination réseau</div>
                  <div className="mt-1 font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded px-3 py-2 break-all">
                    {selectedItem.destinationDisplayPath}
                  </div>
                </div>
              </div>

              {selectedItem.errorMessage && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-amber-900">
                  {selectedItem.errorMessage}
                </div>
              )}

              <div>
                <h4 className="font-semibold text-slate-900 mb-2">
                  Fichiers générés sur le serveur ({selectedItem.files.length})
                </h4>
                {selectedItem.files.length === 0 ? (
                  <p className="text-slate-500">Aucun fichier enregistré pour cette entrée.</p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                    {selectedItem.files.map((f, idx) => (
                      <div
                        key={idx}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {f.blocked ? (
                            <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                          ) : f.kind === 'eml' ? (
                            <FileText className="w-4 h-4 text-blue-700 shrink-0" />
                          ) : (
                            <Paperclip className="w-4 h-4 text-slate-500 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="font-mono text-slate-900 truncate">{f.filename}</div>
                            <div className="text-[11px] text-slate-500">
                              {f.kind === 'eml' ? 'E-mail complet RFC 2822' : 'Pièce jointe'}
                              {' · '}
                              {formatBytes(f.sizeBytes)}
                              {f.blocked && f.blockReason ? ` · BLOQUÉ : ${f.blockReason}` : ''}
                            </div>
                          </div>
                        </div>

                        {!f.blocked && f.relativePath && (
                          <div className="flex items-center gap-2 shrink-0">
                            {(f.kind === 'eml' || f.filename.endsWith('.txt') || f.filename.endsWith('.xml') || f.filename.endsWith('.csv')) && (
                              <button
                                type="button"
                                onClick={() => void handlePreviewFile(f.relativePath)}
                                className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                Aperçu
                              </button>
                            )}
                            <a
                              href={`/api/files/download?path=${encodeURIComponent(f.relativePath)}`}
                              className="px-2.5 py-1 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800 inline-flex items-center gap-1"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Télécharger
                            </a>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {previewError && (
                <div className="text-red-700">{previewError}</div>
              )}

              {emlPreview && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-semibold text-slate-900">
                      Aperçu brut : {emlPreview.filename}
                    </span>
                    <button
                      type="button"
                      onClick={() => setEmlPreview(null)}
                      className="text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      Fermer l’aperçu
                    </button>
                  </div>
                  <pre className="p-3 bg-slate-900 text-slate-100 rounded-md text-[11px] font-mono overflow-x-auto max-h-64">
                    {emlPreview.content}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
