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

const {
  NAV_SESSION_STORAGE_KEY,
  createDefaultNavigationSession,
  isValidAppView,
  sanitizeNavigationSession,
  pushNavigationView,
  popNavigationView,
  resetNavigationToHome,
  restoreNavigationSession,
  persistNavigationSession,
  clearNavigationSession,
} = await import('../utils/navigationSession');

const {
  getToolDraftStorageKey,
  saveToolDraft,
  loadToolDraft,
  clearToolDraft,
  clearAllToolDraftsForUid,
} = await import('../utils/toolDraftStorage');

test('navigationSession pushes and pops multi-step routes back step-by-step instead of forcing home', () => {
  let state = { currentView: 'home', navHistory: ['home'] };

  state = pushNavigationView(state, 'tools');
  assert.equal(state.currentView, 'tools');
  assert.deepEqual(state.navHistory, ['home', 'tools']);

  state = pushNavigationView(state, 'hamro_pasal');
  assert.equal(state.currentView, 'hamro_pasal');
  assert.deepEqual(state.navHistory, ['home', 'tools', 'hamro_pasal']);

  // Back from hamro_pasal should return to tools, NOT jump straight to home
  state = popNavigationView(state);
  assert.equal(state.currentView, 'tools');
  assert.deepEqual(state.navHistory, ['home', 'tools']);

  // Second Back pops from tools to home
  state = popNavigationView(state);
  assert.equal(state.currentView, 'home');
  assert.deepEqual(state.navHistory, ['home']);
});

test('navigationSession persists and restores active tool across interruptions and isolates accounts', () => {
  localMem.clear();
  sessionMem.clear();

  persistNavigationSession({
    currentView: 'tool_byaj',
    navHistory: ['home', 'tools', 'tool_byaj'],
    goldSilverInitialMetal: 'gold',
    toolsCategoryFilter: 'finance',
    ownerUid: 'user_abc',
    updatedAt: Date.now(),
  });

  // Same user restores exact active tool and back stack
  const restored = restoreNavigationSession({ expectedUid: 'user_abc', allowAdmin: false });
  assert.equal(restored.currentView, 'tool_byaj');
  assert.deepEqual(restored.navHistory, ['home', 'tools', 'tool_byaj']);
  assert.equal(restored.toolsCategoryFilter, 'finance');

  // Different signed-in user must never inherit previous user's active session
  const isolated = restoreNavigationSession({ expectedUid: 'user_xyz', allowAdmin: false });
  assert.equal(isolated.currentView, 'home');
  assert.deepEqual(isolated.navHistory, ['home']);

  // Unauthorized admin_panel session falls back safely to home
  persistNavigationSession({
    currentView: 'admin_panel',
    navHistory: ['home', 'admin_panel'],
    goldSilverInitialMetal: 'gold',
    toolsCategoryFilter: 'all',
    ownerUid: 'user_abc',
    updatedAt: Date.now(),
  });
  const blockedAdmin = restoreNavigationSession({ expectedUid: 'user_abc', allowAdmin: false });
  assert.equal(blockedAdmin.currentView, 'home');
  assert.equal(isValidAppView('admin_panel', false), false);
  assert.equal(isValidAppView('admin_panel', true), true);
  assert.equal(isValidAppView('tool_byaj', false), true);
  assert.equal(isValidAppView('tool_unknown_xyz', false), false);

  // Explicit logout resets and clears storage
  clearNavigationSession();
  assert.equal(localMem.getItem(NAV_SESSION_STORAGE_KEY), null);
  assert.equal(sessionMem.getItem(NAV_SESSION_STORAGE_KEY), null);
  const reset = resetNavigationToHome();
  assert.equal(reset.currentView, 'home');
  assert.deepEqual(reset.navHistory, ['home']);
  assert.equal(createDefaultNavigationSession('u1').ownerUid, 'u1');

  const sanitizedInvalid = sanitizeNavigationSession({ currentView: 'bad_route', navHistory: ['bad'] });
  assert.equal(sanitizedInvalid.currentView, 'home');
  assert.deepEqual(sanitizedInvalid.navHistory, ['home']);
});

