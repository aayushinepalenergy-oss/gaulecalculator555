/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE QR TOOLS — OFFLINE PAYLOAD BUILDER, PARSER & SECURITY ANALYZER
 *
 * Supports: Text, Website URL, Wi-Fi, Phone, Email, Contact (vCard / MECARD), SMS
 * Security:
 * - Blocks dangerous URI schemes (javascript:, data:, vbscript:, file:, intent:)
 * - Flags suspicious URLs (plain HTTP, IP literal, Punycode xn--, @ credentials, shorteners)
 * - Never auto-opens URLs; masks Wi-Fi passwords by default
 */

export type QrContentType = 'text' | 'url' | 'wifi' | 'phone' | 'email' | 'vcard' | 'sms';

export interface QrGeneratorDraft {
  type: QrContentType;
  text: string;
  url: string;
  wifiSsid: string;
  wifiPassword: string;
  wifiEncryption: 'WPA' | 'WEP' | 'nopass';
  wifiHidden: boolean;
  phone: string;
  emailTo: string;
  emailSubject: string;
  emailBody: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  contactOrg: string;
  contactAddress: string;
  smsPhone: string;
  smsMessage: string;
}

export function createEmptyQrDraft(): QrGeneratorDraft {
  return {
    type: 'text',
    text: '',
    url: 'https://',
    wifiSsid: '',
    wifiPassword: '',
    wifiEncryption: 'WPA',
    wifiHidden: false,
    phone: '',
    emailTo: '',
    emailSubject: '',
    emailBody: '',
    contactName: '',
    contactPhone: '',
    contactEmail: '',
    contactOrg: '',
    contactAddress: '',
    smsPhone: '',
    smsMessage: '',
  };
}

function escapeWifiField(v: string): string {
  return v.replace(/([\\;,:"])/g, '\\$1');
}

function unescapeWifiField(v: string): string {
  return v.replace(/\\([\\;,:"])/g, '$1');
}

export function buildQrPayloadFromDraft(draft: QrGeneratorDraft): string {
  switch (draft.type) {
    case 'text':
      return draft.text.trim();
    case 'url': {
      const raw = draft.url.trim();
      if (!raw || raw === 'https://' || raw === 'http://') return '';
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) return raw;
      return `https://${raw}`;
    }
    case 'wifi': {
      const ssid = draft.wifiSsid.trim();
      if (!ssid) return '';
      const enc = draft.wifiEncryption;
      const pass = enc === 'nopass' ? '' : draft.wifiPassword;
      return `WIFI:T:${enc};S:${escapeWifiField(ssid)};P:${escapeWifiField(pass)};H:${draft.wifiHidden ? 'true' : 'false'};;`;
    }
    case 'phone': {
      const phone = draft.phone.trim();
      if (!phone) return '';
      return phone.toLowerCase().startsWith('tel:') ? phone : `tel:${phone}`;
    }
    case 'email': {
      const to = draft.emailTo.trim();
      if (!to) return '';
      const params: string[] = [];
      if (draft.emailSubject.trim()) {
        params.push(`subject=${encodeURIComponent(draft.emailSubject.trim())}`);
      }
      if (draft.emailBody.trim()) {
        params.push(`body=${encodeURIComponent(draft.emailBody.trim())}`);
      }
      return `mailto:${to}${params.length ? `?${params.join('&')}` : ''}`;
    }
    case 'vcard': {
      const name = draft.contactName.trim();
      const phone = draft.contactPhone.trim();
      const email = draft.contactEmail.trim();
      const org = draft.contactOrg.trim();
      const addr = draft.contactAddress.trim();
      if (!name && !phone && !email) return '';
      const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
      if (name) {
        lines.push(`FN:${name}`);
        lines.push(`N:;${name};;;`);
      }
      if (org) lines.push(`ORG:${org}`);
      if (phone) lines.push(`TEL;TYPE=CELL:${phone}`);
      if (email) lines.push(`EMAIL:${email}`);
      if (addr) lines.push(`ADR;TYPE=HOME:;;${addr};;;;`);
      lines.push('END:VCARD');
      return lines.join('\n');
    }
    case 'sms': {
      const phone = draft.smsPhone.trim();
      if (!phone) return '';
      return `SMSTO:${phone}:${draft.smsMessage.trim()}`;
    }
  }
}

export interface ParsedWifiData {
  ssid: string;
  password: string;
  encryption: string;
  hidden: boolean;
}

export interface ParsedEmailData {
  to: string;
  subject: string;
  body: string;
}

export interface ParsedContactData {
  name: string;
  phone: string;
  email: string;
  org: string;
  address: string;
}

export interface ParsedSmsData {
  phone: string;
  message: string;
}

export type QrRiskLevel = 'safe' | 'caution' | 'danger';

export interface QrSecurityReport {
  riskLevel: QrRiskLevel;
  warnings: string[];
  canOpenExternally: boolean;
}

export interface ParsedQrResult {
  raw: string;
  type: QrContentType;
  displayTitle: string;
  wifi?: ParsedWifiData;
  email?: ParsedEmailData;
  contact?: ParsedContactData;
  sms?: ParsedSmsData;
  phone?: string;
  url?: string;
  security: QrSecurityReport;
}

const SHORTENER_HOSTS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'rb.gy',
  'cutt.ly',
  'shorturl.at',
  'rebrand.ly',
]);

export function analyzeQrUrlSecurity(rawInput: string): QrSecurityReport {
  const trimmed = rawInput.trim();
  const lower = trimmed.toLowerCase();
  const warnings: string[] = [];

  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:') ||
    lower.startsWith('intent:')
  ) {
    return {
      riskLevel: 'danger',
      warnings: [
        'Blocked potentially harmful link scheme. Only standard http/https links can be opened.',
      ],
      canOpenExternally: false,
    };
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      riskLevel: 'caution',
      warnings: ['Unrecognized or malformed URL format. Inspect carefully before opening.'],
      canOpenExternally: false,
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      riskLevel: 'danger',
      warnings: [`Unsupported protocol (${parsed.protocol}). Opening disabled for safety.`],
      canOpenExternally: false,
    };
  }

  const host = parsed.hostname.toLowerCase();

  if (parsed.protocol === 'http:') {
    warnings.push('Unencrypted HTTP link (not HTTPS). Avoid entering passwords or personal details.');
  }
  if (parsed.username || parsed.password || trimmed.includes('@')) {
    warnings.push('URL contains embedded credentials (@), which is commonly used in phishing.');
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    warnings.push('Link points to a raw IP address instead of a verified domain name.');
  }
  if (host.includes('xn--')) {
    warnings.push('Domain uses Punycode (xn--), which can disguise look-alike characters.');
  }
  if (SHORTENER_HOSTS.has(host)) {
    warnings.push('Shortened URL hides the true destination website. Verify the source first.');
  }
  if (host.split('.').length >= 5) {
    warnings.push('Unusually deep subdomain chain detected. Check the root domain carefully.');
  }

  const riskLevel: QrRiskLevel =
    parsed.username ||
    parsed.password ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.includes('xn--')
      ? 'danger'
      : warnings.length > 0
      ? 'caution'
      : 'safe';

  return {
    riskLevel,
    warnings,
    canOpenExternally: true,
  };
}

function parseWifiPayload(raw: string): ParsedWifiData {
  const body = raw.slice(5);
  const fields: Record<string, string> = {};
  const regex = /([TSPH]):((?:\\.|[^;])*);?/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(body)) !== null) {
    fields[match[1].toUpperCase()] = unescapeWifiField(match[2] || '');
  }
  return {
    ssid: fields['S'] || 'Unknown Network',
    password: fields['P'] || '',
    encryption: (fields['T'] || 'nopass').toUpperCase(),
    hidden: fields['H']?.toLowerCase() === 'true',
  };
}

