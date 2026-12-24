/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — Native Android APK & Web/PWA Compatibility Bridge
 * Handles WhatsApp/tel/external intents, MediaStore file downloads (PDF/CSV/JSON/PNG),
 * native Android PrintManager printing, and Bluetooth ESC/POS thermal printing.
 */

import { classifyError, reportAppError, sanitizeUserFacingMessage } from './errorSystem';

import { sanitizeExternalUrl } from './securityHardening';

export interface PairedBluetoothPrinter {
  name: string;
  address: string;
  bonded?: boolean;
}

interface NativeAndroidAppBridge {
  openExternalUrl?: (url: string) => boolean | void;
  saveFileBase64?: (base64Data: string, filename: string, mimeType: string) => boolean | void;
  shareText?: (title: string, text: string) => boolean | void;
  shareFileBase64?: (base64Data: string, filename: string, mimeType: string, title: string) => boolean | void;
  printHtml?: (html: string, jobName: string) => void;
  getAppVersion?: () => string;
  hasCameraPermission?: () => boolean;
  requestCameraPermission?: () => boolean;
  openAppSettings?: () => void;
  requestPlayIntegrityToken?: (nonce: string) => void;
  setScreenSecurity?: (enabled: boolean) => boolean;
  getSecurityPostureJson?: () => string;
}

export interface NativeAndroidDocScannerBridge {
  isAvailable?: () => boolean;
  getPreferredStorageLabel?: () => string;
  launchCameraXScanner?: (facingMode: string) => boolean;
  beginFileWrite?: (scope: string, docId: string, fileName: string, mimeType: string) => string;
  appendFileChunk?: (token: string, base64Chunk: string) => boolean;
  abortFileWrite?: (token: string) => void;
  commitFileWrite?: (token: string, metaJson: string) => string;
  listDocumentsJson?: (scope: string) => string;
  getStorageStatsJson?: (scope: string) => string;
  readDocumentBase64Chunk?: (scope: string, docId: string, offset: number, length: number) => string;
  openDocumentNative?: (scope: string, docId: string) => boolean;
  shareDocumentNative?: (scope: string, docId: string) => boolean;
  exportDocumentWithPicker?: (scope: string, docId: string) => boolean;
  renameDocument?: (scope: string, docId: string, newName: string) => string;
  deleteDocument?: (scope: string, docId: string) => boolean;
}

interface NativeBluetoothPrinterBridge {
  isSupported?: () => boolean;
  getPairedPrintersJson?: () => string;
  printEscPosBase64?: (base64Bytes: string, printerAddress?: string) => string;
}

export interface NativeAndroidSuperAdminBridge {
  isBiometricAvailable?: () => boolean;
  isBiometricEnabled?: () => boolean;
  setBiometricEnabled?: (enabled: boolean) => boolean;
  isOfflineVaultEnrolled?: () => boolean;
  enrollOfflineVault?: (email: string, pbkdf2HashBase64: string, saltBase64: string) => boolean;
  verifyOfflinePassphraseHash?: (email: string, candidateHashBase64: string) => boolean;
  getOfflineVaultSalt?: (email: string) => string;
  authenticateWithBiometric?: (title: string, subtitle: string) => void;
  authenticateAppLockWithBiometric?: (title: string, subtitle: string) => void;
  getLockoutStateJson?: () => string;
  recordFailedAttemptNative?: (maxAttempts: number, lockoutSeconds: number) => string;
  resetLockoutNative?: () => void;
  clearSuperAdminVault?: () => void;
}

export interface NativeAndroidJaapCapabilities {
  supported: boolean;
  onDeviceRecognitionAvailable: boolean;
  offlineHindiAvailable: boolean;
  microphonePermissionGranted: boolean;
  notificationPermissionGranted: boolean;
  androidSdkInt: number;
  message?: string;
}

