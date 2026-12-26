/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Service Connection Parsing, Masking & Setup Guides
 * Pure helpers used by Express backend probes and Admin ServiceConnectionModal.
 */

export type ServiceConnectionKey =
  | 'website_api'
  | 'firebase_auth'
  | 'firestore'
  | 'firebase_storage'
  | 'cloud_functions'
  | 'background_sync'
  | 'redis_cache'
  | 'cdn_cloudflare';

export interface ServiceSetupMetadata {
  key: ServiceConnectionKey;
  title: string;
  shortDesc: string;
  supportsLinkPaste: boolean;
  linkOptional: boolean;
  linkLabel: string;
  linkPlaceholder: string;
  linkFormatHint: string;
  sensitiveInput?: boolean;
  steps: string[];
  disconnectNote: string;
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
  'fd00:ec2::254',
]);

function isBlockedMetadataHost(hostname: string): boolean {
  const normalized = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!normalized) return true;
  if (BLOCKED_METADATA_HOSTS.has(normalized)) return true;
  if (normalized.startsWith('169.254.')) return true;
  return false;
}

/**
 * Redacts embedded credentials (user:pass@) and sensitive query params from any URL before
 * returning it to API responses, logs, or Admin UI state.
 */
export function maskConnectionUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const hasCreds = Boolean(parsed.username || parsed.password);
    if (parsed.username) parsed.username = '***';
    if (parsed.password) parsed.password = '***';

    // Redact common secret query parameters if present
    const secretParams = ['token', 'key', 'apiKey', 'apikey', 'secret', 'password', 'auth', 'sig'];
    for (const p of secretParams) {
      if (parsed.searchParams.has(p)) {
        parsed.searchParams.set(p, '***');
      }
    }

    let formatted = parsed.toString();
    // If password-only URL had empty username (:pass@), URL.toString keeps `:***`
    if (hasCreds && !formatted.includes('***')) {
      formatted = formatted.replace(/\/\/[^@]+@/, '//***@');
    }
    return formatted;
  } catch {
    return trimmed.replace(/\/\/([^/@\s]+):([^/@\s]+)@/g, '//***:***@');
  }
}

export function parseRedisConnectionUrl(input: string): {
  ok: boolean;
  normalizedUrl?: string;
  hostLabel?: string;
  tlsEnabled?: boolean;
  error?: string;
} {
  const raw = String(input || '').trim();
  if (!raw) {
    return { ok: false, error: 'Please paste a Redis connection URL (redis:// or rediss://).' };
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
      return {
        ok: false,
        error: 'Redis link must start with redis:// or rediss:// (TLS).',
      };
    }
    if (!parsed.hostname || isBlockedMetadataHost(parsed.hostname)) {
      return { ok: false, error: 'Invalid or restricted Redis hostname.' };
    }
    const port = parsed.port ? parseInt(parsed.port, 10) : 6379;
    if (!Number.isFinite(port) || port < 1 || port > 65535) {
      return { ok: false, error: 'Redis port must be between 1 and 65535.' };
    }
    return {
      ok: true,
      normalizedUrl: raw,
      hostLabel: `${parsed.hostname}:${port}`,
      tlsEnabled: parsed.protocol === 'rediss:',
    };
  } catch {
    return {
      ok: false,
      error: 'Invalid Redis URL format. Example: rediss://default:PASSWORD@host:6379',
    };
  }
}

