/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE QR SCANNER — 100% LOCAL ONLINE + OFFLINE QR CODE READER
 *
 * Features:
 * - Live Camera QR Scanning via local jsQR (+ optional BarcodeDetector)
 * - Gallery Image QR Scanning (multi-scale local decode)
 * - Flashlight On/Off, Auto QR Detection, & strict camera resource cleanup
 * - Recognizes Text, URL, Wi-Fi, Phone, Email, Contact (vCard/MECARD), SMS
 * - Security: Never auto-opens URLs, flags suspicious/dangerous URLs,
 *   masks Wi-Fi password by default, requires explicit user confirmation before external actions.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  AlertTriangle,
  BookmarkCheck,
  Camera,
  CheckCircle2,
  Contact,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flashlight,
  FlashlightOff,
  Globe,
  History,
  ImagePlus,
  Mail,
  MessageSquare,
  Phone,
  ScanQrCode,
  Search,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Type,
  Wifi,
  X,
} from 'lucide-react';
import { Language } from '../../types';
import { pick5 } from '../../utils/i18nHelper';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import {
  acquireBestCameraStream,
  copyTextSafe,
  downloadTextFile,
  ensureNativeCameraPermissionDetailed,
  hasNativeCameraPermission,
  isAndroidNativeApp,
  isNativeCameraXAvailable,
  launchNativeCameraXScanner,
  openExternalUrl,
  openNativeAppSettings,
  shareTextNative,
} from '../../utils/androidBridge';
import {
  ParsedQrResult,
  buildVcardDownloadContent,
  parseScannedQrPayload,
} from '../../utils/qrPayloadParser';
import {
  SavedScannedQrItem,
  clearScannedQrHistory,
  deleteScannedQrItem,
  getScannedQrHistory,
  saveScannedQrItem,
} from '../../utils/qrToolsStorage';
import { loadImageElement, readFileAsDataUrl } from '../../utils/docScannerVision';

interface QrScannerToolProps {
  language: Language;
  showToast?: (msg: string) => void;
}