export interface NativeAndroidJaapStateSnapshot {
  ownerUid: string;
  targetMantra: string;
  sessionStatus: 'idle' | 'listening' | 'paused';
  activeSessionId: string | null;
  activeSessionStartTime: number | null;
  activeSessionElapsedSec: number;
  currentSessionCount: number;
  todayJaapCount: number;
  monthJaapCount?: number;
  totalJaapCount: number;
  dailyTarget: number;
  detectedSpeedBand?: 'slow' | 'normal' | 'fast';
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastRecognizedAt: number | null;
  offlineHindiAvailable: boolean;
  completed108At?: number | null;
  isBhajanPlaying?: boolean;
}

export interface NativeAndroidJaapBridge {
  getCapabilitiesJson?: (uid: string) => string;
  getStateJson?: (uid: string) => string;
  getHistoryJson?: (uid: string) => string;
  startSession?: (uid: string, dailyTarget: number) => string;
  startSessionWithMode?: (uid: string, dailyTarget: number, mode: string) => string;
  pauseSession?: (uid: string) => string;
  resumeSession?: (uid: string) => string;
  stopSession?: (uid: string) => string;
  setDailyTarget?: (uid: string, dailyTarget: number) => string;
  resetTodayProgress?: (uid: string) => string;
  stopBhajan?: () => string;
  toggleBhajan?: () => string;
  openOfflineSpeechSettings?: () => boolean;
  downloadOfflineHindiModel?: () => boolean;
}

export interface NativeAndroidSharedHisabBridge {
  generateSecureShareId?: (prefix: string) => string;
  saveOwnerShareJson?: (uid: string, shareJson: string) => boolean;
  getOwnerSharesJson?: (uid: string) => string;
  updateShareStatus?: (uid: string, shareId: string, status: string, updatedAt: number) => boolean;
  deleteOwnerShare?: (uid: string, shareId: string) => boolean;
  isNetworkConnected?: () => boolean;
}

export interface NativeAndroidAdsBridge {
  isAvailable?: () => boolean;
  getConfigJson?: () => string;
  applyConfigJson?: (configJson: string) => boolean;
  refreshConfigFromCloud?: () => boolean;
  setScreen?: (screenView: string) => void;
  notifyAction?: () => void;
  showInterstitialIfEligible?: () => boolean;
  showRewardedAd?: (rewardTag?: string) => boolean;
  showTestAd?: (format: string) => boolean;
  getConsentStatus?: () => string;
  showPrivacyOptionsForm?: () => boolean;
}

declare global {
  interface Window {
    AndroidApp?: NativeAndroidAppBridge;
    AndroidThermalPrinter?: NativeBluetoothPrinterBridge;
    AndroidSuperAdmin?: NativeAndroidSuperAdminBridge;
    AndroidJaapCounter?: NativeAndroidJaapBridge;
    AndroidSharedHisab?: NativeAndroidSharedHisabBridge;
    AndroidDocScanner?: NativeAndroidDocScannerBridge;
    AndroidAds?: NativeAndroidAdsBridge;
    onAndroidBiometricResult?: (result: { success: boolean; error?: string; proof?: string }) => void;
    onAndroidRewardedAdResult?: (result: { rewarded: boolean; tag?: string; error?: string }) => void;
    onAndroidJaapStateChanged?: (snapshot: NativeAndroidJaapStateSnapshot) => void;
    onAndroidCameraPermissionResult?: (granted: boolean, permanentlyDenied?: boolean) => void;
    onAndroidCameraPermissionChanged?: (granted: boolean) => void;
    onAndroidCameraXCaptured?: (dataUrl: string) => void;
    onAndroidSafDocumentSaved?: (record: any) => void;
    __ghauleHandleBackPress?: () => boolean;
  }
}

export function isAndroidNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const host = String(window.location?.hostname || '').toLowerCase();
  return Boolean(
    window.AndroidApp ||
      (window as any).AndroidAuth ||
      (window as any).AndroidSync ||
      (window as any).AndroidAppLock ||
      window.AndroidThermalPrinter ||
      window.AndroidSuperAdmin ||
      window.AndroidJaapCounter ||
      window.AndroidSharedHisab ||
      host === 'appassets.androidplatform.net'
  );
}

export const isAndroidNativeWebView = isAndroidNativeApp;