export function parseStorageBucketFromLink(input: string): {
  ok: boolean;
  bucket?: string;
  maskedLink?: string;
  error?: string;
} {
  const raw = String(input || '').trim();
  if (!raw) {
    return {
      ok: false,
      error: 'Please paste your Firebase Storage bucket link (gs://...) or bucket name.',
    };
  }

  let bucket = '';
  if (/^gs:\/\//i.test(raw)) {
    bucket = raw.replace(/^gs:\/\//i, '').split('/')[0].trim();
  } else if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (isBlockedMetadataHost(parsed.hostname)) {
        return { ok: false, error: 'Restricted host is not allowed.' };
      }
      // Match https://firebasestorage.googleapis.com/v0/b/<bucket>/...
      const v0Match = parsed.pathname.match(/\/v\d+\/b\/([^/]+)/i);
      // Match https://console.firebase.google.com/project/<proj>/storage/<bucket>/files
      const consoleMatch = parsed.pathname.match(/\/storage\/([^/]+)/i);
      // Match https://storage.googleapis.com/<bucket>/...
      const gcsMatch =
        parsed.hostname === 'storage.googleapis.com'
          ? parsed.pathname.replace(/^\/+/, '').split('/')[0]
          : '';
      if (v0Match?.[1]) {
        bucket = decodeURIComponent(v0Match[1]);
      } else if (consoleMatch?.[1] && consoleMatch[1] !== 'files') {
        bucket = decodeURIComponent(consoleMatch[1]);
      } else if (gcsMatch) {
        bucket = decodeURIComponent(gcsMatch);
      } else {
        bucket = parsed.hostname;
      }
    } catch {
      return { ok: false, error: 'Invalid Firebase Storage URL format.' };
    }
  } else {
    bucket = raw.split('/')[0].trim();
  }

  bucket = bucket.replace(/^\/+|\/+$/g, '');
  if (!bucket || !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/i.test(bucket)) {
    return {
      ok: false,
      error:
        'Invalid bucket name. Paste gs://your-project.firebasestorage.app or your-project.appspot.com',
    };
  }

  return {
    ok: true,
    bucket,
    maskedLink: `gs://${bucket}`,
  };
}

export function parseCloudflareCdnInput(input: string): {
  ok: boolean;
  domain?: string;
  normalizedUrl?: string;
  error?: string;
} {
  const raw = String(input || '').trim();
  if (!raw) {
    return {
      ok: false,
      error: 'Please paste your website or CDN domain/URL (e.g. https://gaulecalculator.com).',
    };
  }

  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: 'CDN URL must use https:// or http://' };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || !hostname.includes('.') || isBlockedMetadataHost(hostname)) {
      return { ok: false, error: 'Please enter a valid public domain or CDN URL.' };
    }
    return {
      ok: true,
      domain: hostname,
      normalizedUrl: `${parsed.protocol}//${parsed.host}`,
    };
  } catch {
    return {
      ok: false,
      error: 'Invalid domain or URL. Example: https://gaulecalculator.com',
    };
  }
}

export function parseHttpsProbeUrl(
  input: string,
  label = 'Service'
): {
  ok: boolean;
  normalizedUrl?: string;
  maskedUrl?: string;
  error?: string;
} {
  const raw = String(input || '').trim();
  if (!raw) {
    return { ok: false, error: `Please paste a valid ${label} link (https://...).` };
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, error: `${label} link must start with https:// or http://.` };
    }
    if (!parsed.hostname || isBlockedMetadataHost(parsed.hostname)) {
      return { ok: false, error: `Restricted or invalid ${label} hostname.` };
    }
    const normalizedUrl = parsed.toString();
    return {
      ok: true,
      normalizedUrl,
      maskedUrl: maskConnectionUrl(normalizedUrl),
    };
  } catch {
    return { ok: false, error: `Invalid ${label} URL format. Example: https://example.com/health` };
  }
}

export function parseFirestoreConnectionInput(input: string): {
  ok: boolean;
  projectId?: string;
  databaseId?: string;
  maskedLink?: string;
  error?: string;
} {
  const raw = String(input || '').trim();
  if (!raw) {
    return {
      ok: false,
      error: 'Please paste a Firestore URL or Database ID (e.g. (default) or projects/.../databases/...).',
    };
  }

  // Case 1: Full URL (firestore.googleapis.com or console.firebase.google.com)
  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (isBlockedMetadataHost(parsed.hostname)) {
        return { ok: false, error: 'Restricted host is not allowed.' };
      }
      const restMatch = parsed.pathname.match(/\/projects\/([^/]+)\/databases\/([^/]+)/i);
      const consoleMatch = parsed.pathname.match(/\/project\/([^/]+)\/firestore\/databases\/([^/]+)/i);
      const m = restMatch || consoleMatch;
      if (!m) {
        return {
          ok: false,
          error:
            'Could not find /projects/<projectId>/databases/<databaseId> in URL. Paste the Firestore console or REST link.',
        };
      }
      const projectId = decodeURIComponent(m[1]);
      const databaseId = decodeURIComponent(m[2]);
      return {
        ok: true,
        projectId,
        databaseId,
        maskedLink: `projects/${projectId}/databases/${databaseId}`,
      };
    } catch {
      return { ok: false, error: 'Invalid Firestore URL format.' };
    }
  }

  // Case 2: Resource path projects/<proj>/databases/<db>
  const pathMatch = raw.match(/^projects\/([^/]+)\/databases\/([^/]+)$/i);
  if (pathMatch) {
    return {
      ok: true,
      projectId: pathMatch[1],
      databaseId: pathMatch[2],
      maskedLink: `projects/${pathMatch[1]}/databases/${pathMatch[2]}`,
    };
  }

  // Case 3: Bare database ID such as "(default)" or "ai-studio-..."
  if (/^(\(default\)|[a-z][a-z0-9-]{2,62})$/i.test(raw)) {
    return {
      ok: true,
      databaseId: raw,
      maskedLink: raw,
    };
  }

  return {
    ok: false,
    error: 'Invalid Firestore database ID or link. Example: (default) or projects/<id>/databases/<db>',
  };
}

