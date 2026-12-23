import { useEffect, useState } from 'react';
import { isAndroidNativeWebView } from '../utils/androidBridge';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroidApp, setIsAndroidApp] = useState(false);
  const [isOfflineReady, setIsOfflineReady] = useState<boolean>(() => isAndroidNativeWebView());
  const [needRefresh, setNeedRefresh] = useState(false);

  useEffect(() => {
    const insideNativeApp = isAndroidNativeWebView();
    setIsAndroidApp(insideNativeApp);

    // Detect standalone mode (already installed APK / PWA)
    const isStandalone =
      insideNativeApp ||
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    // Detect iOS devices
    const userAgent = window.navigator.userAgent.toLowerCase();
    const isIOSDevice = /iphone|ipad|ipod/.test(userAgent);
    setIsIOS(isIOSDevice);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    const handleOfflineReady = () => {
      setIsOfflineReady(true);
    };

    const handleNeedRefresh = () => {
      setNeedRefresh(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('ghaule-pwa-offline-ready', handleOfflineReady);
    window.addEventListener('ghaule-pwa-need-refresh', handleNeedRefresh);

    // Check active Service Worker readiness accurately
    if (insideNativeApp) {
      setIsOfflineReady(true);
    } else if ('serviceWorker' in navigator) {
      if (navigator.serviceWorker.controller) {
        setIsOfflineReady(true);
      }
      navigator.serviceWorker.ready
        .then((reg) => {
          if (reg.active) setIsOfflineReady(true);
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('ghaule-pwa-offline-ready', handleOfflineReady);
      window.removeEventListener('ghaule-pwa-need-refresh', handleNeedRefresh);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    if (!deferredPrompt) return false;
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
        return true;
      }
    } catch {
      // fallback
    }
    return false;
  };

  const applyUpdate = async (): Promise<void> => {
    const updater = (window as unknown as { __ghauleApplyPwaUpdate?: () => Promise<void> })
      .__ghauleApplyPwaUpdate;
    if (typeof updater === 'function') {
      await updater();
      setNeedRefresh(false);
    }
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    isAndroidApp,
    isOfflineReady,
    needRefresh,
    install,
    applyUpdate,
  };
}