export function hasNativeCameraPermission(): boolean | null {
  try {
    if (typeof window !== 'undefined' && window.AndroidApp?.hasCameraPermission) {
      return Boolean(window.AndroidApp.hasCameraPermission());
    }
  } catch {}
  return null;
}

export function requestNativeCameraPermission(): boolean {
  try {
    if (typeof window !== 'undefined' && window.AndroidApp?.requestCameraPermission) {
      return Boolean(window.AndroidApp.requestCameraPermission());
    }
  } catch {}
  return false;
}

export function openNativeAppSettings(): boolean {
  try {
    if (typeof window !== 'undefined' && window.AndroidApp?.openAppSettings) {
      window.AndroidApp.openAppSettings();
      return true;
    }
  } catch {}
  return false;
}

export async function ensureNativeCameraPermissionDetailed(): Promise<{
  granted: boolean;
  permanentlyDenied: boolean;
}> {
  if (!isAndroidNativeApp()) return { granted: true, permanentlyDenied: false };
  const already = hasNativeCameraPermission();
  if (already === true) return { granted: true, permanentlyDenied: false };
  if (already === null || !window.AndroidApp?.requestCameraPermission) {
    // Bridge lacks explicit check/request -> allow WebView.onPermissionRequest to prompt
    return { granted: true, permanentlyDenied: false };
  }

  return new Promise<{ granted: boolean; permanentlyDenied: boolean }>((resolve) => {
    const timer = setTimeout(() => {
      delete window.onAndroidCameraPermissionResult;
      resolve({ granted: hasNativeCameraPermission() === true, permanentlyDenied: false });
    }, 25000);

    window.onAndroidCameraPermissionResult = (res, permDenied) => {
      clearTimeout(timer);
      delete window.onAndroidCameraPermissionResult;
      resolve({ granted: Boolean(res), permanentlyDenied: Boolean(permDenied) });
    };

    const launched = requestNativeCameraPermission();
    if (!launched) {
      clearTimeout(timer);
      delete window.onAndroidCameraPermissionResult;
      resolve({ granted: false, permanentlyDenied: false });
    }
  });
}

export async function ensureNativeCameraPermission(): Promise<boolean> {
  const res = await ensureNativeCameraPermissionDetailed();
  return res.granted;
}

export function isNativeCameraXAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.AndroidDocScanner?.launchCameraXScanner);
  } catch {
    return false;
  }
}

export function launchNativeCameraXScanner(facingMode: 'environment' | 'user' = 'environment'): boolean {
  try {
    if (typeof window !== 'undefined' && window.AndroidDocScanner?.launchCameraXScanner) {
      return Boolean(window.AndroidDocScanner.launchCameraXScanner(facingMode));
    }
  } catch {}
  return false;
}

export async function acquireBestCameraStream(
  preferUltraHd = true,
  facingMode: 'environment' | 'user' = 'environment',
  deviceId?: string
): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error('Camera unavailable'), { name: 'NotFoundError' });
  }

  const facingConstraint = deviceId
    ? { deviceId: { exact: deviceId } }
    : { facingMode: { ideal: facingMode } };

  const attempts: MediaStreamConstraints[] = preferUltraHd
    ? [
        {
          audio: false,
          video: {
            ...facingConstraint,
            width: { ideal: 3840, min: 1280 },
            height: { ideal: 2160, min: 720 },
          },
        },
        {
          audio: false,
          video: {
            ...facingConstraint,
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        },
        { audio: false, video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode } },
        { audio: false, video: true },
      ]
    : [
        {
          audio: false,
          video: {
            ...facingConstraint,
            width: { ideal: 1920, min: 640 },
            height: { ideal: 1080, min: 480 },
          },
        },
        { audio: false, video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode } },
        { audio: false, video: true },
      ];

  let lastErr: unknown;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err: any) {
      lastErr = err;
      const errName = String(err?.name || '').toLowerCase();
      // Never swallow explicit permission denial by retrying
      if (errName.includes('notallowed') || errName.includes('permission')) {
        throw err;
      }
    }
  }
  throw lastErr;
}

interface PrewarmCameraResult {
  stream: MediaStream | null;
  error?: unknown;
}