function parseVcardPayload(raw: string): ParsedContactData {
  const lines = raw.split(/\r?\n/);
  let name = '';
  let phone = '';
  let email = '';
  let org = '';
  let address = '';

  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).toUpperCase().split(';')[0];
    const val = line.slice(idx + 1).trim();
    if (key === 'FN' && val) name = val;
    else if (key === 'N' && !name && val) name = val.replace(/;+/g, ' ').trim();
    else if (key === 'TEL' && !phone && val) phone = val;
    else if (key === 'EMAIL' && !email && val) email = val;
    else if (key === 'ORG' && !org && val) org = val;
    else if (key === 'ADR' && !address && val) address = val.replace(/;+/g, ', ').replace(/^,\s*|,\s*$/g, '');
  }

  return { name: name || 'Contact', phone, email, org, address };
}

function parseMecardPayload(raw: string): ParsedContactData {
  const body = raw.slice(7);
  const parts = body.split(';');
  const data: ParsedContactData = { name: 'Contact', phone: '', email: '', org: '', address: '' };
  for (const p of parts) {
    const [k, ...rest] = p.split(':');
    const v = rest.join(':').trim();
    if (!v) continue;
    const key = k.toUpperCase();
    if (key === 'N') data.name = v.replace(/,/g, ' ').trim();
    else if (key === 'TEL' && !data.phone) data.phone = v;
    else if (key === 'EMAIL' && !data.email) data.email = v;
    else if (key === 'ORG') data.org = v;
    else if (key === 'ADR') data.address = v;
  }
  return data;
}

