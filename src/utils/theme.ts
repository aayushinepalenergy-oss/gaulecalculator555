export type ThemeMode = 'light' | 'dark' | 'system';

const THEME_STORAGE_KEY = 'ghaule_theme_mode_v1';

type ThemeListener = (mode: ThemeMode, resolved: 'light' | 'dark') => void;
const listeners = new Set<ThemeListener>();

let mediaQueryInitialized = false;

export function getStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === 'light' || stored === 'dark' || stored === 'system') {
    return stored;
  }
  return 'light';
}

export function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function applyTheme(mode: ThemeMode): 'light' | 'dark' {
  const resolved = resolveTheme(mode);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (resolved === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', resolved === 'dark' ? '#151E2E' : '#2455C5');
    }
  }
  return resolved;
}

export function setStoredTheme(mode: ThemeMode): void {
  if (typeof window !== 'undefined') {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  }
  const resolved = applyTheme(mode);
  listeners.forEach((fn) => fn(mode, resolved));
}

export function initTheme(): ThemeMode {
  const mode = getStoredTheme();
  applyTheme(mode);

  if (typeof window !== 'undefined' && window.matchMedia && !mediaQueryInitialized) {
    mediaQueryInitialized = true;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
      const activeMode = getStoredTheme();
      if (activeMode === 'system') {
        const resolved = applyTheme('system');
        listeners.forEach((fn) => fn('system', resolved));
      }
    };
    if (mq.addEventListener) {
      mq.addEventListener('change', handler);
    } else if ((mq as any).addListener) {
      (mq as any).addListener(handler);
    }
  }

  return mode;
}

export function subscribeTheme(fn: ThemeListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