let pendingPrewarmCameraPromise: Promise<PrewarmCameraResult> | null = null;
let pendingPrewarmFacing: 'environment' | 'user' = 'environment';

export function prewarmDocumentScannerCamera(
  facingMode: 'environment' | 'user' = 'environment'
): void {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return;
  }
  if (isAndroidNativeApp() && hasNativeCameraPermission() !== true) {
    return;
  }
  pendingPrewarmFacing = facingMode;
  const p: Promise<PrewarmCameraResult> = acquireBestCameraStream(true, facingMode)
    .then((stream): PrewarmCameraResult => ({ stream }))
    .catch((error): PrewarmCameraResult => {
      if (pendingPrewarmCameraPromise === p) {
        pendingPrewarmCameraPromise = null;
      }
      return { stream: null, error };
    });
  pendingPrewarmCameraPromise = p;
}

export function consumePrewarmedCameraStream(
  facingMode: 'environment' | 'user'
): Promise<MediaStream> | null {
  if (!pendingPrewarmCameraPromise || pendingPrewarmFacing !== facingMode) {
    return null;
  }
  const p = pendingPrewarmCameraPromise;
  pendingPrewarmCameraPromise = null;
  return p.then((res) => {
    if (res.stream) return res.stream;
    throw res.error ?? Object.assign(new Error('Camera unavailable'), { name: 'NotFoundError' });
  });
}

/**
 * Returns false inside the Android APK (both at build time via VITE_DISABLE_ADMIN=true
 * and at runtime when running inside the Android WebView APK), ensuring the APK never
 * exposes any Admin Panel, Admin Login modal, or Admin controls.
 */
export function isAdminAccessEnabledInCurrentPlatform(): boolean {
  try {
    const envDisable = (import.meta as any)?.env?.VITE_DISABLE_ADMIN;
    if (envDisable === 'true' || envDisable === true) {
      return false;
    }
  } catch {
    // ignore in non-Vite Node test runtimes
  }
  if (isAndroidNativeApp()) {
    return false;
  }
  return true;
}

export function isAndroidJaapBridgeAvailable(): boolean {
  return typeof window !== 'undefined' && Boolean(window.AndroidJaapCounter?.startSession);
}

export function generateAndroidSecureShareId(prefix: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.AndroidSharedHisab?.generateSecureShareId) {
      const id = window.AndroidSharedHisab.generateSecureShareId(prefix);
      return id && id.length >= 12 ? id : null;
    }
  } catch {}
  return null;
}

export function saveAndroidOwnerShareJson(uid: string, shareJson: string): boolean {
  try {
    if (typeof window !== 'undefined' && window.AndroidSharedHisab?.saveOwnerShareJson) {
      return Boolean(window.AndroidSharedHisab.saveOwnerShareJson(uid, shareJson));
    }
  } catch {}
  return false;
}

export function getAndroidOwnerSharesJson(uid: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.AndroidSharedHisab?.getOwnerSharesJson) {
      return window.AndroidSharedHisab.getOwnerSharesJson(uid) || null;
    }
  } catch {}
  return null;
}

export function updateAndroidOwnerShareStatus(
  uid: string,
  shareId: string,
  status: string,
  updatedAt: number
): boolean {
  try {
    if (typeof window !== 'undefined' && window.AndroidSharedHisab?.updateShareStatus) {
      return Boolean(window.AndroidSharedHisab.updateShareStatus(uid, shareId, status, updatedAt));
    }
  } catch {}
  return false;
}

export function deleteAndroidOwnerShare(uid: string, shareId: string): boolean {
  try {
    if (typeof window !== 'undefined' && window.AndroidSharedHisab?.deleteOwnerShare) {
      return Boolean(window.AndroidSharedHisab.deleteOwnerShare(uid, shareId));
    }
  } catch {}
  return false;
}

export function isAndroidNetworkConnected(): boolean | null {
  try {
    if (typeof window !== 'undefined' && window.AndroidSharedHisab?.isNetworkConnected) {
      return Boolean(window.AndroidSharedHisab.isNetworkConnected());
    }
  } catch {}
  return null;
}