export function getServiceSetupMetadata(key: ServiceConnectionKey): ServiceSetupMetadata {
  switch (key) {
    case 'redis_cache':
      return {
        key,
        title: 'Redis Server Cache',
        shortDesc: 'Optional fast server-side cache for non-PII calendar/public data.',
        supportsLinkPaste: true,
        linkOptional: false,
        linkLabel: 'Paste Redis Connection Link (REDIS_URL)',
        linkPlaceholder: 'rediss://default:your-password@your-redis-host:6379',
        linkFormatHint: 'Starts with rediss:// (TLS) or redis://. Credentials are masked in UI.',
        sensitiveInput: true,
        steps: [
          'Open Upstash (upstash.com) or Redis Cloud and create a Redis database.',
          'Copy the Node.js / TCP connection link starting with rediss:// or redis://.',
          'Paste that link in the box below and click "Verify & Connect" to run a live PING.',
        ],
        disconnectNote: 'Disconnecting clears the runtime Redis link and sets status to NOT CONNECTED.',
      };

    case 'cdn_cloudflare':
      return {
        key,
        title: 'CDN (Cloudflare)',
        shortDesc: 'Edge proxy caching, DNS resolution & SSL/TLS certificate verification.',
        supportsLinkPaste: true,
        linkOptional: false,
        linkLabel: 'Paste Website or CDN Domain / URL',
        linkPlaceholder: 'https://gaulecalculator.com',
        linkFormatHint: 'Enter your public domain or https:// link routed through Cloudflare.',
        steps: [
          'Add your domain in Cloudflare Dashboard and point your registrar nameservers to Cloudflare.',
          'Turn ON the Orange Cloud (Proxied) for your A / CNAME record and enable Full (Strict) SSL.',
          'Paste your live domain or https:// URL below and click "Verify & Connect" to test DNS, SSL & CF-Ray headers.',
        ],
        disconnectNote: 'Disconnecting disables CDN edge monitoring override.',
      };

    case 'firebase_storage':
      return {
        key,
        title: 'Firebase Storage',
        shortDesc: 'Cloud media & backup object storage bucket.',
        supportsLinkPaste: true,
        linkOptional: false,
        linkLabel: 'Paste Firebase Storage Bucket Link',
        linkPlaceholder: 'gs://gen-lang-client-0255150793.firebasestorage.app',
        linkFormatHint: 'Accepts gs://bucket-name, Firebase Storage URL, or bucket name.',
        steps: [
          'Open Firebase Console -> Build -> Storage and click "Get Started" to provision the default bucket.',
          'Copy the gs:// bucket link shown at the top of the Storage Files tab.',
          'Paste the gs:// link below and click "Verify & Connect" to verify live bucket reachability.',
        ],
        disconnectNote: 'Disconnecting pauses Firebase Storage checks and clears custom bucket overrides.',
      };

    case 'cloud_functions':
      return {
        key,
        title: 'Cloud Functions',
        shortDesc: 'Optional serverless HTTP trigger endpoint (Express handles backend routes by default).',
        supportsLinkPaste: true,
        linkOptional: false,
        linkLabel: 'Paste Cloud Functions HTTPS Trigger Link',
        linkPlaceholder: 'https://us-central1-your-project.cloudfunctions.net/health',
        linkFormatHint: 'Paste any deployed https:// Cloud Function or serverless webhook URL.',
        steps: [
          'Deploy your Firebase Cloud Function (`firebase deploy --only functions`).',
          'Copy the HTTPS trigger URL from Firebase Console -> Functions.',
          'Paste the URL below and click "Verify & Connect" to probe live HTTP response.',
        ],
        disconnectNote: 'Disconnecting unlinks the Cloud Functions endpoint (status returns to DISABLED).',
      };

    case 'firestore':
      return {
        key,
        title: 'Cloud Firestore',
        shortDesc: 'Primary multi-device database for users, ledgers, and /app_config/global.',
        supportsLinkPaste: true,
        linkOptional: true,
        linkLabel: 'Paste Firestore Database Link or ID (Optional)',
        linkPlaceholder: 'ai-studio-gaulecalculator0-e943f2a9-3a59-4442-b278-b97ebe7eb957',
        linkFormatHint: 'Leave blank to connect with default applet Firestore database, or paste Console/REST link.',
        steps: [
          'Open Firebase Console -> Firestore Database and confirm your database exists.',
          'Click "Connect / Re-verify" directly, or paste a custom Firestore REST / Console link below.',
          'The server immediately runs a live probe to verify Firestore reachability.',
        ],
        disconnectNote: 'Disconnecting pauses Admin health monitoring override (client app config stays intact).',
      };

    case 'firebase_auth':
      return {
        key,
        title: 'Firebase Authentication',
        shortDesc: 'Google Sign-In & RS256 JWKS token verification for Users & Admin.',
        supportsLinkPaste: true,
        linkOptional: true,
        linkLabel: 'Paste Firebase Auth Domain Link (Optional)',
        linkPlaceholder: 'https://gen-lang-client-0255150793.firebaseapp.com',
        linkFormatHint: 'Leave blank to verify Google SecureToken JWKS directly, or paste your authDomain URL.',
        steps: [
          'In Firebase Console -> Authentication -> Settings -> Authorized Domains, add your app domain.',
          'Click "Connect / Verify" below to verify live Google SecureToken X.509 signing certificates.',
          'Optionally paste your https://<project>.firebaseapp.com link to probe the Auth endpoint too.',
        ],
        disconnectNote: 'Disconnecting marks the monitoring probe DISABLED (your active Admin login stays safe).',
      };

    case 'website_api':
      return {
        key,
        title: 'Website & Express API',
        shortDesc: 'Local Express API server or external backend health probe URL.',
        supportsLinkPaste: true,
        linkOptional: true,
        linkLabel: 'Paste External API Health Link (Optional)',
        linkPlaceholder: 'https://gaulecalculator.com/api/health',
        linkFormatHint: 'Leave blank to monitor built-in Express server, or paste an https:// health URL.',
        steps: [
          'Express API runs automatically on port 3000 inside this app.',
          'To monitor an external backend mirror or custom domain, paste its https://.../health URL below.',
          'Click "Verify & Connect" to run a live HTTP check.',
        ],
        disconnectNote: 'Disconnecting pauses external probe / marks Website API probe DISABLED in monitoring.',
      };

    case 'background_sync':
      return {
        key,
        title: 'Offline-First Background Sync',
        shortDesc: 'Tracks offline IndexedDB/localStorage sync queue and cloud sync readiness.',
        supportsLinkPaste: true,
        linkOptional: true,
        linkLabel: 'Paste Sync Worker / Telemetry URL (Optional)',
        linkPlaceholder: 'https://gaulecalculator.com/api/v1/telemetry/performance',
        linkFormatHint: 'Leave blank to enable built-in client sync telemetry monitoring.',
        steps: [
          'Ensure Cloud Firestore is CONNECTED so offline records can sync automatically.',
          'Click "Connect / Enable" below to activate background sync health monitoring.',
          'Open any calculator workspace in the user app to stream live sync queue telemetry.',
        ],
        disconnectNote: 'Disconnecting marks Background Sync monitoring DISABLED.',
      };
  }
}
