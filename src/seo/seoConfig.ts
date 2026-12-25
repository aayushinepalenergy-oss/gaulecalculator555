/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE Calculator — Production SEO, Routing, Structured Data & Crawler Configuration
 * Official Domain: https://gaulecalculator.com
 */

import { ALL_CALCULATORS, getToolDesc, getToolName } from '../data/calculatorList';
import { CalculatorMeta, Language } from '../types';

export const SITE_ORIGIN = 'https://gaulecalculator.com';
export const SITE_NAME = 'GAULE Calculator';
export const SITE_SHORT_NAME = 'GhauleCalc';
export const SITE_LOGO_URL = `${SITE_ORIGIN}/pwa-512x512.png`;
export const SITE_OG_IMAGE_URL = `${SITE_ORIGIN}/pwa-512x512.png`;
export const SITE_CONTACT_EMAIL = 'support@gaulecalculator.com';

export const DEFAULT_SEO_TITLE = 'GAULE Calculator – Nepal Offline Calculator Hub';
export const DEFAULT_SEO_DESCRIPTION =
  'Calculate Milk Ledger (Doodh), Village Byaj, Gold & Silver, Land, Price to Weight & 30+ Nepal tools offline with GAULE Calculator.';

const PRIVATE_VIEWS = new Set<string>([
  'notebook',
  'notebook_dudh',
  'notebook_car',
  'history',
  'recycle_bin',
  'data_manager_dashboard',
  'version_history',
  'connected_devices',
  'storage_monitor',
  'backup_restore',
  'data_migration',
  'settings',
  'admin_panel',
  'shared_hisab',
]);

const PRIVATE_VIEW_PATHS: Record<string, string> = {
  notebook: '/notebook',
  notebook_dudh: '/notebook-dudh',
  notebook_car: '/notebook-car',
  history: '/history',
  recycle_bin: '/recycle-bin',
  data_manager_dashboard: '/data-manager',
  version_history: '/version-history',
  connected_devices: '/connected-devices',
  storage_monitor: '/storage-monitor',
  backup_restore: '/backup-restore',
  data_migration: '/data-migration',
  settings: '/settings',
  admin_panel: '/admin',
  shared_hisab: '/shared-hisab',
};

const PATH_TO_PRIVATE_VIEW: Record<string, string> = {
  '/notebook': 'notebook',
  '/notebook-dudh': 'notebook_dudh',
  '/notebook_dudh': 'notebook_dudh',
  '/notebook-car': 'notebook_car',
  '/notebook_car': 'notebook_car',
  '/history': 'history',
  '/recycle-bin': 'recycle_bin',
  '/recycle_bin': 'recycle_bin',
  '/data-manager': 'data_manager_dashboard',
  '/data_manager_dashboard': 'data_manager_dashboard',
  '/version-history': 'version_history',
  '/version_history': 'version_history',
  '/connected-devices': 'connected_devices',
  '/connected_devices': 'connected_devices',
  '/storage-monitor': 'storage_monitor',
  '/storage_monitor': 'storage_monitor',
  '/backup-restore': 'backup_restore',
  '/backup_restore': 'backup_restore',
  '/data-migration': 'data_migration',
  '/data_migration': 'data_migration',
  '/settings': 'settings',
  '/admin': 'admin_panel',
  '/admin_panel': 'admin_panel',
  '/admin-panel': 'admin_panel',
  '/shared-hisab': 'shared_hisab',
};

export interface BreadcrumbItem {
  name: string;
  url: string;
}

export interface SeoMetadata {
  view: string;
  path: string;
  canonicalUrl: string;
  title: string;
  description: string;
  robots: string;
  isPublicIndexable: boolean;
  httpStatus: number;
  ogType: 'website' | 'article';
  ogLocale: string;
  htmlLang: string;
  imageUrl: string;
  imageAlt: string;
  breadcrumbs: BreadcrumbItem[];
  tool?: CalculatorMeta;
}

export interface RouteResolutionResult {
  view: string;
  isKnownRoute: boolean;
  isPublicIndexable: boolean;
  searchQuery?: string;
}

const LANG_TO_LOCALE: Record<Language, string> = {
  en: 'en_US',
  ne: 'ne_NP',
  hi: 'hi_IN',
  bho: 'bho_IN',
  mai: 'mai_IN',
};

