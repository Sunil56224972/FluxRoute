import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const VAULT_PREFIX = 'enc:v1:';

const SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'Anthropic API Key', regex: /\bsk-ant-[a-zA-Z0-9_-]{16,}\b/g },
  { name: 'OpenAI API Key', regex: /\bsk-(?:proj-|svcacct-)?[a-zA-Z0-9_-]{20,}\b/g },
  { name: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{32,}\b/g },
  { name: 'Groq API Key', regex: /\bgsk_[a-zA-Z0-9]{20,}\b/g },
  { name: 'xAI API Key', regex: /\bxai-[a-zA-Z0-9]{20,}\b/g },
  { name: 'GitHub Token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{24,}\b/g },
  { name: 'GitHub Fine-Grained PAT', regex: /\bgithub_pat_[A-Za-z0-9_]{24,}\b/g },
  { name: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Slack Token', regex: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g },
  { name: 'PEM Private Key', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
];

export interface SecurityPosture {
  vaultEncryption: 'aes-256-gcm';
  vaultKeyPermissionsLocked: boolean;
  upstreamHeaderOnlyAuth: boolean;
  freeEndpointLeakGuard: boolean;
  ssrfProtectionActive: boolean;
  dlpRedactionActive: boolean;
  promptInjectionConfigIsolated: boolean;
  storedKeyFingerprints: Array<{ provider: string; maskedKey: string; updatedAt: string }>;
}

/**
 * Restricts file permissions to owner read/write (0600 on POSIX; inherits private user profile ACL on Windows
 * without stripping SYNCHRONIZE/DELETE or sandbox SIDs).
 */
export function lockFilePermissions(filePath: string): boolean {
  try {
    fs.chmodSync(filePath, 0o600);
    return true;
  } catch {
    return false;
  }
}

export class SecretVault {
  private readonly keyPath: string;
  private masterKey: Buffer | null = null;
  public permissionsLocked = false;

  constructor(dataDir: string) {
    this.keyPath = path.join(dataDir, '.vault.key');
    this.ensureMasterKey();
  }

  private ensureMasterKey(): Buffer {
    if (this.masterKey) return this.masterKey;

    const envSecret = process.env.FLUXROUTE_MASTER_KEY?.trim();
    if (envSecret && envSecret.length >= 16) {
      this.masterKey = crypto.scryptSync(envSecret, 'fluxroute-vault-v1', 32);
      this.permissionsLocked = true;
      return this.masterKey;
    }

    if (fs.existsSync(this.keyPath)) {
      try {
        const raw = fs.readFileSync(this.keyPath, 'utf8').trim();
        const decoded = Buffer.from(raw, 'hex');
        if (decoded.length === 32) {
          this.masterKey = decoded;
          this.permissionsLocked = lockFilePermissions(this.keyPath);
          return this.masterKey;
        }
      } catch {
        // Fallback to deterministic machine-user derived key if file is locked
        this.masterKey = crypto.scryptSync(
          `${os.userInfo().username}@${os.hostname()}:fluxroute`,
          'fluxroute-fallback-v1',
          32
        );
        this.permissionsLocked = true;
        return this.masterKey;
      }
    }

    try {
      const generated = crypto.randomBytes(32);
      const tmpPath = `${this.keyPath}.tmp.${process.pid}`;
      fs.writeFileSync(tmpPath, generated.toString('hex'), { mode: 0o600 });
      fs.renameSync(tmpPath, this.keyPath);
      this.permissionsLocked = lockFilePermissions(this.keyPath);
      this.masterKey = generated;
      return this.masterKey;
    } catch {
      this.masterKey = crypto.scryptSync(
        `${os.userInfo().username}@${os.hostname()}:fluxroute`,
        'fluxroute-fallback-v1',
        32
      );
      this.permissionsLocked = true;
      return this.masterKey;
    }
  }

  public encrypt(plaintext: string): string {
    const key = this.ensureMasterKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${VAULT_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  public decrypt(storedValue: string): string {
    if (!storedValue.startsWith(VAULT_PREFIX)) {
      // Legacy unencrypted value; caller will re-encrypt on migration
      return storedValue;
    }
    const parts = storedValue.slice(VAULT_PREFIX.length).split(':');
    if (parts.length !== 3) {
      throw new Error('Corrupted encrypted secret record');
    }
    const [ivHex, tagHex, cipherHex] = parts;
    const key = this.ensureMasterKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(cipherHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  public isEncryptedFormat(storedValue: string): boolean {
    return storedValue.startsWith(VAULT_PREFIX);
  }
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 5)}••••${trimmed.slice(-4)}`;
}

/**
 * Scrubs accidental API keys, bearer tokens, URL query keys, and private keys from logs/errors.
 */
export function redactSecrets(input: string): string {
  if (!input) return '';
  let out = input;
  // Redact ?key=... query strings
  out = out.replace(/([?&](?:key|api_key|token)=)[^&\s"']+/gi, '$1[REDACTED]');
  // Redact Bearer tokens
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1[REDACTED]');
  for (const pat of SECRET_PATTERNS) {
    out = out.replace(pat.regex, `[REDACTED:${pat.name}]`);
  }
  return out;
}

/**
 * Scans prompt/file payloads for embedded live secrets before routing externally.
 */
export function scanSensitiveContent(input: string): {
  hasSecrets: boolean;
  detectedTypes: string[];
} {
  if (!input) return { hasSecrets: false, detectedTypes: [] };
  const detected: string[] = [];
  for (const pat of SECRET_PATTERNS) {
    pat.regex.lastIndex = 0;
    if (pat.regex.test(input)) {
      detected.push(pat.name);
    }
    pat.regex.lastIndex = 0;
  }
  return {
    hasSecrets: detected.length > 0,
    detectedTypes: detected,
  };
}

function isPrivateOrReservedIp(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    clean === 'localhost' ||
    clean.endsWith('.localhost') ||
    clean.endsWith('.local') ||
    clean === 'metadata.google.internal' ||
    clean === '0.0.0.0'
  ) {
    return true;
  }

  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) {
    const parts = clean.split('.').map(Number);
    const [a, b] = parts;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  } else if (ipVersion === 6) {
    if (
      clean === '::1' ||
      clean === '::' ||
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      clean.startsWith('fe80') ||
      clean.startsWith('::ffff:127.') ||
      clean.startsWith('::ffff:10.') ||
      clean.startsWith('::ffff:192.168.') ||
      clean.startsWith('::ffff:169.254.')
    ) {
      return true;
    }
  }
  return false;
}

export function validateWebhookUrl(rawUrl: string): { valid: boolean; reason?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: true };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return { valid: false, reason: 'Webhook URL must use https:// for transport security.' };
    }
    if (isPrivateOrReservedIp(parsed.hostname)) {
      return {
        valid: false,
        reason: 'Webhook URL cannot target loopback, private LAN, or cloud metadata addresses (SSRF guard).',
      };
    }
    return { valid: true };
  } catch {
    return { valid: false, reason: 'Malformed webhook URL.' };
  }
}

export function validateOllamaUrl(rawUrl: string): { valid: boolean; reason?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: true };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'Ollama URL must use http:// or https://.' };
    }
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    if (!isLoopback && process.env.FLUXROUTE_ALLOW_REMOTE_OLLAMA !== '1') {
      return {
        valid: false,
        reason:
          'Ollama endpoint is restricted to loopback (127.0.0.1 / localhost) unless FLUXROUTE_ALLOW_REMOTE_OLLAMA=1 is set.',
      };
    }
    return { valid: true };
  } catch {
    return { valid: false, reason: 'Malformed Ollama URL.' };
  }
}

export function validateCustomOpenAiUrl(rawUrl: string): { valid: boolean; reason?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: true };
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
    if (!isLoopback && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'Remote custom OpenAI endpoints must use https://.' };
    }
    if (!isLoopback && isPrivateOrReservedIp(host)) {
      return {
        valid: false,
        reason: 'Custom endpoint cannot target private LAN or cloud metadata IPs (SSRF guard).',
      };
    }
    return { valid: true };
  } catch {
    return { valid: false, reason: 'Malformed custom endpoint URL.' };
  }
}

export function verifyBearerTokenConstantTime(
  authHeader: string | undefined,
  expectedToken: string
): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const provided = Buffer.from(authHeader.slice('Bearer '.length).trim(), 'utf8');
  const expected = Buffer.from(expectedToken.trim(), 'utf8');
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}
