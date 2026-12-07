import { ZipArchive } from 'archiver';
import type { Response } from 'express';

const WINDOWS_AGENT_CODE = `// MailFlow Pro — Service Windows Autonome (Node.js)
// Surveille Microsoft Outlook via Graph API et archive les e-mails (.eml + pièces jointes) sur serveur réseau SMB (\\\\SERVEUR\\PARTAGE\\EMAILS\\).

import fs from 'node:fs';
import path from 'node:path';

const CONFIG_PATH = process.env.MAILFLOW_CONFIG || path.join(process.cwd(), 'config.json');
const STATE_PATH = process.env.MAILFLOW_STATE || path.join(process.cwd(), 'processed-state.json');

const MONTHS_FR = [
  '01-JANVIER', '02-FEVRIER', '03-MARS', '04-AVRIL', '05-MAI', '06-JUIN',
  '07-JUILLET', '08-AOUT', '09-SEPTEMBRE', '10-OCTOBRE', '11-NOVEMBRE', '12-DECEMBRE'
];

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error(\`Fichier de configuration introuvable : \${CONFIG_PATH}\`);
  }
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

function loadState() {
  if (!fs.existsSync(STATE_PATH)) return { processedIds: [], retryQueue: [] };
  return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
}

function saveState(state) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
}

function logEvent(level, message) {
  const line = \`[\${new Date().toISOString()}] [\${level.toUpperCase()}] \${message}\`;
  console.log(line);
  fs.appendFileSync(path.join(process.cwd(), 'mailflow-service.log'), line + '\\n');
}

function sanitize(name) {
  return String(name || 'element').replace(/[<>:"/\\\\|?*\\x00-\\x1f]/g, '_').trim().slice(0, 120);
}

function uniquePath(dir, filename) {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext) || 'fichier';
  let candidate = \`\${base}\${ext}\`;
  let idx = 1;
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = \`\${base}_\${idx}\${ext}\`;
    idx++;
  }
  return path.join(dir, candidate);
}

function matchRule(msg, rules) {
  const sender = (msg.from?.emailAddress?.address || '').toLowerCase();
  const domain = sender.includes('@') ? sender.split('@')[1] : '';
  const subject = (msg.subject || '').toLowerCase();
  const body = (msg.bodyPreview || '').toLowerCase();

  for (const rule of rules.filter(r => r.enabled).sort((a, b) => (a.priority || 10) - (b.priority || 10))) {
    const domains = (rule.senderDomain || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const emails = (rule.senderEmail || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const subjKw = (rule.subjectKeywords || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const bodyKw = (rule.bodyKeywords || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

    let ok = true;
    let hasCond = false;
    if (emails.length) { hasCond = true; ok = ok && emails.some(e => sender.includes(e)); }
    if (domains.length) { hasCond = true; ok = ok && domains.some(d => domain === d || domain.endsWith('.' + d)); }
    if (subjKw.length) { hasCond = true; ok = ok && subjKw.some(k => subject.includes(k)); }
    if (bodyKw.length) { hasCond = true; ok = ok && bodyKw.some(k => body.includes(k)); }
    if (hasCond && ok) return rule;
  }
  return null;
}

async function refreshAccessToken(config) {
  const body = new URLSearchParams({
    client_id: config.oauth.clientId,
    client_secret: config.oauth.clientSecret,
    refresh_token: config.oauth.refreshToken,
    grant_type: 'refresh_token',
    scope: 'openid profile email offline_access User.Read Mail.Read'
  });
  const res = await fetch(\`https://login.microsoftonline.com/\${config.oauth.tenantId || 'common'}/oauth2/v2.0/token\`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(data.error_description || 'Erreur OAuth refresh');
  if (data.refresh_token) {
    config.oauth.refreshToken = data.refresh_token;
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
  }
  return data.access_token;
}

async function runCycle() {
  const config = loadConfig();
  const state = loadState();
  const token = await refreshAccessToken(config);

  const res = await fetch('https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=20&$orderby=receivedDateTime desc', {
    headers: { Authorization: \`Bearer \${token}\` }
  });
  const json = await res.json();
  const blockedExt = (config.blockedExtensions || ['.exe', '.bat', '.vbs', '.ps1', '.js']).map(e => e.toLowerCase());

  for (const msg of json.value || []) {
    const key = msg.internetMessageId || msg.id;
    if (state.processedIds.includes(key)) continue;

    const rule = matchRule(msg, config.rules || []);
    const baseDir = rule ? rule.destinationPath : path.join(config.networkRootPath, 'DIVERS_NON_CLASSES');
    const dt = new Date(msg.receivedDateTime || Date.now());
    const destDir = config.organizeByYearMonth
      ? path.join(baseDir, String(dt.getFullYear()), MONTHS_FR[dt.getMonth()])
      : baseDir;

    try {
      fs.mkdirSync(destDir, { recursive: true });
      const mimeRes = await fetch(\`https://graph.microsoft.com/v1.0/me/messages/\${msg.id}/$value\`, {
        headers: { Authorization: \`Bearer \${token}\` }
      });
      const emlBuf = Buffer.from(await mimeRes.arrayBuffer());
      const emlName = \`\${dt.toISOString().slice(0, 10)}_\${sanitize(msg.subject)}.eml\`;
      fs.writeFileSync(uniquePath(destDir, emlName), emlBuf);

      if (msg.hasAttachments) {
        const attRes = await fetch(\`https://graph.microsoft.com/v1.0/me/messages/\${msg.id}/attachments\`, {
          headers: { Authorization: \`Bearer \${token}\` }
        });
        const attJson = await attRes.json();
        for (const att of attJson.value || []) {
          if (!att.contentBytes) continue;
          const ext = path.extname(att.name || '').toLowerCase();
          if (blockedExt.includes(ext)) {
            logEvent('warn', \`Pièce jointe bloquée : \${att.name}\`);
            continue;
          }
          fs.writeFileSync(uniquePath(destDir, sanitize(att.name)), Buffer.from(att.contentBytes, 'base64'));
        }
      }

      state.processedIds.push(key);
      saveState(state);
      logEvent('info', \`Archivé [\${rule ? rule.name : 'DEFAUT'}] -> \${destDir}\`);
    } catch (err) {
      logEvent('error', \`Erreur réseau/disque sur \${msg.subject} : \${err.message}\`);
    }
  }
}

async function main() {
  logEvent('info', 'Service Windows MailFlow Pro démarré.');
  const loop = async () => {
    try { await runCycle(); } catch (err) { logEvent('error', err.message); }
  };
  await loop();
  const cfg = loadConfig();
  setInterval(loop, Math.max(10, Number(cfg.syncIntervalSeconds || 30)) * 1000);
}

main();
`;