const LANG_TO_HTML: Record<Language, string> = {
  en: 'en',
  ne: 'ne',
  hi: 'hi',
  bho: 'bho',
  mai: 'mai',
};

export function normalizePathname(rawPath: string): string {
  const clean = String(rawPath || '/').split('?')[0].split('#')[0].trim();
  if (!clean || clean === '/' || clean === '/index.html') return '/';
  return clean.length > 1 && clean.endsWith('/') ? clean.slice(0, -1) : clean;
}

export function getPublicCalculatorTools(): CalculatorMeta[] {
  return ALL_CALCULATORS;
}

export function findCalculatorById(toolId: string): CalculatorMeta | undefined {
  return ALL_CALCULATORS.find((item) => item.id === toolId);
}

export function resolveRouteFromLocation(
  pathnameInput: string,
  searchInput = ''
): RouteResolutionResult {
  const pathname = normalizePathname(pathnameInput);
  const lower = pathname.toLowerCase();

  let searchQuery: string | undefined;
  if (searchInput) {
    try {
      const params = new URLSearchParams(
        searchInput.startsWith('?') ? searchInput.slice(1) : searchInput
      );
      const q = (params.get('q') || '').trim();
      if (q) searchQuery = q;
      const viewParam = (params.get('view') || '').trim().toLowerCase();
      if (viewParam === 'admin' || viewParam === 'admin_panel') {
        return { view: 'admin_panel', isKnownRoute: true, isPublicIndexable: false };
      }
    } catch {
      // ignore malformed query strings
    }
  }

  if (lower === '/') {
    return { view: 'home', isKnownRoute: true, isPublicIndexable: true };
  }

  if (lower === '/tools') {
    return { view: 'tools', isKnownRoute: true, isPublicIndexable: true, searchQuery };
  }

  if (lower.startsWith('/tools/')) {
    const toolId = pathname.slice('/tools/'.length).trim();
    const matched = findCalculatorById(toolId);
    if (matched) {
      return {
        view: `tool_${matched.id}`,
        isKnownRoute: true,
        isPublicIndexable: true,
      };
    }
    return { view: 'not_found', isKnownRoute: false, isPublicIndexable: false };
  }

  if (lower === '/privacy' || lower === '/privacy-policy') {
    return { view: 'privacy', isKnownRoute: true, isPublicIndexable: true };
  }

  if (lower === '/hamro-pasal' || lower === '/hamro_pasal') {
    return { view: 'hamro_pasal', isKnownRoute: true, isPublicIndexable: true };
  }

  if (lower.startsWith('/shared/')) {
    return { view: 'shared_hisab', isKnownRoute: true, isPublicIndexable: false };
  }

  const privateView = PATH_TO_PRIVATE_VIEW[lower];
  if (privateView) {
    return { view: privateView, isKnownRoute: true, isPublicIndexable: false };
  }

  return { view: 'not_found', isKnownRoute: false, isPublicIndexable: false };
}

export function getPathForView(view: string): string {
  if (view === 'home') return '/';
  if (view === 'tools') return '/tools';
  if (view === 'privacy') return '/privacy';
  if (view === 'hamro_pasal') return '/hamro-pasal';
  if (view === 'not_found') return '/404';
  if (view.startsWith('tool_')) {
    const toolId = view.slice('tool_'.length);
    return `/tools/${encodeURIComponent(toolId)}`;
  }
  return PRIVATE_VIEW_PATHS[view] || '/';
}

function clampMetaDescription(text: string, maxLen = 158): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  const sliced = normalized.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > 80 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function buildMetaTitle(primary: string): string {
  const suffix = ` – ${SITE_NAME}`;
  if (primary.length + suffix.length <= 62) {
    return `${primary}${suffix}`;
  }
  return `${primary} | ${SITE_NAME}`;
}

