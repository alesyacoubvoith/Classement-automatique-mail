import { Download, FileCode2, Lock, ServerCog, ShieldCheck } from 'lucide-react';

export function WindowsDeployView() {
  return (
    <div className="space-y-6 max-w-5xl">
      {/* Zero-IT-Admin Option Banner */}
      <section className="bg-white border border-emerald-300 rounded-lg p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-1.5 max-w-2xl">
          <h2 className="text-base font-semibold text-slate-900">
            Option 1 : Agent PC sans droits IT ni Azure Client ID (Recommandé si la DSI bloque)
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Lit directement votre Outlook Classic ouvert sur Windows (via COM local), sans aucun mot de passe, sans droits administrateur et sans inscription Azure Entra ID. Décompressez le ZIP et double-cliquez sur <code className="font-mono">Lancer-Sans-Admin.bat</code>.
          </p>
        </div>
        <a
          href="/api/windows-local-agent/download"
          className="px-4 py-2.5 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 self-start md:self-center"
        >
          <Download className="w-4 h-4" />
          Télécharger l’agent sans droits IT (.zip)
        </a>
      </section>

      {/* Download Hero Banner (Enterprise Service) */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-1.5 max-w-2xl">
          <h2 className="text-base font-semibold text-slate-900">
            Option 2 : Service Windows serveur (avec Azure Entra ID / Graph API)
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Pour un déploiement centralisé sur serveur Windows 24h/24 avec approbation DSI : inclut le service Node.js, la configuration WinSW, les scripts PowerShell, le script Inno Setup (.exe) et vos règles exportées.
          </p>
        </div>
        <a
          href="/api/windows-package/download"
          className="px-4 py-2.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 self-start md:self-center"
        >
          <Download className="w-4 h-4" />
          Télécharger le service serveur (.zip)
        </a>
      </section>

      {/* Constraints & IT Prerequisites (Section 11 Requirement) */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-amber-700" />
          <h3 className="text-sm font-semibold text-slate-900">
            Contraintes et prérequis IT à valider avant déploiement
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="border border-slate-200 rounded-md p-4 space-y-2">
            <div className="font-semibold text-slate-900">1. Droits Microsoft 365 (Entra ID)</div>
            <p className="text-slate-600 leading-relaxed">
              L’application doit être enregistrée dans Microsoft Entra ID avec les permissions Graph API <code className="font-mono text-slate-800">Mail.Read</code>, <code className="font-mono text-slate-800">User.Read</code> et <code className="font-mono text-slate-800">offline_access</code>. Si votre DSI restreint le consentement utilisateur, une approbation administrateur (Admin Consent) est requise.
            </p>
          </div>

          <div className="border border-slate-200 rounded-md p-4 space-y-2">
            <div className="font-semibold text-slate-900">2. Accès au partage SMB (\\SERVEUR\PARTAGE)</div>
            <p className="text-slate-600 leading-relaxed">
              Un service Windows tournant sous <code className="font-mono text-slate-800">LocalSystem</code> n’a pas accès aux partages réseau authentifiés ni aux lecteurs mappés (<code className="font-mono text-slate-800">Z:\</code>). Configurez le service avec un compte Active Directory dédié (ex : <code className="font-mono text-slate-800">DOMAINE\svc-mailflow</code>) disposant des droits NTFS Écriture/Création sur le chemin UNC.
            </p>
          </div>

          <div className="border border-slate-200 rounded-md p-4 space-y-2">
            <div className="font-semibold text-slate-900">3. Pare-feu, Proxy &amp; EDR</div>
            <p className="text-slate-600 leading-relaxed">
              Autoriser les flux HTTPS sortants (port 443) vers <code className="font-mono text-slate-800">login.microsoftonline.com</code> et <code className="font-mono text-slate-800">graph.microsoft.com</code>. Mettre le dossier <code className="font-mono text-slate-800">C:\Program Files\MailFlowPro\</code> en exception contrôlée si l’EDR bloque l’écriture rapide de fichiers .eml.
            </p>
          </div>
        </div>
      </section>

      {/* Technical Architecture & Justification */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex items-center gap-2">
          <ServerCog className="w-4 h-4 text-blue-700" />
          <h3 className="text-sm font-semibold text-slate-900">
            Architecture technique retenue et justification
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 font-medium">Composant</th>
                <th className="py-2.5 px-4 font-medium">Choix technique</th>
                <th className="py-2.5 px-4 font-medium">Justification entreprise</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-900">Messagerie &amp; Auth</td>
                <td className="py-2.5 px-4 font-mono">Microsoft Graph API + OAuth 2.0</td>
                <td className="py-2.5 px-4">Standard Microsoft 365 officiel, zéro mot de passe en clair, téléchargement natif RFC 2822 (<code className="font-mono">/$value</code>).</td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-900">Persistance &amp; Reprise</td>
                <td className="py-2.5 px-4 font-mono">SQLite (mode WAL)</td>
                <td className="py-2.5 px-4">Zéro serveur de BDD à administrer, transactions ACID, déduplication et file d’attente persistante hors ligne.</td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-900">Service Windows</td>
                <td className="py-2.5 px-4 font-mono">Node.js LTS + WinSW / sc.exe</td>
                <td className="py-2.5 px-4">Moteur unique partagé avec l’interface web, démarrage différé automatique et redémarrage sur échec.</td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 font-medium text-slate-900">Stockage réseau</td>
                <td className="py-2.5 px-4 font-mono">UNC SMB + RFC 2822 (.eml)</td>
                <td className="py-2.5 px-4">Format .eml universel ouvrable directement dans Outlook sans dépendance propriétaire, nommage anti-écrasement.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Installation & Maintenance Steps */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-semibold text-slate-900">Procédure d’installation Windows</h3>
          </div>
          <ol className="list-decimal list-inside space-y-2 text-xs text-slate-700 leading-relaxed">
            <li>Télécharger et extraire <code className="font-mono">MailFlowPro-Windows-Service-Package.zip</code> dans <code className="font-mono">C:\Program Files\MailFlowPro\</code>.</li>
            <li>Compléter <code className="font-mono">config.json</code> avec vos identifiants Entra ID (vos règles sont déjà exportées dedans).</li>
            <li>Ouvrir PowerShell en Administrateur et lancer : <code className="font-mono">.\install-service.ps1 -ServiceAccount "DOMAINE\svc-mailflow"</code>.</li>
            <li>Optionnel : compiler <code className="font-mono">installer.iss</code> avec Inno Setup 6 pour distribuer un fichier <code className="font-mono">MailFlowPro-Setup.exe</code> signé.</li>
          </ol>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-semibold text-slate-900">Architecture prête pour les évolutions futures</h3>
          </div>
          <ul className="list-disc list-inside space-y-2 text-xs text-slate-700 leading-relaxed">
            <li>Surveillance multi-boîtes mail (table <code className="font-mono">accounts</code> déjà multi-comptes).</li>
            <li>Extraction IA des factures (numéro de facture, montant, fournisseur, numéro de commande) connectable en module pré-règle.</li>
            <li>Règles composites multi-conditions (ET/OU avancés, expressions régulières, sous-dossiers dynamiques par numéro de commande).</li>
          </ul>
        </div>
      </section>
    </div>
  );
}