test('toolDraftStorage isolates drafts per UID & tool and supports clean clear', () => {
  localMem.clear();
  sessionMem.clear();

  saveToolDraft('byaj', { principal: 250000, rate: 2.5 }, 'uid_1');
  saveToolDraft('doodh', { rate: 110, dailyQty: 2 }, 'uid_1');
  saveToolDraft('byaj', { principal: 99999 }, 'uid_2');

  assert.deepEqual(loadToolDraft('byaj', 'uid_1'), { principal: 250000, rate: 2.5 });
  assert.deepEqual(loadToolDraft('doodh', 'uid_1'), { rate: 110, dailyQty: 2 });
  assert.deepEqual(loadToolDraft('byaj', 'uid_2'), { principal: 99999 });
  assert.ok(getToolDraftStorageKey('byaj', 'uid_1').includes('uid_1_byaj'));

  clearToolDraft('byaj', 'uid_1');
  assert.equal(loadToolDraft('byaj', 'uid_1'), null);
  assert.deepEqual(loadToolDraft('doodh', 'uid_1'), { rate: 110, dailyQty: 2 });

  clearAllToolDraftsForUid('uid_1');
  assert.equal(loadToolDraft('doodh', 'uid_1'), null);
  // uid_2 untouched
  assert.deepEqual(loadToolDraft('byaj', 'uid_2'), { principal: 99999 });
});

test('source regression checks guarantee no sync remount, no auto SW reload, and safe back/auth guards', () => {
  const root = process.cwd();
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const viteCfgSrc = fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8');
  const manifestSrc = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  const authSrc = fs.readFileSync(path.join(root, 'src/utils/authManager.ts'), 'utf8');
  const goldSrc = fs.readFileSync(path.join(root, 'src/components/tools/GoldSilverCalculator.tsx'), 'utf8');

  // 1. Pure offline App.tsx must NOT remount the active tool tree via syncEngine.onDataUpdate -> setAccountEpoch
  const syncBlockMatch = appSrc.match(/syncEngine\.onDataUpdate\([\s\S]*?\}\);/);
  if (syncBlockMatch) {
    assert.equal(
      syncBlockMatch[0].includes('setAccountEpoch'),
      false,
      'syncEngine.onDataUpdate must NEVER call setAccountEpoch'
    );
  }

  // 2. Standalone modules must return via handleBack/popNavigationView, not hardcoded navigateTo('home')
  assert.equal(
    appSrc.includes('onReturnToCalculator={handleBack}'),
    true,
    'BankInvestmentMainView and PasalMainView should use handleBack for return'
  );

  // 3. Vite PWA must not force-reload via autoUpdate/skipWaiting/clientsClaim
  assert.match(viteCfgSrc, /registerType:\s*'prompt'/);
  assert.match(viteCfgSrc, /clientsClaim:\s*false/);
  assert.match(viteCfgSrc, /skipWaiting:\s*false/);

  // 4. AndroidManifest.xml must handle dynamic system configChanges without Activity recreation
  for (const attr of ['fontScale', 'density', 'layoutDirection', 'locale', 'screenSize', 'orientation']) {
    assert.ok(manifestSrc.includes(attr), `AndroidManifest.xml configChanges missing ${attr}`);
  }

  // 5. authManager must guard onIdTokenChanged against offline / matching native session
  assert.ok(
    authSrc.includes('getNativeSessionUid') && authSrc.includes('!navigator.onLine'),
    'authManager.ts must guard onIdTokenChanged when offline or backed by native session'
  );

  // 6. GoldSilverCalculator must guard custom rate against background marketRates updates
  assert.ok(
    goldSrc.includes('hasCustomRateRef') && goldSrc.includes('prevMetalRef'),
    'GoldSilverCalculator.tsx must track hasCustomRateRef so marketRates does not overwrite custom entries'
  );
});