export function isAndroidBiometricAvailable(): boolean {
  try {
    return Boolean(window.AndroidSuperAdmin?.isBiometricAvailable?.());
  } catch {
    return false;
  }
}

export function isAndroidBiometricEnabled(): boolean {
  try {
    return Boolean(window.AndroidSuperAdmin?.isBiometricEnabled?.());
  } catch {
    return false;
  }
}

export function promptAndroidBiometric(
  title = 'Super Admin Verification',
  subtitle = 'Verify fingerprint or device biometric to unlock Gaule Control Center'
): Promise<{ success: boolean; error?: string; proof?: string }> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.AndroidSuperAdmin?.authenticateWithBiometric) {
      resolve({
        success: false,
        error: 'Android Biometric hardware bridge is only available inside the Android APK.',
      });
      return;
    }

    const timeout = setTimeout(() => {
      delete window.onAndroidBiometricResult;
      resolve({ success: false, error: 'Biometric authentication timed out.' });
    }, 45000);

    window.onAndroidBiometricResult = (res) => {
      clearTimeout(timeout);
      delete window.onAndroidBiometricResult;
      resolve({
        success: Boolean(res?.success),
        error: res?.error,
        proof: res?.proof,
      });
    };

    try {
      window.AndroidSuperAdmin.authenticateWithBiometric(title, subtitle);
    } catch (err: any) {
      clearTimeout(timeout);
      delete window.onAndroidBiometricResult;
      resolve({ success: false, error: err?.message || 'Failed to launch biometric prompt.' });
    }
  });
}

export function getAndroidSecurityPosture(): {
  nativeBridge: boolean;
  isDebuggable?: boolean;
  apkSha256?: string;
  installerPackage?: string;
  rootIndicatorsDetected?: boolean;
  testKeysDetected?: boolean;
  screenSecure?: boolean;
} {
  if (typeof window === 'undefined' || !window.AndroidApp?.getSecurityPostureJson) {
    return { nativeBridge: false };
  }
  try {
    const raw = window.AndroidApp.getSecurityPostureJson();
    const parsed = JSON.parse(raw || '{}');
    return { nativeBridge: true, ...parsed };
  } catch {
    return { nativeBridge: true };
  }
}

/**
 * Opens external URLs (WhatsApp wa.me, tel:, mailto:, https:) safely in both
 * Android WebView APK (via Intent.ACTION_VIEW) and standard Web/PWA browsers.
 * Rejects javascript:, file:, data:, content:, vbscript: schemes to prevent XSS/scheme injection.
 */