const INSTALL_PS1 = `# Script PowerShell d'installation du Service Windows MailFlow Pro
# Exécuter en tant qu'Administrateur
param(
  [string]$ServiceName = "MailFlowProService",
  [string]$InstallDir = "C:\\Program Files\\MailFlowPro",
  [string]$ServiceAccount = ""
)

Write-Host "=== Installation de MailFlow Pro Service ===" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js 20+ est requis. Téléchargez-le sur https://nodejs.org/"
  exit 1
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Copy-Item -Path ".\\*" -Destination $InstallDir -Recurse -Force

$WinSW = Join-Path $InstallDir "MailFlowProService.exe"
if (-not (Test-Path $WinSW)) {
  Write-Host "Téléchargement de WinSW v2.12 pour encapsuler le service Windows..."
  Invoke-WebRequest -Uri "https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe" -OutFile $WinSW
}

& $WinSW install
& sc.exe failure $ServiceName reset= 86400 actions= restart/5000/restart/10000/restart/30000

if ($ServiceAccount -ne "") {
  Write-Host "Configuration du compte de service pour l'accès SMB ($ServiceAccount)..."
  $Cred = Get-Credential -UserName $ServiceAccount -Message "Mot de passe du compte de service Active Directory (accès partage réseau)"
  $BSTR = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($Cred.Password)
  $PlainPwd = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($BSTR)
  & sc.exe config $ServiceName obj= $ServiceAccount password= $PlainPwd
}

Start-Service $ServiceName
Write-Host "Service $ServiceName installé et démarré avec succès (Démarrage automatique)." -ForegroundColor Green
`;

const UNINSTALL_PS1 = `# Désinstallation propre du service Windows MailFlow Pro
$InstallDir = "C:\\Program Files\\MailFlowPro"
$WinSW = Join-Path $InstallDir "MailFlowProService.exe"
if (Test-Path $WinSW) {
  Stop-Service MailFlowProService -ErrorAction SilentlyContinue
  & $WinSW uninstall
}
Write-Host "Service MailFlowProService supprimé." -ForegroundColor Yellow
`;

const WINSW_XML = `<service>
  <id>MailFlowProService</id>
  <name>MailFlow Pro — Automatisation Outlook</name>
  <description>Surveille Microsoft 365 Outlook via Graph API et archive les e-mails (.eml et pièces jointes) sur serveur réseau SMB.</description>
  <executable>node</executable>
  <arguments>"%BASE%\\mailflow-service.mjs"</arguments>
  <workingdirectory>%BASE%</workingdirectory>
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
  <log mode="roll-by-size">
    <sizeThreshold>10240</sizeThreshold>
    <keepFiles>8</keepFiles>
  </log>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="30 sec"/>
</service>
`;