export function getSeoMetadataForView(
  view: string,
  language: Language = 'en',
  currentPathname?: string
): SeoMetadata {
  const ogLocale = LANG_TO_LOCALE[language] || 'en_US';
  const htmlLang = LANG_TO_HTML[language] || 'en';

  if (view === 'not_found') {
    const cleanPath = normalizePathname(currentPathname || '/404');
    return {
      view: 'not_found',
      path: cleanPath,
      canonicalUrl: `${SITE_ORIGIN}/`,
      title: `404 – Page Not Found | ${SITE_NAME}`,
      description:
        'The requested page could not be found on GAULE Calculator. Explore 30+ free offline Nepal calculators and utility tools.',
      robots: 'noindex, nofollow',
      isPublicIndexable: false,
      httpStatus: 404,
      ogType: 'website',
      ogLocale,
      htmlLang,
      imageUrl: SITE_OG_IMAGE_URL,
      imageAlt: `${SITE_NAME} Logo`,
      breadcrumbs: [{ name: 'Home', url: `${SITE_ORIGIN}/` }],
    };
  }

  if (PRIVATE_VIEWS.has(view)) {
    const path = getPathForView(view);
    const labelMap: Record<string, string> = {
      notebook: 'Notebook & Khata',
      notebook_dudh: 'Milk Ledger Notebook',
      notebook_car: 'Car Booking Notebook',
      history: 'Calculation History',
      recycle_bin: 'Recycle Bin',
      data_manager_dashboard: 'Data Manager',
      version_history: 'Version History',
      connected_devices: 'Connected Devices',
      storage_monitor: 'Storage Monitor',
      backup_restore: 'Backup & Restore',
      data_migration: 'Data Migration',
      settings: 'Settings',
      admin_panel: 'Admin Access',
      shared_hisab: 'Shared Hisab',
    };
    const label = labelMap[view] || 'Account Workspace';
    return {
      view,
      path,
      canonicalUrl: `${SITE_ORIGIN}${path}`,
      title: `${label} | ${SITE_NAME}`,
      description: `Private on-device workspace inside ${SITE_NAME}. Private user records are never indexed by search engines.`,
      robots: 'noindex, nofollow, noarchive',
      isPublicIndexable: false,
      httpStatus: 200,
      ogType: 'website',
      ogLocale,
      htmlLang,
      imageUrl: SITE_OG_IMAGE_URL,
      imageAlt: `${SITE_NAME} Logo`,
      breadcrumbs: [
        { name: 'Home', url: `${SITE_ORIGIN}/` },
        { name: label, url: `${SITE_ORIGIN}${path}` },
      ],
    };
  }

  if (view === 'tools') {
    return {
      view: 'tools',
      path: '/tools',
      canonicalUrl: `${SITE_ORIGIN}/tools`,
      title: 'All Calculators & Tools – GAULE Calculator',
      description:
        'Explore 30+ free offline calculators in GAULE Calculator: Milk Ledger, Village Byaj, Gold & Silver, EMI, SIP, VAT, Land, Nepali Patro & QR tools.',
      robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
      isPublicIndexable: true,
      httpStatus: 200,
      ogType: 'website',
      ogLocale,
      htmlLang,
      imageUrl: SITE_OG_IMAGE_URL,
      imageAlt: 'GAULE Calculator All Tools Directory',
      breadcrumbs: [
        { name: 'Home', url: `${SITE_ORIGIN}/` },
        { name: 'All Calculators', url: `${SITE_ORIGIN}/tools` },
      ],
    };
  }

  if (view === 'privacy') {
    return {
      view: 'privacy',
      path: '/privacy',
      canonicalUrl: `${SITE_ORIGIN}/privacy`,
      title: 'Privacy Policy – GAULE Calculator',
      description:
        'Read how GAULE Calculator protects your privacy with offline-first device storage, optional encrypted cloud sync, and zero third-party data selling.',
      robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
      isPublicIndexable: true,
      httpStatus: 200,
      ogType: 'article',
      ogLocale,
      htmlLang,
      imageUrl: SITE_OG_IMAGE_URL,
      imageAlt: 'GAULE Calculator Privacy Policy',
      breadcrumbs: [
        { name: 'Home', url: `${SITE_ORIGIN}/` },
        { name: 'Privacy Policy', url: `${SITE_ORIGIN}/privacy` },
      ],
    };
  }

  if (view === 'hamro_pasal') {
    return {
      view: 'hamro_pasal',
      path: '/hamro-pasal',
      canonicalUrl: `${SITE_ORIGIN}/hamro-pasal`,
      title: 'Hamro Pasal POS & Khata – GAULE Calculator',
      description:
        'Manage retail shop billing, restaurant orders, inventory, expenses, and customer Udharo Khata offline with Hamro Pasal by GAULE Calculator.',
      robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
      isPublicIndexable: true,
      httpStatus: 200,
      ogType: 'website',
      ogLocale,
      htmlLang,
      imageUrl: SITE_OG_IMAGE_URL,
      imageAlt: 'Hamro Pasal POS by GAULE Calculator',
      breadcrumbs: [
        { name: 'Home', url: `${SITE_ORIGIN}/` },
        { name: 'All Calculators', url: `${SITE_ORIGIN}/tools` },
        { name: 'Hamro Pasal', url: `${SITE_ORIGIN}/hamro-pasal` },
      ],
    };
  }

  if (view.startsWith('tool_')) {
    const toolId = view.slice('tool_'.length);
    const tool = findCalculatorById(toolId);
    if (tool) {
      const toolName = getToolName(tool, language);
      const toolDesc = getToolDesc(tool, language);
      const path = `/tools/${tool.id}`;
      return {
        view,
        path,
        canonicalUrl: `${SITE_ORIGIN}${path}`,
        title: buildMetaTitle(toolName),
        description: clampMetaDescription(
          `${toolDesc}. Works 100% offline with instant calculations on ${SITE_NAME}.`
        ),
        robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
        isPublicIndexable: true,
        httpStatus: 200,
        ogType: 'website',
        ogLocale,
        htmlLang,
        imageUrl: SITE_OG_IMAGE_URL,
        imageAlt: `${toolName} – ${SITE_NAME}`,
        breadcrumbs: [
          { name: 'Home', url: `${SITE_ORIGIN}/` },
          { name: 'All Calculators', url: `${SITE_ORIGIN}/tools` },
          { name: toolName, url: `${SITE_ORIGIN}${path}` },
        ],
        tool,
      };
    }
  }

  return {
    view: 'home',
    path: '/',
    canonicalUrl: `${SITE_ORIGIN}/`,
    title: DEFAULT_SEO_TITLE,
    description: DEFAULT_SEO_DESCRIPTION,
    robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    isPublicIndexable: true,
    httpStatus: 200,
    ogType: 'website',
    ogLocale,
    htmlLang,
    imageUrl: SITE_OG_IMAGE_URL,
    imageAlt: `${SITE_NAME} Logo`,
    breadcrumbs: [{ name: 'Home', url: `${SITE_ORIGIN}/` }],
  };
}