export function openExternalUrl(url: string): boolean {
  if (typeof window === 'undefined' || !url) return false;
  const safeUrl = sanitizeExternalUrl(url);
  if (!safeUrl) {
    console.warn('[AndroidBridge] Blocked unsafe external URL scheme.');
    return false;
  }

  try {
    if (window.AndroidApp?.openExternalUrl) {
      window.AndroidApp.openExternalUrl(safeUrl);
      return true;
    }
  } catch (err) {
    console.warn('[AndroidBridge] openExternalUrl native fallback triggered:', err);
  }

  try {
    if (/^(tel:|mailto:|whatsapp:)/i.test(safeUrl)) {
      const a = document.createElement('a');
      a.href = safeUrl;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return true;
    }

    const opened = window.open(safeUrl, '_blank', 'noopener,noreferrer');
    if (opened) return true;

    const a = document.createElement('a');
    a.href = safeUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch (err) {
    console.warn('[AndroidBridge] Browser external URL error:', err);
    return false;
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  return uint8ToBase64(new Uint8Array(buf));
}

function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
  if (
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    !document.body ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

/**
 * Downloads a Blob (PDF, CSV, JSON, PNG, etc.) cleanly on both Android WebView APK
 * (via Base64 -> Android MediaStore Downloads) and standard browsers.
 */
export async function downloadBlobFile(
  blob: Blob,
  filename: string,
  mimeType = blob.type || 'application/octet-stream'
): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  if (window.AndroidApp?.saveFileBase64) {
    try {
      const b64 = await blobToBase64(blob);
      window.AndroidApp.saveFileBase64(b64, filename, mimeType);
      return true;
    } catch (err) {
      console.warn('[AndroidBridge] Native blob save failed, falling back to browser download:', err);
    }
  }

  triggerBrowserBlobDownload(blob, filename);
  return true;
}

export async function downloadTextFile(
  content: string,
  filename: string,
  mimeType = 'text/plain;charset=utf-8'
): Promise<boolean> {
  const blob = new Blob([content], { type: mimeType });
  return downloadBlobFile(blob, filename, mimeType);
}

export function downloadDataUrlFile(dataUrl: string, filename: string): boolean {
  if (typeof window === 'undefined') return false;

  if (window.AndroidApp?.saveFileBase64 && dataUrl.startsWith('data:')) {
    try {
      const commaIdx = dataUrl.indexOf(',');
      const meta = dataUrl.slice(5, commaIdx);
      const mimeType = meta.split(';')[0] || 'application/octet-stream';
      const base64Data = dataUrl.slice(commaIdx + 1);
      window.AndroidApp.saveFileBase64(base64Data, filename, mimeType);
      return true;
    } catch (err) {
      console.warn('[AndroidBridge] Native dataUrl save failed:', err);
    }
  }

  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  return true;
}

/**
 * Shares plain text using Android's native ACTION_SEND chooser inside APK WebView,
 * or Web Share API when available in mobile browsers.
 */
export async function shareTextNative(title: string, text: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (window.AndroidApp?.shareText) {
    try {
      window.AndroidApp.shareText(title, text);
      return true;
    } catch {}
  }
  if (typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function') {
    try {
      await (navigator as any).share({ title, text });
      return true;
    } catch {}
  }
  return false;
}

/**
 * Shares a generated file/receipt Blob via Android FileProvider + ACTION_SEND chooser inside APK,
 * falling back to Web Share API / download in standard browsers.
 */
export async function shareBlobNative(
  blob: Blob,
  filename: string,
  title = filename,
  mimeType = blob.type || 'application/octet-stream'
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (window.AndroidApp?.shareFileBase64) {
    try {
      const b64 = await blobToBase64(blob);
      window.AndroidApp.shareFileBase64(b64, filename, mimeType, title);
      return true;
    } catch {}
  }
  if (typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function') {
    try {
      const file = new File([blob], filename, { type: mimeType });
      if (typeof (navigator as any).canShare === 'function' && (navigator as any).canShare({ files: [file] })) {
        await (navigator as any).share({ title, files: [file] });
        return true;
      }
    } catch {}
  }
  return downloadBlobFile(blob, filename, mimeType);
}

/**
 * Saves a jsPDF document cleanly across Android APK WebView and Web browsers.
 */
export function saveJsPdfDocument(
  doc: { output: (type: 'arraybuffer') => ArrayBuffer; save: (name: string) => void },
  filename: string
): boolean {
  try {
    if (typeof window === 'undefined') {
      doc.save(filename);
      return true;
    }

    if (window.AndroidApp?.saveFileBase64) {
      try {
        const buf = doc.output('arraybuffer');
        const b64 = uint8ToBase64(new Uint8Array(buf));
        window.AndroidApp.saveFileBase64(b64, filename, 'application/pdf');
        return true;
      } catch (err) {
        reportAppError(err, { context: 'pdf_native_save', silent: true });
      }
    }

    doc.save(filename);
    return true;
  } catch (err) {
    reportAppError(err, { context: 'pdf_generation' });
    return false;
  }
}

/**
 * Copies text safely in Android WebView, sandboxed iframes, HTTP, and modern browsers.
 * Uses navigator.clipboard when permitted, falling back to a hidden textarea + execCommand('copy').
 */
export async function copyTextSafe(text: string): Promise<boolean> {
  if (!text && text !== '') return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (common in WebViews and iframes)
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return Boolean(copied);
  } catch {
    return false;
  }
}

/**
 * Prints arbitrary HTML via Android PrintManager (when in APK) or a hidden iframe (when in Browser).
 */
export function printHtmlDocument(html: string, jobTitle = 'Gaule Calculator Receipt'): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  if (window.AndroidApp?.printHtml) {
    try {
      window.AndroidApp.printHtml(html, jobTitle);
      return;
    } catch (err) {
      reportAppError(err, { context: 'pdf_print_html', silent: true });
    }
  }

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 1500);
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      if (typeof window.print === 'function') window.print();
    } finally {
      cleanup();
    }
  };

  iframe.srcdoc = html;
}

