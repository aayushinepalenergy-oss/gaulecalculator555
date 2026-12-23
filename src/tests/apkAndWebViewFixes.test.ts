import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return Array.from(this.map.keys())[i] ?? null;
  }
}

const localMem = new MemoryStorage();
const sessionMem = new MemoryStorage();

(globalThis as any).localStorage = localMem;
(globalThis as any).sessionStorage = sessionMem;
(globalThis as any).window = {
  location: { hostname: 'localhost', origin: 'http://localhost:3000' },
  localStorage: localMem,
  sessionStorage: sessionMem,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};

const { copyTextSafe, shareTextNative, printElementHtml, downloadTextFile } = await import(
  '../utils/androidBridge'
);

test('copyTextSafe falls back cleanly to hidden textarea + execCommand when navigator.clipboard rejects', async () => {
  const appended: any[] = [];
  const removed: any[] = [];
  let execCalledWith: string | null = null;

  Object.defineProperty(globalThis, 'navigator', {
    value: {
      clipboard: {
        writeText: async () => {
          throw new Error('NotAllowedError');
        },
      },
    },
    writable: true,
    configurable: true,
  });

  (globalThis as any).document = {
    createElement: (tag: string) => {
      assert.equal(tag, 'textarea');
      return {
        value: '',
        style: {},
        setAttribute: () => {},
        focus: () => {},
        select: () => {},
        setSelectionRange: () => {},
      };
    },
    body: {
      appendChild: (el: any) => appended.push(el),
      removeChild: (el: any) => removed.push(el),
    },
    execCommand: (cmd: string) => {
      execCalledWith = cmd;
      return true;
    },
  };

  const ok = await copyTextSafe('Gaule Receipt Rs 450');
  assert.equal(ok, true);
  assert.equal(execCalledWith, 'copy');
  assert.equal(appended.length, 1);
  assert.equal(appended[0].value, 'Gaule Receipt Rs 450');
  assert.equal(removed.length, 1);
});

test('shareTextNative returns false when native bridges are missing so callers fall back to WhatsApp', async () => {
  delete (globalThis as any).window.AndroidApp;
  Object.defineProperty(globalThis, 'navigator', {
    value: {},
    writable: true,
    configurable: true,
  });

  const shared = await shareTextNative('Hisab', 'Total Rs 100');
  assert.equal(shared, false);

  let nativeCalled = false;
  (globalThis as any).window.AndroidApp = {
    shareText: (title: string, text: string) => {
      nativeCalled = title === 'Hisab' && text === 'Total Rs 100';
      return true;
    },
  };
  const sharedNative = await shareTextNative('Hisab', 'Total Rs 100');
  assert.equal(sharedNative, true);
  assert.equal(nativeCalled, true);
  delete (globalThis as any).window.AndroidApp;
});

test('printElementHtml passes unclipped white-background standalone HTML to Android PrintManager', () => {
  let printedHtml = '';
  let printedTitle = '';

  (globalThis as any).window.AndroidApp = {
    printHtml: (html: string, title: string) => {
      printedHtml = html;
      printedTitle = title;
    },
  };

  (globalThis as any).document = {
    querySelectorAll: () => [{ outerHTML: '<style>.receipt-card{color:black}</style>' }],
  };

  const fakeElement = { outerHTML: '<div id="receipt">Bill #101 Total Rs 500</div>' } as unknown as HTMLElement;
  printElementHtml(fakeElement, 'Milk Bill #101');

  assert.equal(printedTitle, 'Milk Bill #101');
  assert.ok(printedHtml.includes('<div id="receipt">Bill #101 Total Rs 500</div>'));
  assert.ok(printedHtml.includes('background: #ffffff !important'));
  assert.ok(printedHtml.includes('max-height: none !important'));
  delete (globalThis as any).window.AndroidApp;
});

