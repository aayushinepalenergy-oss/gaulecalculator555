import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initAppIntegrityLock } from './utils/appIntegrityLock';
import { initTheme } from './utils/theme';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installGlobalErrorHandlers } from './utils/errorSystem';
import { isAndroidNativeWebView } from './utils/androidBridge';
import { registerSW } from 'virtual:pwa-register';

function cleanupLegacyServiceWorkersInAndroidWebView(): void {
  if (typeof window === 'undefined' || !isAndroidNativeWebView()) return;
  try {
    if ('serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistrations === 'function') {
      void navigator.serviceWorker.getRegistrations().then((registrations) => {
        registrations.forEach((registration) => {
          void registration.unregister().catch(() => {});
        });
      }).catch(() => {});
    }
    if ('caches' in window && typeof window.caches?.keys === 'function') {
      void window.caches.keys().then((keys) => {
        keys.forEach((key) => {
          if (/workbox|precache|ghaule/i.test(key)) {
            void window.caches.delete(key).catch(() => {});
          }
        });
      }).catch(() => {});
    }
  } catch {
    // Ignore cleanup errors on restricted WebView environments
  }
}

function cleanupDevServiceWorkers(): void {
  if (typeof window === 'undefined' || !import.meta.env.DEV) return;
  try {
    if ('serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistrations === 'function') {
      void navigator.serviceWorker.getRegistrations().then((registrations) => {
        registrations.forEach((registration) => {
          void registration.unregister().catch(() => {});
        });
      }).catch(() => {});
    }
    if ('caches' in window && typeof window.caches?.keys === 'function') {
      void window.caches.keys().then((keys) => {
        keys.forEach((key) => {
          if (/workbox|precache|ghaule/i.test(key)) {
            void window.caches.delete(key).catch(() => {});
          }
        });
      }).catch(() => {});
    }
  } catch {
    // Ignore cleanup errors on restricted environments
  }
}

function registerWebPwaServiceWorker(): void {
  if (typeof window === 'undefined' || isAndroidNativeWebView()) return;
  if (import.meta.env.DEV) return;
  if (import.meta.env.VITE_ANDROID_APK === 'true') return;
  try {
    const updateSW = registerSW({
      immediate: true,
      onOfflineReady() {
        window.dispatchEvent(new CustomEvent('ghaule-pwa-offline-ready'));
      },
      onNeedRefresh() {
        window.dispatchEvent(new CustomEvent('ghaule-pwa-need-refresh'));
      },
    });
    (window as unknown as { __ghauleApplyPwaUpdate?: () => Promise<void> }).__ghauleApplyPwaUpdate = () =>
      updateSW(true);
  } catch {
    // Ignore SW registration errors on unsupported browsers
  }
}

cleanupLegacyServiceWorkersInAndroidWebView();
cleanupDevServiceWorkers();
registerWebPwaServiceWorker();
initTheme();
initAppIntegrityLock();
installGlobalErrorHandlers();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
