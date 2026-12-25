/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Server-side HTML SEO metadata & JSON-LD injector for Node/Express.
 * Ensures non-JS crawlers, social preview bots, and HTTP 404 checks receive
 * exact page-specific metadata without duplicating tags or exposing secrets.
 */

import {
  buildStructuredDataJsonLd,
  getSeoMetadataForView,
  resolveRouteFromLocation,
  SITE_NAME,
} from './seoConfig';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function replaceOrInsertHeadTag(
  html: string,
  pattern: RegExp,
  replacementTag: string
): string {
  if (pattern.test(html)) {
    let first = true;
    return html.replace(pattern, () => {
      if (first) {
        first = false;
        return replacementTag;
      }
      return '';
    });
  }
  return html.replace(/<\/head>/i, `  ${replacementTag}\n  </head>`);
}

export function isPageHtmlRequest(reqPath: string, acceptHeader?: string): boolean {
  if (!reqPath) return false;
  if (
    reqPath.startsWith('/api/') ||
    reqPath.startsWith('/src/') ||
    reqPath.startsWith('/@') ||
    reqPath.startsWith('/assets/') ||
    reqPath.startsWith('/node_modules/') ||
    reqPath.startsWith('/downloads/')
  ) {
    return false;
  }
  if (
    reqPath === '/auth-relay.html' ||
    reqPath === '/sitemap.xml' ||
    reqPath === '/robots.txt' ||
    reqPath === '/llms.txt' ||
    reqPath === '/ai.txt' ||
    reqPath === '/BingSiteAuth.xml' ||
    /^\/google[a-zA-Z0-9_-]+\.html$/.test(reqPath)
  ) {
    return false;
  }
  // Skip requests for static files with extensions (except / and /index.html)
  if (reqPath !== '/' && reqPath !== '/index.html' && /\.[a-zA-Z0-9]{1,8}$/.test(reqPath)) {
    return false;
  }
  if (acceptHeader && !acceptHeader.includes('text/html') && !acceptHeader.includes('*/*')) {
    return false;
  }
  return true;
}

export function injectSeoIntoHtml(
  rawHtml: string,
  reqPath: string,
  rawUrl = ''
): { html: string; status: number } {
  const queryIndex = rawUrl.indexOf('?');
  const search = queryIndex >= 0 ? rawUrl.slice(queryIndex) : '';
  const route = resolveRouteFromLocation(reqPath, search);
  const meta = getSeoMetadataForView(route.view, 'en', reqPath);

  let html = rawHtml;
  html = html.replace(/<html\b([^>]*?)\blang="[^"]*"/i, `<html$1lang="${escapeHtmlAttr(meta.htmlLang)}"`);

  html = replaceOrInsertHeadTag(
    html,
    /<title>[\s\S]*?<\/title>/gi,
    `<title>${escapeHtmlText(meta.title)}</title>`
  );

  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+name="description"[^>]*>/gi,
    `<meta name="description" content="${escapeHtmlAttr(meta.description)}" />`
  );

  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+name="robots"[^>]*>/gi,
    `<meta name="robots" content="${escapeHtmlAttr(meta.robots)}" />`
  );

  html = replaceOrInsertHeadTag(
    html,
    /<link\s+rel="canonical"[^>]*>/gi,
    `<link rel="canonical" href="${escapeHtmlAttr(meta.canonicalUrl)}" />`
  );

  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+property="og:type"[^>]*>/gi,
    `<meta property="og:type" content="${escapeHtmlAttr(meta.ogType)}" />`
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+property="og:site_name"[^>]*>/gi,
    `<meta property="og:site_name" content="${escapeHtmlAttr(SITE_NAME)}" />`
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+property="og:title"[^>]*>/gi,
    `<meta property="og:title" content="${escapeHtmlAttr(meta.title)}" />`
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+property="og:description"[^>]*>/gi,
    `<meta property="og:description" content="${escapeHtmlAttr(meta.description)}" />`
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+property="og:url"[^>]*>/gi,
    `<meta property="og:url" content="${escapeHtmlAttr(meta.canonicalUrl)}" />`
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+property="og:image"[^>]*>/gi,
    `<meta property="og:image" content="${escapeHtmlAttr(meta.imageUrl)}" />`
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+property="og:image:alt"[^>]*>/gi,
    `<meta property="og:image:alt" content="${escapeHtmlAttr(meta.imageAlt)}" />`
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+property="og:locale"[^>]*>/gi,
    `<meta property="og:locale" content="${escapeHtmlAttr(meta.ogLocale)}" />`
  );

  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+name="twitter:card"[^>]*>/gi,
    `<meta name="twitter:card" content="summary_large_image" />`
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+name="twitter:title"[^>]*>/gi,
    `<meta name="twitter:title" content="${escapeHtmlAttr(meta.title)}" />`
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+name="twitter:description"[^>]*>/gi,
    `<meta name="twitter:description" content="${escapeHtmlAttr(meta.description)}" />`
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+name="twitter:image"[^>]*>/gi,
    `<meta name="twitter:image" content="${escapeHtmlAttr(meta.imageUrl)}" />`
  );
  html = replaceOrInsertHeadTag(
    html,
    /<meta\s+name="twitter:image:alt"[^>]*>/gi,
    `<meta name="twitter:image:alt" content="${escapeHtmlAttr(meta.imageAlt)}" />`
  );

  const googleVerification = String(process.env.GOOGLE_SITE_VERIFICATION || '').trim();
  if (googleVerification) {
    html = replaceOrInsertHeadTag(
      html,
      /<meta\s+name="google-site-verification"[^>]*>/gi,
      `<meta name="google-site-verification" content="${escapeHtmlAttr(googleVerification)}" />`
    );
  }

  const bingVerification = String(process.env.BING_SITE_VERIFICATION || '').trim();
  if (bingVerification) {
    html = replaceOrInsertHeadTag(
      html,
      /<meta\s+name="msvalidate\.01"[^>]*>/gi,
      `<meta name="msvalidate.01" content="${escapeHtmlAttr(bingVerification)}" />`
    );
  }

  const jsonLd = JSON.stringify(buildStructuredDataJsonLd(meta)).replace(/<\/script/gi, '<\\/script');
  html = replaceOrInsertHeadTag(
    html,
    /<script[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/gi,
    `<script id="gaule-structured-data" type="application/ld+json">${jsonLd}</script>`
  );

  return {
    html,
    status: meta.httpStatus,
  };
}
