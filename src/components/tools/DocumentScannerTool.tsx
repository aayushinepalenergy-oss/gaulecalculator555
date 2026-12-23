/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE DOCUMENT SCANNER — ADVANCED FULL-SCREEN ONLINE + OFFLINE SCANNER
 *
 * Privacy & Storage Guarantee:
 * - Zero Firebase, Firestore, Firebase Storage, or external cloud uploads.
 * - Android APK saves directly to phone storage (`Documents/GAULE Scanner/<user>/`)
 *   via MediaStore / Storage Access Framework picker fallback.
 * - Web/PWA saves binary blobs to isolated local IndexedDB (`gaule_local_doc_scanner_v1`).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Camera,
  Check,
  Crop,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileImage,
  FilePlus2,
  FileText,
  Flashlight,
  FlashlightOff,
  FolderLock,
  Grid3x3,
  HardDrive,
  ImagePlus,
  Maximize2,
  Printer,
  RotateCcw,
  RotateCw,
  Save,
  ScanLine,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  Sun,
  Contrast,
  SwitchCamera,
  Trash2,
  X,
} from 'lucide-react';
import { Language } from '../../types';
import { pick5 } from '../../utils/i18nHelper';
import { playSuccessSound, playTapSound } from '../../utils/audio';
import {
  acquireBestCameraStream,
  consumePrewarmedCameraStream,
  ensureNativeCameraPermissionDetailed,
  isAndroidNativeApp,
  isNativeCameraXAvailable,
  launchNativeCameraXScanner,
  openNativeAppSettings,
  printHtmlDocument,
} from '../../utils/androidBridge';
import {
  DetectedDocumentShape,
  DocumentFilterMode,
  DocumentQuad,
  PdfQualityPreset,
  analyzeDocumentFrameRgba,
  buildMultiPagePdfBlob,
  classifyDocumentShape,
  convertDataUrlFormat,
  createDefaultQuad,
  createFullFrameQuad,
  dataUrlToBlob,
  detectDocumentEdgesFromDataUrl,
  mapSourceQuadToObjectCoverViewport,
  readFileAsDataUrl,
  renderProcessedDocumentPage,
  smoothDocumentQuad,
} from '../../utils/docScannerVision';
import {
  DOCUMENT_CATEGORIES,
  DocumentCategory,
  DocumentExportFormat,
  DocumentSortMode,
  ScannedDocumentRecord,
  ScannerStorageStats,
  deleteScannedDocument,
  exportScannedDocument,
  formatStorageBytes,
  getScannedDocumentBlob,
  getScannerOwnerScope,
  getScannerStorageStats,
  listScannedDocuments,
  openScannedDocumentNative,
  renameScannedDocument,
  saveScannedDocument,
  shareScannedDocument,
  sortAndFilterDocuments,
} from '../../utils/docScannerStorage';

interface DocumentScannerToolProps {
  language: Language;
  showToast?: (msg: string) => void;
  onBack?: () => void;
}

interface ScanPageDraft {
  id: string;
  sourceDataUrl: string;
  processedDataUrl: string;
  thumbnailDataUrl: string;
  quad: DocumentQuad;
  rotationDeg: 0 | 90 | 180 | 270;
  filter: DocumentFilterMode;
  brightness: number;
  contrast: number;
  naturalWidth: number;
  naturalHeight: number;
  outputWidth: number;
  outputHeight: number;
  detected: boolean;
  shape: DetectedDocumentShape;
}

type ScannerTab = 'scan' | 'library';
type ScanStage = 'capture' | 'edit' | 'save';
type EditSubMode = 'preview' | 'crop';

const CATEGORY_LABELS: Record<
  DocumentCategory,
  { en: string; ne: string; hi: string; bho: string; mai: string }
> = {
  Citizenship: { en: 'Citizenship', ne: 'नागरिकता', hi: 'नागरिकता', bho: 'नागरिकता', mai: 'नागरिकता' },
  License: { en: 'License', ne: 'लाइसेन्स', hi: 'लाइसेंस', bho: 'लाइसेंस', mai: 'लाइसेंस' },
  Passport: { en: 'Passport', ne: 'पासपोर्ट', hi: 'पासपोर्ट', bho: 'पासपोर्ट', mai: 'पासपोर्ट' },
  Certificate: { en: 'Certificate', ne: 'प्रमाणपत्र', hi: 'प्रमाणपत्र', bho: 'प्रमाणपत्र', mai: 'प्रमाणपत्र' },
  Receipt: { en: 'Receipt', ne: 'रसिद', hi: 'रसीद', bho: 'रसीद', mai: 'रसीद' },
  Bill: { en: 'Bill', ne: 'बिल', hi: 'बिल', bho: 'बिल', mai: 'बिल' },
  Other: { en: 'Other', ne: 'अन्य', hi: 'अन्य', bho: 'दोसर', mai: 'अन्य' },
};

function getShapeLabel(shape: DetectedDocumentShape, language: Language): string {
  switch (shape) {
    case 'a4':
      return pick5(language, {
        en: 'A4 / Full Page',
        ne: 'A4 कागजात',
        hi: 'A4 पेज',
        bho: 'A4 पन्ना',
        mai: 'A4 पन्ना',
      });
    case 'id_card':
      return pick5(language, {
        en: 'ID Card / Citizenship',
        ne: 'परिचयपत्र / नागरिकता',
        hi: 'ID कार्ड / नागरिकता',
        bho: 'ID कार्ड / नागरिकता',
        mai: 'ID कार्ड / नागरिकता',
      });
    case 'receipt':
      return pick5(language, {
        en: 'Receipt / Bill',
        ne: 'रसिद / बिल',
        hi: 'रसीद / बिल',
        bho: 'रसीद / बिल',
        mai: 'रसीद / बिल',
      });
    case 'document':
      return pick5(language, {
        en: 'Document Ready',
        ne: 'कागजात तयार',
        hi: 'दस्तावेज़ तैयार',
        bho: 'कागज तैयार',
        mai: 'कागज तैयार',
      });
    default:
      return pick5(language, {
        en: 'Scanning...',
        ne: 'स्क्यान हुँदैछ...',
        hi: 'खोज रहा है...',
        bho: 'खोजत बा...',
        mai: 'खोजि रहल अछि...',
      });
  }
}

function suggestCategoryFromShape(shape: DetectedDocumentShape): DocumentCategory {
  if (shape === 'id_card') return 'Citizenship';
  if (shape === 'receipt') return 'Receipt';
  return 'Other';
}

