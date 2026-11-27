import { spawn } from 'node:child_process';
import os from 'node:os';
import { redactSecrets, validateWebhookUrl } from './security.js';
import type { RouterPolicyConfig, SwitchDirection } from './types.js';

export interface NotificationPayload {
  title: string;
  body: string;
  direction: SwitchDirection;
  activeModel: string;
  recommendedModel: string;
  savingsPercent?: number;
}

function escapePowerShellSingleQuoted(input: string): string {
  return input.replace(/'/g, "''").replace(/\r?\n/g, ' ');
}

export class RealTimeNotifier {
  public notify(payload: NotificationPayload, policy: RouterPolicyConfig): void {
    const cleanTitle = redactSecrets(payload.title);
    const cleanBody = redactSecrets(payload.body);

    if (policy.desktopNotifications) {
      this.fireDesktopNotification(cleanTitle, cleanBody);
    }
    if (policy.webhookUrl && validateWebhookUrl(policy.webhookUrl).valid) {
      void this.fireWebhook(policy.webhookUrl.trim(), {
        ...payload,
        title: cleanTitle,
        body: cleanBody,
      });
    }
  }

  public fireDesktopNotification(title: string, body: string): void {
    const platform = os.platform();

    try {
      if (platform === 'win32') {
        const safeTitle = escapePowerShellSingleQuoted(title.slice(0, 90));
        const safeBody = escapePowerShellSingleQuoted(body.slice(0, 200));

        const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$title = '${safeTitle}'
$msg = '${safeBody}'
try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
  $template = "<toast><visual><binding template='ToastGeneric'><text>$($title -replace '&','&amp;' -replace '<','&lt;' -replace '>','&gt;')</text><text>$($msg -replace '&','&amp;' -replace '<','&lt;' -replace '>','&gt;')</text></binding></visual></toast>"
  $xml.LoadXml($template)
  $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Windows PowerShell').Show($toast)
} catch {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $n = New-Object System.Windows.Forms.NotifyIcon
  $n.Icon = [System.Drawing.SystemIcons]::Information
  $n.BalloonTipTitle = $title
  $n.BalloonTipText = $msg
  $n.Visible = $true
  $n.ShowBalloonTip(4000)
  Start-Sleep -Milliseconds 4200
  $n.Dispose()
}
`.trim();

        const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
        const child = spawn(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
          { detached: true, stdio: 'ignore', windowsHide: true }
        );
        child.unref();
      } else if (platform === 'darwin') {
        const script = `display notification ${JSON.stringify(body)} with title ${JSON.stringify(title)}`;
        const child = spawn('osascript', ['-e', script], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
      } else if (platform === 'linux') {
        const child = spawn('notify-send', [title, body], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
      }
    } catch {
      // Headless environment fallback
    }
  }

  public async fireWebhook(url: string, payload: NotificationPayload): Promise<boolean> {
    if (!validateWebhookUrl(url).valid) return false;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const text = `*${payload.title}*\n${payload.body}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          content: text,
          fluxroute: payload,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  }
}
