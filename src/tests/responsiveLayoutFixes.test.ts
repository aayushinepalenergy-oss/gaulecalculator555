import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

test('index.html configures mobile viewport-fit=cover and interactive keyboard resizing', () => {
  const html = read('index.html');
  assert.ok(html.includes('viewport-fit=cover'));
  assert.ok(html.includes('width=device-width'));
  assert.ok(html.includes('initial-scale=1.0'));
  assert.ok(html.includes('interactive-widget=resizes-content'));
});

test('global index.css enforces safe-area variables, 100dvh, and horizontal overflow clip', () => {
  const css = read('src/index.css');
  assert.ok(css.includes('env(safe-area-inset-top'));
  assert.ok(css.includes('env(safe-area-inset-bottom'));
  assert.ok(css.includes('overflow-x: clip'));
  assert.ok(css.includes('100dvh'));
});

test('App shell, Header, BottomNav, NavigationDrawer, and LoginModal apply safe-area insets and visible language selector', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('min-h-[100dvh]'));
  assert.ok(app.includes('overflow-x-clip'));
  assert.ok(app.includes('env(safe-area-inset-bottom'));

  const header = read('src/components/Header.tsx');
  assert.ok(header.includes('header-language-button'));
  assert.ok(header.includes('header-language-menu'));
  assert.ok(header.includes('onLanguageChange'));
  assert.ok(header.includes('env(safe-area-inset-top'));

  const bottomNav = read('src/components/BottomNav.tsx');
  assert.ok(bottomNav.includes('pb-[env(safe-area-inset-bottom,0px)]'));

  const drawer = read('src/components/NavigationDrawer.tsx');
  assert.ok(drawer.includes('100dvh'));
  assert.ok(drawer.includes('grid grid-cols-3'));
  assert.ok(drawer.includes('SUPPORTED_LANGUAGES.map'));

  const loginModal = read('src/components/auth/LoginModal.tsx');
  assert.ok(loginModal.includes('min-h-[100dvh]'));
  assert.ok(loginModal.includes('login-language-button'));
  assert.ok(loginModal.includes('z-[80]'));
});

test('Android MainActivity hardens WebView textZoom, overscroll, and WindowInsets re-dispatch', () => {
  const kt = read('android/app/src/main/kotlin/com/ghaule/calculator/MainActivity.kt');
  assert.ok(kt.includes('textZoom = 100'));
  assert.ok(kt.includes('View.OVER_SCROLL_NEVER'));
  assert.ok(kt.includes('WindowCompat.setDecorFitsSystemWindows(window, false)'));
  assert.ok(kt.includes('WindowInsetsCompat.Type.ime()'));
  assert.ok(kt.includes('override fun onConfigurationChanged'));
  assert.ok(kt.includes('ViewCompat.requestApplyInsets(rootContainer)'));
});
