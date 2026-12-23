/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * MANDATORY VERIFICATION TEST SUITE FOR:
 * 1. Full HD Offline Document Scanner (Vision CV, Multi-Page PDF, 50 MB Local Storage, Isolation)
 * 2. Offline QR Generator (All 7 types, custom colors/contrast)
 * 3. Offline QR Scanner (jsQR round-trip decode, Gallery/Camera decode, URL Security & Wi-Fi Privacy)
 * 4. App Integration & Zero-Firebase Storage Policy Audit
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import jsQR from 'jsqr';

// Mock browser globals for Node test runtime
class MockStorage {
  private store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  clear(): void {
    this.store.clear();
  }
  get length(): number {
    return this.store.size;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
}

const mockLocalStorage = new MockStorage();
const mockSessionStorage = new MockStorage();
(globalThis as any).localStorage = mockLocalStorage;
(globalThis as any).sessionStorage = mockSessionStorage;
(globalThis as any).window = {
  location: { hostname: 'localhost', href: 'http://localhost:3000/' },
  localStorage: mockLocalStorage,
  sessionStorage: mockSessionStorage,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};

import {
  analyzeDocumentFrameRgba,
  applyDocumentFilterToRgba,
  buildMultiPagePdfBlob,
  classifyDocumentShape,
  detectDocumentQuadFromRgba,
  mapSourceQuadToObjectCoverViewport,
  removeDocumentShadowAndNoiseRgba,
  rotateRgba90,
  smoothDocumentQuad,
  warpPerspectiveRgba,
} from '../utils/docScannerVision';
import {
  deleteScannedDocument,
  formatStorageBytes,
  getScannedDocumentBlob,
  getScannerStorageStats,
  listScannedDocuments,
  renameScannedDocument,
  saveScannedDocument,
  sortAndFilterDocuments,
} from '../utils/docScannerStorage';
import {
  analyzeQrUrlSecurity,
  buildQrPayloadFromDraft,
  createEmptyQrDraft,
  getHexContrastRatio,
  parseScannedQrPayload,
} from '../utils/qrPayloadParser';
import {
  deleteGeneratedQrItem,
  deleteScannedQrItem,
  getGeneratedQrHistory,
  getScannedQrHistory,
  renameGeneratedQrItem,
  saveGeneratedQrItem,
  saveScannedQrItem,
} from '../utils/qrToolsStorage';
import { ALL_CALCULATORS, getToolDesc, getToolName } from '../data/calculatorList';
import { isValidAppView } from '../utils/navigationSession';

function makeDocumentSceneRgba(
  w: number,
  h: number,
  bounds: { x0: number; y0: number; x1: number; y1: number; skewTop?: number },
  fgRgb: [number, number, number],
  bgRgb: [number, number, number]
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  const skew = bounds.skewTop || 0;
  for (let y = 0; y < h; y++) {
    const t = (y - bounds.y0) / Math.max(1, bounds.y1 - bounds.y0);
    const leftEdge = bounds.x0 + (1 - Math.max(0, Math.min(1, t))) * skew;
    const rightEdge = bounds.x1 - (1 - Math.max(0, Math.min(1, t))) * skew;
    for (let x = 0; x < w; x++) {
      const inside = y >= bounds.y0 && y <= bounds.y1 && x >= leftEdge && x <= rightEdge;
      const o = (y * w + x) * 4;
      const src = inside ? fgRgb : bgRgb;
      rgba[o] = src[0];
      rgba[o + 1] = src[1];
      rgba[o + 2] = src[2];
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

async function runTests() {
  let passed = 0;
  const check = async (name: string, fn: () => void | Promise<void>) => {
    await fn();
    passed++;
    console.log(`✅ [PASS] ${name}`);
  };

  // -------------------------------------------------------------------------
  // TEST 1: Auto Document Edge Detection (A4, ID Card, Receipt & Tilted Perspective)
  // -------------------------------------------------------------------------
  await check('1. Auto document edge detection identifies A4, ID Card, Receipt & perspective quads', () => {
    // A4 portrait ratio (~1.41)
    const a4Rgba = makeDocumentSceneRgba(
      200,
      260,
      { x0: 35, y0: 32, x1: 165, y1: 216, skewTop: 10 },
      [246, 246, 244],
      [42, 34, 28]
    );
    const a4 = analyzeDocumentFrameRgba(a4Rgba, 200, 260);
    assert.equal(a4.detected, true, 'Expected A4 doc detected');
    assert.equal(a4.shape, 'a4', `Expected shape=a4, got ${a4.shape}`);
    assert.equal(a4.isLowLight, false);
    assert(a4.quad.tl.x > 0.15 && a4.quad.tl.x < 0.32, `TL.x=${a4.quad.tl.x}`);
    assert(a4.quad.br.x > 0.72 && a4.quad.br.x < 0.9, `BR.x=${a4.quad.br.x}`);

    // ID Card / Citizenship / License (~1.58 ratio) on wooden table
    const idRgba = makeDocumentSceneRgba(
      240,
      180,
      { x0: 30, y0: 38, x1: 210, y1: 152 },
      [198, 224, 242],
      [78, 52, 34]
    );
    const idCard = analyzeDocumentFrameRgba(idRgba, 240, 180);
    assert.equal(idCard.detected, true, 'Expected ID card detected');
    assert.equal(idCard.shape, 'id_card', `Expected id_card, got ${idCard.shape}`);

    // Narrow Thermal Receipt / Bill (>1.9 ratio)
    const receiptRgba = makeDocumentSceneRgba(
      180,
      260,
      { x0: 45, y0: 20, x1: 135, y1: 240 },
      [250, 250, 250],
      [30, 32, 36]
    );
    const receipt = analyzeDocumentFrameRgba(receiptRgba, 180, 260);
    assert.equal(receipt.detected, true, 'Expected receipt detected');
    assert.equal(receipt.shape, 'receipt', `Expected receipt, got ${receipt.shape}`);

    // Backwards-compatible helper check
    const rawQuad = detectDocumentQuadFromRgba(a4Rgba, 200, 260);
    assert.equal(classifyDocumentShape(200, 260, rawQuad), 'a4');
  });

  // -------------------------------------------------------------------------
  // TEST 1B: Low-Light Warning, Blur Warning & Object-Cover Mapping
  // -------------------------------------------------------------------------
  await check('1B. Low-light & blur warnings plus object-cover quad mapping behave accurately', () => {
    // Low light dark frame
    const darkRgba = new Uint8ClampedArray(160 * 120 * 4);
    for (let i = 0; i < darkRgba.length; i += 4) {
      darkRgba[i] = 16;
      darkRgba[i + 1] = 18;
      darkRgba[i + 2] = 20;
      darkRgba[i + 3] = 255;
    }
    const darkAnalysis = analyzeDocumentFrameRgba(darkRgba, 160, 120);
    assert.equal(darkAnalysis.isLowLight, true);
    assert.equal(darkAnalysis.detected, false);

    // Smooth blurry gradient with large dynamic range but zero crisp high-freq edges
    const w = 160;
    const h = 120;
    const blurryRgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const val = Math.round(60 + (x / w) * 140);
        const o = (y * w + x) * 4;
        blurryRgba[o] = val;
        blurryRgba[o + 1] = val;
        blurryRgba[o + 2] = val;
        blurryRgba[o + 3] = 255;
      }
    }
    const blurAnalysis = analyzeDocumentFrameRgba(blurryRgba, w, h);
    assert.equal(blurAnalysis.isBlurry, true, `Expected isBlurry=true (score=${blurAnalysis.blurScore})`);

    // Smooth interpolation & object-cover mapping
    const q1 = {
      tl: { x: 0.2, y: 0.2 },
      tr: { x: 0.8, y: 0.2 },
      br: { x: 0.8, y: 0.8 },
      bl: { x: 0.2, y: 0.8 },
    };
    const smoothed = smoothDocumentQuad(null, q1);
    assert.deepEqual(smoothed, q1);
    const mapped = mapSourceQuadToObjectCoverViewport(q1, 1920, 1080, 400, 800);
    assert(mapped.tl.x < 0.2, 'Landscape video cropped horizontally on portrait viewport');
  });

  // -------------------------------------------------------------------------
  // TEST 2: Full HD Perspective Warp, Rotation & Filters (Offline)
  // -------------------------------------------------------------------------
  await check('2. Full HD perspective crop, rotation, and filters preserve quality', () => {
    const srcW = 1920;
    const srcH = 1080;
    const rgba = new Uint8ClampedArray(srcW * srcH * 4);
    for (let y = 0; y < srcH; y++) {
      for (let x = 0; x < srcW; x++) {
        const o = (y * srcW + x) * 4;
        rgba[o] = x % 256;
        rgba[o + 1] = y % 256;
        rgba[o + 2] = 180;
        rgba[o + 3] = 255;
      }
    }

    const fullWarp = warpPerspectiveRgba(rgba, srcW, srcH, {
      tl: { x: 0, y: 0 },
      tr: { x: 1, y: 0 },
      br: { x: 1, y: 1 },
      bl: { x: 0, y: 1 },
    });
    assert.equal(fullWarp.width, 1920);
    assert.equal(fullWarp.height, 1080);

    const rotated = rotateRgba90(fullWarp.data, fullWarp.width, fullWarp.height, true);
    assert.equal(rotated.width, 1080);
    assert.equal(rotated.height, 1920);

    const color = applyDocumentFilterToRgba(rotated.data, rotated.width, rotated.height, 'color');
    const enhance = applyDocumentFilterToRgba(rotated.data, rotated.width, rotated.height, 'enhance');
    const brightUp = applyDocumentFilterToRgba(rotated.data, rotated.width, rotated.height, 'original', {
      brightness: 30,
      contrast: 20,
    });
    const denoised = removeDocumentShadowAndNoiseRgba(rotated.data, rotated.width, rotated.height);
    const gray = applyDocumentFilterToRgba(rotated.data, rotated.width, rotated.height, 'grayscale');
    const bw = applyDocumentFilterToRgba(rotated.data, rotated.width, rotated.height, 'bw');
    assert.equal(color.length, rotated.data.length);
    assert.equal(enhance.length, rotated.data.length);
    assert.equal(brightUp.length, rotated.data.length);
    assert.equal(denoised.length, rotated.data.length);
    assert.equal(gray[0], gray[1]);
    assert(bw[0] === 0 || bw[0] === 255);
  });

  // -------------------------------------------------------------------------
  // TEST 3: Offline Multi-Page PDF Generation (jsPDF, Original PNG payload)
  // -------------------------------------------------------------------------
  await check('3. Multi-page PDF builder generates valid multi-page PDF offline', async () => {
    const samplePng = await QRCode.toDataURL('GAULE_PDF_PAGE_1', { width: 256, margin: 1 });
    const samplePng2 = await QRCode.toDataURL('GAULE_PDF_PAGE_2', { width: 256, margin: 1 });
    const pdfBlob = await buildMultiPagePdfBlob(
      [
        { dataUrl: samplePng, width: 1920, height: 1080 },
        { dataUrl: samplePng2, width: 1080, height: 1920 },
      ],
      'original'
    );
    assert(pdfBlob.size > 500, 'Generated PDF blob too small');
    const header = new TextDecoder().decode(await pdfBlob.slice(0, 5).arrayBuffer());
    assert.equal(header, '%PDF-');
  });

  // -------------------------------------------------------------------------
  // TEST 4: 50 MB Document Storage Accounting, CRUD, Search & Sort (Zero Firebase)
  // -------------------------------------------------------------------------
  await check('4. 50 MB local document storage accounting, rename, search, sort & delete', async () => {
    const scope = 'uid_user_test_a';
    const fiftyMbBytes = new Uint8Array(50 * 1024 * 1024);
    fiftyMbBytes[0] = 0x25; // %PDF
    const fiftyMbBlob = new Blob([fiftyMbBytes], { type: 'application/pdf' });

    const saved = await saveScannedDocument({
      name: 'Citizenship Full Bundle',
      category: 'Citizenship',
      format: 'pdf',
      blob: fiftyMbBlob,
      pageCount: 4,
      width: 1920,
      height: 1080,
      ownerScope: scope,
    });
    assert.equal(saved.success, true);
    assert(saved.record);

    const stats = await getScannerStorageStats(scope);
    assert.equal(stats.count, 1);
    assert.equal(stats.totalBytes, 50 * 1024 * 1024);
    assert.equal(formatStorageBytes(stats.totalBytes), '50.00 MB');

    const loaded = await getScannedDocumentBlob(saved.record.id, scope);
    assert(loaded);
    assert.equal(loaded.blob.size, 50 * 1024 * 1024);

    const renamed = await renameScannedDocument(saved.record.id, 'Citizenship_Updated', scope);
    assert.equal(renamed.success, true);
    assert.equal(renamed.record?.name, 'Citizenship_Updated');
    assert.equal(renamed.record?.fileName, 'Citizenship_Updated.pdf');

    const docs = await listScannedDocuments(scope);
    const filtered = sortAndFilterDocuments(docs, 'Updated', 'Citizenship', 'size_desc');
    assert.equal(filtered.length, 1);

    const deleted = await deleteScannedDocument(saved.record.id, scope);
    assert.equal(deleted, true);
    const afterStats = await getScannerStorageStats(scope);
    assert.equal(afterStats.count, 0);
    assert.equal(afterStats.totalBytes, 0);
  });

  // -------------------------------------------------------------------------
  // TEST 5: Strict Account Isolation (User A vs User B)
  // -------------------------------------------------------------------------
  await check('5. Strict per-user account isolation for documents & QR history', async () => {
    const scopeA = 'uid_alice';
    const scopeB = 'uid_bob';
    const tinyBlob = new Blob(['test'], { type: 'application/pdf' });

    const resA = await saveScannedDocument({
      name: 'Alice Secret Passport',
      category: 'Passport',
      format: 'pdf',
      blob: tinyBlob,
      pageCount: 1,
      width: 1200,
      height: 1600,
      ownerScope: scopeA,
    });
    assert.equal(resA.success, true);

    const bobDocs = await listScannedDocuments(scopeB);
    assert.equal(bobDocs.length, 0);

    const crossRead = await getScannedDocumentBlob(resA.record!.id, scopeB);
    assert.equal(crossRead, null);

    saveGeneratedQrItem(
      {
        name: 'Alice WiFi',
        type: 'wifi',
        payload: 'WIFI:T:WPA;S:AliceNet;P:Secret123;;',
        fgColor: '#000000',
        bgColor: '#FFFFFF',
        sizePx: 512,
        errorCorrectionLevel: 'M',
      },
      'user_uid_alice_'
    );
    assert.equal(getGeneratedQrHistory('user_uid_alice_').length, 1);
    assert.equal(getGeneratedQrHistory('user_uid_bob_').length, 0);

    // Cleanup
    await deleteScannedDocument(resA.record!.id, scopeA);
  });

  // -------------------------------------------------------------------------
  // TEST 6: QR Generator + jsQR Scanner Round-Trip for All 7 QR Types
  // -------------------------------------------------------------------------
  await check('6. Offline QR Generator -> jsQR Decoder round-trip for all 7 QR types', () => {
    const cases: Array<{
      setup: (d: ReturnType<typeof createEmptyQrDraft>) => void;
      expectedType: string;
    }> = [
      {
        setup: (d) => {
          d.type = 'text';
          d.text = 'GAULE Offline Receipt #108';
        },
        expectedType: 'text',
      },
      {
        setup: (d) => {
          d.type = 'url';
          d.url = 'https://gaule.example.org/tools';
        },
        expectedType: 'url',
      },
      {
        setup: (d) => {
          d.type = 'wifi';
          d.wifiSsid = 'GauleDairyNet';
          d.wifiPassword = 'StrongPassword@2083';
          d.wifiEncryption = 'WPA';
        },
        expectedType: 'wifi',
      },
      {
        setup: (d) => {
          d.type = 'phone';
          d.phone = '+9779800001234';
        },
        expectedType: 'phone',
      },
      {
        setup: (d) => {
          d.type = 'email';
          d.emailTo = 'dairy@gaule.org';
          d.emailSubject = 'Monthly Bill';
          d.emailBody = 'Attached milk statement';
        },
        expectedType: 'email',
      },
      {
        setup: (d) => {
          d.type = 'vcard';
          d.contactName = 'Hari Prasad Sharma';
          d.contactPhone = '+9779811112222';
          d.contactEmail = 'hari@example.com';
        },
        expectedType: 'vcard',
      },
      {
        setup: (d) => {
          d.type = 'sms';
          d.smsPhone = '+9779841000000';
          d.smsMessage = 'Milk 10L delivered';
        },
        expectedType: 'sms',
      },
    ];

    for (const tc of cases) {
      const draft = createEmptyQrDraft();
      tc.setup(draft);
      const payload = buildQrPayloadFromDraft(draft);
      assert(payload.length > 0);

      // Render QR module matrix into an RGBA canvas buffer completely offline
      const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
      const modules = qr.modules;
      const scale = 6;
      const margin = 4;
      const dim = (modules.size + margin * 2) * scale;
      const rgba = new Uint8ClampedArray(dim * dim * 4);
      rgba.fill(255);

      for (let r = 0; r < modules.size; r++) {
        for (let c = 0; c < modules.size; c++) {
          if (!modules.get(r, c)) continue;
          const sy = (r + margin) * scale;
          const sx = (c + margin) * scale;
          for (let dy = 0; dy < scale; dy++) {
            for (let dx = 0; dx < scale; dx++) {
              const o = ((sy + dy) * dim + (sx + dx)) * 4;
              rgba[o] = 0;
              rgba[o + 1] = 0;
              rgba[o + 2] = 0;
              rgba[o + 3] = 255;
            }
          }
        }
      }

      const decoded = jsQR(rgba, dim, dim);
      assert(decoded, `jsQR failed to decode ${tc.expectedType} payload`);
      assert.equal(decoded.data, payload);

      const parsed = parseScannedQrPayload(decoded.data);
      assert.equal(parsed.type, tc.expectedType);
      if (tc.expectedType === 'wifi') {
        assert.equal(parsed.wifi?.ssid, 'GauleDairyNet');
        assert.equal(parsed.wifi?.password, 'StrongPassword@2083');
      }
      if (tc.expectedType === 'vcard') {
        assert.equal(parsed.contact?.name, 'Hari Prasad Sharma');
      }
    }
  });

  // -------------------------------------------------------------------------
  // TEST 7: QR Security Rules (Dangerous Schemes, Phishing URLs, Contrast)
  // -------------------------------------------------------------------------
  await check('7. QR security blocks dangerous URI schemes and warns on suspicious URLs', () => {
    const jsScheme = analyzeQrUrlSecurity('javascript:alert(1)');
    assert.equal(jsScheme.riskLevel, 'danger');
    assert.equal(jsScheme.canOpenExternally, false);

    const intentScheme = analyzeQrUrlSecurity('intent://scan/#Intent;end');
    assert.equal(intentScheme.riskLevel, 'danger');
    assert.equal(intentScheme.canOpenExternally, false);

    const ipHttp = analyzeQrUrlSecurity('http://192.168.1.10/login');
    assert.equal(ipHttp.riskLevel, 'danger');
    assert(ipHttp.warnings.length >= 2);

    const puny = analyzeQrUrlSecurity('https://xn--pypal-4ve.com/verify');
    assert.equal(puny.riskLevel, 'danger');

    const safeHttps = analyzeQrUrlSecurity('https://nepal.gov.np/');
    assert.equal(safeHttps.riskLevel, 'safe');
    assert.equal(safeHttps.canOpenExternally, true);

    assert(getHexContrastRatio('#000000', '#FFFFFF') > 20);
    assert(getHexContrastRatio('#AAAAAA', '#BBBBBB') < 2.0);
  });

  // -------------------------------------------------------------------------
  // TEST 8: QR History Rename & Delete Persistence
  // -------------------------------------------------------------------------
  await check('8. QR generated & scanned local history rename and delete work cleanly', () => {
    const prefix = 'user_uid_qrtest_';
    const item = saveGeneratedQrItem(
      {
        name: 'Shop Counter QR',
        type: 'text',
        payload: 'Gaule Shop',
        fgColor: '#18243A',
        bgColor: '#FFFFFF',
        sizePx: 512,
        errorCorrectionLevel: 'M',
      },
      prefix
    );
    const renamed = renameGeneratedQrItem(item.id, 'Main Counter QR', prefix);
    assert.equal(renamed[0].name, 'Main Counter QR');
    const afterDel = deleteGeneratedQrItem(item.id, prefix);
    assert.equal(afterDel.length, 0);

    const scanned = saveScannedQrItem(
      {
        type: 'url',
        displayTitle: 'https://example.com',
        rawPayload: 'https://example.com',
        riskLevel: 'safe',
        source: 'gallery',
      },
      prefix
    );
    assert.equal(getScannedQrHistory(prefix).length, 1);
    deleteScannedQrItem(scanned.id, prefix);
    assert.equal(getScannedQrHistory(prefix).length, 0);
  });

  // -------------------------------------------------------------------------
  // TEST 9: App Tool Registry, Navigation Validation & 5-Language Translations
  // -------------------------------------------------------------------------
  await check('9. Active QR tools registered across 5 languages & doc-scanner permanently removed', () => {
    assert.equal(ALL_CALCULATORS.some((c) => c.id === 'doc-scanner'), false);
    assert.equal(isValidAppView('tool_doc-scanner'), false);
    const ids = ['qr-generator', 'qr-scanner'];
    const langs = ['en', 'ne', 'hi', 'bho', 'mai'] as const;
    for (const id of ids) {
      const meta = ALL_CALCULATORS.find((c) => c.id === id);
      assert(meta, `Missing ${id} in ALL_CALCULATORS`);
      assert.equal(meta.category, 'utilities');
      assert.equal(isValidAppView(`tool_${id}`), true);
      for (const lang of langs) {
        assert(getToolName(meta, lang).trim().length > 0);
        assert(getToolDesc(meta, lang).trim().length > 0);
      }
    }
  });

  // -------------------------------------------------------------------------
  // TEST 10: ZERO Firebase / Cloud Sync Policy Static Audit
  // -------------------------------------------------------------------------
  await check('10. Zero Firebase/Firestore/Cloud Upload references across Scanner & QR modules', () => {
    const root = process.cwd();
    const filesToAudit = [
      'src/utils/docScannerVision.ts',
      'src/utils/docScannerStorage.ts',
      'src/utils/qrPayloadParser.ts',
      'src/utils/qrToolsStorage.ts',
      'src/components/tools/DocumentScannerTool.tsx',
      'src/components/tools/QrGeneratorTool.tsx',
      'src/components/tools/QrScannerTool.tsx',
      'android/app/src/main/kotlin/com/ghaule/calculator/scanner/AndroidDocScannerBridge.kt',
    ];

    const forbiddenPatterns = [
      /from\s+['"][^'"]*firebase/i,
      /getFirestore|uploadBytes|ref\s*\(\s*storage/i,
      /syncEngine\./i,
      /offlineRoomDb/i,
    ];

    for (const relPath of filesToAudit) {
      const fullPath = path.join(root, relPath);
      const src = fs.readFileSync(fullPath, 'utf8');
      for (const rx of forbiddenPatterns) {
        assert(!rx.test(src), `Forbidden cloud/sync reference (${rx}) found in ${relPath}`);
      }
    }

    // Verify no user scanned PDFs/images exist inside APK assets/www
    const assetsDir = path.join(root, 'android/app/src/main/assets/www');
    if (fs.existsSync(assetsDir)) {
      const entries = fs.readdirSync(assetsDir);
      assert(
        !entries.some((e) => e.toLowerCase().includes('gaule scanner')),
        'Scanner folder must never be inside APK assets'
      );
    }
  });

  // -------------------------------------------------------------------------
  // TEST 11: Native Android Camera Bridge Registration & Full-Screen Scanner Checks
  // -------------------------------------------------------------------------
  await check('11. Android MainActivity registers AndroidApp bridge & DocumentScanner removes permission card overlay', () => {
    const root = process.cwd();
    const mainActivity = fs.readFileSync(
      path.join(root, 'android/app/src/main/kotlin/com/ghaule/calculator/MainActivity.kt'),
      'utf8'
    );
    assert(mainActivity.includes('addJavascriptInterface(AndroidAppBridge(), "AndroidApp")'));
    assert(mainActivity.includes('addJavascriptInterface(androidDocScannerBridge, "AndroidDocScanner")'));
    assert(mainActivity.includes('Manifest.permission.CAMERA'));
    assert(mainActivity.includes('PermissionRequest.RESOURCE_VIDEO_CAPTURE'));

    const scannerTsx = fs.readFileSync(
      path.join(root, 'src/components/tools/DocumentScannerTool.tsx'),
      'utf8'
    );
    assert(!scannerTsx.includes("cameraActive ? 'block' : 'hidden'"));
    assert(!scannerTsx.includes('Camera Permission Needed'));
    assert(!scannerTsx.includes('Allow Camera'));
    assert(scannerTsx.includes('cameraRequestIdRef'));
    assert(scannerTsx.includes('consumePrewarmedCameraStream'));
  });

  // -------------------------------------------------------------------------
  // TEST 12: Camera Prewarm Helper Preserves & Consumes Stream Once
  // -------------------------------------------------------------------------
  await check('12. Camera prewarm helper shares pending stream once for matching facingMode', async () => {
    const fakeTrack = { stop: () => {} };
    const fakeStream = { getTracks: () => [fakeTrack], getVideoTracks: () => [fakeTrack] };
    const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        mediaDevices: {
          getUserMedia: async () => fakeStream,
        },
      },
    });
    try {
      const { prewarmDocumentScannerCamera, consumePrewarmedCameraStream } = await import(
        '../utils/androidBridge'
      );
      prewarmDocumentScannerCamera('environment');
      assert.equal(consumePrewarmedCameraStream('user'), null);
      const consumed = consumePrewarmedCameraStream('environment');
      assert(consumed, 'Expected prewarmed promise for environment camera');
      assert.equal(consumePrewarmedCameraStream('environment'), null);
      const stream = await consumed;
      assert.equal(stream as unknown, fakeStream);

      // Verify Permission denied during prewarm never emits an unhandled rejection
      let unhandledErr: unknown = null;
      const onUnhandled = (reason: unknown) => {
        unhandledErr = reason;
      };
      process.on('unhandledRejection', onUnhandled);
      try {
        (globalThis.navigator.mediaDevices as any).getUserMedia = async () => {
          throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
        };
        prewarmDocumentScannerCamera('environment');
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(unhandledErr, null, 'Prewarm camera Permission denied must not emit unhandledRejection');
        assert.equal(
          consumePrewarmedCameraStream('environment'),
          null,
          'Failed prewarm promise should clear pending state cleanly'
        );
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    } finally {
      if (origDesc) {
        Object.defineProperty(globalThis, 'navigator', origDesc);
      }
    }
  });

  // -------------------------------------------------------------------------
  // TEST 13: Android CameraX, On-Demand Permission Flow, Brightness/Contrast & Print
  // -------------------------------------------------------------------------
  await check('13. CameraX activity, Gradle deps, on-demand camera prompt & Print/Brightness UI exist', () => {
    const root = process.cwd();
    const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle.kts'), 'utf8');
    assert(gradle.includes('androidx.camera:camera-core'));
    assert(gradle.includes('androidx.camera:camera-view'));

    const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    assert(manifest.includes('CameraXScannerActivity'));

    const cameraXAct = fs.readFileSync(
      path.join(root, 'android/app/src/main/kotlin/com/ghaule/calculator/scanner/CameraXScannerActivity.kt'),
      'utf8'
    );
    assert(cameraXAct.includes('ProcessCameraProvider'));
    assert(cameraXAct.includes('Manifest.permission.CAMERA'));

    const scannerTsx = fs.readFileSync(
      path.join(root, 'src/components/tools/DocumentScannerTool.tsx'),
      'utf8'
    );
    assert(scannerTsx.includes('handleRequestOrStartCamera'));
    assert(scannerTsx.includes('handlePrintDocument'));
    assert(scannerTsx.includes('aria-label="Brightness"'));
    assert(scannerTsx.includes('aria-label="Contrast"'));
  });

  console.log(`\n🎉 ALL ${passed} SCANNER & QR VERIFICATION TESTS PASSED!`);
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
