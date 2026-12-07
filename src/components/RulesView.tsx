import { useState } from 'react';
import {
  CheckCircle2,
  FlaskConical,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { Rule } from '../types.ts';

interface RulesViewProps {
  rules: Rule[];
  networkRootPath: string;
  organizeByYearMonth: boolean;
  onCreateRule: (rule: Omit<Rule, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onUpdateRule: (id: number, patch: Partial<Rule>) => Promise<void>;
  onDeleteRule: (id: number) => Promise<void>;
}

const EMPTY_FORM = {
  name: '',
  companyName: '',
  senderEmail: '',
  senderDomain: '',
  subjectKeywords: '',
  bodyKeywords: '',
  destinationPath: '\\\\SERVEUR\\PARTAGE\\EMAILS\\NOUVEAU\\',
  enabled: true,
  priority: 10,
};

export function RulesView({
  rules,
  networkRootPath,
  organizeByYearMonth,
  onCreateRule,
  onUpdateRule,
  onDeleteRule,
}: RulesViewProps) {
  const [editingRule, setEditingRule] = useState<Rule | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Rule tester state
  const [testSender, setTestSender] = useState('facturation@amazon.fr');
  const [testSubject, setTestSubject] = useState('Votre facture commande #408-9912');
  const [testBody, setTestBody] = useState('Merci pour votre commande sur Amazon Business.');
  const [testResult, setTestResult] = useState<{ tested: boolean; matched: Rule | null }>({
    tested: false,
    matched: null,
  });

  const openCreate = () => {
    const cleanRoot = networkRootPath.replace(/\\+$/, '');
    setEditingRule(null);
    setForm({
      ...EMPTY_FORM,
      destinationPath: `${cleanRoot}\\FOURNISSEUR\\`,
      priority: rules.length + 1,
    });
    setIsCreating(true);
  };

  const openEdit = (rule: Rule) => {
    setIsCreating(false);
    setEditingRule(rule);
    setForm({
      name: rule.name,
      companyName: rule.companyName,
      senderEmail: rule.senderEmail,
      senderDomain: rule.senderDomain,
      subjectKeywords: rule.subjectKeywords,
      bodyKeywords: rule.bodyKeywords,
      destinationPath: rule.destinationPath,
      enabled: rule.enabled,
      priority: rule.priority,
    });
  };

  const closeModal = () => {
    setIsCreating(false);
    setEditingRule(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.destinationPath.trim()) return;
    setSaving(true);
    try {
      if (editingRule) {
        await onUpdateRule(editingRule.id, form);
      } else {
        await onCreateRule(form);
      }
      closeModal();
    } finally {
      setSaving(false);
    }
  };

  const handleRunRuleTest = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/rules/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderEmail: testSender,
        subject: testSubject,
        bodyText: testBody,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { matched: Rule | null };
      setTestResult({ tested: true, matched: data.matched });
    }
  };

  const previewTarget = (() => {
    const base = form.destinationPath.trim().replace(/\\+$/, '');
    if (!base) return '';
    return organizeByYearMonth ? `${base}\\2026\\12-DECEMBRE\\` : `${base}\\`;
  })();

  return (
    <div className="space-y-6">
      {/* Header action strip */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Règles de classement automatique ({rules.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Les règles actives sont évaluées par ordre de priorité dès la réception d’un nouvel e-mail.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Nouvelle règle
        </button>
      </div>

      {/* Rules Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {rules.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="text-sm font-medium text-slate-900">Aucune règle configurée</h3>
            <p className="mt-1 text-xs text-slate-500">
              Créez votre première règle pour classer automatiquement vos fournisseurs sur le serveur réseau.
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-4 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 cursor-pointer"
            >
              Créer une règle
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-medium w-16">Priorité</th>
                  <th className="py-3 px-4 font-medium">Règle &amp; Entreprise</th>
                  <th className="py-3 px-4 font-medium">Conditions détectées</th>
                  <th className="py-3 px-4 font-medium">Dossier réseau cible</th>
                  <th className="py-3 px-4 font-medium">État</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rules.map((rule) => (
                  <tr key={rule.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600">
                      #{rule.priority}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{rule.name}</div>
                      {rule.companyName && (
                        <div className="text-slate-500 mt-0.5">{rule.companyName}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-700 space-y-1 max-w-xs">
                      {rule.senderEmail && (
                        <div className="truncate">
                          <span className="text-slate-400">E-mail :</span> {rule.senderEmail}
                        </div>
                      )}
                      {rule.senderDomain && (
                        <div className="truncate">
                          <span className="text-slate-400">Domaine :</span> {rule.senderDomain}
                        </div>
                      )}
                      {rule.subjectKeywords && (
                        <div className="truncate">
                          <span className="text-slate-400">Objet :</span> {rule.subjectKeywords}
                        </div>
                      )}
                      {rule.bodyKeywords && (
                        <div className="truncate">
                          <span className="text-slate-400">Contenu :</span> {rule.bodyKeywords}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-700 max-w-xs truncate">
                      {rule.destinationPath}
                    </td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => void onUpdateRule(rule.id, { enabled: !rule.enabled })}
                        className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                          rule.enabled
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                        }`}
                      >
                        {rule.enabled ? 'Active' : 'Désactivée'}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(rule)}
                          title="Modifier la règle"
                          className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteId === rule.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              void onDeleteRule(rule.id);
                              setConfirmDeleteId(null);
                            }}
                            className="px-2 py-1 text-[11px] font-medium text-white bg-red-600 rounded hover:bg-red-700 cursor-pointer"
                          >
                            Confirmer
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(rule.id)}
                            title="Supprimer la règle"
                            className="p-1.5 text-slate-500 hover:text-red-700 rounded hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Live Rule Match Tester */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex items-center gap-2">
          <FlaskConical className="w-4 h-4 text-blue-700" />
          <h3 className="text-sm font-semibold text-slate-900">
            Testeur de correspondance des règles
          </h3>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Vérifiez à blanc quelle règle se déclencherait pour un e-mail donné avant sa mise en production.
        </p>

        <form onSubmit={handleRunRuleTest} className="mt-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Adresse expéditeur
            </label>
            <input
              type="text"
              value={testSender}
              onChange={(e) => setTestSender(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Objet du message
            </label>
            <input
              type="text"
              value={testSubject}
              onChange={(e) => setTestSubject(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Extrait du contenu
            </label>
            <input
              type="text"
              value={testBody}
              onChange={(e) => setTestBody(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium text-slate-900 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            Tester la règle
          </button>
        </form>

        {testResult.tested && (
          <div className="mt-3 pt-3 border-t border-slate-100 text-xs">
            {testResult.matched ? (
              <div className="flex items-center gap-2 text-emerald-700">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Règle déclenchée : <strong>{testResult.matched.name}</strong> — Destination :{' '}
                  <code className="font-mono">{testResult.matched.destinationPath}</code>
                </span>
              </div>
            ) : (
              <div className="text-slate-600">
                Aucune règle active ne correspond à ces critères (l’e-mail ira dans le dossier par défaut si activé).
              </div>
            )}
          </div>
        )}
      </section>

      {/* Create / Edit Modal */}
      {(isCreating || editingRule) && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {editingRule ? `Modifier la règle : ${editingRule.name}` : 'Créer une règle d’automatisation'}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nom de la règle *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: AMAZON"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nom de l’entreprise
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: Amazon Business"
                    value={form.companyName}
                    onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Priorité (1 = plus haute)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={form.priority}
                    onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Adresse e-mail expéditeur (optionnel)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: facturation@fournisseur.fr"
                    value={form.senderEmail}
                    onChange={(e) => setForm({ ...form, senderEmail: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Domaine(s) expéditeur (séparés par virgule)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: amazon.fr, amazon.com"
                    value={form.senderDomain}
                    onChange={(e) => setForm({ ...form, senderDomain: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Mots-clés dans l’objet (virgule = OU)
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: facture, commande, livraison"
                    value={form.subjectKeywords}
                    onChange={(e) => setForm({ ...form, subjectKeywords: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Mots-clés dans le contenu du mail
                  </label>
                  <input
                    type="text"
                    placeholder="Ex: bon de commande, IBAN"
                    value={form.bodyKeywords}
                    onChange={(e) => setForm({ ...form, bodyKeywords: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Chemin du dossier réseau de destination *
                </label>
                <input
                  type="text"
                  required
                  placeholder="\\SERVEUR\PARTAGE\EMAILS\AMAZON\"
                  value={form.destinationPath}
                  onChange={(e) => setForm({ ...form, destinationPath: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
                />
                {previewTarget && (
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Chemin final généré : <code className="font-mono text-slate-700">{previewTarget}</code>
                  </p>
                )}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                />
                Activer immédiatement cette règle
              </label>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Enregistrement...' : editingRule ? 'Mettre à jour' : 'Créer la règle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