export function parseScannedQrPayload(rawInput: string): ParsedQrResult {
  const raw = rawInput.trim();
  const lower = raw.toLowerCase();

  if (lower.startsWith('wifi:')) {
    const wifi = parseWifiPayload(raw);
    return {
      raw,
      type: 'wifi',
      displayTitle: wifi.ssid,
      wifi,
      security: { riskLevel: 'safe', warnings: [], canOpenExternally: false },
    };
  }

  if (/^begin:vcard/i.test(raw)) {
    const contact = parseVcardPayload(raw);
    return {
      raw,
      type: 'vcard',
      displayTitle: contact.name,
      contact,
      security: { riskLevel: 'safe', warnings: [], canOpenExternally: false },
    };
  }

  if (lower.startsWith('mecard:')) {
    const contact = parseMecardPayload(raw);
    return {
      raw,
      type: 'vcard',
      displayTitle: contact.name,
      contact,
      security: { riskLevel: 'safe', warnings: [], canOpenExternally: false },
    };
  }

  if (lower.startsWith('smsto:') || lower.startsWith('sms:')) {
    const stripped = raw.replace(/^smsto:/i, '').replace(/^sms:/i, '');
    const colonIdx = stripped.indexOf(':');
    const phone = colonIdx >= 0 ? stripped.slice(0, colonIdx).trim() : stripped.trim();
    const message = colonIdx >= 0 ? stripped.slice(colonIdx + 1).trim() : '';
    return {
      raw,
      type: 'sms',
      displayTitle: phone || 'SMS Message',
      sms: { phone, message },
      security: { riskLevel: 'safe', warnings: [], canOpenExternally: false },
    };
  }

  if (lower.startsWith('tel:')) {
    const phone = raw.slice(4).trim();
    return {
      raw,
      type: 'phone',
      displayTitle: phone || 'Phone Number',
      phone,
      security: { riskLevel: 'safe', warnings: [], canOpenExternally: false },
    };
  }

  if (lower.startsWith('mailto:')) {
    const rest = raw.slice(7);
    const [toPart, queryPart] = rest.split('?');
    const params = new URLSearchParams(queryPart || '');
    return {
      raw,
      type: 'email',
      displayTitle: toPart || 'Email Address',
      email: {
        to: toPart || '',
        subject: params.get('subject') || '',
        body: params.get('body') || '',
      },
      security: { riskLevel: 'safe', warnings: [], canOpenExternally: false },
    };
  }

  if (lower.startsWith('matmsg:')) {
    const toMatch = raw.match(/TO:([^;]*)/i);
    const subMatch = raw.match(/SUB:([^;]*)/i);
    const bodyMatch = raw.match(/BODY:([^;]*)/i);
    const to = toMatch?.[1]?.trim() || '';
    return {
      raw,
      type: 'email',
      displayTitle: to || 'Email Address',
      email: {
        to,
        subject: subMatch?.[1]?.trim() || '',
        body: bodyMatch?.[1]?.trim() || '',
      },
      security: { riskLevel: 'safe', warnings: [], canOpenExternally: false },
    };
  }

  if (/^(https?|javascript|data|vbscript|file|intent):/i.test(raw) || /^www\.[a-z0-9-]+\.[a-z]{2,}/i.test(raw)) {
    const normalizedUrl = /^www\./i.test(raw) ? `https://${raw}` : raw;
    const security = analyzeQrUrlSecurity(normalizedUrl);
    return {
      raw,
      type: 'url',
      displayTitle: normalizedUrl,
      url: normalizedUrl,
      security,
    };
  }

  // Detect simple phone number string if user scanned a raw phone number
  if (/^\+?[0-9][0-9\s\-()]{6,16}$/.test(raw)) {
    return {
      raw,
      type: 'phone',
      displayTitle: raw,
      phone: raw.replace(/\s+/g, ''),
      security: { riskLevel: 'safe', warnings: [], canOpenExternally: false },
    };
  }

  return {
    raw,
    type: 'text',
    displayTitle: raw.slice(0, 48),
    security: { riskLevel: 'safe', warnings: [], canOpenExternally: false },
  };
}

/**
 * Checks WCAG relative luminance contrast between QR foreground & background colors.
 */
export function getHexContrastRatio(hex1: string, hex2: string): number {
  const parseHex = (h: string): [number, number, number] => {
    const clean = h.replace('#', '');
    if (clean.length === 3) {
      return [
        parseInt(clean[0] + clean[0], 16),
        parseInt(clean[1] + clean[1], 16),
        parseInt(clean[2] + clean[2], 16),
      ];
    }
    return [
      parseInt(clean.slice(0, 2) || '00', 16),
      parseInt(clean.slice(2, 4) || '00', 16),
      parseInt(clean.slice(4, 6) || '00', 16),
    ];
  };
  const relLum = ([r, g, b]: [number, number, number]) => {
    const srgb = [r, g, b].map((c) => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
  };
  const l1 = relLum(parseHex(hex1));
  const l2 = relLum(parseHex(hex2));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function buildVcardDownloadContent(contact: ParsedContactData): string {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
  lines.push(`FN:${contact.name || 'Contact'}`);
  if (contact.org) lines.push(`ORG:${contact.org}`);
  if (contact.phone) lines.push(`TEL;TYPE=CELL:${contact.phone}`);
  if (contact.email) lines.push(`EMAIL:${contact.email}`);
  if (contact.address) lines.push(`ADR;TYPE=HOME:;;${contact.address};;;;`);
  lines.push('END:VCARD');
  return lines.join('\r\n');
}