export const QrScannerTool: React.FC<QrScannerToolProps> = ({ language, showToast }) => {
  const [activeTab, setActiveTab] = useState<'scan' | 'history'>('scan');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraDenied, setCameraDenied] = useState(false);
  const [cameraPermanentlyDenied, setCameraPermanentlyDenied] = useState(false);
  const [cameraUnavailable, setCameraUnavailable] = useState(false);
  const cameraReqIdRef = useRef<number>(0);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [scanResult, setScanResult] = useState<ParsedQrResult | null>(null);
  const [scanSource, setScanSource] = useState<'camera' | 'gallery'>('camera');
  const [resultSavedToHistory, setResultSavedToHistory] = useState(false);
  const [showWifiPassword, setShowWifiPassword] = useState(false);
  const [pendingExternalConfirm, setPendingExternalConfirm] = useState<{
    label: string;
    targetUrl: string;
    isHttpUrl: boolean;
  } | null>(null);

  const [history, setHistory] = useState<SavedScannedQrItem[]>(() => getScannedQrHistory());
  const [historySearch, setHistorySearch] = useState('');

  const stopCameraAndLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
    setCameraActive(false);
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const handleDetectedPayload = useCallback(
    (rawText: string, source: 'camera' | 'gallery') => {
      stopCameraAndLoop();
      playSuccessSound();
      const parsed = parseScannedQrPayload(rawText);
      setScanSource(source);
      setScanResult(parsed);
      setShowWifiPassword(false);
      setResultSavedToHistory(false);
      setPendingExternalConfirm(null);
    },
    [stopCameraAndLoop]
  );

  // Release camera on unmount or visibility change
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        stopCameraAndLoop();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      stopCameraAndLoop();
    };
  }, [stopCameraAndLoop]);

  useEffect(() => {
    if (activeTab !== 'scan' || scanResult) {
      stopCameraAndLoop();
    }
  }, [activeTab, scanResult, stopCameraAndLoop]);

  const startLiveScanner = useCallback(async () => {
    const reqId = ++cameraReqIdRef.current;
    stopCameraAndLoop();
    setCameraDenied(false);
    setCameraPermanentlyDenied(false);
    setCameraUnavailable(false);
    setScanResult(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraUnavailable(true);
      showToast?.(
        pick5(language, {
          en: 'Live camera API is unavailable here. Use Phone Cam or Gallery to scan QR.',
          ne: 'लाइभ क्यामेरा उपलब्ध छैन — Phone Cam वा Gallery प्रयोग गर्नुहोस्।',
          hi: 'लाइव कैमरा उपलब्ध नहीं है — फ़ोन कैमरा या गैलरी से QR स्कैन करें।',
          bho: 'लाइव कैमरा उपलब्ध नइखे — फोन कैमरा भा गैलरी से QR स्कैन करीं।',
          mai: 'लाइव कैमरा उपलब्ध नहि अछि — फोन कैमरा वा गैलरी सँ QR स्कैन करू।',
        })
      );
      return;
    }

    if (isAndroidNativeApp()) {
      const nativePerm = await ensureNativeCameraPermissionDetailed();
      if (reqId !== cameraReqIdRef.current) return;
      if (!nativePerm.granted) {
        setCameraDenied(true);
        setCameraPermanentlyDenied(nativePerm.permanentlyDenied);
        if (nativePerm.permanentlyDenied) {
          showToast?.(
            pick5(language, {
              en: 'Camera permission is blocked. Tap App Settings to allow Camera.',
              ne: 'क्यामेरा अनुमति बन्द छ — App Settings खोलेर अनुमति दिनुहोस्।',
              hi: 'कैमरा अनुमति बंद है — App Settings खोलकर कैमरा चालू करें।',
              bho: 'कैमरा अनुमति बंद बा — App Settings खोल के कैमरा चालू करीं।',
              mai: 'कैमरा अनुमति बंद अछि — App Settings खोलि कए कैमरा चालू करू।',
            })
          );
        }
        return;
      }
    }

    setCameraStarting(true);
    try {
      const stream = await acquireBestCameraStream(false);
      if (reqId !== cameraReqIdRef.current) {
        stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {}
        });
        return;
      }
      streamRef.current = stream;
      // Make <video> rendered before play() so Android WebView & mobile browsers never stall on display:none
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      const track = stream.getVideoTracks()[0];
      if (track && typeof track.getCapabilities === 'function') {
        try {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps?.torch));
        } catch {
          setTorchSupported(false);
        }
      }

      const canvas = scanCanvasRef.current || document.createElement('canvas');
      scanCanvasRef.current = canvas;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      const nativeDetector =
        typeof (window as any).BarcodeDetector === 'function'
          ? new (window as any).BarcodeDetector({ formats: ['qr_code'] })
          : null;

      let lastTickMs = 0;
      const tick = async (ts: number) => {
        if (!streamRef.current || !videoRef.current || reqId !== cameraReqIdRef.current) return;
        const vid = videoRef.current;

        if (vid.readyState >= 2 && vid.videoWidth > 0 && ts - lastTickMs >= 90) {
          lastTickMs = ts;

          if (nativeDetector) {
            try {
              const found = await nativeDetector.detect(vid);
              if (Array.isArray(found) && found[0]?.rawValue) {
                handleDetectedPayload(String(found[0].rawValue), 'camera');
                return;
              }
            } catch {
              // Fallback to jsQR below
            }
          }

          if (ctx) {
            const maxDim = 960;
            const scale = Math.min(1, maxDim / Math.max(vid.videoWidth, vid.videoHeight));
            const w = Math.max(120, Math.round(vid.videoWidth * scale));
            const h = Math.max(120, Math.round(vid.videoHeight * scale));
            if (canvas.width !== w || canvas.height !== h) {
              canvas.width = w;
              canvas.height = h;
            }
            ctx.drawImage(vid, 0, 0, w, h);
            const imgData = ctx.getImageData(0, 0, w, h);
            const code = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
            if (code?.data) {
              handleDetectedPayload(code.data, 'camera');
              return;
            }
          }
        }

        rafRef.current = requestAnimationFrame((nextTs) => {
          void tick(nextTs);
        });
      };

      rafRef.current = requestAnimationFrame((nextTs) => {
        void tick(nextTs);
      });
    } catch (err: any) {
      if (reqId !== cameraReqIdRef.current) return;
      setCameraActive(false);
      const name = String(err?.name || '').toLowerCase();
      if (name.includes('notallowed') || name.includes('permission') || name.includes('security')) {
        setCameraDenied(true);
        const inIframe = (() => {
          try {
            return window.self !== window.top;
          } catch {
            return true;
          }
        })();
        showToast?.(
          inIframe && !isAndroidNativeApp()
            ? pick5(language, {
                en: 'Camera is blocked in preview frame or browser settings. Allow Camera in browser or use Phone Cam / Gallery.',
                ne: 'ब्राउजर वा प्रिभ्यू फ्रेममा क्यामेरा बन्द छ — अनुमति दिनुहोस् वा Phone Cam / Gallery प्रयोग गर्नुहोस्।',
                hi: 'ब्राउज़र या प्रीव्यू फ़्रेम में कैमरा बंद है — अनुमति दें या फ़ोन कैमरा / गैलरी चुनें।',
                bho: 'ब्राउजर भा प्रीव्यू में कैमरा बंद बा — अनुमति दीं या फोन कैमरा / गैलरी चुनीं।',
                mai: 'ब्राउज़र वा प्रीव्यू मे कैमरा बंद अछि — अनुमति दिअ वा फोन कैमरा / गैलरी चुनू।',
              })
            : pick5(language, {
                en: 'Camera permission is blocked. Enable Camera in settings or use Phone Cam / Gallery.',
                ne: 'क्यामेरा अनुमति बन्द छ — सेटिङबाट अनुमति दिनुहोस् वा Phone Cam / Gallery प्रयोग गर्नुहोस्।',
                hi: 'कैमरा अनुमति बंद है — सेटिंग्स से कैमरा चालू करें या फ़ोन कैमरा / गैलरी चुनें।',
                bho: 'कैमरा अनुमति बंद बा — सेटिंग्स से चालू करीं या फोन कैमरा / गैलरी चुनीं।',
                mai: 'कैमरा अनुमति बंद अछि — सेटिंग्स सँ चालू करू वा फोन कैमरा / गैलरी चुनू।',
              })
        );
      } else {
        setCameraUnavailable(true);
        showToast?.(
          pick5(language, {
            en: 'No live camera detected. Use Phone Cam or Gallery to scan QR.',
            ne: 'लाइभ क्यामेरा भेटिएन — Phone Cam वा Gallery बाट QR स्क्यान गर्नुहोस्।',
            hi: 'लाइव कैमरा नहीं मिला — फ़ोन कैमरा या गैलरी से QR स्कैन करें।',
            bho: 'लाइव कैमरा ना मिलल — फोन कैमरा भा गैलरी से QR स्कैन करीं।',
            mai: 'लाइव कैमरा नहि भेटल — फोन कैमरा वा गैलरी सँ QR स्कैन करू।',
          })
        );
      }
    } finally {
      if (reqId === cameraReqIdRef.current) {
        setCameraStarting(false);
      }
    }
  }, [handleDetectedPayload, language, showToast, stopCameraAndLoop]);

  useEffect(() => {
    const prevChanged = window.onAndroidCameraPermissionChanged;
    window.onAndroidCameraPermissionChanged = (granted: boolean) => {
      prevChanged?.(granted);
      if (granted && activeTab === 'scan' && !scanResult && cameraDenied) {
        setCameraDenied(false);
        setCameraPermanentlyDenied(false);
        void startLiveScanner();
      }
    };
    const onVisible = () => {
      if (
        document.visibilityState === 'visible' &&
        activeTab === 'scan' &&
        !scanResult &&
        cameraDenied &&
        isAndroidNativeApp() &&
        hasNativeCameraPermission() === true
      ) {
        setCameraDenied(false);
        setCameraPermanentlyDenied(false);
        void startLiveScanner();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.onAndroidCameraPermissionChanged = prevChanged;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [activeTab, cameraDenied, scanResult, startLiveScanner]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      showToast?.('Flashlight is not available on this device.');
    }
  };

  const decodeQrFromDataUrl = useCallback(
    async (dataUrl: string, source: 'camera' | 'gallery') => {
      const img = await loadImageElement(dataUrl);
      const natW = img.naturalWidth || img.width;
      const natH = img.naturalHeight || img.height;

      // Try native BarcodeDetector first if available
      if (typeof (window as any).BarcodeDetector === 'function') {
        try {
          const detector = new (window as any).BarcodeDetector({ formats: ['qr_code'] });
          const detected = await detector.detect(img);
          if (Array.isArray(detected) && detected[0]?.rawValue) {
            handleDetectedPayload(String(detected[0].rawValue), source);
            return;
          }
        } catch {
          // continue to multi-scale jsQR
        }
      }

      // Multi-scale jsQR offline decode for screenshots & large camera photos
      const maxWidths = [Math.min(1600, natW), 960, 640];
      for (const targetMax of maxWidths) {
        const scale = Math.min(1, targetMax / Math.max(natW, natH));
        const w = Math.max(64, Math.round(natW * scale));
        const h = Math.max(64, Math.round(natH * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) continue;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const decoded = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
        if (decoded?.data) {
          handleDetectedPayload(decoded.data, source);
          return;
        }
      }

      showToast?.(
        pick5(language, {
          en: 'No QR code found in the selected image.',
          ne: 'छानिएको फोटोमा कुनै QR कोड भेटिएन।',
          hi: 'चुनी गई तस्वीर में कोई QR कोड नहीं मिला।',
          bho: 'चुनल गइल फोटो में कवनो QR कोड ना मिलल।',
          mai: 'चुनल गेल फोटो मे कोनो QR कोड नहि भेटल।',
        })
      );
    },
    [handleDetectedPayload, language, showToast]
  );

  useEffect(() => {
    const prevCaptured = window.onAndroidCameraXCaptured;
    window.onAndroidCameraXCaptured = (dataUrl: string) => {
      if (dataUrl && activeTab === 'scan') {
        void decodeQrFromDataUrl(dataUrl, 'camera').catch(() => {
          showToast?.('Could not read captured image.');
        });
      }
      prevCaptured?.(dataUrl);
    };
    return () => {
      window.onAndroidCameraXCaptured = prevCaptured;
    };
  }, [activeTab, decodeQrFromDataUrl, showToast]);

  const openPhoneCameraCapture = () => {
    playTapSound();
    if (isNativeCameraXAvailable()) {
      const launched = launchNativeCameraXScanner('environment');
      if (launched) return;
    }
    nativeCameraInputRef.current?.click();
  };

  const handleGalleryImageSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const isCameraCapture = e.target === nativeCameraInputRef.current;
    e.target.value = '';
    if (!file) return;
    playTapSound();

    try {
      const dataUrl = await readFileAsDataUrl(file);
      await decodeQrFromDataUrl(dataUrl, isCameraCapture ? 'camera' : 'gallery');
    } catch {
      showToast?.('Could not read selected image.');
    }
  };

  const handleSaveResultToHistory = () => {
    if (!scanResult || resultSavedToHistory) return;
    playSuccessSound();
    saveScannedQrItem({
      type: scanResult.type,
      displayTitle: scanResult.displayTitle,
      rawPayload: scanResult.raw,
      riskLevel: scanResult.security.riskLevel,
      source: scanSource,
    });
    setHistory(getScannedQrHistory());
    setResultSavedToHistory(true);
    showToast?.(
      pick5(language, {
        en: 'Scan saved to local history.',
        ne: 'स्क्यान लोकल इतिहासमा सेभ भयो।',
        hi: 'स्कैन लोकल हिस्ट्री में सेव हो गया।',
        bho: 'स्कैन लोकल हिस्ट्री में सेव हो गइल।',
        mai: 'स्कैन लोकल हिस्ट्री मे सेव भेल।',
      })
    );
  };

  const handleCopyText = async (val: string, label = 'Copied') => {
    const ok = await copyTextSafe(val);
    if (ok) {
      playTapSound();
      showToast?.(`${label} copied to clipboard.`);
    }
  };

  const handleConfirmedExternalAction = () => {
    if (!pendingExternalConfirm) return;
    const { targetUrl, isHttpUrl } = pendingExternalConfirm;
    setPendingExternalConfirm(null);
    if (isHttpUrl) {
      void handleCopyText(targetUrl, 'QR Link');
      return;
    }
    openExternalUrl(targetUrl);
  };

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (h) =>
        h.displayTitle.toLowerCase().includes(q) ||
        h.type.toLowerCase().includes(q) ||
        h.rawPayload.toLowerCase().includes(q)
    );
  }, [history, historySearch]);

  const renderTypeIcon = (type: ParsedQrResult['type']) => {
    switch (type) {
      case 'url':
        return <Globe className="w-5 h-5 text-[#2455C5]" />;
      case 'wifi':
        return <Wifi className="w-5 h-5 text-emerald-600" />;
      case 'phone':
        return <Phone className="w-5 h-5 text-sky-600" />;
      case 'email':
        return <Mail className="w-5 h-5 text-indigo-600" />;
      case 'vcard':
        return <Contact className="w-5 h-5 text-amber-600" />;
      case 'sms':
        return <MessageSquare className="w-5 h-5 text-purple-600" />;
      default:
        return <Type className="w-5 h-5 text-[#18243A] dark:text-[#EFF4FB]" />;
    }
  };

  return (
    <div className="space-y-4 pb-4 select-none">
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleGalleryImageSelected}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handleGalleryImageSelected}
        className="hidden"
      />
      <canvas ref={scanCanvasRef} className="hidden" />

      {/* Top Switcher */}
      <div className="neu-inset rounded-2xl p-1.5 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => {
            playTapSound();
            setActiveTab('scan');
          }}
          className={`min-h-[42px] rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'scan'
              ? 'neu-btn-blue text-white'
              : 'text-[#68758A] dark:text-[#94A3B8]'
          }`}
        >
          <ScanQrCode className="w-4 h-4" />
          <span>
            {pick5(language, {
              en: 'Scan QR',
              ne: 'QR स्क्यान',
              hi: 'QR स्कैन',
              bho: 'QR स्कैन करीं',
              mai: 'QR स्कैन करू',
            })}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            playTapSound();
            setHistory(getScannedQrHistory());
            setActiveTab('history');
          }}
          className={`min-h-[42px] rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'history'
              ? 'neu-btn-blue text-white'
              : 'text-[#68758A] dark:text-[#94A3B8]'
          }`}
        >
          <History className="w-4 h-4" />
          <span>
            {pick5(language, {
              en: `History (${history.length})`,
              ne: `इतिहास (${history.length})`,
              hi: `इतिहास (${history.length})`,
              bho: `इतिहास (${history.length})`,
              mai: `इतिहास (${history.length})`,
            })}
          </span>
        </button>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: CAMERA / GALLERY SCANNER + SCAN RESULT SCREEN                  */}
      {/* ===================================================================== */}
      {activeTab === 'scan' && !scanResult && (
        <div className="neu-card rounded-3xl p-4 space-y-4">
          <div className="relative rounded-2xl overflow-hidden bg-[#0E1624] aspect-square max-h-[380px] w-full flex items-center justify-center border border-white/10">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              onLoadedMetadata={() => {
                void videoRef.current?.play().catch(() => {});
              }}
              className={`block w-full h-full object-cover transition-opacity duration-150 ${
                cameraActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            />

            {cameraActive && (
              <>
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="w-56 h-56 rounded-2xl border-2 border-[#3B82F6] shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]" />
                </div>
                {torchSupported && (
                  <button
                    type="button"
                    onClick={toggleTorch}
                    aria-label="Toggle Flashlight"
                    className="absolute top-3 right-3 w-10 h-10 rounded-xl bg-black/55 text-white flex items-center justify-center cursor-pointer"
                  >
                    {torchOn ? <Flashlight className="w-5 h-5 text-amber-300" /> : <FlashlightOff className="w-5 h-5" />}
                  </button>
                )}
              </>
            )}

            {cameraDenied && !cameraActive && (
              <div className="p-5 text-center space-y-3 max-w-xs">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/20 text-amber-300 flex items-center justify-center">
                  <AlertCircle className="w-6 h-6" />
                </div>
                <p className="text-sm font-extrabold text-white">
                  {pick5(language, {
                    en: 'Camera Permission Needed',
                    ne: 'क्यामेरा अनुमति आवश्यक छ',
                    hi: 'कैमरा अनुमति आवश्यक है',
                    bho: 'कैमरा अनुमति चाहीं',
                    mai: 'कैमरा अनुमति आवश्यक अछि',
                  })}
                </p>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {pick5(language, {
                    en: 'Allow camera permission to scan QR codes live, or scan any QR image from your Gallery.',
                    ne: 'लाइभ QR स्क्यान गर्न क्यामेरा अनुमति दिनुहोस्, वा ग्यालेरीबाट QR फोटो स्क्यान गर्नुहोस्।',
                    hi: 'लाइव QR स्कैन करने के लिए कैमरा अनुमति दें, या गैलरी से QR फ़ोटो स्कैन करें।',
                    bho: 'लाइव QR स्कैन खातिर कैमरा अनुमति दीं, भा गैलरी से QR फोटो स्कैन करीं।',
                    mai: 'लाइव QR स्कैन लेल कैमरा अनुमति दिअ, वा गैलरी सँ QR फोटो स्कैन करू।',
                  })}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (cameraPermanentlyDenied && isAndroidNativeApp()) {
                        openNativeAppSettings();
                        return;
                      }
                      void startLiveScanner();
                    }}
                    className="neu-btn-blue px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer"
                  >
                    {cameraPermanentlyDenied && isAndroidNativeApp()
                      ? 'Open Settings'
                      : pick5(language, { en: 'Retry Camera', ne: 'फेरि प्रयास', hi: 'पुनः प्रयास', bho: 'फेर से प्रयास', mai: 'पुनः प्रयास' })}
                  </button>
                  <button
                    type="button"
                    onClick={openPhoneCameraCapture}
                    className="px-3.5 py-2 rounded-xl bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{pick5(language, { en: 'Phone Cam', ne: 'फोन क्यामेरा', hi: 'फ़ोन कैमरा', bho: 'फोन कैमरा', mai: 'फोन कैमरा' })}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="px-3.5 py-2 rounded-xl bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>{pick5(language, { en: 'Gallery', ne: 'ग्यालेरी', hi: 'गैलरी', bho: 'गैलरी', mai: 'गैलरी' })}</span>
                  </button>
                  {isAndroidNativeApp() && (
                    <button
                      type="button"
                      onClick={() => openNativeAppSettings()}
                      className="px-3.5 py-2 rounded-xl bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      <span>App Settings</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {!cameraActive && !cameraDenied && (
              <div className="p-6 text-center space-y-3 max-w-xs">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-[#2455C5]/25 text-[#93C5FD] flex items-center justify-center">
                  <ScanQrCode className="w-7 h-7" />
                </div>
                <p className="text-sm font-extrabold text-white">
                  {cameraUnavailable
                    ? 'Scan QR Image from Gallery'
                    : pick5(language, {
                        en: 'Offline QR Scanner',
                        ne: 'अफलाइन QR स्क्यानर',
                        hi: 'ऑफ़लाइन QR स्कैनर',
                        bho: 'ऑफ़लाइन QR स्कैनर',
                        mai: 'ऑफ़लाइन QR स्कैनर',
                      })}
                </p>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  {pick5(language, {
                    en: 'Safely inspects Text, URLs, Wi-Fi, Phone, Email & Contacts completely offline before any action.',
                    ne: 'इन्टरनेट बिना नै Text, URL, Wi-Fi, Phone, Email र Contact सुरक्षित रूपमा पहिचान गर्दछ।',
                    hi: 'इंटरनेट के बिना Text, URL, Wi-Fi, Phone, Email और Contact को सुरक्षित रूप से पहचानता है।',
                    bho: 'बिना इंटरनेट के Text, URL, Wi-Fi, Phone, Email आ Contact के सुरक्षित रूप से पहचानेला।',
                    mai: 'बिना इंटरनेट Text, URL, Wi-Fi, Phone, Email आ Contact केँ सुरक्षित रूप सँ पहिचानैत अछि।',
                  })}
                </p>
                {!cameraUnavailable && (
                  <button
                    type="button"
                    disabled={cameraStarting}
                    onClick={() => void startLiveScanner()}
                    className="neu-btn-blue px-5 py-2.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>{cameraStarting ? 'Starting...' : 'Start Camera Scanner'}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => void startLiveScanner()}
              className="neu-btn-blue py-3 px-2 rounded-2xl text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>{cameraActive ? 'Restart' : 'Live Cam'}</span>
            </button>
            <button
              type="button"
              onClick={openPhoneCameraCapture}
              className="neu-btn py-3 px-2 rounded-2xl text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-4 h-4 text-[#2455C5]" />
              <span>{pick5(language, { en: 'Phone Cam', ne: 'फोन क्यामेरा', hi: 'फ़ोन कैमरा', bho: 'फोन कैमरा', mai: 'फोन कैमरा' })}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                playTapSound();
                galleryInputRef.current?.click();
              }}
              className="neu-btn py-3 px-2 rounded-2xl text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ImagePlus className="w-4 h-4 text-emerald-600" />
              <span>{pick5(language, { en: 'Gallery', ne: 'ग्यालेरी', hi: 'गैलरी', bho: 'गैलरी', mai: 'गैलरी' })}</span>
            </button>
          </div>
        </div>
      )}

      {/* SCAN RESULT SCREEN */}
      {activeTab === 'scan' && scanResult && (
        <div className="neu-card rounded-3xl p-4 space-y-4">
          {/* Header & Type Badge */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-11 h-11 rounded-2xl neu-inset-sm flex items-center justify-center shrink-0">
                {renderTypeIcon(scanResult.type)}
              </div>
              <div className="min-w-0">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#2455C5] dark:text-[#7BA5FF]">
                  {scanResult.type === 'vcard' ? 'Contact (vCard)' : `${scanResult.type.toUpperCase()} QR`}
                </span>
                <h3 className="text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB] truncate">
                  {scanResult.displayTitle}
                </h3>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setScanResult(null)}
              aria-label="Scan another"
              className="w-8 h-8 rounded-xl neu-btn flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Security Inspection Banner */}
          {scanResult.security.riskLevel === 'danger' && (
            <div className="rounded-2xl p-3 bg-rose-500/15 border border-rose-500/35 space-y-1">
              <div className="flex items-center gap-2 text-xs font-extrabold text-rose-700 dark:text-rose-300">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>Security Warning — Suspicious or Unsafe Link</span>
              </div>
              {scanResult.security.warnings.map((w, i) => (
                <p key={i} className="text-[11px] text-rose-700 dark:text-rose-200 leading-snug">
                  • {w}
                </p>
              ))}
            </div>
          )}

          {scanResult.security.riskLevel === 'caution' && (
            <div className="rounded-2xl p-3 bg-amber-500/15 border border-amber-500/35 space-y-1">
              <div className="flex items-center gap-2 text-xs font-extrabold text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Inspect URL Carefully Before Opening</span>
              </div>
              {scanResult.security.warnings.map((w, i) => (
                <p key={i} className="text-[11px] text-amber-800 dark:text-amber-200 leading-snug">
                  • {w}
                </p>
              ))}
            </div>
          )}

          {scanResult.type === 'url' && scanResult.security.riskLevel === 'safe' && (
            <div className="rounded-2xl p-2.5 bg-emerald-500/12 border border-emerald-500/30 flex items-center gap-2 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>HTTPS link detected. Nothing opens automatically without your confirmation.</span>
            </div>
          )}

          {/* Structured Content Details */}
          {scanResult.type === 'wifi' && scanResult.wifi && (
            <div className="neu-inset rounded-2xl p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#68758A] font-bold">Network (SSID)</span>
                <span className="font-extrabold">{scanResult.wifi.ssid}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#68758A] font-bold">Encryption</span>
                <span className="font-extrabold">{scanResult.wifi.encryption}</span>
              </div>
              {scanResult.wifi.password && (
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-300/30">
                  <span className="text-[#68758A] font-bold">Password</span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-extrabold">
                      {showWifiPassword ? scanResult.wifi.password : '••••••••••••'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowWifiPassword((s) => !s)}
                      aria-label={showWifiPassword ? 'Hide password' : 'Show password'}
                      className="p-1.5 rounded-lg neu-btn cursor-pointer"
                    >
                      {showWifiPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(scanResult.wifi!.password, 'Wi-Fi password')}
                      aria-label="Copy password"
                      className="p-1.5 rounded-lg neu-btn cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {scanResult.type === 'vcard' && scanResult.contact && (
            <div className="neu-inset rounded-2xl p-3.5 space-y-2 text-xs">
              <p className="font-extrabold text-sm">{scanResult.contact.name}</p>
              {scanResult.contact.org && (
                <p className="text-[#68758A] font-semibold">{scanResult.contact.org}</p>
              )}
              {scanResult.contact.phone && (
                <p className="font-bold">Phone: {scanResult.contact.phone}</p>
              )}
              {scanResult.contact.email && (
                <p className="font-bold">Email: {scanResult.contact.email}</p>
              )}
              {scanResult.contact.address && (
                <p className="text-[#68758A]">Address: {scanResult.contact.address}</p>
              )}
              <button
                type="button"
                onClick={() => {
                  const vcf = buildVcardDownloadContent(scanResult.contact!);
                  void downloadTextFile(
                    vcf,
                    `${(scanResult.contact!.name || 'contact').replace(/\s+/g, '_')}.vcf`,
                    'text/vcard'
                  );
                }}
                className="mt-1 neu-btn px-3 py-2 rounded-xl text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#2455C5]" />
                <span>Save Contact (.vcf)</span>
              </button>
            </div>
          )}

          {scanResult.type === 'email' && scanResult.email && (
            <div className="neu-inset rounded-2xl p-3.5 space-y-1.5 text-xs">
              <p className="font-extrabold">To: {scanResult.email.to}</p>
              {scanResult.email.subject && <p>Subject: {scanResult.email.subject}</p>}
              {scanResult.email.body && (
                <p className="text-[#68758A] whitespace-pre-wrap">{scanResult.email.body}</p>
              )}
            </div>
          )}

          {scanResult.type === 'sms' && scanResult.sms && (
            <div className="neu-inset rounded-2xl p-3.5 space-y-1.5 text-xs">
              <p className="font-extrabold">Number: {scanResult.sms.phone}</p>
              {scanResult.sms.message && (
                <p className="text-[#68758A] whitespace-pre-wrap">{scanResult.sms.message}</p>
              )}
            </div>
          )}

          {/* Raw Payload Box (when not Wi-Fi with hidden password) */}
          <div className="neu-inset rounded-2xl p-3 text-xs font-mono break-all text-[#18243A] dark:text-[#EFF4FB]">
            {scanResult.type === 'wifi' && scanResult.wifi && !showWifiPassword
              ? `WIFI:T:${scanResult.wifi.encryption};S:${scanResult.wifi.ssid};P:••••••••;;`
              : scanResult.raw}
          </div>

          {/* Explicit Confirmation Action Buttons */}
          {scanResult.type === 'url' && scanResult.url && scanResult.security.canOpenExternally && (
            <button
              type="button"
              onClick={() =>
                setPendingExternalConfirm({
                  label: 'Open External Website?',
                  targetUrl: scanResult.url!,
                  isHttpUrl: true,
                })
              }
              className="w-full neu-btn-blue py-3 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Open Website (Ask Permission)</span>
            </button>
          )}

          {scanResult.type === 'phone' && scanResult.phone && (
            <button
              type="button"
              onClick={() =>
                setPendingExternalConfirm({
                  label: `Call ${scanResult.phone}?`,
                  targetUrl: `tel:${scanResult.phone}`,
                  isHttpUrl: false,
                })
              }
              className="w-full neu-btn-blue py-3 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Phone className="w-4 h-4" />
              <span>Call {scanResult.phone}</span>
            </button>
          )}

          {scanResult.type === 'email' && scanResult.email?.to && (
            <button
              type="button"
              onClick={() =>
                setPendingExternalConfirm({
                  label: `Compose Email to ${scanResult.email!.to}?`,
                  targetUrl: `mailto:${scanResult.email!.to}`,
                  isHttpUrl: false,
                })
              }
              className="w-full neu-btn-blue py-3 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Mail className="w-4 h-4" />
              <span>Send Email</span>
            </button>
          )}

          {/* Copy / Share / Save History */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() =>
                void handleCopyText(
                  scanResult.type === 'wifi' && scanResult.wifi
                    ? scanResult.wifi.password || scanResult.wifi.ssid
                    : scanResult.raw,
                  scanResult.type === 'wifi' ? 'Wi-Fi credentials' : 'QR text'
                )
              }
              className="neu-btn py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-[#2455C5]" />
              <span>Copy</span>
            </button>
            <button
              type="button"
              onClick={() =>
                void shareTextNative(
                  scanResult.displayTitle,
                  scanResult.type === 'wifi' && scanResult.wifi && !showWifiPassword
                    ? `Wi-Fi Network: ${scanResult.wifi.ssid}`
                    : scanResult.raw
                )
              }
              className="neu-btn py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>Share</span>
            </button>
            <button
              type="button"
              disabled={resultSavedToHistory}
              onClick={handleSaveResultToHistory}
              className={`py-2.5 px-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer ${
                resultSavedToHistory
                  ? 'neu-inset text-emerald-600'
                  : 'neu-btn text-[#18243A] dark:text-[#EFF4FB]'
              }`}
            >
              {resultSavedToHistory ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Saved</span>
                </>
              ) : (
                <>
                  <BookmarkCheck className="w-3.5 h-3.5 text-amber-600" />
                  <span>Save</span>
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setScanResult(null)}
            className="w-full neu-btn py-2.5 rounded-2xl text-xs font-bold cursor-pointer"
          >
            Scan Another QR Code
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: SCAN HISTORY                                                   */}
      {/* ===================================================================== */}
      {activeTab === 'history' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#68758A] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search scan history..."
                className="w-full min-h-[42px] neu-inset rounded-2xl pl-10 pr-8 text-xs font-semibold outline-none"
              />
              {historySearch && (
                <button
                  type="button"
                  onClick={() => setHistorySearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#68758A]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {history.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  clearScannedQrHistory();
                  setHistory([]);
                }}
                className="neu-btn px-3 min-h-[42px] rounded-2xl text-[11px] font-bold text-rose-600 cursor-pointer"
              >
                Clear All
              </button>
            )}
          </div>

          {filteredHistory.length === 0 ? (
            <div className="neu-card rounded-3xl p-8 text-center text-xs font-bold text-[#68758A] dark:text-[#94A3B8]">
              No scanned QR history yet.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredHistory.map((item) => (
                <div
                  key={item.id}
                  onClick={() => {
                    const parsed = parseScannedQrPayload(item.rawPayload);
                    setScanResult(parsed);
                    setShowWifiPassword(false);
                    setResultSavedToHistory(true);
                    setActiveTab('scan');
                  }}
                  className="neu-card rounded-2xl p-3 flex items-center justify-between gap-2.5 cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-10 h-10 rounded-xl neu-inset-sm flex items-center justify-center shrink-0">
                      {renderTypeIcon(item.type)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold truncate">{item.displayTitle}</p>
                      <p className="text-[10px] font-bold uppercase text-[#2455C5] dark:text-[#7BA5FF]">
                        {item.type} • {item.source}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Delete history item"
                    onClick={(e) => {
                      e.stopPropagation();
                      playTapSound();
                      setHistory(deleteScannedQrItem(item.id));
                    }}
                    className="w-8 h-8 rounded-xl neu-btn text-rose-600 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* EXPLICIT PERMISSION MODAL FOR EXTERNAL LINKS / ACTIONS */}
      {pendingExternalConfirm && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
          <div className="w-full max-w-sm neu-card rounded-3xl p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-extrabold text-[#18243A] dark:text-[#EFF4FB]">
              <ExternalLink className="w-5 h-5 text-[#2455C5]" />
              <span>{pendingExternalConfirm.label}</span>
            </div>
            <div className="neu-inset rounded-2xl p-3 text-[11px] font-mono break-all text-[#68758A] dark:text-[#94A3B8]">
              {pendingExternalConfirm.targetUrl}
            </div>
            <p className="text-xs text-[#68758A] dark:text-[#94A3B8]">
              {pendingExternalConfirm.isHttpUrl
                ? 'Only open links from sources you trust. Confirm to launch this website outside the app.'
                : 'Confirm to hand off this action to your phone dialer or mail app.'}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPendingExternalConfirm(null)}
                className="neu-btn py-2.5 rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmedExternalAction}
                className="neu-btn-blue py-2.5 rounded-xl text-xs font-extrabold cursor-pointer"
              >
                Confirm & Open
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