export function buildStructuredDataJsonLd(meta: SeoMetadata): Record<string, unknown> {
  const organizationNode = {
    '@type': 'Organization',
    '@id': `${SITE_ORIGIN}/#organization`,
    name: SITE_NAME,
    alternateName: 'Ghaule Calculator',
    url: `${SITE_ORIGIN}/`,
    logo: {
      '@type': 'ImageObject',
      url: SITE_LOGO_URL,
      width: 512,
      height: 512,
    },
  };

  const websiteNode = {
    '@type': 'WebSite',
    '@id': `${SITE_ORIGIN}/#website`,
    url: `${SITE_ORIGIN}/`,
    name: SITE_NAME,
    description: DEFAULT_SEO_DESCRIPTION,
    inLanguage: ['en', 'ne', 'hi', 'bho', 'mai'],
    publisher: {
      '@id': `${SITE_ORIGIN}/#organization`,
    },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE_ORIGIN}/tools?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };

  const breadcrumbNode = {
    '@type': 'BreadcrumbList',
    '@id': `${meta.canonicalUrl}#breadcrumb`,
    itemListElement: meta.breadcrumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: crumb.url,
    })),
  };

  const webPageNode = {
    '@type': 'WebPage',
    '@id': `${meta.canonicalUrl}#webpage`,
    url: meta.canonicalUrl,
    name: meta.title,
    description: meta.description,
    inLanguage: meta.htmlLang,
    isPartOf: {
      '@id': `${SITE_ORIGIN}/#website`,
    },
    breadcrumb: {
      '@id': `${meta.canonicalUrl}#breadcrumb`,
    },
  };

  const graph: Array<Record<string, unknown>> = [
    organizationNode,
    websiteNode,
    webPageNode,
    breadcrumbNode,
  ];

  if (meta.isPublicIndexable && meta.view !== 'privacy') {
    const featureList = meta.tool
      ? [meta.tool.nameEn, meta.tool.descEn, '100% Offline Support', 'Multilingual Nepal UI']
      : [
          'Milk Ledger & Dairy Calculator (Doodh)',
          'Village Monthly Interest Calculator (Byaj)',
          'Nepal Gold & Silver Tola-Aana-Gram Calculator',
          'Price to Weight & Shop Billing Tools',
          'Construction & Land CFT/Rebar Calculators',
          'Nepali Patro & BS-AD Date Converter',
          'Offline QR Code Generator & Scanner',
        ];

    graph.push({
      '@type': 'SoftwareApplication',
      '@id': `${meta.canonicalUrl}#software`,
      name: meta.tool ? `${meta.tool.nameEn} – ${SITE_NAME}` : SITE_NAME,
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'Web, Android, PWA',
      url: meta.canonicalUrl,
      description: meta.description,
      image: SITE_OG_IMAGE_URL,
      inLanguage: ['en', 'ne', 'hi', 'bho', 'mai'],
      publisher: {
        '@id': `${SITE_ORIGIN}/#organization`,
      },
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'NPR',
      },
      featureList,
    });
  }

  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  };
}

