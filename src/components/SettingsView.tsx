import { useState } from 'react';
import { Check, Copy, Mail, Save, Trash2 } from 'lucide-react';
import type { AppSettings, OutlookAccount } from '../types.ts';

interface SettingsViewProps {
  settings: AppSettings | null;
  accounts: OutlookAccount[];
  oauthConfigured: boolean;
  oauthRedirectUri: string;
  onSaveSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onConnectOutlook: () => void;
  onDisconnectAccount: (id: number) => Promise<void>;
}

export function SettingsView({
  settings,
  accounts,
  oauthConfigured,
  oauthRedirectUri,
  onSaveSettings,
  onConnectOutlook,
  onDisconnectAccount,
}: SettingsViewProps) {
  const [form, setForm] = useState<AppSettings | null>(settings);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedUri, setCopiedUri] = useState(false);

  if (!form && settings) {
    setForm(settings);
  }

  if (!form) {
    return <div className="h-48 bg-white border border-slate-200 rounded-lg animate-pulse" />;
  }

  const handleCopyUri = async () => {
    await navigator.clipboard.writeText(oauthRedirectUri);
    setCopiedUri(true);
    setTimeout(() => setCopiedUri(false), 2000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      await onSaveSettings(form);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Microsoft 365 Outlook Accounts Section */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Comptes Microsoft 365 / Outlook (OAuth 2.0)
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Connexion sécurisée via Microsoft Graph API. Aucun mot de passe n’est jamais enregistré.
            </p>
          </div>
          <button
            type="button"
            onClick={onConnectOutlook}
            className="px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Mail className="w-3.5 h-3.5" />
            Connecter un compte Outlook
          </button>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-slate-800">
              URI de redirection OAuth à déclarer dans Microsoft Entra ID :
            </span>
            <span className={oauthConfigured ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
              {oauthConfigured ? 'Client ID configuré' : 'Variables MICROSOFT_CLIENT_ID / SECRET requises'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 bg-white border border-slate-200 rounded px-2.5 py-1.5 font-mono text-[11px] text-slate-800 overflow-x-auto">
              {oauthRedirectUri}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyUri()}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              {copiedUri ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedUri ? 'Copié' : 'Copier'}
            </button>
          </div>
        </div>

        {accounts.length > 0 && (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
            {accounts.map((acc) => (
              <div key={acc.id} className="px-4 py-3 flex items-center justify-between gap-4 text-xs">
                <div>
                  <div className="font-medium text-slate-900">
                    {acc.displayName} <span className="text-slate-500">({acc.email})</span>
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    Statut :{' '}
                    <span
                      className={
                        acc.status === 'connected' ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'
                      }
                    >
                      {acc.status === 'connected' ? 'Connecté' : acc.lastError || acc.status}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onDisconnectAccount(acc.id)}
                  className="p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50 cursor-pointer"
                  title="Retirer ce compte"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Main Configuration Form */}
      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-5 space-y-6">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Serveur réseau, synchronisation et sécurité des fichiers
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Ces paramètres sont appliqués immédiatement au service d’arrière-plan.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Chemin racine du serveur réseau (UNC Windows ou chemin local)
            </label>
            <input
              type="text"
              value={form.networkRootPath}
              onChange={(e) => setForm({ ...form, networkRootPath: e.target.value })}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Fréquence de synchronisation (secondes)
            </label>
            <select
              value={form.syncIntervalSeconds}
              onChange={(e) => setForm({ ...form, syncIntervalSeconds: Number(e.target.value) })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
            >
              <option value={10}>Toutes les 10 secondes</option>
              <option value={30}>Toutes les 30 secondes (Recommandé)</option>
              <option value={60}>Toutes les minutes</option>
              <option value={300}>Toutes les 5 minutes</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Dossier par défaut si aucune règle ne correspond
            </label>
            <input
              type="text"
              value={form.unmatchedFolderName}
              onChange={(e) => setForm({ ...form, unmatchedFolderName: e.target.value })}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
        </div>

        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          <label className="flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={form.organizeByYearMonth}
              onChange={(e) => setForm({ ...form, organizeByYearMonth: e.target.checked })}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            Organiser automatiquement les sous-dossiers par année et mois (ex : <code className="font-mono">2026\12-DECEMBRE\</code>)
          </label>

          <label className="flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={form.fallbackUnmatchedToFolder}
              onChange={(e) => setForm({ ...form, fallbackUnmatchedToFolder: e.target.checked })}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            Archiver les e-mails sans règle correspondante dans le dossier par défaut ci-dessus
          </label>

          <label className="flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={form.autoBackgroundSync}
              onChange={(e) => setForm({ ...form, autoBackgroundSync: e.target.checked })}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            Activer la surveillance automatique en arrière-plan
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Formats de pièces jointes autorisés (vide = tout sauf bloqués)
            </label>
            <input
              type="text"
              value={form.allowedExtensions}
              onChange={(e) => setForm({ ...form, allowedExtensions: e.target.value })}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Extensions dangereuses bloquées (sécurité IT)
            </label>
            <input
              type="text"
              value={form.blockedExtensions}
              onChange={(e) => setForm({ ...form, blockedExtensions: e.target.value })}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          <div>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 mb-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.backupEnabled}
                onChange={(e) => setForm({ ...form, backupEnabled: e.target.checked })}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              Copie de sauvegarde secondaire (.eml)
            </label>
            <input
              type="text"
              disabled={!form.backupEnabled}
              value={form.backupPath}
              onChange={(e) => setForm({ ...form, backupPath: e.target.value })}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Adresse e-mail d’alerte en cas d’erreur critique
            </label>
            <input
              type="email"
              value={form.errorNotificationEmail}
              onChange={(e) => setForm({ ...form, errorNotificationEmail: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
        </div>

        <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-4">
          <div className="text-xs text-emerald-700 font-medium">
            {savedNotice ? 'Paramètres enregistrés et appliqués au worker.' : ''}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Enregistrement...' : 'Enregistrer les paramètres'}
          </button>
        </div>
      </form>
    </div>
  );
}
