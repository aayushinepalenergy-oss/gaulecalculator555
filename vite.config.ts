import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

function stripAdminPanelForApkPlugin(): Plugin {
  const disableAdmin = process.env.VITE_DISABLE_ADMIN === 'true';
  return {
    name: 'strip-admin-panel-for-apk',
    enforce: 'pre',
    resolveId(source) {
      if (!disableAdmin) return null;
      if (source.endsWith('/views/AdminPanelView') || source.endsWith('/views/AdminPanelView.tsx')) {
        return '\0apk-empty-admin-panel';
      }
      if (
        source.endsWith('/auth/SuperAdminLoginModal') ||
        source.endsWith('/auth/SuperAdminLoginModal.tsx')
      ) {
        return '\0apk-empty-admin-modal';
      }
      return null;
    },
    load(id) {
      if (id === '\0apk-empty-admin-panel') {
        return 'export const AdminPanelView = () => null; export default AdminPanelView;';
      }
      if (id === '\0apk-empty-admin-modal') {
        return 'export const SuperAdminLoginModal = () => null; export default SuperAdminLoginModal;';
      }
      return null;
    },
  };
}

function stripCrossOriginForApkPlugin(enabled: boolean): Plugin {
  return {
    name: 'strip-crossorigin-for-apk',
    enforce: 'post',
    transformIndexHtml(html) {
      if (!enabled) return html;
      return html
        .replace(/<script([^>]*?)\s+crossorigin(?:="[^"]*")?/gi, '<script$1')
        .replace(/<link([^>]*?)\s+crossorigin(?:="[^"]*")?/gi, '<link$1');
    },
  };
}

function stubPwaRegisterForApkPlugin(enabled: boolean): Plugin {
  return {
    name: 'stub-pwa-register-for-apk',
    enforce: 'pre',
    resolveId(source) {
      if (enabled && source === 'virtual:pwa-register') {
        return '\0apk-empty-pwa-register';
      }
      return null;
    },
    load(id) {
      if (id === '\0apk-empty-pwa-register') {
        return 'export function registerSW() { return async () => {}; }';
      }
      return null;
    },
  };
}

export default defineConfig(() => {
  const isAndroidApkBuild = process.env.VITE_ANDROID_APK === 'true';
  return {
    base: isAndroidApkBuild ? './' : '/',
    plugins: [
      stripAdminPanelForApkPlugin(),
      stubPwaRegisterForApkPlugin(isAndroidApkBuild),
      react(),
      tailwindcss(),
      stripCrossOriginForApkPlugin(isAndroidApkBuild),
      ...(!isAndroidApkBuild
        ? [
            VitePWA({
              registerType: 'prompt',
              injectRegister: null,
              includeAssets: [],
              manifest: {
                id: '/',
                name: 'GHAULE CALCULATOR - Nepal Offline Calculator Hub',
                short_name: 'GhauleCalc',
                description: 'Nepal All-in-One Offline Calculator Hub - Doodh, Byaj, Price to Weight, Land area and more.',
                dir: 'ltr',
                lang: 'en',
                theme_color: '#2455C5',
                background_color: '#EAF0F8',
                display: 'standalone',
                orientation: 'portrait',
                start_url: '/',
                scope: '/',
                prefer_related_applications: false,
                categories: ['finance', 'utilities', 'productivity'],
                icons: [
                  {
                    src: '/pwa-192x192.png',
                    sizes: '192x192',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: '/pwa-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'any',
                  },
                  {
                    src: '/pwa-maskable-512x512.png',
                    sizes: '512x512',
                    type: 'image/png',
                    purpose: 'maskable',
                  },
                ],
              },
              workbox: {
                inlineWorkboxRuntime: true,
                globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,ttf,json,webp}'],
                globIgnores: [
                  '**/assets/aistudio/Screenshot_*',
                  '**/assets/aistudio/file_*',
                  '**/firebase-messaging-sw.js',
                  'downloads/**',
                ],
                maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
                cleanupOutdatedCaches: true,
                clientsClaim: false,
                skipWaiting: false,
                navigateFallbackDenylist: [
                  /^\/api\//,
                  /^\/__/,
                  /^\/sitemap\.xml$/,
                  /^\/robots\.txt$/,
                  /^\/llms\.txt$/,
                  /^\/ai\.txt$/,
                  /^\/BingSiteAuth\.xml$/,
                  /^\/google[a-zA-Z0-9_-]+\.html$/,
                  /^\/auth-relay\.html$/,
                  /^\/firebase-messaging-sw\.js$/,
                ],
                runtimeCaching: [
                  {
                    urlPattern: ({ url }) =>
                      url.pathname.startsWith('/api/') ||
                      url.hostname.includes('googleapis.com') ||
                      url.hostname.includes('firebaseio.com') ||
                      url.hostname.includes('identitytoolkit'),
                    handler: 'NetworkOnly',
                  },
                  {
                    urlPattern: ({ request, url, sameOrigin }) =>
                      sameOrigin &&
                      !url.pathname.startsWith('/node_modules/') &&
                      !url.pathname.startsWith('/src/') &&
                      !url.pathname.startsWith('/@') &&
                      !url.pathname.startsWith('/firebase-messaging-sw.js') &&
                      (request.destination === 'style' ||
                        request.destination === 'script' ||
                        request.destination === 'worker'),
                    handler: 'StaleWhileRevalidate',
                    options: {
                      cacheName: 'ghaule-app-shell-v1',
                      expiration: {
                        maxEntries: 80,
                        maxAgeSeconds: 60 * 60 * 24 * 30,
                      },
                    },
                  },
                  {
                    urlPattern: ({ request }) =>
                      request.destination === 'image' || request.destination === 'font',
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'ghaule-static-assets-v1',
                      expiration: {
                        maxEntries: 120,
                        maxAgeSeconds: 60 * 60 * 24 * 90,
                      },
                    },
                  },
                ],
              },
              devOptions: {
                enabled: false,
                type: 'module',
              },
            }),
          ]
        : []),
    ],
    build: {
      sourcemap: false,
      minify: 'esbuild',
      target: 'es2020',
      cssCodeSplit: true,
      chunkSizeWarningLimit: 1200,
      modulePreload: {
        resolveDependencies: (_filename, deps) =>
          deps.filter(
            (dep) =>
              !dep.includes('vendor-pdf') &&
              !dep.includes('jspdf') &&
              !dep.includes('html2canvas') &&
              !dep.includes('vendor-firebase') &&
              !dep.includes('firebase')
          ),
      },
      rollupOptions: {
        output: {
          manualChunks: (id) => {
            if (id.includes('preload-helper')) return 'vite-preload';
            if (id.includes('node_modules')) {
              if (id.includes('react-dom') || id.includes('/react/')) return 'vendor-react';
              if (id.includes('firebase') || id.includes('@firebase')) return 'vendor-firebase';
              if (id.includes('jspdf') || id.includes('html2canvas') || id.includes('dompurify')) return 'vendor-pdf';
              if (id.includes('lucide-react')) return 'vendor-icons';
              if (id.includes('nepali-date')) return 'vendor-dates';
            }
          },
        },
      },
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': fileURLToPath(new URL('.', import.meta.url)),
      },
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
        'firebase/functions',
        'firebase/storage',
        'canvas-confetti',
        'jspdf',
        'jspdf-autotable',
        'jsqr',
        'qrcode',
      ],
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      allowedHosts: true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? { ignored: ['**/*'] } : {},
    },
  };
});
