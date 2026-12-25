/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Dynamically synchronizes document.title, canonical URL, robots directives,
 * Open Graph, Twitter/X Card, and JSON-LD structured data for the active route.
 */

import { useEffect } from 'react';
import { Language } from '../types';
import {
  buildStructuredDataJsonLd,
  getSeoMetadataForView,
  SITE_NAME,
} from './seoConfig';

function upsertMetaByName(name: string, content: string): void {
  const existing = Array.from(
    document.head.querySelectorAll<HTMLMetaElement>(`meta[name="${name}"]`)
  );
  let el = existing[0];
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('name', name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
  for (let i = 1; i < existing.length; i += 1) {
    existing[i].remove();
  }
}

function upsertMetaByProperty(property: string, content: string): void {
  const existing = Array.from(
    document.head.querySelectorAll<HTMLMetaElement>(`meta[property="${property}"]`)
  );
  let el = existing[0];
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('property', property);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
  for (let i = 1; i < existing.length; i += 1) {
    existing[i].remove();
  }
}

function upsertCanonicalLink(href: string): void {
  const existing = Array.from(
    document.head.querySelectorAll<HTMLLinkElement>('link[rel="canonical"]')
  );
  let el = existing[0];
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
  for (let i = 1; i < existing.length; i += 1) {
    existing[i].remove();
  }
}

function upsertStructuredData(payload: Record<string, unknown>): void {
  const existing = Array.from(
    document.head.querySelectorAll<HTMLScriptElement>(
      'script[type="application/ld+json"]'
    )
  );
  let scriptEl = existing.find((el) => el.id === 'gaule-structured-data') || existing[0];
  if (!scriptEl) {
    scriptEl = document.createElement('script');
    scriptEl.type = 'application/ld+json';
    scriptEl.id = 'gaule-structured-data';
    document.head.appendChild(scriptEl);
  } else {
    scriptEl.id = 'gaule-structured-data';
  }
  scriptEl.textContent = JSON.stringify(payload);
  for (const el of existing) {
    if (el !== scriptEl) {
      el.remove();
    }
  }
}

export function useSeoMeta(currentView: string, language: Language): void {
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const meta = getSeoMetadataForView(
      currentView,
      language,
      window.location.pathname
    );

    document.documentElement.lang = meta.htmlLang;
    document.title = meta.title;

    upsertMetaByName('description', meta.description);
    upsertMetaByName('robots', meta.robots);
    upsertCanonicalLink(meta.canonicalUrl);

    // Open Graph metadata
    upsertMetaByProperty('og:type', meta.ogType);
    upsertMetaByProperty('og:site_name', SITE_NAME);
    upsertMetaByProperty('og:title', meta.title);
    upsertMetaByProperty('og:description', meta.description);
    upsertMetaByProperty('og:url', meta.canonicalUrl);
    upsertMetaByProperty('og:image', meta.imageUrl);
    upsertMetaByProperty('og:image:alt', meta.imageAlt);
    upsertMetaByProperty('og:locale', meta.ogLocale);

    // Twitter/X Card metadata
    upsertMetaByName('twitter:card', 'summary_large_image');
    upsertMetaByName('twitter:title', meta.title);
    upsertMetaByName('twitter:description', meta.description);
    upsertMetaByName('twitter:image', meta.imageUrl);
    upsertMetaByName('twitter:image:alt', meta.imageAlt);

    // Optional build-time verification tags (never fabricated)
    const googleCode = String(import.meta.env.VITE_GOOGLE_SITE_VERIFICATION || '').trim();
    if (googleCode) {
      upsertMetaByName('google-site-verification', googleCode);
    }
    const bingCode = String(import.meta.env.VITE_BING_SITE_VERIFICATION || '').trim();
    if (bingCode) {
      upsertMetaByName('msvalidate.01', bingCode);
    }

    // Structured data JSON-LD
    upsertStructuredData(buildStructuredDataJsonLd(meta));
  }, [currentView, language]);
}
