import { ZipArchive } from 'archiver';
import type { Response } from 'express';
import type { AppSettings, Rule } from '../src/types.ts';

const LOCAL_OUTLOOK_PS1 = `# MailFlow Pro — Agent Local Outlook Windows (SANS droits admin, SANS Azure Client ID)
# Lit directement les e-mails de votre Outlook Classic ouvert sur Windows et trie dans vos dossiers réseau.

$ErrorActionPreference = "Continue"
$BaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ConfigFile = Join-Path $BaseDir "regles-clients.json"
$ProcessedFile = Join-Path $BaseDir "mails-deja-tries.txt"
$LogFile = Join-Path $BaseDir "journal-tri.log"

$MonthsFr = @(
  "01-JANVIER","02-FEVRIER","03-MARS","04-AVRIL","05-MAI","06-JUIN",
  "07-JUILLET","08-AOUT","09-SEPTEMBRE","10-OCTOBRE","11-NOVEMBRE","12-DECEMBRE"
)

function Write-Log($msg) {
  $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $msg"
  Write-Host $line
  Add-Content -Path $LogFile -Value $line -Encoding UTF8
}

function Sanitize-Name($name) {
  if ([string]::IsNullOrWhiteSpace($name)) { return "element" }
  $clean = $name -replace '[<>:"/\\\\|?*\\x00-\\x1f]', '_'
  if ($clean.Length -gt 100) { $clean = $clean.Substring(0, 100) }
  return $clean.Trim()
}

function Get-UniquePath($dir, $filename) {
  $ext = [System.IO.Path]::GetExtension($filename)
  $base = [System.IO.Path]::GetFileNameWithoutExtension($filename)
  if ([string]::IsNullOrWhiteSpace($base)) { $base = "fichier" }
  $candidate = Join-Path $dir ("{0}{1}" -f $base, $ext)
  $i = 1
  while (Test-Path $candidate) {
    $candidate = Join-Path $dir ("{0}_{1}{2}" -f $base, $i, $ext)
    $i++
  }
  return $candidate
}

function Match-Rule($senderEmail, $subject, $bodyText, $rules) {
  $senderLower = ($senderEmail + "").ToLower()
  $domainLower = if ($senderLower.Contains("@")) { $senderLower.Split("@")[-1] } else { "" }
  $subjectLower = ($subject + "").ToLower()
  $bodyLower = ($bodyText + "").ToLower()

  foreach ($rule in ($rules | Where-Object { $_.enabled } | Sort-Object priority)) {
    $hasCond = $false
    $ok = $true

    if ($rule.senderEmail) {
      $hasCond = $true
      $tokens = $rule.senderEmail.Split(",") | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ }
      if (-not ($tokens | Where-Object { $senderLower.Contains($_) })) { $ok = $false }
    }
    if ($ok -and $rule.senderDomain) {
      $hasCond = $true
      $tokens = $rule.senderDomain.Split(",") | ForEach-Object { $_.Trim().ToLower().TrimStart("@") } | Where-Object { $_ }
      if (-not ($tokens | Where-Object { $domainLower -eq $_ -or $domainLower.EndsWith("." + $_) -or $senderLower.Contains($_) })) { $ok = $false }
    }
    if ($ok -and $rule.subjectKeywords) {
      $hasCond = $true
      $tokens = $rule.subjectKeywords.Split(",") | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ }
      if (-not ($tokens | Where-Object { $subjectLower.Contains($_) })) { $ok = $false }
    }
    if ($ok -and $rule.bodyKeywords) {
      $hasCond = $true
      $tokens = $rule.bodyKeywords.Split(",") | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ }
      if (-not ($tokens | Where-Object { $bodyLower.Contains($_) })) { $ok = $false }
    }
    if ($hasCond -and $ok) { return $rule }
  }
  return $null
}

if (-not (Test-Path $ProcessedFile)) { New-Item -ItemType File -Path $ProcessedFile -Force | Out-Null }
Write-Log "Démarrage de MailFlow Pro (Mode local Outlook sans droits IT)..."

while ($true) {
  try {
    $cfg = Get-Content -Path $ConfigFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $processedSet = New-Object System.Collections.Generic.HashSet[string]
    Get-Content $ProcessedFile -Encoding UTF8 | ForEach-Object { if ($_) { [void]$processedSet.Add($_) } }

    $outlook = New-Object -ComObject Outlook.Application
    $namespace = $outlook.GetNamespace("MAPI")
    $foldersToScan = @($namespace.GetDefaultFolder(6), $namespace.GetDefaultFolder(5)) # 6 = Boîte de réception, 5 = Éléments envoyés

    $blockedExt = @(".exe", ".bat", ".cmd", ".vbs", ".ps1", ".scr", ".msi", ".dll", ".js", ".hta")
    if ($cfg.blockedExtensions) { $blockedExt = $cfg.blockedExtensions }

    foreach ($folder in $foldersToScan) {
      if (-not $folder) { continue }
      $items = $folder.Items
      $items.Sort("[ReceivedTime]", $true)

      $countChecked = 0
      foreach ($mail in $items) {
        if ($countChecked -ge 50) { break }
        $countChecked++
        if ($mail.Class -ne 43) { continue } # 43 = olMail

        $entryId = $mail.EntryID
        if ($processedSet.Contains($entryId)) { continue }

        $senderEmail = $mail.SenderEmailAddress
        if ($mail.SenderEmailType -eq "EX" -or -not ($senderEmail -like "*@*")) {
          try {
            $resolved = $mail.Sender.GetExchangeUser().PrimarySmtpAddress
            if ($resolved) { $senderEmail = $resolved }
          } catch {}
          if (-not ($senderEmail -like "*@*")) {
            try {
              $resolved2 = $mail.PropertyAccessor.GetProperty("http://schemas.microsoft.com/mapi/proptag/0x5D01001F")
              if ($resolved2) { $senderEmail = $resolved2 }
            } catch {}
          }
        }

        $matched = Match-Rule $senderEmail $mail.Subject $mail.Body $cfg.rules
        if (-not $matched) { continue }

        $dt = $mail.ReceivedTime
        $destDir = $matched.destinationPath.TrimEnd("\\")
        if ($cfg.organizeByYearMonth) {
          $destDir = Join-Path (Join-Path $destDir $dt.Year.ToString()) $MonthsFr[$dt.Month - 1]
        }

        try {
          if (-not (Test-Path $destDir)) { New-Item -ItemType Directory -Path $destDir -Force | Out-Null }

          $dateStr = $dt.ToString("yyyy-MM-dd")
          $subjSlug = Sanitize-Name $mail.Subject
          $msgPath = Get-UniquePath $destDir ("{0}_{1}.msg" -f $dateStr, $subjSlug)
          $mail.SaveAs($msgPath, 9) # 9 = olMSGUnicode (mail complet + pièces jointes)

          foreach ($att in $mail.Attachments) {
            $attName = Sanitize-Name $att.FileName
            $ext = [System.IO.Path]::GetExtension($attName).ToLower()
            if ($blockedExt -contains $ext) {
              Write-Log "PJ dangereuse ignorée ($attName) pour $senderEmail"
              continue
            }
            $attPath = Get-UniquePath $destDir $attName
            $att.SaveAsFile($attPath)
          }

          Add-Content -Path $ProcessedFile -Value $entryId -Encoding UTF8
          [void]$processedSet.Add($entryId)
          Write-Log "TRIE [$($matched.name)] $senderEmail -> $destDir"
        } catch {
          Write-Log "ERREUR acces dossier ($destDir) - sera reessaye au prochain cycle : $($_.Exception.Message)"
        }
      }
    }

    $waitSec = [Math]::Max(10, [int]$cfg.syncIntervalSeconds)
    Start-Sleep -Seconds $waitSec
  } catch {
    Write-Log "En attente d'Outlook ouvert sur le poste : $($_.Exception.Message)"
    Start-Sleep -Seconds 15
  }
}
`;