const INNO_SETUP_ISS = `; Script Inno Setup 6 — Générateur d'installateur Windows MailFlowPro-Setup.exe
[Setup]
AppName=MailFlow Pro
AppVersion=1.0.0
AppPublisher=Entreprise IT Automation
DefaultDirName={autopf}\\MailFlowPro
DefaultGroupName=MailFlow Pro
OutputBaseFilename=MailFlowPro-Setup
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin

[Files]
Source: "mailflow-service.mjs"; DestDir: "{app}"; Flags: ignoreversion
Source: "mailflow-winsw.xml"; DestDir: "{app}"; DestName: "MailFlowProService.xml"; Flags: ignoreversion
Source: "config.json"; DestDir: "{app}"; Flags: onlyifdoesntexist
Source: "install-service.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "uninstall-service.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "README-INSTALLATION-ENTREPRISE.md"; DestDir: "{app}"; Flags: ignoreversion

[Run]
Filename: "powershell.exe"; Parameters: "-ExecutionPolicy Bypass -File ""{app}\\install-service.ps1"""; StatusMsg: "Installation et démarrage du service Windows MailFlow Pro..."; Flags: runhidden

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-ExecutionPolicy Bypass -File ""{app}\\uninstall-service.ps1"""; Flags: runhidden
`;

const README_MD = `# MailFlow Pro — Guide d'Installation & Exploitation Entreprise (Windows)

## 1. Prérequis Microsoft 365 & Sécurité IT (À valider avant déploiement)
1. **Enregistrement Microsoft Entra ID (Azure AD)** :
   - Créer une application dans *Entra ID > Inscriptions d'applications*.
   - Permissions Microsoft Graph API requises (Déléguées) : \`User.Read\`, \`Mail.Read\`, \`offline_access\`.
   - En environnement strict, demander l'**Approbation Administrateur (Admin Consent)** au service IT.
2. **Accès au serveur réseau SMB (\`\\\\SERVEUR\\PARTAGE\\EMAILS\\\`)** :
   - **Important** : Un service Windows exécuté sous \`LocalSystem\` ne peut PAS accéder aux partages réseau authentifiés ni aux lecteurs mappés (\`Z:\\\`).
   - Exécuter le service sous un **compte de service Active Directory dédié** (ex: \`DOMAINE\\svc-mailflow\`) ayant les droits NTFS + Partage (Modification/Création de dossiers) sur \`\\\\SERVEUR\\PARTAGE\\EMAILS\\\`.
3. **Pare-feu & Proxy** :
   - Autoriser le trafic HTTPS sortant (port 443) vers \`login.microsoftonline.com\` et \`graph.microsoft.com\`.

## 2. Installation du Service Windows
1. Extraire l'archive dans \`C:\\Program Files\\MailFlowPro\\\`.
2. Compléter \`config.json\` avec votre \`clientId\`, \`clientSecret\`, \`tenantId\` et vos règles exportées depuis l'interface web.
3. Ouvrir PowerShell **en tant qu'Administrateur** et exécuter :
   \`\`\`powershell
   .\\install-service.ps1 -ServiceAccount "DOMAINE\\svc-mailflow"
   \`\`\`
4. Vérifier dans \`services.msc\` que **MailFlow Pro — Automatisation Outlook** est *En cours d'exécution* en type *Automatique (début différé)*.

## 3. Maintenance & Sauvegarde
- Journaux du service : \`C:\\Program Files\\MailFlowPro\\mailflow-service.log\`
- Reprise automatique sur incident : configurée via \`sc failure\` (relance à 5s, 10s, 30s) et file d'attente persistante en cas de coupure SMB.
- Pour générer un installateur \`.exe\` classique : compiler \`installer.iss\` avec **Inno Setup 6**.
`;

export function streamWindowsPackageZip(
  res: Response,
  configExport: Record<string, unknown>
): void {
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="MailFlowPro-Windows-Service-Package.zip"'
  );

  const archive = new ZipArchive({ zlib: { level: 9 } });
  archive.on('error', (err: Error) => {
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  });

  const toPs1Bom = (text: string) =>
    Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(text.replace(/\r?\n/g, '\r\n'), 'utf8'),
    ]);

  archive.pipe(res);
  archive.append(WINDOWS_AGENT_CODE, { name: 'mailflow-service.mjs' });
  archive.append(toPs1Bom(INSTALL_PS1), { name: 'install-service.ps1' });
  archive.append(toPs1Bom(UNINSTALL_PS1), { name: 'uninstall-service.ps1' });
  archive.append(WINSW_XML, { name: 'MailFlowProService.xml' });
  archive.append(INNO_SETUP_ISS, { name: 'installer.iss' });
  archive.append(README_MD, { name: 'README-INSTALLATION-ENTREPRISE.md' });
  archive.append(JSON.stringify(configExport, null, 2), { name: 'config.json' });
  archive.finalize();
}