export const DocumentScannerTool: React.FC<DocumentScannerToolProps> = ({
  language,
  showToast,
  onBack,
}) => {
  const [activeTab, setActiveTab] = useState<ScannerTab>('scan');
  const [stage, setStage] = useState<ScanStage>('capture');
  const [editSubMode, setEditSubMode] = useState<EditSubMode>('preview');

  // Camera & live CV detection state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraContainerRef = useRef<HTMLDivElement | null>(null);
  const analysisCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const cropBoxRef = useRef<HTMLDivElement | null>(null);

  const isMountedRef = useRef(true);
  const cameraRequestIdRef = useRef(0);
  const isStartingCameraRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraDenied, setCameraDenied] = useState(false);
  const [cameraPermanentlyDenied, setCameraPermanentlyDenied] = useState(false);
  const [cameraUnavailable, setCameraUnavailable] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | undefined>(undefined);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [screenFlashOn, setScreenFlashOn] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(true);
  const [shutterFlash, setShutterFlash] = useState(false);
  const bcDebounceRef = useRef<number | null>(null);

  // Real-time document detection telemetry
  const smoothedQuadRef = useRef<DocumentQuad | null>(null);
  const stableLockCountRef = useRef(0);
  const autoCaptureFiredRef = useRef(false);
  const [liveQuadViewport, setLiveQuadViewport] = useState<DocumentQuad | null>(null);
  const [liveDocDetected, setLiveDocDetected] = useState(false);
  const [liveDocShape, setLiveDocShape] = useState<DetectedDocumentShape>('none');
  const [liveDocLocked, setLiveDocLocked] = useState(false);
  const [liveIsLowLight, setLiveIsLowLight] = useState(false);
  const [liveIsBlurry, setLiveIsBlurry] = useState(false);

  // Multi-page editor state
  const [pages, setPages] = useState<ScanPageDraft[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [isProcessingPage, setIsProcessingPage] = useState(false);
  const [draggingCorner, setDraggingCorner] = useState<keyof DocumentQuad | null>(null);

  // Save form state
  const [docName, setDocName] = useState('');
  const [docCategory, setDocCategory] = useState<DocumentCategory>('Other');
  const [exportFormat, setExportFormat] = useState<DocumentExportFormat>('pdf');
  const [pdfQuality, setPdfQuality] = useState<PdfQualityPreset>('original');
  const [alsoSaveOriginalPhoto, setAlsoSaveOriginalPhoto] = useState(false);
  const [isSavingDoc, setIsSavingDoc] = useState(false);

  // Library state
  const [savedDocs, setSavedDocs] = useState<ScannedDocumentRecord[]>([]);
  const [storageStats, setStorageStats] = useState<ScannerStorageStats>({
    count: 0,
    totalBytes: 0,
    storageLocation: isAndroidNativeApp() ? 'Documents/GAULE Scanner/' : 'Device Local Storage',
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<DocumentCategory | 'All'>('All');
  const [sortMode, setSortMode] = useState<DocumentSortMode>('newest');
  const [previewModal, setPreviewModal] = useState<{
    record: ScannedDocumentRecord;
    blobUrl: string;
  } | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ id: string; value: string } | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const activePage = useMemo(
    () => pages.find((p) => p.id === activePageId) || pages[0] || null,
    [pages, activePageId]
  );

  const filteredDocs = useMemo(
    () => sortAndFilterDocuments(savedDocs, searchQuery, categoryFilter, sortMode),
    [savedDocs, searchQuery, categoryFilter, sortMode]
  );

  const releaseActiveTracks = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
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
    smoothedQuadRef.current = null;
    stableLockCountRef.current = 0;
    autoCaptureFiredRef.current = false;
    setCameraActive(false);
    setTorchOn(false);
    setScreenFlashOn(false);
    setTorchSupported(false);
    setLiveDocDetected(false);
    setLiveDocLocked(false);
    setLiveDocShape('none');
    setLiveQuadViewport(null);
    setLiveIsLowLight(false);
    setLiveIsBlurry(false);
  }, []);

  const stopCameraStream = useCallback(() => {
    cameraRequestIdRef.current += 1;
    isStartingCameraRef.current = false;
    releaseActiveTracks();
  }, [releaseActiveTracks]);

  const refreshLibrary = useCallback(async () => {
    const scope = getScannerOwnerScope();
    const [docs, stats] = await Promise.all([
      listScannedDocuments(scope),
      getScannerStorageStats(scope),
    ]);
    setSavedDocs(docs);
    setStorageStats(stats);
  }, []);

  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary]);

  // Listen for Android SAF picker save callback
  useEffect(() => {
    const prevHandler = window.onAndroidSafDocumentSaved;
    window.onAndroidSafDocumentSaved = () => {
      playSuccessSound();
      setIsSavingDoc(false);
      setPages([]);
      setActivePageId(null);
      setStage('capture');
      setActiveTab('library');
      void refreshLibrary();
      showToast?.(
        pick5(language, {
          en: 'Document saved to selected phone folder.',
          ne: 'कागजात छनोट गरिएको फोन फोल्डरमा सेभ भयो।',
          hi: 'दस्तावेज़ चुने गए फ़ोन फ़ोल्डर में सेव हो गया।',
          bho: 'कागज चुनल गइल फोन फोल्डर में सेव हो गइल।',
          mai: 'कागज चुनल गेल फोन फोल्डर मे सेव भेल।',
        })
      );
    };
    return () => {
      window.onAndroidSafDocumentSaved = prevHandler;
    };
  }, [language, refreshLibrary, showToast]);

  // Always release camera stream on unmount or page hide
  useEffect(() => {
    isMountedRef.current = true;
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        stopCameraStream();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      isMountedRef.current = false;
      document.removeEventListener('visibilitychange', onHide);
      stopCameraStream();
    };
  }, [stopCameraStream]);

  // Clean up object URL when closing preview
  useEffect(() => {
    return () => {
      if (previewModal?.blobUrl) {
        try {
          URL.revokeObjectURL(previewModal.blobUrl);
        } catch {
          // ignore
        }
      }
    };
  }, [previewModal]);

  const startCamera = useCallback(
    async (
      requestedFacing: 'environment' | 'user' = facingMode,
      deviceId?: string,
      fromUserTap = false
    ) => {
      const reqId = ++cameraRequestIdRef.current;
      releaseActiveTracks();
      isStartingCameraRef.current = true;
      setCameraDenied(false);
      setCameraPermanentlyDenied(false);
      setCameraUnavailable(false);

      const isStale = () => !isMountedRef.current || reqId !== cameraRequestIdRef.current;

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (!isStale()) {
          isStartingCameraRef.current = false;
          setCameraUnavailable(true);
        }
        return;
      }

      const prewarmed = !deviceId ? consumePrewarmedCameraStream(requestedFacing) : null;

      // Request camera permission strictly when opening/tapping the Scanner
      const nativePerm = await ensureNativeCameraPermissionDetailed();
      if (isStale()) {
        if (prewarmed) {
          void prewarmed
            .then((s) => s.getTracks().forEach((t) => t.stop()))
            .catch(() => {});
        }
        return;
      }
      if (!nativePerm.granted) {
        isStartingCameraRef.current = false;
        setCameraDenied(true);
        setCameraPermanentlyDenied(nativePerm.permanentlyDenied);
        if (nativePerm.permanentlyDenied) {
          showToast?.(
            pick5(language, {
              en: 'Camera permission was blocked. Tap screen to open App Settings and allow Camera.',
              ne: 'क्यामेरा अनुमति बन्द छ — सेटिङ खोलेर अनुमति दिन ट्याप गर्नुहोस्।',
              hi: 'कैमरा अनुमति बंद है — सेटिंग्स से कैमरा चालू करने के लिए टैप करें।',
              bho: 'कैमरा अनुमति बंद बा — सेटिंग्स से कैमरा चालू करे खातिर टैप करीं।',
              mai: 'कैमरा अनुमति बंद अछि — सेटिंग्स सँ कैमरा चालू करबाक लेल टैप करू।',
            })
          );
        }
        if (prewarmed) {
          void prewarmed
            .then((s) => s.getTracks().forEach((t) => t.stop()))
            .catch(() => {});
        }
        return;
      }

      try {
        const stream = await (prewarmed ?? acquireBestCameraStream(true, requestedFacing, deviceId));
        if (isStale()) {
          stream.getTracks().forEach((t) => {
            try {
              t.stop();
            } catch {
              // ignore
            }
          });
          return;
        }
        streamRef.current = stream;
        // Make video visible before play() so Android WebView & mobile browsers never stall on display:none
        setCameraActive(true);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        if (isStale()) {
          releaseActiveTracks();
          return;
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
        // Enumerate video inputs after permission is granted so Switch Camera works smoothly
        if (navigator.mediaDevices?.enumerateDevices) {
          try {
            const devs = await navigator.mediaDevices.enumerateDevices();
            if (!isStale()) {
              setVideoInputs(devs.filter((d) => d.kind === 'videoinput'));
            }
          } catch {
            // ignore
          }
        }
      } catch (err: any) {
        if (isStale()) return;
        setCameraActive(false);
        const name = String(err?.name || '').toLowerCase();
        if (name.includes('notallowed') || name.includes('permission') || name.includes('security')) {
          setCameraDenied(true);
          if (fromUserTap) {
            showToast?.(
              pick5(language, {
                en: 'Camera permission is blocked in your browser. Enable camera access in site settings or tap Gallery to scan.',
                ne: 'ब्राउजरमा क्यामेरा अनुमति बन्द छ — साइट सेटिङबाट अनुमति दिनुहोस् वा ग्यालेरी प्रयोग गर्नुहोस्।',
                hi: 'ब्राउज़र में कैमरा अनुमति बंद है — साइट सेटिंग्स से कैमरा चालू करें या गैलरी चुनें।',
                bho: 'ब्राउजर में कैमरा अनुमति बंद बा — साइट सेटिंग्स से चालू करीं या गैलरी चुनीं।',
                mai: 'ब्राउज़र मे कैमरा अनुमति बंद अछि — साइट सेटिंग्स सँ चालू करू वा गैलरी चुनू।',
              })
            );
          }
        } else {
          setCameraUnavailable(true);
        }
      } finally {
        if (!isStale()) {
          isStartingCameraRef.current = false;
        }
      }
    },
    [facingMode, language, releaseActiveTracks, showToast]
  );

  // Auto-open live camera immediately whenever entering the capture stage
  useEffect(() => {
    if (activeTab === 'scan' && stage === 'capture') {
      void startCamera(facingMode, selectedDeviceId);
    } else {
      stopCameraStream();
    }
    return () => {
      stopCameraStream();
    };
    // Intentionally triggers when switching tab/stage or camera lens
  }, [activeTab, stage, facingMode, selectedDeviceId, startCamera, stopCameraStream]);

  // Auto-resume camera if user returns from background / Android Settings or grants first-open permission
  useEffect(() => {
    const prevChanged = window.onAndroidCameraPermissionChanged;
    window.onAndroidCameraPermissionChanged = (granted: boolean) => {
      prevChanged?.(granted);
      if (
        granted &&
        activeTab === 'scan' &&
        stage === 'capture' &&
        !cameraActive &&
        !isStartingCameraRef.current
      ) {
        setCameraDenied(false);
        void startCamera(facingMode, selectedDeviceId);
      }
    };
    const onVisible = () => {
      if (
        document.visibilityState === 'visible' &&
        activeTab === 'scan' &&
        stage === 'capture' &&
        !cameraActive &&
        !isStartingCameraRef.current &&
        !cameraDenied &&
        !cameraUnavailable
      ) {
        void startCamera(facingMode, selectedDeviceId);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.onAndroidCameraPermissionChanged = prevChanged;
    };
  }, [
    activeTab,
    cameraActive,
    cameraDenied,
    cameraUnavailable,
    facingMode,
    selectedDeviceId,
    stage,
    startCamera,
  ]);

  // Handle Android hardware Back & browser back across Scanner stages
  useEffect(() => {
    const onHardwareBack = (ev: Event) => {
      if (previewModal) {
        ev.preventDefault();
        setPreviewModal(null);
        return;
      }
      if (renameTarget) {
        ev.preventDefault();
        setRenameTarget(null);
        return;
      }
      if (deleteConfirmId) {
        ev.preventDefault();
        setDeleteConfirmId(null);
        return;
      }
      if (activeTab === 'library') {
        ev.preventDefault();
        setActiveTab('scan');
        return;
      }
      if (stage === 'save') {
        ev.preventDefault();
        setStage('edit');
        return;
      }
      if (stage === 'edit') {
        ev.preventDefault();
        if (editSubMode === 'crop') {
          setEditSubMode('preview');
        } else {
          setStage('capture');
        }
        return;
      }
      // On capture screen, release camera before exiting back to Tools
      stopCameraStream();
    };
    window.addEventListener('ghaule-hardware-back', onHardwareBack);
    return () => window.removeEventListener('ghaule-hardware-back', onHardwareBack);
  }, [
    activeTab,
    deleteConfirmId,
    editSubMode,
    previewModal,
    renameTarget,
    stage,
    stopCameraStream,
  ]);

  const handleBackNavigation = () => {
    playTapSound();
    if (activeTab === 'library') {
      setActiveTab('scan');
      return;
    }
    if (stage === 'save') {
      setStage('edit');
      return;
    }
    if (stage === 'edit') {
      if (editSubMode === 'crop') {
        setEditSubMode('preview');
      } else {
        setStage('capture');
      }
      return;
    }
    stopCameraStream();
    onBack?.();
  };

  const toggleTorch = async () => {
    playTapSound();
    const track = streamRef.current?.getVideoTracks()[0];
    if (track && torchSupported) {
      const next = !torchOn;
      try {
        await track.applyConstraints({
          advanced: [{ torch: next } as MediaTrackConstraintSet],
        });
        setTorchOn(next);
        return;
      } catch {
        // fallback to screen flash if hardware torch call fails
      }
    }
    // Soft screen fill fallback when hardware rear flash isn't exposed (e.g., front cam/laptop)
    const nextScreen = !screenFlashOn;
    setScreenFlashOn(nextScreen);
    setTorchOn(nextScreen);
  };

  const handleSwitchCamera = () => {
    playTapSound();
    if (videoInputs.length >= 2) {
      const activeTrack = streamRef.current?.getVideoTracks()[0];
      const currentDeviceId = activeTrack?.getSettings?.().deviceId || selectedDeviceId;
      const curIdx = videoInputs.findIndex((d) => d.deviceId === currentDeviceId);
      const nextIdx = (curIdx + 1) % videoInputs.length;
      const nextDev = videoInputs[nextIdx];
      if (nextDev?.deviceId) {
        setSelectedDeviceId(nextDev.deviceId);
        const label = (nextDev.label || '').toLowerCase();
        setFacingMode(label.includes('front') || label.includes('user') ? 'user' : 'environment');
        return;
      }
    }
    setSelectedDeviceId(undefined);
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  const ingestImageDataUrls = useCallback(
    async (sourceUrls: string[], fallbackQuadHint?: DocumentQuad | null) => {
      if (!sourceUrls.length) return;
      setIsProcessingPage(true);
      try {
        const added: ScanPageDraft[] = [];
        for (const srcUrl of sourceUrls) {
          const analysis = await detectDocumentEdgesFromDataUrl(srcUrl);
          const chosenQuad = analysis.detected
            ? analysis.quad
            : fallbackQuadHint || analysis.quad;
          const shape =
            analysis.shape !== 'none'
              ? analysis.shape
              : classifyDocumentShape(analysis.naturalWidth, analysis.naturalHeight, chosenQuad);

          const initialFilter: DocumentFilterMode = analysis.isLowLight ? 'enhance' : 'original';

          const rendered = await renderProcessedDocumentPage({
            sourceDataUrl: srcUrl,
            quad: chosenQuad,
            rotationDeg: 0,
            filter: initialFilter,
            brightness: 0,
            contrast: 0,
            outputMime: 'image/png',
          });
          added.push({
            id: `pg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            sourceDataUrl: srcUrl,
            processedDataUrl: rendered.dataUrl,
            thumbnailDataUrl: rendered.thumbnailDataUrl,
            quad: chosenQuad,
            rotationDeg: 0,
            filter: initialFilter,
            brightness: 0,
            contrast: 0,
            naturalWidth: analysis.naturalWidth,
            naturalHeight: analysis.naturalHeight,
            outputWidth: rendered.width,
            outputHeight: rendered.height,
            detected: analysis.detected,
            shape,
          });
        }

        setPages((prev) => [...prev, ...added]);
        const latest = added[added.length - 1];
        setActivePageId(latest.id);
        setEditSubMode(latest.detected ? 'preview' : 'crop');
        if (pages.length === 0 && latest.shape !== 'none') {
          setDocCategory(suggestCategoryFromShape(latest.shape));
        }
        setStage('edit');
        stopCameraStream();
        playSuccessSound();

        if (!latest.detected) {
          showToast?.(
            pick5(language, {
              en: 'Edges not clear — drag corners manually to crop or tap Full Frame.',
              ne: 'किनारा स्पष्ट देखिएन — कुनाहरू तानेर मिलाउनुहोस्।',
              hi: 'किनारे साफ़ नहीं दिखे — कोनों को खींचकर क्रॉप करें।',
              bho: 'किनारा साफ ना देखाइल — कोना खींच के क्रॉप करीं।',
              mai: 'किनारा साफ नहि देखल गेल — कोना खींचि क्रॉप करू।',
            })
          );
        }
      } catch {
        showToast?.(
          pick5(language, {
            en: 'Could not read selected image. Please try another photo.',
            ne: 'छनोट गरिएको फोटो पढ्न सकिएन। कृपया अर्को फोटो छान्नुहोस्।',
            hi: 'चुनी गई फ़ोटो पढ़ी नहीं जा सकी। कृपया दूसरी फ़ोटो चुनें।',
            bho: 'चुनल गइल फोटो ना पढ़ाइल। कृपया दोसर फोटो चुनीं।',
            mai: 'चुनल गेल फोटो नहि पढ़ल जा सकल। कृपया दोसर फोटो चुनू।',
          })
        );
      } finally {
        setIsProcessingPage(false);
      }
    },
    [language, pages.length, showToast, stopCameraStream]
  );

  // Receive high-resolution captures from native Android CameraXScannerActivity
  useEffect(() => {
    const prevCaptured = window.onAndroidCameraXCaptured;
    window.onAndroidCameraXCaptured = (dataUrl: string) => {
      prevCaptured?.(dataUrl);
      if (dataUrl) {
        void ingestImageDataUrls([dataUrl]);
      }
    };
    return () => {
      window.onAndroidCameraXCaptured = prevCaptured;
    };
  }, [ingestImageDataUrls]);

  const handleCaptureLiveFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight || isProcessingPage) return;

    playTapSound();
    setShutterFlash(true);
    setTimeout(() => setShutterFlash(false), 180);

    if (!liveDocDetected) {
      showToast?.(
        pick5(language, {
          en: 'Document edges were not locked — adjust corners manually if needed.',
          ne: 'कागजातको किनारा स्पष्ट थिएन — आवश्यक भए कुना मिलाउनुहोस्।',
          hi: 'दस्तावेज़ के किनारे लॉक नहीं थे — ज़रूरत हो तो कोने मिलाएं।',
          bho: 'कागज के किनारा लॉक ना रहे — जरूरत पर कोना मिलाईं।',
          mai: 'कागजक किनारा लॉक नहि छल — आवश्यकता भेला पर कोना मिलाउ।',
        })
      );
    }

    const hintQuad = liveDocDetected ? smoothedQuadRef.current : null;

    // Try hardware ImageCapture.takePhoto() first for true full sensor resolution (e.g. 12MP+)
    const track = streamRef.current?.getVideoTracks()[0];
    const ImageCaptureCtor = (window as any)?.ImageCapture;
    if (track && typeof ImageCaptureCtor === 'function') {
      try {
        const imageCapture = new ImageCaptureCtor(track);
        if (typeof imageCapture.takePhoto === 'function') {
          const photoBlob: Blob = await imageCapture.takePhoto();
          if (photoBlob && photoBlob.size > 0) {
            const fullDataUrl = await readFileAsDataUrl(photoBlob);
            await ingestImageDataUrls([fullDataUrl], hintQuad);
            return;
          }
        }
      } catch {
        // Fallback smoothly to full-resolution video sensor canvas frame
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    await ingestImageDataUrls([dataUrl], hintQuad);
  }, [ingestImageDataUrls, isProcessingPage, language, liveDocDetected, showToast]);

  // Real-Time Document Edge Detection Loop (~8 FPS) while live camera is open
  useEffect(() => {
    if (!cameraActive || activeTab !== 'scan' || stage !== 'capture') {
      return;
    }

    let cancelled = false;
    const interval = window.setInterval(() => {
      if (cancelled || isProcessingPage) return;
      const video = videoRef.current;
      const box = cameraContainerRef.current;
      if (!video || !box || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return;
      }

      const targetW = 220;
      const targetH = Math.max(40, Math.round((video.videoHeight / video.videoWidth) * targetW));
      if (!analysisCanvasRef.current) {
        analysisCanvasRef.current = document.createElement('canvas');
      }
      const canvas = analysisCanvasRef.current;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, targetW, targetH);
      const frameData = ctx.getImageData(0, 0, targetW, targetH);
      const res = analyzeDocumentFrameRgba(frameData.data, targetW, targetH);

      setLiveIsLowLight(res.isLowLight);
      setLiveIsBlurry(res.isBlurry);

      if (res.detected) {
        const smoothed = smoothDocumentQuad(smoothedQuadRef.current, res.quad, 0.36);
        smoothedQuadRef.current = smoothed;
        const rect = box.getBoundingClientRect();
        const mappedViewport = mapSourceQuadToObjectCoverViewport(
          smoothed,
          video.videoWidth,
          video.videoHeight,
          rect.width,
          rect.height
        );

        // Mirror horizontally in viewport overlay ONLY when preview is visually mirrored on front camera
        const finalOverlayQuad =
          facingMode === 'user'
            ? {
                tl: { x: 1 - mappedViewport.tr.x, y: mappedViewport.tr.y },
                tr: { x: 1 - mappedViewport.tl.x, y: mappedViewport.tl.y },
                br: { x: 1 - mappedViewport.bl.x, y: mappedViewport.bl.y },
                bl: { x: 1 - mappedViewport.br.x, y: mappedViewport.br.y },
              }
            : mappedViewport;

        setLiveQuadViewport(finalOverlayQuad);
        setLiveDocDetected(true);
        setLiveDocShape(
          classifyDocumentShape(video.videoWidth, video.videoHeight, smoothed)
        );

        if (!res.isLowLight && !res.isBlurry) {
          stableLockCountRef.current = Math.min(20, stableLockCountRef.current + 1);
        } else {
          stableLockCountRef.current = 0;
        }
        const locked = stableLockCountRef.current >= 4;
        setLiveDocLocked(locked);

        if (autoCaptureEnabled && locked && stableLockCountRef.current >= 7 && !autoCaptureFiredRef.current) {
          autoCaptureFiredRef.current = true;
          void handleCaptureLiveFrame();
        }
      } else {
        stableLockCountRef.current = 0;
        smoothedQuadRef.current = null;
        setLiveDocDetected(false);
        setLiveDocLocked(false);
        setLiveDocShape('none');
        setLiveQuadViewport(null);
      }
    }, 125);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [
    activeTab,
    autoCaptureEnabled,
    cameraActive,
    facingMode,
    handleCaptureLiveFrame,
    isProcessingPage,
    stage,
  ]);

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files: File[] = Array.from(fileList);
    e.target.value = '';
    const urls: string[] = [];
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      urls.push(await readFileAsDataUrl(f));
    }
    if (urls.length > 0) {
      await ingestImageDataUrls(urls);
    }
  };

  const reRenderPage = useCallback(
    async (
      pageId: string,
      patch: Partial<Pick<ScanPageDraft, 'quad' | 'rotationDeg' | 'filter' | 'brightness' | 'contrast'>>
    ) => {
      const target = pages.find((p) => p.id === pageId);
      if (!target) return;
      const nextQuad = patch.quad ?? target.quad;
      const nextRot = patch.rotationDeg ?? target.rotationDeg;
      const nextFilter = patch.filter ?? target.filter;
      const nextBrightness = patch.brightness ?? target.brightness;
      const nextContrast = patch.contrast ?? target.contrast;

      setIsProcessingPage(true);
      try {
        const rendered = await renderProcessedDocumentPage({
          sourceDataUrl: target.sourceDataUrl,
          quad: nextQuad,
          rotationDeg: nextRot,
          filter: nextFilter,
          brightness: nextBrightness,
          contrast: nextContrast,
          outputMime: 'image/png',
        });
        setPages((prev) =>
          prev.map((p) =>
            p.id === pageId
              ? {
                  ...p,
                  quad: nextQuad,
                  rotationDeg: nextRot,
                  filter: nextFilter,
                  brightness: nextBrightness,
                  contrast: nextContrast,
                  processedDataUrl: rendered.dataUrl,
                  thumbnailDataUrl: rendered.thumbnailDataUrl,
                  outputWidth: rendered.width,
                  outputHeight: rendered.height,
                  shape: classifyDocumentShape(p.naturalWidth, p.naturalHeight, nextQuad),
                }
              : p
          )
        );
      } finally {
        setIsProcessingPage(false);
      }
    },
    [pages]
  );

  const handleBrightnessContrastChange = (
    page: ScanPageDraft,
    nextBrightness: number,
    nextContrast: number
  ) => {
    setPages((prev) =>
      prev.map((p) =>
        p.id === page.id ? { ...p, brightness: nextBrightness, contrast: nextContrast } : p
      )
    );
    if (bcDebounceRef.current) {
      window.clearTimeout(bcDebounceRef.current);
    }
    bcDebounceRef.current = window.setTimeout(() => {
      void reRenderPage(page.id, { brightness: nextBrightness, contrast: nextContrast });
    }, 140);
  };

  // Interactive 4-corner crop drag on source image
  const updateCornerFromPointer = (
    clientX: number,
    clientY: number,
    corner: keyof DocumentQuad
  ) => {
    const box = cropBoxRef.current;
    if (!box || !activePage) return;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    setPages((prev) =>
      prev.map((p) =>
        p.id === activePage.id ? { ...p, quad: { ...p.quad, [corner]: { x: nx, y: ny } } } : p
      )
    );
  };

  const handleAutoDetectCurrentPage = async () => {
    if (!activePage) return;
    playTapSound();
    const res = await detectDocumentEdgesFromDataUrl(activePage.sourceDataUrl);
    await reRenderPage(activePage.id, { quad: res.quad });
  };

  const handleFullFrameCurrentPage = async () => {
    if (!activePage) return;
    playTapSound();
    await reRenderPage(activePage.id, { quad: createFullFrameQuad() });
  };

  const handleRotatePage = async (delta: 90 | 270) => {
    if (!activePage) return;
    playTapSound();
    const nextRot = ((activePage.rotationDeg + delta) % 360) as 0 | 90 | 180 | 270;
    await reRenderPage(activePage.id, { rotationDeg: nextRot });
  };

  const handleRetakeActivePage = () => {
    if (!activePage) return;
    playTapSound();
    setPages((prev) => {
      const rest = prev.filter((p) => p.id !== activePage.id);
      setActivePageId(rest[0]?.id || null);
      return rest;
    });
    setStage('capture');
  };

  const handleMovePage = (idx: number, dir: -1 | 1) => {
    const swapIdx = idx + dir;
    if (swapIdx < 0 || swapIdx >= pages.length) return;
    playTapSound();
    setPages((prev) => {
      const next = [...prev];
      const tmp = next[idx];
      next[idx] = next[swapIdx];
      next[swapIdx] = tmp;
      return next;
    });
  };

  const handleRemovePage = (pageId: string) => {
    playTapSound();
    setPages((prev) => {
      const next = prev.filter((p) => p.id !== pageId);
      if (activePageId === pageId) {
        setActivePageId(next[0]?.id || null);
      }
      if (next.length === 0) {
        setStage('capture');
      }
      return next;
    });
  };

  const openSaveScreen = () => {
    if (!pages.length) return;
    playTapSound();
    if (!docName.trim()) {
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
        now.getDate()
      ).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(
        now.getMinutes()
      ).padStart(2, '0')}`;
      const shapePrefix =
        pages[0].shape === 'id_card'
          ? 'ID_Scan'
          : pages[0].shape === 'receipt'
          ? 'Receipt_Scan'
          : pages[0].shape === 'a4'
          ? 'A4_Scan'
          : 'GAULE_Scan';
      setDocName(`${shapePrefix}_${stamp}`);
    }
    if (pages.length > 1) {
      setExportFormat('pdf');
    }
    setStage('save');
  };

  const handleSaveDocument = async () => {
    if (!pages.length || isSavingDoc) return;
    const cleanName = docName.trim() || `GAULE_Scan_${Date.now()}`;
    setIsSavingDoc(true);
    try {
      if (exportFormat === 'pdf') {
        const pdfBlob = await buildMultiPagePdfBlob(
          pages.map((p) => ({
            dataUrl: p.processedDataUrl,
            width: p.outputWidth,
            height: p.outputHeight,
          })),
          pdfQuality
        );
        const res = await saveScannedDocument({
          name: cleanName,
          category: docCategory,
          format: 'pdf',
          blob: pdfBlob,
          pageCount: pages.length,
          width: pages[0].outputWidth,
          height: pages[0].outputHeight,
          thumbnailDataUrl: pages[0].thumbnailDataUrl,
        });
        if (res.pendingSafPicker) {
          return;
        }
        if (!res.success) {
          showToast?.(res.error || 'Could not save document');
          return;
        }
      } else {
        const mime = exportFormat === 'jpg' ? 'image/jpeg' : 'image/png';
        for (let i = 0; i < pages.length; i++) {
          const p = pages[i];
          const blob =
            exportFormat === 'jpg'
              ? await convertDataUrlFormat(p.processedDataUrl, 'image/jpeg', 0.98)
              : p.processedDataUrl.startsWith('data:image/png')
              ? await dataUrlToBlob(p.processedDataUrl)
              : await convertDataUrlFormat(p.processedDataUrl, 'image/png', 1);
          const pageLabel = pages.length > 1 ? `${cleanName}_Page_${i + 1}` : cleanName;
          const res = await saveScannedDocument({
            name: pageLabel,
            category: docCategory,
            format: exportFormat,
            blob,
            pageCount: 1,
            width: p.outputWidth,
            height: p.outputHeight,
            thumbnailDataUrl: p.thumbnailDataUrl,
          });
          if (res.pendingSafPicker) {
            return;
          }
          if (!res.success) {
            showToast?.(res.error || `Could not save ${mime}`);
            return;
          }
        }
      }

      // Optional: preserve unmodified raw original camera capture on device storage
      if (alsoSaveOriginalPhoto) {
        for (let i = 0; i < pages.length; i++) {
          const p = pages[i];
          const origBlob = await dataUrlToBlob(p.sourceDataUrl);
          const rawFmt: DocumentExportFormat = p.sourceDataUrl.startsWith('data:image/jpeg')
            ? 'jpg'
            : 'png';
          const origLabel =
            pages.length > 1 ? `${cleanName}_Original_${i + 1}` : `${cleanName}_Original`;
          await saveScannedDocument({
            name: origLabel,
            category: docCategory,
            format: rawFmt,
            blob: origBlob,
            pageCount: 1,
            width: p.naturalWidth,
            height: p.naturalHeight,
            thumbnailDataUrl: p.thumbnailDataUrl,
          });
        }
      }

      playSuccessSound();
      setPages([]);
      setActivePageId(null);
      setDocName('');
      setAlsoSaveOriginalPhoto(false);
      setStage('capture');
      setActiveTab('library');
      await refreshLibrary();
      showToast?.(
        pick5(language, {
          en: 'Document saved directly to device storage!',
          ne: 'कागजात सिधै डिभाइस स्टोरेजमा सेभ भयो!',
          hi: 'दस्तावेज़ सीधे डिवाइस स्टोरेज में सेव हो गया!',
          bho: 'कागज सीधे डिवाइस स्टोरेज में सेव हो गइल!',
          mai: 'कागज सीधे डिवाइस स्टोरेज मे सेव भेल!',
        })
      );
    } finally {
      setIsSavingDoc(false);
    }
  };

  const handleOpenPreview = async (record: ScannedDocumentRecord) => {
    playTapSound();
    const loaded = await getScannedDocumentBlob(record.id, record.ownerScope);
    if (!loaded) {
      if (isAndroidNativeApp()) {
        await openScannedDocumentNative(record.id, record.ownerScope);
      } else {
        showToast?.('Document file not found on device');
      }
      return;
    }
    const url = URL.createObjectURL(loaded.blob);
    setPreviewModal({ record: loaded.meta, blobUrl: url });
  };

  const handleRenameSubmit = async () => {
    if (!renameTarget) return;
    const res = await renameScannedDocument(renameTarget.id, renameTarget.value);
    if (res.success) {
      playSuccessSound();
      setRenameTarget(null);
      await refreshLibrary();
      showToast?.(
        pick5(language, {
          en: 'Document renamed.',
          ne: 'कागजातको नाम परिवर्तन गरियो।',
          hi: 'दस्तावेज़ का नाम बदल दिया गया।',
          bho: 'कागज के नाम बदल गइल।',
          mai: 'कागजक नाम बदलल गेल।',
        })
      );
    } else {
      showToast?.(res.error || 'Unable to rename document');
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteConfirmId) return;
    const ok = await deleteScannedDocument(deleteConfirmId);
    setDeleteConfirmId(null);
    if (ok) {
      playTapSound();
      await refreshLibrary();
      showToast?.(
        pick5(language, {
          en: 'Document deleted from device storage.',
          ne: 'कागजात डिभाइस स्टोरेजबाट मेटाइयो।',
          hi: 'दस्तावेज़ डिवाइस स्टोरेज से हटा दिया गया।',
          bho: 'कागज डिवाइस स्टोरेज से हटावल गइल।',
          mai: 'कागज डिवाइस स्टोरेज सँ हटाओल गेल।',
        })
      );
    }
  };

  const handlePrintDocument = async (record: ScannedDocumentRecord) => {
    playTapSound();
    try {
      const loaded = await getScannedDocumentBlob(record.id, record.ownerScope);
      if (!loaded) {
        if (isAndroidNativeApp()) {
          await openScannedDocumentNative(record.id, record.ownerScope);
          return;
        }
        showToast?.(
          pick5(language, {
            en: 'Unable to load document for printing.',
            ne: 'प्रिन्टको लागि कागजात लोड गर्न सकिएन।',
            hi: 'प्रिंट के लिए दस्तावेज़ लोड नहीं हो सका।',
            bho: 'प्रिंट खातिर कागज लोड ना भइल।',
            mai: 'प्रिंट लेल कागज लोड नहि भेल।',
          })
        );
        return;
      }

      if (loaded.meta.format === 'pdf') {
        if (isAndroidNativeApp()) {
          await openScannedDocumentNative(record.id, record.ownerScope);
          return;
        }
        const blobUrl = URL.createObjectURL(loaded.blob);
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = '0';
        document.body.appendChild(iframe);
        const cleanup = () => {
          setTimeout(() => {
            try {
              document.body.removeChild(iframe);
              URL.revokeObjectURL(blobUrl);
            } catch {
              // ignore
            }
          }, 1500);
        };
        iframe.onload = () => {
          try {
            iframe.contentWindow?.focus();
            iframe.contentWindow?.print();
          } finally {
            cleanup();
          }
        };
        iframe.src = blobUrl;
        return;
      }

      const dataUrl = await readFileAsDataUrl(loaded.blob);
      const safeTitle = loaded.meta.name.replace(/[<>&"]/g, '');
      const printHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${safeTitle}</title><style>@page{margin:8mm;}body{margin:0;padding:0;background:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;}img{max-width:100%;max-height:100vh;object-fit:contain;}</style></head><body><img src="${dataUrl}" alt="${safeTitle}"/></body></html>`;
      printHtmlDocument(printHtml, loaded.meta.name);
    } catch {
      showToast?.(
        pick5(language, {
          en: 'Unable to print document right now.',
          ne: 'अहिले प्रिन्ट गर्न सकिएन।',
          hi: 'अभी प्रिंट नहीं हो सका।',
          bho: 'अभी प्रिंट ना हो सकल।',
          mai: 'एखन प्रिंट नहि भ सकल।',
        })
      );
    }
  };

  const handleRequestOrStartCamera = () => {
    if (isStartingCameraRef.current) return;
    playTapSound();
    if (cameraPermanentlyDenied && isAndroidNativeApp()) {
      openNativeAppSettings();
      return;
    }
    if (cameraUnavailable) {
      if (isNativeCameraXAvailable()) {
        launchNativeCameraXScanner(facingMode);
      } else {
        nativeCameraInputRef.current?.click();
      }
      return;
    }
    void startCamera(facingMode, selectedDeviceId, true);
  };

  const borderStrokeColor = liveDocLocked
    ? '#10B981'
    : liveDocDetected
    ? '#38BDF8'
    : 'rgba(255,255,255,0.45)';
  const borderFillColor = liveDocLocked
    ? 'rgba(16, 185, 129, 0.14)'
    : 'rgba(56, 189, 248, 0.12)';

  return (
    <div className="fixed inset-0 z-50 w-full h-[100dvh] bg-[#05080E] text-white flex flex-col select-none overflow-hidden">
      {/* Hidden native camera & gallery file inputs */}
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileInputChange}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* ===================================================================== */}
      {/* VIEW 1: FULL-SCREEN LIVE CAMERA SCANNER (OPENS IMMEDIATELY)           */}
      {/* ===================================================================== */}
      {activeTab === 'scan' && stage === 'capture' && (
        <div
          ref={cameraContainerRef}
          className="relative flex-1 w-full h-full bg-[#05080E] overflow-hidden"
        >
          {/* Edge-to-Edge Live Camera Video Feed (kept block in layout so WebView/mobile play() never stalls) */}
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            onLoadedMetadata={() => {
              void videoRef.current?.play().catch(() => {});
            }}
            className={`block absolute inset-0 w-full h-full object-cover transition-opacity duration-150 ${
              cameraActive ? 'opacity-100' : 'opacity-0 pointer-events-none'
            } ${facingMode === 'user' ? '-scale-x-100' : ''}`}
          />

          {/* Soft White Screen-Flash Overlay (fallback when device lacks hardware torch) */}
          {cameraActive && screenFlashOn && (
            <div className="absolute inset-0 pointer-events-none bg-white/35 mix-blend-screen z-10" />
          )}

          {/* Shutter Capture Feedback Flash */}
          {shutterFlash && (
            <div className="absolute inset-0 pointer-events-none bg-white/75 z-40" />
          )}

          {/* Subtle Rule-of-Thirds Alignment Grid */}
          {cameraActive && showGrid && (
            <div className="absolute inset-0 pointer-events-none z-10">
              <div className="absolute inset-x-0 top-1/3 border-t border-white/15" />
              <div className="absolute inset-x-0 top-2/3 border-t border-white/15" />
              <div className="absolute inset-y-0 left-1/3 border-l border-white/15" />
              <div className="absolute inset-y-0 left-2/3 border-l border-white/15" />
            </div>
          )}

          {/* Real-Time Document Edge Polygon & Crisp Circular Corner Dots */}
          {cameraActive && liveDocDetected && liveQuadViewport && (
            <div className="absolute inset-0 pointer-events-none z-20">
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full"
              >
                <polygon
                  points={`${liveQuadViewport.tl.x * 100},${liveQuadViewport.tl.y * 100} ${
                    liveQuadViewport.tr.x * 100
                  },${liveQuadViewport.tr.y * 100} ${liveQuadViewport.br.x * 100},${
                    liveQuadViewport.br.y * 100
                  } ${liveQuadViewport.bl.x * 100},${liveQuadViewport.bl.y * 100}`}
                  fill={borderFillColor}
                  stroke={borderStrokeColor}
                  strokeWidth="0.6"
                  strokeLinejoin="round"
                />
              </svg>
              {(['tl', 'tr', 'br', 'bl'] as Array<keyof DocumentQuad>).map((k) => {
                const pt = liveQuadViewport[k];
                return (
                  <span
                    key={k}
                    style={{
                      left: `${pt.x * 100}%`,
                      top: `${pt.y * 100}%`,
                      borderColor: borderStrokeColor,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-white border-[2.5px] shadow-md"
                  />
                );
              })}
            </div>
          )}

          {/* Idle Frame Guide when searching for document or initializing camera */}
          {!liveDocDetected && (
            <div className="absolute inset-x-7 top-24 bottom-36 pointer-events-none z-10 border border-dashed border-white/30 rounded-2xl">
              <div className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-[3px] border-l-[3px] border-white/80 rounded-tl-xl" />
              <div className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-[3px] border-r-[3px] border-white/80 rounded-tr-xl" />
              <div className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-[3px] border-l-[3px] border-white/80 rounded-bl-xl" />
              <div className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-[3px] border-r-[3px] border-white/80 rounded-br-xl" />
            </div>
          )}

          {/* TOP HUD BAR: Back | Saved / Status | Flashlight & Controls */}
          <div className="absolute top-0 inset-x-0 z-30 bg-gradient-to-b from-black/80 via-black/45 to-transparent pt-[calc(0.65rem+env(safe-area-inset-top,0px))] px-3.5 pb-6 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleBackNavigation}
              aria-label="Back"
              className="min-h-[44px] px-3 rounded-xl bg-black/55 border border-white/15 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer active:scale-95 transition-transform"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{pick5(language, { en: 'Back', ne: 'पछाडि', hi: 'पीछे', bho: 'पाछे', mai: 'पाछाँ' })}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                playTapSound();
                setActiveTab('library');
                void refreshLibrary();
              }}
              className="min-h-[44px] px-3 rounded-xl bg-black/55 border border-white/15 text-white text-xs font-bold flex items-center gap-2 whitespace-nowrap cursor-pointer active:scale-95 transition-transform"
            >
              <FolderLock className="w-4 h-4 text-[#7BA5FF]" />
              <span>
                {pick5(language, {
                  en: `Saved (${storageStats.count})`,
                  ne: `सेभ (${storageStats.count})`,
                  hi: `सेव (${storageStats.count})`,
                  bho: `सेव (${storageStats.count})`,
                  mai: `सेव (${storageStats.count})`,
                })}
              </span>
            </button>

            <div className="flex items-center gap-1.5 shrink-0">
              {isNativeCameraXAvailable() && (
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    launchNativeCameraXScanner(facingMode);
                  }}
                  aria-label="Open Hardware CameraX"
                  className="min-h-[44px] px-2.5 rounded-xl bg-[#2455C5]/85 border border-sky-400/50 text-[11px] font-bold text-white whitespace-nowrap cursor-pointer"
                >
                  CameraX
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setAutoCaptureEnabled((v) => !v);
                }}
                aria-label="Auto Capture Toggle"
                className={`min-h-[44px] px-2.5 rounded-xl border text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                  autoCaptureEnabled
                    ? 'bg-emerald-600/85 border-emerald-400 text-white'
                    : 'bg-black/55 border-white/15 text-white/90'
                }`}
              >
                {autoCaptureEnabled
                  ? pick5(language, {
                      en: 'Auto ON',
                      ne: 'अटो ON',
                      hi: 'ऑटो ON',
                      bho: 'ऑटो ON',
                      mai: 'ऑटो ON',
                    })
                  : pick5(language, {
                      en: 'Manual',
                      ne: 'म्यानुअल',
                      hi: 'मैनुअल',
                      bho: 'मैनुअल',
                      mai: 'मैनुअल',
                    })}
              </button>
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setShowGrid((g) => !g);
                }}
                aria-label="Toggle Grid"
                className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center cursor-pointer ${
                  showGrid
                    ? 'bg-white/20 border-white/30 text-white'
                    : 'bg-black/55 border-white/15 text-white/75'
                }`}
              >
                <Grid3x3 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={toggleTorch}
                aria-label="Toggle Flashlight"
                className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center cursor-pointer ${
                  torchOn
                    ? 'bg-amber-500/85 border-amber-300 text-slate-950'
                    : 'bg-black/55 border-white/15 text-white'
                }`}
              >
                {torchOn ? <Flashlight className="w-4 h-4" /> : <FlashlightOff className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* LIVE CV STATUS & QUALITY WARNINGS OVERLAY */}
          {cameraActive && (
            <div className="absolute top-[calc(4.35rem+env(safe-area-inset-top,0px))] inset-x-4 z-[25] flex flex-col items-center gap-1.5 pointer-events-none">
              <div
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 border shadow-lg ${
                  liveDocLocked
                    ? 'bg-emerald-950/80 border-emerald-400/70 text-emerald-200'
                    : liveDocDetected
                    ? 'bg-sky-950/80 border-sky-400/70 text-sky-100'
                    : 'bg-black/65 border-white/15 text-slate-200'
                }`}
              >
                <ScanLine className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {liveDocDetected
                    ? `${getShapeLabel(liveDocShape, language)}${
                        liveDocLocked
                          ? ` · ${pick5(language, {
                              en: 'Ready',
                              ne: 'तयार',
                              hi: 'तैयार',
                              bho: 'तैयार',
                              mai: 'तैयार',
                            })}`
                          : ''
                      }`
                    : pick5(language, {
                        en: 'Align document inside frame',
                        ne: 'कागजात फ्रेम भित्र राख्नुहोस्',
                        hi: 'दस्तावेज़ को फ़्रेम में रखें',
                        bho: 'कागज के फ्रेम में राखीं',
                        mai: 'कागज केँ फ्रेम मे राखू',
                      })}
                </span>
              </div>

              {(liveIsLowLight || liveIsBlurry || !liveDocDetected) && (
                <div className="flex flex-wrap items-center justify-center gap-1.5 pointer-events-auto">
                  {liveIsLowLight && (
                    <button
                      type="button"
                      onClick={toggleTorch}
                      className="px-3 py-1 rounded-xl bg-amber-950/85 border border-amber-400/60 text-amber-200 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {pick5(language, {
                          en: 'Low light — Tap for Flash',
                          ne: 'कम उज्यालो — फ्ल्यास बाल्नुहोस्',
                          hi: 'कम रोशनी — फ़्लैश चालू करें',
                          bho: 'कम रोशनी — फ्लैश जलाईं',
                          mai: 'कम इजोत — फ्लैश चालू करू',
                        })}
                      </span>
                    </button>
                  )}
                  {liveIsBlurry && (
                    <div className="px-3 py-1 rounded-xl bg-rose-950/85 border border-rose-400/60 text-rose-200 text-[11px] font-bold flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {pick5(language, {
                          en: 'Blurry image — Hold steady',
                          ne: 'धमिलो छ — फोन स्थिर राख्नुहोस्',
                          hi: 'धुंधला दिख रहा है — फ़ोन स्थिर रखें',
                          bho: 'धुंधला बा — फोन स्थिर राखीं',
                          mai: 'धुंधला अछि — फोन स्थिर राखू',
                        })}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Interactive Viewfinder Tap Area when live camera is inactive: asks permission & starts live camera */}
          {!cameraActive && (
            <div
              onClick={handleRequestOrStartCamera}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleRequestOrStartCamera();
                }
              }}
              aria-label="Tap to request camera permission and start scanner"
              className="absolute inset-x-0 top-20 bottom-28 z-[15] cursor-pointer flex items-end justify-center pb-5 px-4"
            >
              <span className="px-3.5 py-1.5 rounded-xl bg-black/70 border border-white/20 text-[11px] font-bold text-white/90 text-center pointer-events-none">
                {cameraPermanentlyDenied && isAndroidNativeApp()
                  ? pick5(language, {
                      en: 'Tap screen to open Settings & enable Camera',
                      ne: 'सेटिङ खोलेर क्यामेरा अन गर्न स्क्रिन थिच्नुहोस्',
                      hi: 'सेटिंग्स से कैमरा चालू करने के लिए स्क्रीन टैप करें',
                      bho: 'सेटिंग्स से कैमरा चालू करे खातिर स्क्रीन दबाईं',
                      mai: 'सेटिंग्स सँ कैमरा चालू करबाक लेल स्क्रीन दबाउ',
                    })
                  : pick5(language, {
                      en: 'Tap anywhere or Shutter to grant permission & start camera',
                      ne: 'क्यामेरा अनुमति दिन र स्क्यानर सुरु गर्न स्क्रिन थिच्नुहोस्',
                      hi: 'कैमरा अनुमति देने और लाइव कैमरा चालू करने के लिए स्क्रीन टैप करें',
                      bho: 'कैमरा अनुमति देवे आ चालू करे खातिर स्क्रीन टैप करीं',
                      mai: 'कैमरा अनुमति देबाक आ चालू करबाक लेल स्क्रीन टैप करू',
                    })}
              </span>
            </div>
          )}

          {/* BOTTOM THUMB HUD BAR: Gallery | Capture Shutter | Camera Switch */}
          <div className="absolute bottom-0 inset-x-0 z-30 bg-gradient-to-t from-black/90 via-black/60 to-transparent pt-6 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] px-5 space-y-3">
            {/* Existing multi-page batch bar */}
            {pages.length > 0 && (
              <div className="flex items-center justify-between gap-2 max-w-md mx-auto bg-black/60 border border-white/15 rounded-2xl px-3 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={pages[pages.length - 1].thumbnailDataUrl || pages[pages.length - 1].processedDataUrl}
                    alt="Last scan"
                    className="w-9 h-11 rounded-lg object-cover border border-white/20 shrink-0"
                  />
                  <div className="min-w-0 text-xs">
                    <p className="font-extrabold text-white truncate tabular-nums">
                      {pages.length}{' '}
                      {pick5(language, {
                        en: 'page(s) scanned',
                        ne: 'पृष्ठ स्क्यान भयो',
                        hi: 'पेज स्कैन हुए',
                        bho: 'पन्ना स्कैन भइल',
                        mai: 'पन्ना स्कैन भेल',
                      })}
                    </p>
                    <p className="text-[11px] text-slate-300 truncate">
                      {pick5(language, {
                        en: 'Tap Capture for next page',
                        ne: 'अर्को पृष्ठको लागि खिच्नुहोस्',
                        hi: 'अगले पेज के लिए कैप्चर दबाएं',
                        bho: 'अगिले पन्ना खातिर दबाईं',
                        mai: 'आगाँक पन्ना लेल दबाउ',
                      })}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    playTapSound();
                    setStage('edit');
                  }}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#2455C5] text-white text-xs font-extrabold whitespace-nowrap cursor-pointer shrink-0"
                >
                  {pick5(language, {
                    en: 'Review & Save',
                    ne: 'हेर्नुहोस् र सेभ',
                    hi: 'देखें व सेव',
                    bho: 'देखीं आ सेव',
                    mai: 'देखू आ सेव',
                  })}
                </button>
              </div>
            )}

            {/* Primary 3-Button Shutter Row */}
            <div className="max-w-md mx-auto flex items-center justify-between gap-4">
              {/* Gallery Button */}
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  galleryInputRef.current?.click();
                }}
                className="min-h-[52px] min-w-[64px] rounded-2xl bg-black/55 border border-white/15 flex flex-col items-center justify-center gap-1 px-3 cursor-pointer active:scale-95 transition-transform"
              >
                <ImagePlus className="w-5 h-5 text-emerald-400" />
                <span className="text-[11px] font-bold text-white whitespace-nowrap">
                  {pick5(language, {
                    en: 'Gallery',
                    ne: 'ग्यालेरी',
                    hi: 'गैलरी',
                    bho: 'गैलरी',
                    mai: 'गैलरी',
                  })}
                </span>
              </button>

              {/* Center Shutter Capture Button */}
              <button
                type="button"
                disabled={isProcessingPage}
                onClick={() => {
                  if (cameraActive) {
                    void handleCaptureLiveFrame();
                  } else {
                    handleRequestOrStartCamera();
                  }
                }}
                aria-label="Capture Document"
                className={`relative w-[76px] h-[76px] rounded-full flex items-center justify-center transition-transform active:scale-90 cursor-pointer ${
                  isProcessingPage ? 'opacity-60' : ''
                }`}
              >
                <span
                  className={`absolute inset-0 rounded-full border-[4px] ${
                    liveDocLocked
                      ? 'border-emerald-400'
                      : liveDocDetected
                      ? 'border-sky-400'
                      : 'border-white'
                  }`}
                />
                <span
                  className={`w-[60px] h-[60px] rounded-full flex items-center justify-center ${
                    liveDocLocked ? 'bg-emerald-400 text-slate-950' : 'bg-white text-slate-950'
                  }`}
                >
                  {isProcessingPage ? (
                    <span className="w-5 h-5 border-2 border-slate-900 border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Camera className="w-6 h-6" />
                  )}
                </span>
              </button>

              {/* Camera Switch Button */}
              <button
                type="button"
                onClick={handleSwitchCamera}
                className="min-h-[52px] min-w-[64px] rounded-2xl bg-black/55 border border-white/15 flex flex-col items-center justify-center gap-1 px-3 cursor-pointer active:scale-95 transition-transform"
              >
                <SwitchCamera className="w-5 h-5 text-[#93C5FD]" />
                <span className="text-[11px] font-bold text-white whitespace-nowrap">
                  {pick5(language, {
                    en: facingMode === 'environment' ? 'Switch' : 'Rear Cam',
                    ne: 'बदल्नुहोस्',
                    hi: 'कैमरा बदलें',
                    bho: 'बदलीं',
                    mai: 'बदलू',
                  })}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW 2: FULL-SCREEN EDITOR (AUTO/MANUAL CROP, ROTATE, FILTERS, PAGES) */}
      {/* ===================================================================== */}
      {activeTab === 'scan' && stage === 'edit' && activePage && (
        <div className="flex-1 flex flex-col bg-[#090E17] overflow-hidden">
          {/* Top Bar */}
          <div className="shrink-0 pt-[calc(0.65rem+env(safe-area-inset-top,0px))] pb-2.5 px-3.5 bg-[#0F172A] border-b border-white/10 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleRetakeActivePage}
              className="min-h-[44px] px-3 rounded-xl bg-white/10 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>
                {pick5(language, {
                  en: 'Retake',
                  ne: 'फेरि खिच्नुहोस्',
                  hi: 'रीटेक',
                  bho: 'फेर से',
                  mai: 'फेर सँ',
                })}
              </span>
            </button>

            <div className="min-w-0 text-center">
              <p className="text-xs font-extrabold text-white truncate">
                {getShapeLabel(activePage.shape, language)}
              </p>
              <p className="text-[11px] text-slate-400 tabular-nums truncate">
                {activePage.outputWidth} × {activePage.outputHeight} px
                {Math.max(activePage.outputWidth, activePage.outputHeight) >= 1920
                  ? ' · Full HD'
                  : ''}
              </p>
            </div>

            <button
              type="button"
              onClick={openSaveScreen}
              className="min-h-[44px] px-4 rounded-xl bg-[#2455C5] text-white text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>
                {pick5(language, {
                  en: 'Next',
                  ne: 'अगाडि',
                  hi: 'आगे: सेव',
                  bho: 'आगे: सेव',
                  mai: 'आगाँ: सेव',
                })}
              </span>
            </button>
          </div>

          {/* Interactive Preview / Manual 4-Corner Crop Canvas */}
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-3 overflow-hidden relative">
            {/* Segmented Switch: Preview vs Manual Corner Adjust */}
            <div className="mb-2.5 p-1 rounded-xl bg-[#131C2E] border border-white/10 flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setEditSubMode('preview');
                }}
                className={`min-h-[36px] px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                  editSubMode === 'preview'
                    ? 'bg-[#2455C5] text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>
                  {pick5(language, {
                    en: 'Scan Preview',
                    ne: 'तयार प्रिभ्यू',
                    hi: 'स्कैन प्रीव्यू',
                    bho: 'स्कैन प्रीव्यू',
                    mai: 'स्कैन प्रीव्यू',
                  })}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setEditSubMode('crop');
                }}
                className={`min-h-[36px] px-3.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                  editSubMode === 'crop'
                    ? 'bg-[#2455C5] text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Crop className="w-3.5 h-3.5" />
                <span>
                  {pick5(language, {
                    en: 'Adjust Corners',
                    ne: 'कुना मिलाउनुहोस्',
                    hi: 'कोने / क्रॉप',
                    bho: 'कोना / क्रॉप',
                    mai: 'कोना / क्रॉप',
                  })}
                </span>
              </button>
            </div>

            {isProcessingPage && (
              <div className="mb-2 px-3 py-1 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[11px] font-bold">
                Processing full-resolution scan...
              </div>
            )}

            {editSubMode === 'preview' ? (
              <div className="flex-1 min-h-0 w-full flex items-center justify-center">
                <img
                  src={activePage.processedDataUrl}
                  alt="Scanned document preview"
                  className="max-h-full max-w-full object-contain rounded-xl border border-white/10 shadow-2xl"
                />
              </div>
            ) : (
              <div className="flex-1 min-h-0 w-full flex flex-col items-center justify-center gap-2 overflow-hidden">
                <p className="text-[11px] text-slate-300 text-center shrink-0">
                  {pick5(language, {
                    en: 'Drag blue corners to match paper edges, then tap Apply Crop.',
                    ne: 'कागजातको कुना मिलाउन नीला बिन्दु तान्नुहोस् र क्रप लागू थिच्नुहोस्।',
                    hi: 'दस्तावेज़ के कोनों पर नीले बिंदु खींचें और क्रॉप लागू करें दबाएं।',
                    bho: 'कागज के कोना पर नीला बिंदु खींचीं आ क्रॉप लगाईं दबाईं।',
                    mai: 'कागजक कोना पर नील बिंदु खींचू आ क्रॉप लागू करू दबाउ।',
                  })}
                </p>

                {/* inline-block wrapper shrinks tightly to actual rendered img pixels across all aspect ratios */}
                <div className="flex-1 min-h-0 w-full flex items-center justify-center">
                  <div
                    ref={cropBoxRef}
                    onPointerMove={(e) => {
                      if (draggingCorner) {
                        updateCornerFromPointer(e.clientX, e.clientY, draggingCorner);
                      }
                    }}
                    onPointerUp={() => {
                      if (draggingCorner) {
                        setDraggingCorner(null);
                      }
                    }}
                    className="relative inline-block rounded-xl overflow-hidden bg-black touch-none select-none border border-white/15"
                  >
                    <img
                      src={activePage.sourceDataUrl}
                      alt="Original capture for manual crop"
                      className="max-h-[52dvh] max-w-[92vw] w-auto h-auto block pointer-events-none"
                    />
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="absolute inset-0 w-full h-full pointer-events-none"
                    >
                      <polygon
                        points={`${activePage.quad.tl.x * 100},${activePage.quad.tl.y * 100} ${
                          activePage.quad.tr.x * 100
                        },${activePage.quad.tr.y * 100} ${activePage.quad.br.x * 100},${
                          activePage.quad.br.y * 100
                        } ${activePage.quad.bl.x * 100},${activePage.quad.bl.y * 100}`}
                        fill="rgba(36, 85, 197, 0.16)"
                        stroke="#38BDF8"
                        strokeWidth="0.9"
                      />
                    </svg>

                    {/* Magnifier Loupe while dragging corner */}
                    {draggingCorner && (
                      <div
                        style={{
                          left: `${Math.min(82, Math.max(18, activePage.quad[draggingCorner].x * 100))}%`,
                          top: `${Math.max(12, activePage.quad[draggingCorner].y * 100 - 18)}%`,
                          backgroundImage: `url(${activePage.sourceDataUrl})`,
                          backgroundSize: '360% 360%',
                          backgroundPosition: `${activePage.quad[draggingCorner].x * 100}% ${
                            activePage.quad[draggingCorner].y * 100
                          }%`,
                        }}
                        className="absolute -translate-x-1/2 -translate-y-1/2 w-20 h-20 rounded-full border-2 border-[#38BDF8] shadow-2xl pointer-events-none z-20 flex items-center justify-center bg-black"
                      >
                        <span className="w-2.5 h-2.5 rounded-full border border-[#38BDF8] bg-[#38BDF8]/40" />
                      </div>
                    )}

                    {(['tl', 'tr', 'br', 'bl'] as Array<keyof DocumentQuad>).map((corner) => {
                      const pt = activePage.quad[corner];
                      return (
                        <button
                          key={corner}
                          type="button"
                          aria-label={`Drag ${corner} corner`}
                          onPointerDown={(e) => {
                            e.preventDefault();
                            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                            setDraggingCorner(corner);
                          }}
                          style={{
                            left: `${pt.x * 100}%`,
                            top: `${pt.y * 100}%`,
                          }}
                          className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center cursor-grab active:cursor-grabbing z-10"
                        >
                          <span className="w-5 h-5 rounded-full bg-[#2455C5] border-2 border-white shadow-lg" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Editor Controls Dock */}
          <div className="shrink-0 bg-[#0F172A] border-t border-white/10 px-3 pt-2.5 pb-[calc(0.85rem+env(safe-area-inset-bottom,0px))] space-y-2.5">
            {/* Multi-page Strip + Add Page */}
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => {
                  playTapSound();
                  setStage('capture');
                }}
                className="shrink-0 min-h-[56px] px-3 rounded-xl bg-white/10 border border-white/15 text-xs font-bold flex flex-col items-center justify-center gap-1 cursor-pointer"
              >
                <FilePlus2 className="w-4 h-4 text-[#93C5FD]" />
                <span className="text-[10px] whitespace-nowrap">
                  {pick5(language, {
                    en: 'Add Page',
                    ne: 'पृष्ठ थप्नुहोस्',
                    hi: 'पेज जोड़ें',
                    bho: 'पन्ना जोड़ीं',
                    mai: 'पन्ना जोड़ू',
                  })}
                </span>
              </button>

              {pages.map((p, idx) => {
                const selected = p.id === activePage.id;
                return (
                  <div
                    key={p.id}
                    onClick={() => setActivePageId(p.id)}
                    className={`shrink-0 flex items-center gap-1.5 p-1 rounded-xl border cursor-pointer ${
                      selected
                        ? 'border-[#38BDF8] bg-[#2455C5]/25'
                        : 'border-white/10 bg-white/5 opacity-80'
                    }`}
                  >
                    <img
                      src={p.thumbnailDataUrl || p.processedDataUrl}
                      alt={`Page ${idx + 1}`}
                      className="w-10 h-12 object-cover rounded-lg"
                    />
                    <div className="flex flex-col items-center gap-0.5 pr-1">
                      <span className="text-[10px] font-extrabold tabular-nums">#{idx + 1}</span>
                      {pages.length > 1 && (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMovePage(idx, -1);
                            }}
                            aria-label="Move earlier"
                            className="p-0.5 text-slate-300 hover:text-white"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemovePage(p.id);
                            }}
                            aria-label="Delete page"
                            className="p-0.5 text-rose-400"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMovePage(idx, 1);
                            }}
                            aria-label="Move later"
                            className="p-0.5 text-slate-300 hover:text-white"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Crop / Auto Edge / Full Frame / Rotate Controls */}
            <div className="grid grid-cols-5 gap-1.5">
              {editSubMode === 'crop' ? (
                <button
                  type="button"
                  onClick={async () => {
                    await reRenderPage(activePage.id, {});
                    setEditSubMode('preview');
                  }}
                  className="min-h-[42px] px-1.5 rounded-xl bg-emerald-600 text-white text-[11px] font-extrabold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Apply</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditSubMode('crop')}
                  className="min-h-[42px] px-1.5 rounded-xl bg-white/10 text-white text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Crop className="w-3.5 h-3.5 text-[#93C5FD]" />
                  <span>Crop</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleAutoDetectCurrentPage()}
                className="min-h-[42px] px-1.5 rounded-xl bg-white/10 text-white text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#93C5FD]" />
                <span>Auto</span>
              </button>

              <button
                type="button"
                onClick={() => void handleFullFrameCurrentPage()}
                className="min-h-[42px] px-1.5 rounded-xl bg-white/10 text-white text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Full</span>
              </button>

              <button
                type="button"
                onClick={() => void handleRotatePage(270)}
                className="min-h-[42px] px-1.5 rounded-xl bg-white/10 text-white text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>-90°</span>
              </button>

              <button
                type="button"
                onClick={() => void handleRotatePage(90)}
                className="min-h-[42px] px-1.5 rounded-xl bg-white/10 text-white text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>+90°</span>
              </button>
            </div>

            {/* Brightness & Contrast Adjustment Sliders */}
            <div className="grid grid-cols-2 gap-2.5 px-1">
              <label className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-xl px-2.5 py-1.5">
                <Sun className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="text-[10px] font-bold text-slate-300 shrink-0">
                  {pick5(language, { en: 'Bright', ne: 'उज्यालो', hi: 'ब्राइट', bho: 'रोशनी', mai: 'इजोत' })}
                </span>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={5}
                  value={activePage.brightness}
                  onChange={(e) =>
                    handleBrightnessContrastChange(activePage, Number(e.target.value), activePage.contrast)
                  }
                  aria-label="Brightness"
                  className="w-full accent-[#38BDF8] cursor-pointer"
                />
              </label>

              <label className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-xl px-2.5 py-1.5">
                <Contrast className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <span className="text-[10px] font-bold text-slate-300 shrink-0">
                  {pick5(language, { en: 'Contrast', ne: 'कन्ट्रास्ट', hi: 'कंट्रास्ट', bho: 'कंट्रास्ट', mai: 'कंट्रास्ट' })}
                </span>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={5}
                  value={activePage.contrast}
                  onChange={(e) =>
                    handleBrightnessContrastChange(activePage, activePage.brightness, Number(e.target.value))
                  }
                  aria-label="Contrast"
                  className="w-full accent-[#38BDF8] cursor-pointer"
                />
              </label>
            </div>

            {/* Filters Row: Original, HD+ Clean, Color+, Grayscale, B&W */}
            <div className="grid grid-cols-5 gap-1.5">
              {(
                [
                  {
                    id: 'original',
                    label: pick5(language, {
                      en: 'Original',
                      ne: 'ओरिजिनल',
                      hi: 'ओरिजिनल',
                      bho: 'ओरिजिनल',
                      mai: 'ओरिजिनल',
                    }),
                  },
                  {
                    id: 'enhance',
                    label: pick5(language, {
                      en: 'HD+ Clean',
                      ne: 'HD+ सफा',
                      hi: 'HD+ साफ़',
                      bho: 'HD+ साफ',
                      mai: 'HD+ साफ',
                    }),
                  },
                  {
                    id: 'color',
                    label: pick5(language, {
                      en: 'Color+',
                      ne: 'रंगीन+',
                      hi: 'रंगीन+',
                      bho: 'रंगीन+',
                      mai: 'रंगीन+',
                    }),
                  },
                  {
                    id: 'grayscale',
                    label: pick5(language, {
                      en: 'Gray',
                      ne: 'ग्रेस्केल',
                      hi: 'ग्रेस्केल',
                      bho: 'ग्रेस्केल',
                      mai: 'ग्रेस्केल',
                    }),
                  },
                  {
                    id: 'bw',
                    label: pick5(language, {
                      en: 'B&W',
                      ne: 'B&W',
                      hi: 'B&W',
                      bho: 'B&W',
                      mai: 'B&W',
                    }),
                  },
                ] as Array<{ id: DocumentFilterMode; label: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    playTapSound();
                    void reRenderPage(activePage.id, { filter: f.id });
                  }}
                  className={`min-h-[42px] px-1.5 rounded-xl text-[11px] font-extrabold whitespace-nowrap cursor-pointer ${
                    activePage.filter === f.id
                      ? 'bg-[#2455C5] text-white'
                      : 'bg-white/10 text-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW 3: SAVE DOCUMENT SCREEN (NAME, CATEGORY, PDF / ORIGINAL IMAGE)   */}
      {/* ===================================================================== */}
      {activeTab === 'scan' && stage === 'save' && (
        <div className="flex-1 flex flex-col bg-[#090E17] overflow-y-auto">
          <div className="shrink-0 pt-[calc(0.65rem+env(safe-area-inset-top,0px))] pb-3 px-4 bg-[#0F172A] border-b border-white/10 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setStage('edit')}
              className="min-h-[44px] px-3 rounded-xl bg-white/10 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{pick5(language, { en: 'Edit', ne: 'सम्पादन', hi: 'एडिट', bho: 'एडिट', mai: 'एडिट' })}</span>
            </button>
            <h2 className="text-sm font-extrabold text-white">
              {pick5(language, {
                en: 'Save Document',
                ne: 'कागजात सेभ गर्नुहोस्',
                hi: 'दस्तावेज़ सेव करें',
                bho: 'कागज सेव करीं',
                mai: 'कागज सेव करू',
              })}
            </h2>
            <span className="text-xs font-bold text-[#93C5FD] tabular-nums">
              {pages.length}{' '}
              {pick5(language, { en: 'page(s)', ne: 'पृष्ठ', hi: 'पेज', bho: 'पन्ना', mai: 'पन्ना' })}
            </span>
          </div>

          <div className="flex-1 w-full max-w-xl mx-auto p-4 space-y-5">
            {/* Document Name */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-300">
                {pick5(language, {
                  en: 'Document Name',
                  ne: 'कागजातको नाम',
                  hi: 'दस्तावेज़ का नाम',
                  bho: 'कागज के नाम',
                  mai: 'कागजक नाम',
                })}
              </label>
              <input
                type="text"
                value={docName}
                onChange={(e) => setDocName(e.target.value)}
                placeholder="e.g., Citizenship_2083"
                className="w-full min-h-[48px] rounded-2xl bg-[#131C2E] border border-white/15 px-4 text-sm font-bold text-white placeholder-slate-500 outline-none focus:border-[#38BDF8]"
              />
            </div>

            {/* Category Selection */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-300">
                {pick5(language, {
                  en: 'Category',
                  ne: 'वर्ग (Category)',
                  hi: 'श्रेणी (Category)',
                  bho: 'श्रेणी (Category)',
                  mai: 'श्रेणी (Category)',
                })}
              </label>
              <div className="flex flex-wrap gap-2">
                {DOCUMENT_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setDocCategory(cat);
                    }}
                    className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold cursor-pointer ${
                      docCategory === cat
                        ? 'bg-[#2455C5] text-white'
                        : 'bg-[#131C2E] border border-white/10 text-slate-300'
                    }`}
                  >
                    {pick5(language, CATEGORY_LABELS[cat])}
                  </button>
                ))}
              </div>
            </div>

            {/* Save Format Selector */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-300">
                {pick5(language, {
                  en: 'Save Format',
                  ne: 'फाइल फर्म्याट',
                  hi: 'फ़ाइल फ़ॉर्मेट',
                  bho: 'फाइल फॉर्मेट',
                  mai: 'फाइल फॉर्मेट',
                })}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'pdf', label: pages.length > 1 ? `PDF (${pages.length}p)` : 'PDF' },
                    { id: 'jpg', label: 'Original JPG' },
                    { id: 'png', label: 'Original PNG' },
                  ] as Array<{ id: DocumentExportFormat; label: string }>
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => {
                      playTapSound();
                      setExportFormat(fmt.id);
                    }}
                    className={`min-h-[44px] px-2 rounded-xl text-xs font-extrabold cursor-pointer ${
                      exportFormat === fmt.id
                        ? 'bg-[#2455C5] text-white'
                        : 'bg-[#131C2E] border border-white/10 text-slate-300'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>
              {pages.length > 1 && exportFormat !== 'pdf' && (
                <p className="text-[11px] text-slate-400">
                  {pick5(language, {
                    en: `Each of the ${pages.length} pages will be saved as an individual full-resolution ${exportFormat.toUpperCase()} file.`,
                    ne: `सबै ${pages.length} पृष्ठहरू छुट्टाछुट्टै फुल क्वालिटी ${exportFormat.toUpperCase()} फाइलमा सेभ हुनेछन्।`,
                    hi: `सभी ${pages.length} पेज अलग-अलग फुल क्वालिटी ${exportFormat.toUpperCase()} फ़ाइल में सेव होंगे।`,
                    bho: `सभे ${pages.length} पन्ना अलग-अलग फुल क्वालिटी ${exportFormat.toUpperCase()} फाइल में सेव होई।`,
                    mai: `सभ ${pages.length} पन्ना अलग-अलग फुल क्वालिटी ${exportFormat.toUpperCase()} फाइल मे सेव होयत।`,
                  })}
                </p>
              )}
            </div>

            {/* PDF Quality Preset */}
            {exportFormat === 'pdf' && (
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300">
                  {pick5(language, {
                    en: 'PDF Quality',
                    ne: 'PDF गुणस्तर',
                    hi: 'PDF क्वालिटी',
                    bho: 'PDF क्वालिटी',
                    mai: 'PDF क्वालिटी',
                  })}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'original', label: 'Original (Full HD)' },
                      { id: 'high', label: 'High Quality (92%)' },
                      { id: 'balanced', label: 'Balanced (78%)' },
                      { id: 'compact', label: 'Compact (58%)' },
                    ] as Array<{ id: PdfQualityPreset; label: string }>
                  ).map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => {
                        playTapSound();
                        setPdfQuality(q.id);
                      }}
                      className={`min-h-[42px] px-3 rounded-xl text-xs font-bold text-left cursor-pointer ${
                        pdfQuality === q.id
                          ? 'bg-[#2455C5] text-white'
                          : 'bg-[#131C2E] border border-white/10 text-slate-300'
                      }`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Preserve Raw Original Uncropped Image Checkbox */}
            <label className="flex items-center gap-3 p-3.5 rounded-2xl bg-[#131C2E] border border-white/10 cursor-pointer">
              <input
                type="checkbox"
                checked={alsoSaveOriginalPhoto}
                onChange={(e) => setAlsoSaveOriginalPhoto(e.target.checked)}
                className="w-5 h-5 accent-[#2455C5]"
              />
              <span className="text-xs font-semibold text-slate-200">
                {pick5(language, {
                  en: 'Also preserve unmodified original photo on phone storage',
                  ne: 'मूल फोटो पनि फोन स्टोरेजमा सुरक्षित राख्नुहोस्',
                  hi: 'ओरिजिनल (बिना क्रॉप) फ़ोटो भी फ़ोन स्टोरेज में सुरक्षित रखें',
                  bho: 'ओरिजिनल फोटो भी फोन स्टोरेज में सुरक्षित राखीं',
                  mai: 'ओरिजिनल फोटो सेहो फोन स्टोरेज मे सुरक्षित राखू',
                })}
              </span>
            </label>

            {/* Offline Phone Storage Policy */}
            <div className="rounded-2xl bg-[#101827] border border-white/10 p-3.5 flex items-center gap-2.5 text-xs text-slate-300">
              <HardDrive className="w-4 h-4 text-[#7BA5FF] shrink-0" />
              <span>
                {isAndroidNativeApp()
                  ? 'Saves directly to Phone Storage: Documents/GAULE Scanner/ (Zero Firebase or cloud upload).'
                  : 'Saves strictly offline to local device storage (Zero Firebase or cloud upload).'}
              </span>
            </div>

            {/* Save & Cancel Action Row */}
            <div className="grid grid-cols-2 gap-3 pb-4">
              <button
                type="button"
                disabled={isSavingDoc}
                onClick={() => setStage('edit')}
                className="min-h-[48px] rounded-2xl bg-white/10 text-white text-xs font-bold cursor-pointer"
              >
                {pick5(language, {
                  en: 'Cancel',
                  ne: 'रद्द',
                  hi: 'रद्द करें',
                  bho: 'रद्द करीं',
                  mai: 'रद्द करू',
                })}
              </button>
              <button
                type="button"
                disabled={isSavingDoc}
                onClick={() => void handleSaveDocument()}
                className="min-h-[48px] rounded-2xl bg-[#2455C5] text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>
                  {isSavingDoc
                    ? pick5(language, {
                        en: 'Saving...',
                        ne: 'सेभ हुँदै...',
                        hi: 'सेव हो रहा है...',
                        bho: 'सेव हो रहल बा...',
                        mai: 'सेव भ रहल अछि...',
                      })
                    : pick5(language, {
                        en: 'Save to Device',
                        ne: 'डिभाइसमा सेभ',
                        hi: 'डिवाइस में सेव',
                        bho: 'डिवाइस में सेव',
                        mai: 'डिवाइस मे सेव',
                      })}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW 4: SAVED DOCUMENTS LIBRARY                                       */}
      {/* ===================================================================== */}
      {activeTab === 'library' && (
        <div className="flex-1 flex flex-col bg-[#EAF0F8] dark:bg-[#0B101A] text-[#18243A] dark:text-[#EFF4FB] overflow-hidden">
          <div className="shrink-0 pt-[calc(0.65rem+env(safe-area-inset-top,0px))] pb-3 px-4 bg-white dark:bg-[#0F172A] border-b border-slate-200 dark:border-white/10 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setActiveTab('scan');
                setStage('capture');
              }}
              className="min-h-[44px] px-3 rounded-xl bg-slate-100 dark:bg-white/10 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>
                {pick5(language, {
                  en: 'Camera',
                  ne: 'क्यामेरा',
                  hi: 'कैमरा',
                  bho: 'कैमरा',
                  mai: 'कैमरा',
                })}
              </span>
            </button>
            <div className="text-center min-w-0">
              <p className="text-sm font-extrabold truncate">
                {pick5(language, {
                  en: 'Saved Documents',
                  ne: 'सेभ गरिएका कागजात',
                  hi: 'सेव किए गए दस्तावेज़',
                  bho: 'सेव कइल कागज',
                  mai: 'सेव कएल कागज',
                })}
              </p>
              <p className="text-[11px] text-[#68758A] dark:text-slate-400 tabular-nums truncate">
                {storageStats.count} files · {formatStorageBytes(storageStats.totalBytes)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                playTapSound();
                setActiveTab('scan');
                setStage('capture');
              }}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#2455C5] text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Scan</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 max-w-2xl w-full mx-auto space-y-3.5">
            {/* Offline Device Storage Notice */}
            <div className="rounded-2xl bg-white dark:bg-[#131C2E] border border-slate-200 dark:border-white/10 p-3 flex items-center gap-2.5 text-xs text-[#68758A] dark:text-slate-300">
              <ShieldCheck className="w-4 h-4 text-[#2455C5] dark:text-[#7BA5FF] shrink-0" />
              <span className="truncate">
                {isAndroidNativeApp()
                  ? 'Documents/GAULE Scanner/ · Zero Firebase or cloud upload'
                  : 'Device Local Storage · Zero Firebase or cloud upload'}
              </span>
            </div>

            {/* Search & Sort Row */}
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#68758A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={pick5(language, {
                    en: 'Search saved documents...',
                    ne: 'सेभ गरिएका कागजात खोज्नुहोस्...',
                    hi: 'सेव किए गए दस्तावेज़ खोजें...',
                    bho: 'सेव कइल कागज खोजीं...',
                    mai: 'सेव कएल कागज खोजू...',
                  })}
                  className="w-full min-h-[44px] rounded-2xl bg-white dark:bg-[#131C2E] border border-slate-200 dark:border-white/10 pl-10 pr-8 text-xs font-semibold outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#68758A]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as DocumentSortMode)}
                aria-label="Sort documents"
                className="min-h-[44px] rounded-2xl bg-white dark:bg-[#131C2E] border border-slate-200 dark:border-white/10 px-3 text-xs font-bold outline-none cursor-pointer"
              >
                <option value="newest">Newest</option>
                <option value="oldest">Oldest</option>
                <option value="name_asc">Name (A-Z)</option>
                <option value="size_desc">Largest</option>
              </select>
            </div>

            {/* Category Filter Tabs */}
            <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 scrollbar-none">
              <button
                type="button"
                onClick={() => setCategoryFilter('All')}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer ${
                  categoryFilter === 'All'
                    ? 'bg-[#2455C5] text-white'
                    : 'bg-white dark:bg-[#131C2E] border border-slate-200 dark:border-white/10 text-[#68758A] dark:text-slate-300'
                }`}
              >
                All ({savedDocs.length})
              </button>
              {DOCUMENT_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`min-h-[36px] px-3 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer ${
                    categoryFilter === cat
                      ? 'bg-[#2455C5] text-white'
                      : 'bg-white dark:bg-[#131C2E] border border-slate-200 dark:border-white/10 text-[#68758A] dark:text-slate-300'
                  }`}
                >
                  {pick5(language, CATEGORY_LABELS[cat])}
                </button>
              ))}
            </div>

            {/* Documents List */}
            {filteredDocs.length === 0 ? (
              <div className="rounded-3xl bg-white dark:bg-[#131C2E] border border-slate-200 dark:border-white/10 p-8 text-center space-y-3">
                <FileText className="w-10 h-10 mx-auto text-[#68758A] opacity-60" />
                <p className="text-xs font-bold text-[#68758A] dark:text-slate-400">
                  {pick5(language, {
                    en: 'No scanned documents stored on device yet.',
                    ne: 'डिभाइसमा अहिलेसम्म कुनै स्क्यान गरिएको कागजात छैन।',
                    hi: 'डिवाइस में अभी तक कोई स्कैन किया गया दस्तावेज़ नहीं है।',
                    bho: 'डिवाइस में अभी तक कवनो स्कैन कइल कागज नइखे।',
                    mai: 'डिवाइस मे एखन धरि कोनो स्कैन कएल कागज नहि अछि।',
                  })}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('scan');
                    setStage('capture');
                  }}
                  className="min-h-[44px] px-4 rounded-xl bg-[#2455C5] text-white text-xs font-extrabold cursor-pointer"
                >
                  {pick5(language, {
                    en: 'Open Camera Scanner',
                    ne: 'क्यामेरा स्क्यानर खोल्नुहोस्',
                    hi: 'कैमरा स्कैनर खोलें',
                    bho: 'कैमरा स्कैनर खोलीं',
                    mai: 'कैमरा स्कैनर खोलू',
                  })}
                </button>
              </div>
            ) : (
              <div className="space-y-2.5 pb-6">
                {filteredDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="rounded-2xl bg-white dark:bg-[#131C2E] border border-slate-200 dark:border-white/10 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start gap-3">
                      <div
                        onClick={() => void handleOpenPreview(doc)}
                        className="w-14 h-16 rounded-xl bg-slate-100 dark:bg-black/40 overflow-hidden flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        {doc.thumbnailDataUrl ? (
                          <img
                            src={doc.thumbnailDataUrl}
                            alt={doc.name}
                            className="w-full h-full object-cover"
                          />
                        ) : doc.format === 'pdf' ? (
                          <FileText className="w-6 h-6 text-rose-500" />
                        ) : (
                          <FileImage className="w-6 h-6 text-[#2455C5]" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-xs font-extrabold truncate">{doc.name}</p>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[#68758A] dark:text-slate-300 tabular-nums">
                          <span className="text-[#2455C5] dark:text-[#7BA5FF]">
                            {pick5(language, CATEGORY_LABELS[doc.category] || CATEGORY_LABELS.Other)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="uppercase">
                            {doc.format} ({doc.pageCount}p)
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatStorageBytes(doc.sizeBytes)}</span>
                        </div>
                        <p className="text-[11px] text-[#68758A] dark:text-slate-400 truncate tabular-nums">
                          {doc.width}×{doc.height} px · {doc.storageLocation}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleOpenPreview(doc)}
                        className="min-h-[38px] rounded-xl bg-slate-100 dark:bg-white/10 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-[#2455C5] dark:text-[#7BA5FF]" />
                        <span>Open</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenameTarget({ id: doc.id, value: doc.name })}
                        className="min-h-[38px] rounded-xl bg-slate-100 dark:bg-white/10 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Rename</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void shareScannedDocument(doc.id, doc.ownerScope)}
                        className="min-h-[38px] rounded-xl bg-slate-100 dark:bg-white/10 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Share2 className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Share</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePrintDocument(doc)}
                        className="min-h-[38px] rounded-xl bg-slate-100 dark:bg-white/10 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5 text-sky-500" />
                        <span>Print</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void exportScannedDocument(doc.id, doc.ownerScope)}
                        className="min-h-[38px] rounded-xl bg-slate-100 dark:bg-white/10 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-amber-500" />
                        <span>Export</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmId(doc.id)}
                        className="min-h-[38px] rounded-xl bg-rose-500/15 text-[11px] font-bold text-rose-600 dark:text-rose-400 flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODALS: PREVIEW, RENAME, DELETE CONFIRMATION                          */}
      {/* ===================================================================== */}
      {previewModal && (
        <div className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-3">
          <div className="w-full max-w-lg rounded-3xl bg-[#111827] border border-white/10 text-white p-4 space-y-3 max-h-[92dvh] flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-extrabold truncate">{previewModal.record.name}</p>
                <p className="text-[11px] text-slate-400 truncate tabular-nums">
                  {previewModal.record.fileName} · {formatStorageBytes(previewModal.record.sizeBytes)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewModal(null)}
                aria-label="Close preview"
                className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-auto rounded-2xl bg-black/50 p-2 flex items-center justify-center">
              {previewModal.record.format === 'pdf' ? (
                <iframe
                  title={previewModal.record.name}
                  src={previewModal.blobUrl}
                  className="w-full h-[58vh] rounded-xl bg-white"
                />
              ) : (
                <img
                  src={previewModal.blobUrl}
                  alt={previewModal.record.name}
                  className="max-h-[62vh] object-contain rounded-xl"
                />
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              {isAndroidNativeApp() ? (
                <button
                  type="button"
                  onClick={() =>
                    void openScannedDocumentNative(
                      previewModal.record.id,
                      previewModal.record.ownerScope
                    )
                  }
                  className="min-h-[44px] rounded-xl bg-white/10 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    void exportScannedDocument(
                      previewModal.record.id,
                      previewModal.record.ownerScope
                    )
                  }
                  className="min-h-[44px] rounded-xl bg-white/10 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handlePrintDocument(previewModal.record)}
                className="min-h-[44px] rounded-xl bg-white/10 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-sky-400" />
                <span>Print</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void shareScannedDocument(
                    previewModal.record.id,
                    previewModal.record.ownerScope
                  )
                }
                className="min-h-[44px] rounded-xl bg-[#2455C5] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {renameTarget && (
        <div className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-3xl bg-[#111827] border border-white/10 text-white p-5 space-y-3.5">
            <h4 className="text-sm font-extrabold">Rename Document</h4>
            <input
              type="text"
              value={renameTarget.value}
              onChange={(e) => setRenameTarget({ ...renameTarget, value: e.target.value })}
              className="w-full min-h-[44px] rounded-2xl bg-[#1F2937] border border-white/10 px-3.5 text-xs font-bold text-white outline-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="min-h-[44px] rounded-xl bg-white/10 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRenameSubmit()}
                className="min-h-[44px] rounded-xl bg-[#2455C5] text-white text-xs font-extrabold cursor-pointer"
              >
                Save Name
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirmId && (
        <div className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-3xl bg-[#111827] border border-white/10 text-white p-5 space-y-3.5 text-center">
            <Trash2 className="w-8 h-8 mx-auto text-rose-400" />
            <h4 className="text-sm font-extrabold">Delete Document?</h4>
            <p className="text-xs text-slate-300">
              This removes the scanned file from your device storage.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmId(null)}
                className="min-h-[44px] rounded-xl bg-white/10 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteConfirm()}
                className="min-h-[44px] rounded-xl bg-rose-600 text-white text-xs font-extrabold cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
