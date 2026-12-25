/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Generates production public/sitemap.xml, public/robots.txt, public/llms.txt,
 * and public/ai.txt from src/seo/seoConfig.ts.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  generateAiTxt,
  generateLlmsTxt,
  generateRobotsTxt,
  generateSitemapXml,
} from '../src/seo/seoConfig';

const publicDir = path.resolve(process.cwd(), 'public');
fs.mkdirSync(publicDir, { recursive: true });

const today = new Date().toISOString().slice(0, 10);

fs.writeFileSync(path.join(publicDir, 'sitemap.xml'), generateSitemapXml(today), 'utf8');
fs.writeFileSync(path.join(publicDir, 'robots.txt'), generateRobotsTxt(), 'utf8');
fs.writeFileSync(path.join(publicDir, 'llms.txt'), generateLlmsTxt(), 'utf8');
fs.writeFileSync(path.join(publicDir, 'ai.txt'), generateAiTxt(), 'utf8');

console.log('✅ Generated public/sitemap.xml, public/robots.txt, public/llms.txt, and public/ai.txt');
