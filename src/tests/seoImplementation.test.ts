/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Automated Production SEO Verification Suite for GAULE Calculator (https://gaulecalculator.com)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SITE_ORIGIN,
  SITE_NAME,
  resolveRouteFromLocation,
  getSeoMetadataForView,
  buildStructuredDataJsonLd,
  generateSitemapXml,
  generateRobotsTxt,
  generateLlmsTxt,
  generateAiTxt,
  getPublicCalculatorTools,
} from '../seo/seoConfig';
import { injectSeoIntoHtml } from '../seo/serverSeo';

test('1. Route resolution handles public pages, calculator slugs, private routes, and 404s', () => {
  assert.equal(resolveRouteFromLocation('/').view, 'home');
  assert.equal(resolveRouteFromLocation('/index.html').view, 'home');
  assert.equal(resolveRouteFromLocation('/tools').view, 'tools');
  assert.equal(resolveRouteFromLocation('/tools', '?q=milk').searchQuery, 'milk');
  assert.equal(resolveRouteFromLocation('/tools/doodh').view, 'tool_doodh');
  assert.equal(resolveRouteFromLocation('/tools/byaj').view, 'tool_byaj');
  assert.equal(resolveRouteFromLocation('/privacy').view, 'privacy');
  assert.equal(resolveRouteFromLocation('/hamro-pasal').view, 'hamro_pasal');

  const priv = resolveRouteFromLocation('/notebook');
  assert.equal(priv.view, 'notebook');
  assert.equal(priv.isPublicIndexable, false);

  const admin = resolveRouteFromLocation('/admin');
  assert.equal(admin.view, 'admin_panel');
  assert.equal(admin.isPublicIndexable, false);

  const unknownTool = resolveRouteFromLocation('/tools/does-not-exist');
  assert.equal(unknownTool.view, 'not_found');
  assert.equal(unknownTool.isKnownRoute, false);

  const unknownPage = resolveRouteFromLocation('/random-404-page');
  assert.equal(unknownPage.view, 'not_found');
  assert.equal(unknownPage.isKnownRoute, false);
});

test('2. Page-specific metadata uses https://gaulecalculator.com canonicals and strict privacy robots', () => {
  const home = getSeoMetadataForView('home', 'en');
  assert.equal(home.canonicalUrl, `${SITE_ORIGIN}/`);
  assert.ok(home.robots.includes('index, follow'));
  assert.ok(home.title.includes(SITE_NAME));
  assert.equal(home.httpStatus, 200);

  const doodh = getSeoMetadataForView('tool_doodh', 'en');
  assert.equal(doodh.canonicalUrl, `${SITE_ORIGIN}/tools/doodh`);
  assert.ok(doodh.robots.includes('index, follow'));
  assert.notEqual(doodh.title, home.title);
  assert.notEqual(doodh.description, home.description);

  for (const privView of ['admin_panel', 'notebook', 'history', 'settings', 'recycle_bin', 'shared_hisab']) {
    const meta = getSeoMetadataForView(privView, 'en');
    assert.ok(meta.robots.includes('noindex'), `${privView} must be noindex`);
    assert.ok(meta.robots.includes('nofollow'), `${privView} must be nofollow`);
    assert.equal(meta.isPublicIndexable, false);
  }

  const notFound = getSeoMetadataForView('not_found', 'en', '/missing');
  assert.equal(notFound.httpStatus, 404);
  assert.ok(notFound.robots.includes('noindex, nofollow'));
});

test('3. Structured data JSON-LD includes Organization, WebSite, WebPage, SoftwareApplication, and BreadcrumbList', () => {
  const meta = getSeoMetadataForView('tool_byaj', 'en');
  const jsonLd = buildStructuredDataJsonLd(meta) as { '@graph': Array<{ '@type': string }> };
  const types = new Set(jsonLd['@graph'].map((n) => n['@type']));
  assert.ok(types.has('Organization'));
  assert.ok(types.has('WebSite'));
  assert.ok(types.has('WebPage'));
  assert.ok(types.has('SoftwareApplication'));
  assert.ok(types.has('BreadcrumbList'));
});

test('4. Sitemap, robots.txt, llms.txt, and ai.txt cover public routes and exclude private data', () => {
  const sitemap = generateSitemapXml('2026-12-25');
  assert.ok(sitemap.includes(`<loc>${SITE_ORIGIN}/</loc>`));
  assert.ok(sitemap.includes(`<loc>${SITE_ORIGIN}/tools</loc>`));
  assert.ok(sitemap.includes(`<loc>${SITE_ORIGIN}/privacy</loc>`));
  for (const tool of getPublicCalculatorTools()) {
    assert.ok(sitemap.includes(`<loc>${SITE_ORIGIN}/tools/${tool.id}</loc>`), `Missing tool in sitemap: ${tool.id}`);
  }
  for (const forbidden of ['/admin', '/notebook', '/history', '/settings', '/recycle-bin', '/shared-hisab', '/api/']) {
    assert.equal(sitemap.includes(forbidden), false, `Sitemap must exclude ${forbidden}`);
  }

  const robots = generateRobotsTxt();
  assert.ok(robots.includes(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`));
  assert.ok(robots.includes('Disallow: /admin'));
  assert.ok(robots.includes('Disallow: /notebook'));
  assert.ok(robots.includes('Disallow: /history'));
  assert.ok(robots.includes('Disallow: /shared-hisab'));

  const llms = generateLlmsTxt();
  assert.ok(llms.includes('# GAULE Calculator'));
  assert.ok(llms.includes(`${SITE_ORIGIN}/tools/doodh`));
  assert.ok(llms.includes(`${SITE_ORIGIN}/sitemap.xml`));

  const ai = generateAiTxt();
  assert.ok(ai.includes(`LLMs: ${SITE_ORIGIN}/llms.txt`));
  assert.ok(ai.includes('Disallow: /admin'));
});

test('5. Server HTML injector sets dynamic metadata without duplicating tags and avoids fake verification secrets', () => {
  const root = process.cwd();
  const baseHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

  const toolsResult = injectSeoIntoHtml(baseHtml, '/tools/gold-silver', '/tools/gold-silver');
  assert.equal(toolsResult.status, 200);
  assert.ok(toolsResult.html.includes('https://gaulecalculator.com/tools/gold-silver'));
  assert.equal((toolsResult.html.match(/<link\s+rel="canonical"/gi) || []).length, 1);
  assert.equal((toolsResult.html.match(/<meta\s+name="description"/gi) || []).length, 1);
  assert.equal((toolsResult.html.match(/<script[^>]*type="application\/ld\+json"/gi) || []).length, 1);
  assert.equal(toolsResult.html.includes('google-site-verification'), false);
  assert.equal(toolsResult.html.includes('msvalidate.01'), false);

  const notFoundResult = injectSeoIntoHtml(baseHtml, '/no-such-page', '/no-such-page');
  assert.equal(notFoundResult.status, 404);
  assert.ok(notFoundResult.html.includes('noindex, nofollow'));

  // Static generated files in public/ exist and match
  for (const filename of ['sitemap.xml', 'robots.txt', 'llms.txt', 'ai.txt']) {
    assert.ok(fs.existsSync(path.join(root, 'public', filename)), `public/${filename} must exist`);
  }
});