/**
 * Extracts a specific DOM element (such as a receipt/invoice preview box) and prints it
 * cleanly without capturing backdrop overlays, sticky headers, or scroll-clipping containers.
 */
export function printElementHtml(
  element: HTMLElement | null | undefined,
  jobTitle = 'Gaule Calculator Document'
): void {
  if (!element || typeof document === 'undefined') {
    printCurrentView(jobTitle);
    return;
  }

  const headStyles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
    .map((node) => node.outerHTML)
    .join('\n');

  const safeTitle = jobTitle.replace(/[<>&"]/g, '');
  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeTitle}</title>
${headStyles}
<style>
  @page { margin: 10mm; }
  html, body {
    background: #ffffff !important;
    color: #0f172a !important;
    margin: 0 !important;
    padding: 12px !important;
    height: auto !important;
    overflow: visible !important;
  }
  .no-print { display: none !important; }
  * { max-height: none !important; }
</style>
</head>
<body class="bg-white text-slate-900">
  <div style="max-width: 780px; margin: 0 auto;">
    ${element.outerHTML}
  </div>
</body>
</html>`;

  printHtmlDocument(html, jobTitle);
}

/**
 * Prints the current page/modal cleanly on Android APK (wrapping current document styles)
 * or via window.print() in standard browsers.
 */
export function printCurrentView(jobTitle = 'Gaule Calculator Document'): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  if (window.AndroidApp?.printHtml) {
    try {
      const html = `<!DOCTYPE html><html>${document.head.outerHTML}<body>${document.body.innerHTML}</body></html>`;
      window.AndroidApp.printHtml(html, jobTitle);
      return;
    } catch (err) {
      console.warn('[AndroidBridge] printCurrentView native fallback:', err);
    }
  }

  if (typeof window.print === 'function') {
    window.print();
  }
}

// ---------------------------------------------------------------------------
// Bluetooth ESC/POS Thermal Printer Bridge (58mm & 80mm)
// ---------------------------------------------------------------------------

export function isBluetoothEscPosAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.AndroidThermalPrinter?.printEscPosBase64)
  );
}

export function getPairedBluetoothPrinters(): PairedBluetoothPrinter[] {
  if (typeof window === 'undefined' || !window.AndroidThermalPrinter?.getPairedPrintersJson) {
    return [];
  }
  try {
    const raw = window.AndroidThermalPrinter.getPairedPrintersJson();
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('[AndroidBridge] Failed to read paired Bluetooth printers:', err);
    return [];
  }
}

export function sendEscPosToBluetoothPrinter(
  bytes: Uint8Array,
  printerAddress?: string
): { success: boolean; message: string } {
  if (typeof window === 'undefined' || !window.AndroidThermalPrinter?.printEscPosBase64) {
    const classified = classifyError(new Error('Bluetooth printer unavailable'), 'bluetooth_printer');
    return {
      success: false,
      message: classified.userMessage,
    };
  }

  try {
    const base64 = uint8ToBase64(bytes);
    const rawResp = window.AndroidThermalPrinter.printEscPosBase64(base64, printerAddress || '');
    const parsed = JSON.parse(rawResp || '{}');
    if (parsed.success) {
      return {
        success: true,
        message: parsed.message || 'Printed via Bluetooth ESC/POS!',
      };
    }
    const safeMsg = sanitizeUserFacingMessage(
      parsed.message || 'Bluetooth printer connection failed',
      'bluetooth_printer'
    );
    reportAppError(new Error(String(parsed.message || 'bluetooth_print_failed')), {
      context: 'bluetooth_printer',
      silent: true,
    });
    return {
      success: false,
      message: safeMsg,
    };
  } catch (err: any) {
    const classified = reportAppError(err, { context: 'bluetooth_printer', silent: true });
    return {
      success: false,
      message: classified.userMessage,
    };
  }
}