const LAUNCH_BAT = `@echo off
chcp 65001 >nul
title MailFlow Pro - Tri automatique Outlook
echo Demarrage de la surveillance Outlook (sans droits admin)...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Trier-Outlook-Auto.ps1"
pause
`;

const README_NO_IT = `MAILFLOW PRO — MODE SANS DROITS IT / SANS AZURE CLIENT ID
=========================================================

Cette version fonctionne directement avec votre Outlook de bureau sur Windows,
sans aucun ticket informatique, sans droits administrateur et sans Client ID Azure.

COMMENT L'UTILISER EN 3 ÉTAPES :
1. Extrayez ce dossier ZIP dans vos Documents (ex : C:\\Users\\Vous\\Documents\\MailFlowPro\\).
2. Assurez-vous que Microsoft Outlook (version classique Windows) est ouvert sur votre PC.
3. Double-cliquez sur : Lancer-Sans-Admin.bat
   (Si votre antivirus supprime le fichier .bat : clic droit sur Trier-Outlook-Auto.ps1 -> Exécuter avec PowerShell,
    ou ouvrez PowerShell dans ce dossier et tapez : powershell -ExecutionPolicy Bypass -File .\\Trier-Outlook-Auto.ps1)

DÉMARRAGE AUTOMATIQUE AVEC WINDOWS (OPTIONNEL, SANS DROITS ADMIN) :
- Appuyez sur Touche Windows + R, tapez : shell:startup puis Entrée.
- Copiez un raccourci de "Lancer-Sans-Admin.bat" dans ce dossier Démarrage.
- À chaque ouverture de session Windows, vos e-mails Outlook seront triés
  automatiquement (.msg complet + pièces jointes) dans les dossiers réseau
  définis dans le fichier "regles-clients.json".

ASTUCE :
- Si vous ajoutez un nouveau client dans l'application web, re-téléchargez ce ZIP
  ou ajoutez simplement son e-mail dans "regles-clients.json".
`;

