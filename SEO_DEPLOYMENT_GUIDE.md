# GAULE Calculator – Production SEO Deployment & Verification Guide

Official Domain: `https://gaulecalculator.com`  
Website Name: **GAULE Calculator**

---

## 1. Implemented SEO Architecture

- **Dynamic Page-Specific Metadata (`src/seo/seoConfig.ts`, `src/seo/useSeoMeta.ts`, `src/seo/serverSeo.ts`)**:
  - Unique `<title>`, `<meta name="description">`, `<link rel="canonical">`, Open Graph (`og:*`), Twitter/X Cards (`twitter:*`), and `<html lang="...">` on both initial server HTML and client navigation.
  - Zero duplicate meta tags or canonical tags.
- **Search-Engine-Friendly Public URLs**:
  - `/` (Home Dashboard)
  - `/tools` (All Calculators Directory, also supports `/tools?q=...` for Schema.org `SearchAction`)
  - `/tools/<calculator-id>` (31 dedicated public calculator URLs such as `/tools/doodh`, `/tools/byaj`, `/tools/gold-silver`, `/tools/price-weight`, `/tools/nepali-patro`, etc.)
  - `/hamro-pasal` (Hamro Pasal POS & Khata)
  - `/privacy` (Public Privacy Policy)
- **Crawler & AI Discovery Files (generated into `public/` & served dynamically by `server.ts`)**:
  - `https://gaulecalculator.com/sitemap.xml`
  - `https://gaulecalculator.com/robots.txt`
  - `https://gaulecalculator.com/llms.txt`
  - `https://gaulecalculator.com/ai.txt`
- **Structured Data (`application/ld+json`)**:
  - Valid Schema.org `@graph` containing `Organization`, `WebSite` (with `SearchAction`), `WebPage`, `SoftwareApplication`, and `BreadcrumbList`.
- **Privacy & Security Isolation**:
  - Private routes (`/admin`, `/admin_panel`, `/notebook`, `/history`, `/recycle-bin`, `/settings`, `/backup-restore`, `/connected-devices`, `/storage-monitor`, `/version-history`, `/data-manager`, `/data-migration`, `/shared-hisab`, `/shared/*`, `/api/*`, `/auth-relay.html`) are disallowed in `robots.txt`, excluded from `sitemap.xml`, marked `noindex, nofollow, noarchive` in HTML `<head>`, and sent with `X-Robots-Tag: noindex, nofollow, noarchive`.
  - Unknown URLs render `NotFoundView` with `noindex, nofollow` and return HTTP `404` from `server.ts`.

---

## 2. Google Search Console Verification & Sitemap Submission

> No placeholder or fabricated verification codes are included in the repository. Add your real token from Google Search Console using either option below.

### Option A: HTML Meta Tag (Environment Variable)
1. Open [Google Search Console](https://search.google.com/search-console) and add property `https://gaulecalculator.com` (URL prefix) or `gaulecalculator.com` (Domain).
2. Choose **HTML tag** verification and copy only the `content` token value.
3. Set in your production environment (Node/Express):
   ```bash
   GOOGLE_SITE_VERIFICATION=your-real-google-token
   ```
   *(If deploying static-only hosting like Firebase Hosting without Node SSR, also set `VITE_GOOGLE_SITE_VERIFICATION=your-real-google-token` before `npm run build`, or add the verification file under `public/` using Option B.)*

### Option B: Google HTML Verification File
1. Download the `googleXXXXXXXXXXXXXXXX.html` file from Google Search Console.
2. Either:
   - Place the downloaded file directly inside `public/googleXXXXXXXXXXXXXXXX.html` before `npm run build` (works on both Firebase Hosting and Express), **or**
   - Set `GOOGLE_VERIFICATION_FILE=googleXXXXXXXXXXXXXXXX.html` in your Express server environment.
3. Verify it loads at `https://gaulecalculator.com/googleXXXXXXXXXXXXXXXX.html`.

### Submitting Sitemap to Google
1. In Google Search Console, go to **Indexing → Sitemaps**.
2. Enter:
   ```
   https://gaulecalculator.com/sitemap.xml
   ```
3. Click **Submit** and verify status shows **Success**.

---

## 3. Bing Webmaster Tools Verification & Sitemap Submission

### Option A: Meta Tag (`msvalidate.01`)
1. Open [Bing Webmaster Tools](https://www.bing.com/webmasters) and add `https://gaulecalculator.com` (or import from Google Search Console).
2. Copy the `msvalidate.01` `content` token and set:
   ```bash
   BING_SITE_VERIFICATION=your-real-bing-token
   ```
   *(For static-only builds, also set `VITE_BING_SITE_VERIFICATION=your-real-bing-token` before `npm run build`.)*

### Option B: `BingSiteAuth.xml` File
1. Download `BingSiteAuth.xml` from Bing Webmaster Tools.
2. Either:
   - Save it to `public/BingSiteAuth.xml` before `npm run build`, **or**
   - Set `BING_VERIFICATION_USER_ID=your-real-bing-user-id` in your Express server environment so `/BingSiteAuth.xml` is served dynamically.
3. Submit `https://gaulecalculator.com/sitemap.xml` under **Sitemaps** in Bing Webmaster Tools.

---

## 4. Build, Regenerate & Deploy Commands

```bash
# Regenerate public/sitemap.xml, robots.txt, llms.txt, and ai.txt
npm run seo:generate

# Full production build (automatically regenerates SEO files before Vite build)
npm run build

# Start Node/Express full-stack server (serves dist/ + dynamic SEO & HTTP 404s)
npm start

# Optional: Deploy to Firebase Hosting (dist/ includes sitemap.xml, robots.txt, llms.txt, ai.txt)
firebase deploy --only hosting
```
