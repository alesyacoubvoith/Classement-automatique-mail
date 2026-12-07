import { useState } from 'react';
import { Send, X } from 'lucide-react';

interface TestEmailModalProps {
  open: boolean;
  onClose: () => void;
  onSubmitted: (resultMessage: string) => void;
}

const PRESETS = [
  {
    label: 'Amazon Business (Facture PDF)',
    senderName: 'Amazon Business',
    senderEmail: 'facturation@amazon.fr',
    subject: 'Confirmation de commande et facture #408-7821445',
    bodyText: 'Bonjour,\n\nVeuillez trouver ci-joint votre facture Amazon Business.\n\nCordialement,\nAmazon.fr',
    attachmentName: 'Facture_Amazon_408-7821445.pdf',
    extraAttachmentName: 'Bon_livraison_408.txt',
  },
  {
    label: 'Dell Technologies (Devis + .exe bloqué)',
    senderName: 'Dell France Entreprises',
    senderEmail: 'commandes@dell.com',
    subject: 'Devis matériel Latitude 5550 & Livraison',
    bodyText: 'Bonjour,\n\nVotre matériel Dell est expédié. Voici le devis récapitulatif.',
    attachmentName: 'Devis_Dell_Latitude_5550.pdf',
    extraAttachmentName: 'utilitaire_suspect.exe',
  },
  {
    label: 'DHL Express (Bordereau douane)',
    senderName: 'DHL Express France',
    senderEmail: 'notifications@dhl.fr',
    subject: 'Bordereau de suivi et dédouanement colis #992817',
    bodyText: 'Votre expédition DHL Express est en cours de livraison.',
    attachmentName: 'Bordereau_DHL_992817.pdf',
    extraAttachmentName: '',
  },
];

export function TestEmailModal({ open, onClose, onSubmitted }: TestEmailModalProps) {
  const [senderName, setSenderName] = useState(PRESETS[0].senderName);
  const [senderEmail, setSenderEmail] = useState(PRESETS[0].senderEmail);
  const [subject, setSubject] = useState(PRESETS[0].subject);
  const [bodyText, setBodyText] = useState(PRESETS[0].bodyText);
  const [attachmentName, setAttachmentName] = useState(PRESETS[0].attachmentName);
  const [extraAttachmentName, setExtraAttachmentName] = useState(PRESETS[0].extraAttachmentName);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const applyPreset = (idx: number) => {
    const p = PRESETS[idx];
    setSenderName(p.senderName);
    setSenderEmail(p.senderEmail);
    setSubject(p.subject);
    setBodyText(p.bodyText);
    setAttachmentName(p.attachmentName);
    setExtraAttachmentName(p.extraAttachmentName);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch('/api/simulate-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          senderName,
          senderEmail,
          subject,
          bodyText,
          attachmentName,
          extraAttachmentName,
        }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      onSubmitted(data.message || data.error || 'Traitement effectué.');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-lg max-w-xl w-full max-h-[90vh] overflow-y-auto">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Tester une réception d’e-mail complète
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Exécute le vrai moteur : détection, règle, création du dossier, écriture .eml + pièces jointes et journalisation.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p, i) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyPreset(i)}
                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded border border-slate-200 transition-colors cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Nom expéditeur</label>
              <input
                type="text"
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">E-mail expéditeur *</label>
              <input
                type="email"
                required
                value={senderEmail}
                onChange={(e) => setSenderEmail(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Objet *</label>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Corps du message</label>
            <textarea
              rows={3}
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Pièce jointe 1</label>
              <input
                type="text"
                value={attachmentName}
                onChange={(e) => setAttachmentName(e.target.value)}
                placeholder="ex: Facture.pdf"
                className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Pièce jointe 2 (optionnel)
              </label>
              <input
                type="text"
                value={extraAttachmentName}
                onChange={(e) => setExtraAttachmentName(e.target.value)}
                placeholder="ex: script.exe (pour tester blocage)"
                className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? 'Traitement...' : 'Exécuter le pipeline'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