export interface PublicSitemapEntry {
  loc: string;
  changefreq: 'daily' | 'weekly' | 'monthly';
  priority: string;
  title: string;
  description: string;
}

export function getPublicSitemapEntries(): PublicSitemapEntry[] {
  const staticEntries: PublicSitemapEntry[] = [
    {
      loc: `${SITE_ORIGIN}/`,
      changefreq: 'weekly',
      priority: '1.0',
      title: DEFAULT_SEO_TITLE,
      description: DEFAULT_SEO_DESCRIPTION,
    },
    {
      loc: `${SITE_ORIGIN}/tools`,
      changefreq: 'weekly',
      priority: '0.9',
      title: 'All Calculators & Tools – GAULE Calculator',
      description:
        'Directory of 30+ free offline calculators for Nepal including dairy, village interest, gold & silver, construction, Nepali Patro, and QR tools.',
    },
    {
      loc: `${SITE_ORIGIN}/hamro-pasal`,
      changefreq: 'weekly',
      priority: '0.8',
      title: 'Hamro Pasal POS & Khata – GAULE Calculator',
      description:
        'Offline shop billing, inventory, expense tracking, and customer Udharo Khata suite.',
    },
    {
      loc: `${SITE_ORIGIN}/privacy`,
      changefreq: 'monthly',
      priority: '0.5',
      title: 'Privacy Policy – GAULE Calculator',
      description:
        'Privacy policy and offline-first data protection practices for GAULE Calculator.',
    },
  ];

  const toolEntries: PublicSitemapEntry[] = ALL_CALCULATORS.map((tool) => ({
    loc: `${SITE_ORIGIN}/tools/${tool.id}`,
    changefreq: 'monthly',
    priority: tool.isPopular ? '0.8' : '0.7',
    title: `${tool.nameEn} – ${SITE_NAME}`,
    description: tool.descEn,
  }));

  return [...staticEntries, ...toolEntries];
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function generateSitemapXml(lastmodDate?: string): string {
  const lastmod = lastmodDate || new Date().toISOString().slice(0, 10);
  const entries = getPublicSitemapEntries();
  const urlElements = entries
    .map(
      (entry) => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    <lastmod>${escapeXml(lastmod)}</lastmod>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlElements}
</urlset>
`;
}

export function generateRobotsTxt(): string {
  return `# robots.txt for GAULE Calculator (${SITE_ORIGIN})

User-agent: *
Allow: /
Allow: /tools
Allow: /tools/
Allow: /privacy
Allow: /hamro-pasal

# Private user data, account sync & confidential admin routes
Disallow: /admin
Disallow: /admin_panel
Disallow: /admin-panel
Disallow: /api/
Disallow: /notebook
Disallow: /notebook-dudh
Disallow: /notebook-car
Disallow: /history
Disallow: /recycle-bin
Disallow: /settings
Disallow: /backup-restore
Disallow: /connected-devices
Disallow: /storage-monitor
Disallow: /version-history
Disallow: /data-manager
Disallow: /data-migration
Disallow: /shared-hisab
Disallow: /shared/
Disallow: /auth-relay.html

# AI Search & LLM Crawlers (Public pages allowed, private routes disallowed)
User-agent: OAI-SearchBot
Allow: /
Disallow: /admin
Disallow: /api/
Disallow: /notebook
Disallow: /history
Disallow: /settings
Disallow: /shared-hisab
Disallow: /shared/

User-agent: GPTBot
Allow: /
Disallow: /admin
Disallow: /api/
Disallow: /notebook
Disallow: /history
Disallow: /settings
Disallow: /shared-hisab
Disallow: /shared/

User-agent: ClaudeBot
Allow: /
Disallow: /admin
Disallow: /api/
Disallow: /notebook
Disallow: /history
Disallow: /settings
Disallow: /shared-hisab
Disallow: /shared/

User-agent: PerplexityBot
Allow: /
Disallow: /admin
Disallow: /api/
Disallow: /notebook
Disallow: /history
Disallow: /settings
Disallow: /shared-hisab
Disallow: /shared/

User-agent: Google-Extended
Allow: /
Disallow: /admin
Disallow: /api/
Disallow: /notebook
Disallow: /history
Disallow: /settings
Disallow: /shared-hisab
Disallow: /shared/

Sitemap: ${SITE_ORIGIN}/sitemap.xml
`;
}

export function generateLlmsTxt(): string {
  const byCategory: Record<string, CalculatorMeta[]> = {};
  for (const tool of ALL_CALCULATORS) {
    if (!byCategory[tool.categoryNameEn]) {
      byCategory[tool.categoryNameEn] = [];
    }
    byCategory[tool.categoryNameEn].push(tool);
  }

  const categorySections = Object.entries(byCategory)
    .map(([categoryName, tools]) => {
      const lines = tools.map(
        (tool) => `- [${tool.nameEn}](${SITE_ORIGIN}/tools/${tool.id}): ${tool.descEn}`
      );
      return `### ${categoryName}\n${lines.join('\n')}`;
    })
    .join('\n\n');

  return `# GAULE Calculator

> GAULE Calculator (${SITE_ORIGIN}) is a free, offline-first Nepal calculator hub and rural utility web application supporting English, Nepali, Hindi, Bhojpuri, and Maithili. It provides 30+ practical calculators for dairy farming, village interest (Byaj), gold and silver jewelry (Tola/Aana/Laal/Gram), retail shop billing, construction materials, Nepali Bikram Sambat calendar (Patro), and QR utilities.

## Core Public Pages

- [Home](${SITE_ORIGIN}/): Main dashboard with quick access to popular Nepal calculators and multilingual search.
- [All Calculators & Tools](${SITE_ORIGIN}/tools): Complete directory of 30+ offline calculators organized by category.
- [Hamro Pasal POS & Khata](${SITE_ORIGIN}/hamro-pasal): Shop counter billing, restaurant order management, inventory, and Udharo Khata tools.
- [Privacy Policy](${SITE_ORIGIN}/privacy): Offline-first local storage policy, user control, and data privacy commitments.

## Key Capabilities & Supported Languages

- **Languages**: English (en), Nepali (ne), Hindi (hi), Bhojpuri (bho), Maithili (mai)
- **Currencies**: NPR (Nepalese Rupee), INR (Indian Rupee)
- **Offline Architecture**: Works offline in browsers, PWAs, and Android WebView with local storage and optional user-initiated cloud backup.
- **Zero Public Exposure of Private Records**: Personal ledgers, calculation histories, shared hisab tokens, and admin pages are strictly private and excluded from crawling/indexing.

## Public Calculators by Category

${categorySections}

## Crawler & Sitemap References

- Sitemap: ${SITE_ORIGIN}/sitemap.xml
- Robots Policy: ${SITE_ORIGIN}/robots.txt
`;
}

export function generateAiTxt(): string {
  return `# ai.txt for GAULE Calculator (${SITE_ORIGIN})
# Specification: AI crawler permissions and discovery references

User-Agent: *
Allow: /
Allow: /tools
Allow: /tools/
Allow: /privacy
Allow: /hamro-pasal

Disallow: /admin
Disallow: /admin_panel
Disallow: /admin-panel
Disallow: /api/
Disallow: /notebook
Disallow: /notebook-dudh
Disallow: /notebook-car
Disallow: /history
Disallow: /recycle-bin
Disallow: /settings
Disallow: /backup-restore
Disallow: /connected-devices
Disallow: /storage-monitor
Disallow: /version-history
Disallow: /data-manager
Disallow: /data-migration
Disallow: /shared-hisab
Disallow: /shared/

LLMs: ${SITE_ORIGIN}/llms.txt
Sitemap: ${SITE_ORIGIN}/sitemap.xml
`;
}