test('downloadTextFile sends content first and filename second to AndroidApp.saveFileBase64', async () => {
  const captured: Array<{ base64: string; filename: string; mime: string }> = [];
  (globalThis as any).window.AndroidApp = {
    saveFileBase64: (base64Data: string, filename: string, mimeType: string) => {
      captured.push({ base64: base64Data, filename, mime: mimeType });
      return true;
    },
  };

  const jsonContent = JSON.stringify({ format: 'ghaule_backup', ok: true });
  const ok = await downloadTextFile(jsonContent, 'Ghaule_Backup_2083.json', 'application/json');
  assert.equal(ok, true);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].filename, 'Ghaule_Backup_2083.json');
  assert.equal(captured[0].mime, 'application/json');
  assert.equal(Buffer.from(captured[0].base64, 'base64').toString('utf8'), jsonContent);

  delete (globalThis as any).window.AndroidApp;
});

test('UI components have zero raw alert/confirm or unguarded navigator.clipboard.writeText and expose fixed views', () => {
  const root = process.cwd();

  const walkTsxTs = (dir: string, acc: string[] = []): string[] => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'tests' || entry.name === 'node_modules') continue;
        walkTsxTs(full, acc);
      } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
        acc.push(full);
      }
    }
    return acc;
  };

  const srcFiles = walkTsxTs(path.join(root, 'src'));

  for (const file of srcFiles) {
    const rel = path.relative(root, file);
    const content = fs.readFileSync(file, 'utf8');
    const stripped = content
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');

    if (rel !== 'src/utils/androidBridge.ts') {
      assert.equal(
        /\bnavigator\.clipboard\.writeText\s*\(/.test(stripped),
        false,
        `Found raw navigator.clipboard.writeText in ${rel}; use copyTextSafe instead`
      );
    }

    if (rel.startsWith('src/hamroPasal/') || rel.startsWith('src/views/') || rel.startsWith('src/components/')) {
      assert.equal(
        /(?<![.\w])(alert|confirm)\s*\(/.test(stripped),
        false,
        `Found native alert/confirm dialog call in ${rel}`
      );
    }
  }

  // Verify cloudBackupManager passes payload before fileName to downloadTextFile
  const backupMgr = fs.readFileSync(path.join(root, 'src/utils/cloudBackupManager.ts'), 'utf8');
  assert.ok(backupMgr.includes("downloadTextFile(payloadJson, fileName, 'application/json')"));
  assert.ok(backupMgr.includes("downloadTextFile(payload, fileName, 'application/json')"));
  assert.equal(backupMgr.includes('downloadTextFile(fileName,'), false);

  // Verify PasalMainView exposes all 6 shop sub-tabs
  const pasalMain = fs.readFileSync(path.join(root, 'src/hamroPasal/views/PasalMainView.tsx'), 'utf8');
  for (const tabId of ['udhar_khata', 'order', 'customers', 'inventory', 'expenses', 'dashboard']) {
    assert.ok(pasalMain.includes(`'${tabId}'`), `PasalMainView missing tab ${tabId}`);
  }

  // Verify NotebookView exposes 'notes' tab
  const notebookView = fs.readFileSync(path.join(root, 'src/views/NotebookView.tsx'), 'utf8');
  assert.ok(notebookView.includes("setActiveTab('notes')"));

  // Verify removed quick-tool buttons and Gaule Pro plan are absent in NavigationDrawer and SettingsView
  const navDrawer = fs.readFileSync(path.join(root, 'src/components/NavigationDrawer.tsx'), 'utf8');
  for (const prop of ['onOpenReminders', 'onOpen3DModal', 'onOpenApkModal', 'onOpenPremium']) {
    assert.equal(navDrawer.includes(prop), false, `NavigationDrawer should not contain removed handler ${prop}`);
  }
  const settingsView = fs.readFileSync(path.join(root, 'src/views/SettingsView.tsx'), 'utf8');
  for (const prop of ['onOpenReminders', 'onOpen3DModal', 'onOpenApkModal', 'onOpenPremium']) {
    assert.equal(settingsView.includes(prop), false, `SettingsView should not contain removed handler ${prop}`);
  }
});

test.after(() => {
  setTimeout(() => process.exit(0), 20);
});