export function streamLocalAgentZip(
  res: Response,
  rules: Rule[],
  settings: AppSettings
): void {
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="MailFlowPro-Agent-Sans-Droits-IT.zip"'
  );

  const archive = new ZipArchive({ zlib: { level: 9 } });
  archive.on('error', (err: Error) => {
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  });

  const configJson = {
    networkRootPath: settings.networkRootPath,
    syncIntervalSeconds: settings.syncIntervalSeconds,
    organizeByYearMonth: settings.organizeByYearMonth,
    blockedExtensions: settings.blockedExtensions
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    rules: rules.map((r) => ({
      name: r.name,
      senderEmail: r.senderEmail,
      senderDomain: r.senderDomain,
      subjectKeywords: r.subjectKeywords,
      bodyKeywords: r.bodyKeywords,
      destinationPath: r.destinationPath,
      enabled: r.enabled,
      priority: r.priority,
    })),
  };

  const ps1WithBom = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from(LOCAL_OUTLOOK_PS1.replace(/\r?\n/g, '\r\n'), 'utf8'),
  ]);
  const batCrlf = Buffer.from(LAUNCH_BAT.replace(/\r?\n/g, '\r\n'), 'utf8');

  archive.pipe(res);
  archive.append(ps1WithBom, { name: 'Trier-Outlook-Auto.ps1' });
  archive.append(batCrlf, { name: 'Lancer-Sans-Admin.bat' });
  archive.append(JSON.stringify(configJson, null, 2), { name: 'regles-clients.json' });
  archive.append(README_NO_IT.replace(/\r?\n/g, '\r\n'), { name: 'LISEZ-MOI.txt' });
  archive.finalize();
}
