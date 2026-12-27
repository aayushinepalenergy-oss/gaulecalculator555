/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — RAM NAAM JAAP COUNTER TOOL
 *
 * Fixed Mantra: TARGET_MANTRA = "सीताराम" (non-editable in UI & engine).
 * - Inside Android APK: binds to native `AndroidJaapCounter` bridge & `JaapForegroundService`
 *   (offline on-device Hindi SpeechRecognizer, Room DB persistence, Android 14/15 Microphone
 *   Foreground Service supporting screen ON / LOCKED / OFF, notification Pause/Resume/Stop).
 * - Inside Web Browser: uses browser SpeechRecognition (`hi-IN`, final-only strict filtering)
 *   with transparent disclosure that true offline / screen-off background operation requires
 *   the Android APK with offline Hindi speech pack installed.
 */

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Mic,
  MicOff,
  Play,
  Pause,
  Square,
  RotateCcw,
  Lock,
  ShieldCheck,
  BatteryCharging,
  Calendar,
  Clock,
  Target,
  AlertTriangle,
  Settings,
  ChevronDown,
  ChevronUp,
  Info,
  Volume2,
  VolumeX,
  Music,
  X,
  Smartphone,
} from 'lucide-react';
import { Language } from '../../types';
import {
  TARGET_MANTRA,
  RADHE_TARGET_MANTRA,
  DEFAULT_DAILY_TARGET,
  MALA_AUTO_STOP_COUNT,
  JAAP_COMPLETION_GREETING,
  JAAP_BHAJAN_MEDIA_URL,
  JAAP_COMPLETION_IMAGE_URL,
  RADHE_COMPLETION_GREETING,
  RADHE_BHAJAN_MEDIA_URL,
  RADHE_COMPLETION_IMAGE_URL,
  JaapMantraMode,
  applySessionDeltaWithMalaCap,
  JaapSessionStatus,
  JaapSessionRecord,
  JaapRecognitionErrorCode,
  DuplicateGuardState,
  createInitialDuplicateGuard,
  StreamingSegmentState,
  createStreamingSegmentState,
  processStreamingSegmentWithDuplicateGuard,
  flushPendingInterimSegment,
  extractIncrementalAndroidChromeTranscript,
  computeRecognizerRestartDelayMs,
  AdaptiveTempoState,
  ChantingSpeedBand,
  createInitialTempoState,
  updateAdaptiveTempo,
  getAdaptiveRecognitionParameters,
  aggregateJaapHistory,
  computeJaapDashboardTotals,
  formatJaapDuration,
  getLocalDateKey,
} from '../../utils/ramNaamJaapEngine';
import {
  getActiveJaapOwnerUid,
  getNativeJaapScopeUid,
  getStoredJaapSessions,
  getStoredJaapSettings,
  saveJaapDailyTarget,
  saveJaapSessionRecord,
  saveActiveRecoverySnapshot,
  recoverInterruptedSessionIfAny,
  readNativeAndroidJaapState,
  resetTodayJaapProgress,
} from '../../utils/ramNaamJaapStorage';
import {
  isAndroidJaapBridgeAvailable,
  NativeAndroidJaapCapabilities,
  NativeAndroidJaapStateSnapshot,
  openNativeAppSettings,
} from '../../utils/androidBridge';
import {
  getPermissionSnapshot,
  openPermissionSystemSettings,
  requestSinglePermission,
} from '../../utils/permissionManager';
import { syncEngine } from '../../firebase/syncEngine';

interface RamNaamJaapCounterProps {
  mode?: JaapMantraMode;
  language: Language;
  showToast?: (msg: string) => void;
}

type HistoryTab = 'daily' | 'weekly' | 'monthly';

const TARGET_PRESETS = [108, 216, 504, 1008];

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: (() => void) | null;
  onstart?: (() => void) | null;
  onspeechstart?: (() => void) | null;
  onspeechend?: (() => void) | null;
}

function getBrowserSpeechRecognitionCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as any;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function formatClockTime(epochMs: number): string {
  try {
    return new Date(epochMs).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--';
  }
}

export const RamNaamJaapCounter: React.FC<RamNaamJaapCounterProps> = ({
  mode = 'sitaram',
  language,
  showToast,
}) => {
  const isRadheMode = mode === 'radhe_radhe';
  const activeMantra = isRadheMode ? RADHE_TARGET_MANTRA : TARGET_MANTRA;
  const activeCompletionGreeting = isRadheMode
    ? RADHE_COMPLETION_GREETING
    : JAAP_COMPLETION_GREETING;
  const activeBhajanMediaUrl = isRadheMode ? RADHE_BHAJAN_MEDIA_URL : JAAP_BHAJAN_MEDIA_URL;
  const activeCompletionImageUrl = isRadheMode
    ? RADHE_COMPLETION_IMAGE_URL
    : JAAP_COMPLETION_IMAGE_URL;
  const activeCompletionPhotoAlt = isRadheMode
    ? '॥ जय श्री राधे ॥ श्री राधा कृष्ण मंदिर दर्शन'
    : '॥ जय श्री राम ॥ श्री राम, माता सीता एवं हनुमान जी';

  const isHindiLike = language === 'hi' || language === 'ne' || language === 'bho' || language === 'mai';
  const ownerUid = useMemo(() => getActiveJaapOwnerUid(), []);
  const nativeScopeUid = useMemo(() => getNativeJaapScopeUid(ownerUid, mode), [ownerUid, mode]);
  const isNativeAndroid = useMemo(() => isAndroidJaapBridgeAvailable(), []);

  // Persisted history & target (100% isolated per mantra mode on user's phone)
  const [sessions, setSessions] = useState<JaapSessionRecord[]>(() =>
    getStoredJaapSessions(ownerUid, mode)
  );
  const [dailyTarget, setDailyTarget] = useState<number>(
    () => getStoredJaapSettings(ownerUid, mode).dailyTarget || DEFAULT_DAILY_TARGET
  );
  const [customTargetInput, setCustomTargetInput] = useState<string>(() =>
    String(getStoredJaapSettings(ownerUid, mode).dailyTarget || DEFAULT_DAILY_TARGET)
  );
  const [isEditingTarget, setIsEditingTarget] = useState(false);

  // Live session state
  const [sessionStatus, setSessionStatus] = useState<JaapSessionStatus>('idle');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeStartTime, setActiveStartTime] = useState<number | null>(null);
  const [currentSessionCount, setCurrentSessionCount] = useState<number>(0);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [nativeTotalsOverride, setNativeTotalsOverride] = useState<{
    total: number;
    today: number;
    monthly: number;
  } | null>(null);
  const [detectedSpeedBand, setDetectedSpeedBand] = useState<ChantingSpeedBand>('normal');

  // Recognition feedback & error state
  const [errorCode, setErrorCode] = useState<JaapRecognitionErrorCode | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastMatchPulse, setLastMatchPulse] = useState<number>(0);
  const [nativeCapabilities, setNativeCapabilities] = useState<NativeAndroidJaapCapabilities | null>(null);

  // 108 Mala auto-stop completion & Bhajan audio playback state
  const [malaCompletedAt, setMalaCompletedAt] = useState<number | null>(null);
  const [isBhajanPlaying, setIsBhajanPlaying] = useState<boolean>(false);
  const [isBhajanMuted, setIsBhajanMuted] = useState<boolean>(false);
  const [bhajanAutoplayBlocked, setBhajanAutoplayBlocked] = useState<boolean>(false);
  const [confirmingResetProgress, setConfirmingResetProgress] = useState<boolean>(false);

  // History & Disclosure UI state
  const [historyTab, setHistoryTab] = useState<HistoryTab>('daily');
  const [expandedBucketKey, setExpandedBucketKey] = useState<string | null>(null);
  const [showInfoDetails, setShowInfoDetails] = useState<boolean>(false);

  // Refs for low-latency web recognition lifecycle & audio-only bhajan player
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const bhajanMediaRef = useRef<HTMLAudioElement | null>(null);
  const lastNativeCompletedAtRef = useRef<number | null>(null);
  const statusRef = useRef<JaapSessionStatus>('idle');
  const segmentStatesRef = useRef<Map<string, StreamingSegmentState>>(new Map());
  const duplicateGuardRef = useRef<DuplicateGuardState>(createInitialDuplicateGuard());
  const tempoStateRef = useRef<AdaptiveTempoState>(createInitialTempoState());
  const speechStartAtRef = useRef<number | null>(null);
  const pendingFlushTimersRef = useRef<Map<string, number>>(new Map());
  const restartTimerRef = useRef<number | null>(null);
  const recognitionStartedAtRef = useRef<number>(0);
  const consecutiveQuickEndsRef = useRef<number>(0);
  const lastRecErrorRef = useRef<string | null>(null);
  const lastFinalTranscriptByIndexRef = useRef<Map<number, { transcript: string; atMs: number }>>(
    new Map()
  );
  const recognitionRunIdRef = useRef<number>(0);
  const sessionIdRef = useRef<string | null>(null);
  const startTimeRef = useRef<number | null>(null);
  const sessionCountRef = useRef<number>(0);
  const elapsedRef = useRef<number>(0);

  statusRef.current = sessionStatus;
  sessionIdRef.current = activeSessionId;
  startTimeRef.current = activeStartTime;
  sessionCountRef.current = currentSessionCount;
  elapsedRef.current = elapsedSeconds;

  const applyNativeSnapshot = useCallback(
    (snap: NativeAndroidJaapStateSnapshot) => {
      if (!snap || (snap.ownerUid && snap.ownerUid !== nativeScopeUid)) return;
      const nextStatus: JaapSessionStatus =
        snap.sessionStatus === 'listening' || snap.sessionStatus === 'paused'
          ? snap.sessionStatus
          : 'idle';
      setSessionStatus(nextStatus);
      setActiveSessionId(snap.activeSessionId || null);
      setActiveStartTime(snap.activeSessionStartTime || null);
      setCurrentSessionCount(Math.max(0, Number(snap.currentSessionCount || 0)));
      setElapsedSeconds(Math.max(0, Number(snap.activeSessionElapsedSec || 0)));
      if (snap.dailyTarget >= 1) {
        setDailyTarget(snap.dailyTarget);
      }
      setNativeTotalsOverride({
        total: Math.max(0, Number(snap.totalJaapCount || 0)),
        today: Math.max(0, Number(snap.todayJaapCount || 0)),
        monthly: Math.max(0, Number(snap.monthJaapCount ?? snap.todayJaapCount ?? 0)),
      });
      if (snap.detectedSpeedBand) {
        setDetectedSpeedBand(snap.detectedSpeedBand);
      }
      if (snap.lastErrorCode) {
        setErrorCode(snap.lastErrorCode as JaapRecognitionErrorCode);
        setErrorMessage(snap.lastErrorMessage || null);
      } else {
        setErrorCode(null);
        setErrorMessage(null);
      }
      if (snap.lastRecognizedAt) {
        setLastMatchPulse(snap.lastRecognizedAt);
      }
      if (snap.completed108At) {
        if (lastNativeCompletedAtRef.current !== snap.completed108At) {
          lastNativeCompletedAtRef.current = snap.completed108At;
          setMalaCompletedAt(snap.completed108At);
          setSessions(getStoredJaapSessions(ownerUid, mode));
        }
        setIsBhajanPlaying(Boolean(snap.isBhajanPlaying));
      } else if (nextStatus === 'listening') {
        setMalaCompletedAt(null);
        setIsBhajanPlaying(false);
      }
      // Refresh completed sessions whenever service returns to idle
      if (nextStatus === 'idle') {
        setSessions(getStoredJaapSessions(ownerUid, mode));
      }
    },
    [ownerUid, nativeScopeUid, mode]
  );

  // Recover any interrupted session safely after mount (never trigger syncEngine side effects during render)
  useEffect(() => {
    const recovered = recoverInterruptedSessionIfAny(mode);
    if (recovered) {
      setSessions(getStoredJaapSessions(ownerUid, mode));
    }
  }, [ownerUid, mode]);

  // Live refresh whenever cloud sync restores or updates this UID's Jaap records
  useEffect(() => {
    const unsubscribe = syncEngine.onDataUpdate((category) => {
      if (category === 'ramNaamJaap') {
        setSessions(getStoredJaapSessions(ownerUid, mode));
        const nextSettings = getStoredJaapSettings(ownerUid, mode);
        if (nextSettings.dailyTarget >= 1) {
          setDailyTarget(nextSettings.dailyTarget);
        }
      }
    });
    return unsubscribe;
  }, [ownerUid, mode]);

  // Sync with native Android Foreground Service & Room DB on mount
  useEffect(() => {
    if (!isNativeAndroid) return;

    try {
      const capRaw = window.AndroidJaapCounter?.getCapabilitiesJson?.(nativeScopeUid);
      if (capRaw) {
        setNativeCapabilities(JSON.parse(capRaw));
      }
    } catch {
      // Ignore parse errors
    }

    const initial = readNativeAndroidJaapState(ownerUid, mode);
    if (initial) {
      applyNativeSnapshot(initial);
    }

    window.onAndroidJaapStateChanged = (snap: NativeAndroidJaapStateSnapshot) => {
      applyNativeSnapshot(snap);
    };

    return () => {
      if (window.onAndroidJaapStateChanged) {
        delete window.onAndroidJaapStateChanged;
      }
    };
  }, [isNativeAndroid, ownerUid, nativeScopeUid, mode, applyNativeSnapshot]);

  // Web session duration ticker (native Android ticks inside JaapForegroundService)
  useEffect(() => {
    if (isNativeAndroid || sessionStatus !== 'listening') return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => {
        const next = prev + 1;
        if (sessionIdRef.current && startTimeRef.current) {
          saveActiveRecoverySnapshot(
            {
              sessionId: sessionIdRef.current,
              ownerUid,
              startTime: startTimeRef.current,
              recognizedCount: sessionCountRef.current,
              elapsedSeconds: next,
              date: getLocalDateKey(startTimeRef.current),
              updatedAt: Date.now(),
            },
            mode
          );
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isNativeAndroid, sessionStatus, ownerUid, mode]);

  const clearPendingFlushTimers = useCallback(() => {
    pendingFlushTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    pendingFlushTimersRef.current.clear();
  }, []);

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const stopWebRecognizer = useCallback(() => {
    clearRestartTimer();
    clearPendingFlushTimers();
    lastFinalTranscriptByIndexRef.current.clear();
    consecutiveQuickEndsRef.current = 0;
    lastRecErrorRef.current = null;
    if (recognitionRef.current) {
      const oldRec = recognitionRef.current;
      recognitionRef.current = null;
      try {
        oldRec.onend = null;
        oldRec.onresult = null;
        oldRec.onerror = null;
        oldRec.onstart = null;
        oldRec.onspeechstart = null;
        oldRec.onspeechend = null;
        oldRec.stop();
      } catch {
        // Ignore cleanup errors
      }
      speechStartAtRef.current = null;
    }
  }, [clearRestartTimer, clearPendingFlushTimers]);

  const stopBhajanPlayback = useCallback(() => {
    if (isNativeAndroid) {
      try {
        window.AndroidJaapCounter?.stopBhajan?.();
      } catch {
        // Ignore native bridge error
      }
    }
    const media = bhajanMediaRef.current;
    if (media) {
      try {
        media.pause();
        media.currentTime = 0;
      } catch {
        // Ignore media reset error
      }
    }
    setIsBhajanPlaying(false);
    setBhajanAutoplayBlocked(false);
  }, [isNativeAndroid]);

  const startWebBhajanPlayback = useCallback(() => {
    const media = bhajanMediaRef.current;
    if (!media) return;
    try {
      media.currentTime = 0;
      media.muted = isBhajanMuted;
      const playPromise = media.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            setIsBhajanPlaying(true);
            setBhajanAutoplayBlocked(false);
          })
          .catch(() => {
            setIsBhajanPlaying(false);
            setBhajanAutoplayBlocked(true);
          });
      }
    } catch {
      setIsBhajanPlaying(false);
      setBhajanAutoplayBlocked(true);
    }
  }, [isBhajanMuted]);

  const handleToggleBhajan = useCallback(() => {
    if (isNativeAndroid) {
      try {
        window.AndroidJaapCounter?.toggleBhajan?.();
      } catch {
        // Ignore bridge error
      }
      return;
    }
    const media = bhajanMediaRef.current;
    if (!media) return;
    if (media.paused) {
      media.muted = isBhajanMuted;
      media
        .play()
        .then(() => {
          setIsBhajanPlaying(true);
          setBhajanAutoplayBlocked(false);
        })
        .catch(() => {
          setBhajanAutoplayBlocked(true);
        });
    } else {
      media.pause();
      setIsBhajanPlaying(false);
    }
  }, [isNativeAndroid, isBhajanMuted]);

  const handleToggleBhajanMute = useCallback(() => {
    setIsBhajanMuted((prev) => {
      const next = !prev;
      if (bhajanMediaRef.current) {
        bhajanMediaRef.current.muted = next;
      }
      return next;
    });
  }, []);

  const handleAutoComplete108Web = useCallback(
    (finalCount: number) => {
      stopWebRecognizer();
      const sid = sessionIdRef.current;
      const start = startTimeRef.current;
      const elapsed = elapsedRef.current;
      const now = Date.now();

      statusRef.current = 'idle';
      setSessionStatus('idle');
      setActiveSessionId(null);
      setActiveStartTime(null);
      setCurrentSessionCount(0);
      sessionCountRef.current = 0;
      setElapsedSeconds(0);
      elapsedRef.current = 0;
      segmentStatesRef.current.clear();
      duplicateGuardRef.current = createInitialDuplicateGuard();
      clearPendingFlushTimers();
      saveActiveRecoverySnapshot(null, mode);

      if (sid && start) {
        const record: JaapSessionRecord = {
          id: sid,
          ownerUid,
          mantra: activeMantra,
          date: getLocalDateKey(start),
          startTime: start,
          endTime: now,
          recognizedCount: finalCount,
          durationSeconds: Math.max(elapsed, Math.round((now - start) / 1000)),
          updatedAt: now,
        };
        const updated = saveJaapSessionRecord(record, mode);
        setSessions(updated);
      }

      setMalaCompletedAt(now);
      setLastMatchPulse(now);
      setErrorCode(null);
      setErrorMessage(null);
      startWebBhajanPlayback();
      showToast?.(
        isHindiLike
          ? `॥ ${activeCompletionGreeting} ॥ ${MALA_AUTO_STOP_COUNT} जाप पूर्ण हुए!`
          : `॥ ${activeCompletionGreeting} ॥ ${MALA_AUTO_STOP_COUNT} Jaap completed!`
      );
    },
    [
      stopWebRecognizer,
      clearPendingFlushTimers,
      ownerUid,
      mode,
      activeMantra,
      activeCompletionGreeting,
      startWebBhajanPlayback,
      showToast,
      isHindiLike,
    ]
  );

  const creditSessionDelta = useCallback(
    (delta: number) => {
      if (delta <= 0 || statusRef.current !== 'listening') return;
      const capped = applySessionDeltaWithMalaCap(
        sessionCountRef.current,
        delta,
        MALA_AUTO_STOP_COUNT
      );
      if (capped.appliedDelta <= 0 && !capped.reachedMalaLimit) return;

      sessionCountRef.current = capped.nextCount;
      const nowTick = Date.now();
      tempoStateRef.current = updateAdaptiveTempo(
        tempoStateRef.current,
        capped.appliedDelta,
        nowTick
      );
      setDetectedSpeedBand(tempoStateRef.current.speedBand);
      setCurrentSessionCount(capped.nextCount);
      setLastMatchPulse(nowTick);
      setErrorCode(null);
      setErrorMessage(null);

      if (capped.reachedMalaLimit) {
        handleAutoComplete108Web(capped.nextCount);
        return;
      }

      // Persist local phone recovery snapshot asynchronously so rapid ticks never block UI frame
      const sid = sessionIdRef.current;
      const start = startTimeRef.current;
      const elapsed = elapsedRef.current;
      const nextCount = capped.nextCount;
      if (sid && start) {
        queueMicrotask(() => {
          saveActiveRecoverySnapshot(
            {
              sessionId: sid,
              ownerUid,
              startTime: start,
              recognizedCount: nextCount,
              elapsedSeconds: elapsed,
              date: getLocalDateKey(start),
              updatedAt: Date.now(),
            },
            mode
          );
        });
      }
    },
    [ownerUid, mode, handleAutoComplete108Web]
  );

  // Stop web recognizer & bhajan cleanly on unmount
  useEffect(() => {
    return () => {
      clearRestartTimer();
      clearPendingFlushTimers();
      if (recognitionRef.current) {
        const oldRec = recognitionRef.current;
        recognitionRef.current = null;
        try {
          oldRec.onend = null;
          oldRec.onresult = null;
          oldRec.onerror = null;
          oldRec.onstart = null;
          oldRec.onspeechstart = null;
          oldRec.onspeechend = null;
          oldRec.stop();
        } catch {
          // Ignore stop errors on cleanup
        }
      }
      if (bhajanMediaRef.current) {
        try {
          bhajanMediaRef.current.pause();
        } catch {
          // Ignore pause errors on cleanup
        }
      }
    };
  }, [clearRestartTimer, clearPendingFlushTimers]);

  const startWebRecognizer = useCallback(() => {
    const Ctor = getBrowserSpeechRecognitionCtor();
    if (!Ctor) {
      setErrorCode('OFFLINE_HINDI_UNAVAILABLE');
      setErrorMessage(
        isHindiLike
          ? 'इस ब्राउज़र में हिंदी वॉइस पहचान उपलब्ध नहीं है। ऑफ़लाइन और लॉक-स्क्रीन जाप के लिए GAULE Calculator Android APK का उपयोग करें।'
          : 'Hindi speech recognition is unavailable in this browser. Install and use the GAULE Calculator Android APK with the offline Hindi (hi-IN) pack.'
      );
      setSessionStatus('idle');
      return;
    }

    stopWebRecognizer();

    try {
      recognitionRunIdRef.current += 1;
      segmentStatesRef.current.clear();
      lastFinalTranscriptByIndexRef.current.clear();
      speechStartAtRef.current = null;
      consecutiveQuickEndsRef.current = 0;
      lastRecErrorRef.current = null;

      const isAndroidMobileBrowser =
        !isNativeAndroid && typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);

      const rec = new Ctor();
      rec.lang = 'hi-IN';
      // Always keep continuous=true so the microphone stays smoothly ON without repeatedly
      // toggling ON/OFF after every utterance. On Android Chrome, cumulative prefix duplicates
      // across result indices are stripped cleanly via extractIncrementalAndroidChromeTranscript.
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = isRadheMode ? 1 : 5;

      rec.onstart = () => {
        if (recognitionRef.current !== rec) return;
        recognitionStartedAtRef.current = Date.now();
        lastRecErrorRef.current = null;
      };

      rec.onspeechstart = () => {
        if (recognitionRef.current !== rec) return;
        speechStartAtRef.current = Date.now();
      };
      rec.onspeechend = () => {
        // Keep speechStartAtRef until final result arrives; cleared in onend / finalized segment
      };

      rec.onresult = (event: any) => {
        if (recognitionRef.current !== rec || statusRef.current !== 'listening') return;
        const results = event?.results;
        if (!results) return;

        const nowMs = Date.now();
        const currentRunId = recognitionRunIdRef.current;
        for (let i = event.resultIndex || 0; i < results.length; i++) {
          const item = results[i];
          if (!item) continue;

          const segKey = `${currentRunId}_${i}`;
          const prevSeg =
            segmentStatesRef.current.get(segKey) || createStreamingSegmentState(segKey);

          const primary = item[0];
          const rawPrimaryTranscript = String(primary?.transcript || '');

          const adaptiveParams = getAdaptiveRecognitionParameters(tempoStateRef.current, mode);
          const dynamicStabilityMs = adaptiveParams.stabilityWindowMs;

          let effectivePrimaryTranscript = rawPrimaryTranscript;
          if (isRadheMode && isAndroidMobileBrowser && i > 0) {
            const prevCached = lastFinalTranscriptByIndexRef.current.get(i - 1);
            const prevResultItem = results[i - 1];
            const prevFinalText =
              prevCached?.transcript ??
              (prevResultItem?.isFinal ? String(prevResultItem[0]?.transcript || '') : null);
            effectivePrimaryTranscript = extractIncrementalAndroidChromeTranscript({
              currentTranscript: rawPrimaryTranscript,
              previousFinalTranscript: prevFinalText,
              previousFinalAtMs: prevCached?.atMs ?? null,
              nowMs,
              duplicateEchoWindowMs: adaptiveParams.duplicateEchoWindowMs,
            });
          }

          if (item.isFinal && rawPrimaryTranscript) {
            lastFinalTranscriptByIndexRef.current.set(i, {
              transcript: rawPrimaryTranscript,
              atMs: nowMs,
            });
          }

          const alternatives = [];
          const maxAlt = isRadheMode ? 1 : Math.min(item.length, 5);
          for (let j = 0; j < maxAlt; j++) {
            const alt = item[j];
            if (alt?.transcript) {
              const rawConf =
                typeof alt.confidence === 'number' && alt.confidence > 0 ? alt.confidence : null;
              const altText =
                j === 0 ? effectivePrimaryTranscript : String(alt.transcript || '');
              if (altText) {
                alternatives.push({ transcript: altText, confidence: rawConf });
              }
            }
          }

          const primaryConf =
            typeof primary?.confidence === 'number' && primary.confidence > 0
              ? primary.confidence
              : null;

          const { delta, nextState, nextGuard } = processStreamingSegmentWithDuplicateGuard(
            prevSeg,
            duplicateGuardRef.current,
            {
              transcript: effectivePrimaryTranscript,
              isFinal: Boolean(item.isFinal),
              confidence: primaryConf,
              alternatives,
              nowMs,
              speechStartAtMs: speechStartAtRef.current,
            },
            {
              mode,
              stabilityWindowMs: dynamicStabilityMs,
              duplicateWindowMs: adaptiveParams.duplicateEchoWindowMs,
              tempoState: tempoStateRef.current,
            }
          );

          segmentStatesRef.current.set(segKey, nextState);
          duplicateGuardRef.current = nextGuard;

          if (item.isFinal) {
            speechStartAtRef.current = null;
          }

          // Cancel any stale pending flush timer for this segment
          const existingTimer = pendingFlushTimersRef.current.get(segKey);
          if (existingTimer !== undefined) {
            window.clearTimeout(existingTimer);
            pendingFlushTimersRef.current.delete(segKey);
          }

          if (delta > 0) {
            creditSessionDelta(delta);
          }

          // Schedule adaptive stability commit (auto-scales smoothly across slow / normal / fast speeds)
          if (
            !nextState.finalized &&
            nextState.pendingSinceMs !== null &&
            nextState.pendingCount > nextState.creditedCount
          ) {
            const remainingWaitMs = Math.max(
              10,
              dynamicStabilityMs - Math.max(0, nowMs - nextState.pendingSinceMs) + 10
            );
            const timerId = window.setTimeout(() => {
              pendingFlushTimersRef.current.delete(segKey);
              if (recognitionRef.current !== rec || statusRef.current !== 'listening') return;
              const latestSeg = segmentStatesRef.current.get(segKey);
              if (!latestSeg) return;
              const flushed = flushPendingInterimSegment(latestSeg, Date.now(), dynamicStabilityMs);
              segmentStatesRef.current.set(segKey, flushed.nextState);
              if (flushed.delta > 0) {
                // Anchor duplicate guard to when the chant was observed (not timer wake-up time)
                // so a genuine next chant spoken immediately afterwards is never falsely blocked.
                duplicateGuardRef.current = {
                  lastAcceptedTimestampMs: latestSeg.pendingSinceMs ?? Date.now(),
                  lastAcceptedUtteranceId: segKey,
                  lastAcceptedNormalized: duplicateGuardRef.current.lastAcceptedNormalized,
                };
                creditSessionDelta(flushed.delta);
              }
            }, remainingWaitMs);
            pendingFlushTimersRef.current.set(segKey, timerId);
          }
        }
      };

      rec.onerror = (event: any) => {
        if (recognitionRef.current !== rec) return;
        const err = String(event?.error || '');
        lastRecErrorRef.current = err;
        if (err === 'not-allowed' || err === 'service-not-allowed') {
          setErrorCode('MICROPHONE_PERMISSION_DENIED');
          setErrorMessage(
            isHindiLike
              ? 'माइक्रोफोन की अनुमति अस्वीकृत है। जाप शुरू करने के लिए कृपया माइक्रोफोन अनुमति दें।'
              : `Microphone permission was denied. Allow microphone access to count "${activeMantra}".`
          );
          setSessionStatus('paused');
          stopWebRecognizer();
        } else if (err === 'language-not-supported' || err === 'network') {
          setErrorCode('OFFLINE_HINDI_UNAVAILABLE');
          setErrorMessage(
            isHindiLike
              ? 'ऑफ़लाइन हिंदी (hi-IN) वॉइस पहचान उपलब्ध नहीं है। Android APK में ऑफ़लाइन हिंदी भाषा पैक इंस्टॉल करें।'
              : 'Offline Hindi (hi-IN) recognition is unavailable here. Use Android APK with the offline Hindi speech pack installed.'
          );
          setSessionStatus('paused');
          stopWebRecognizer();
        } else if (err === 'audio-capture') {
          setErrorCode('AUDIO_CAPTURE_ERROR');
          setErrorMessage(
            isHindiLike
              ? 'माइक्रोफोन उपलब्ध नहीं है या किसी अन्य ऐप द्वारा उपयोग में है।'
              : 'Microphone is unavailable or busy in another application.'
          );
          setSessionStatus('paused');
          stopWebRecognizer();
        }
      };

      rec.onend = () => {
        if (recognitionRef.current !== rec) return;

        // Flush any clean pending mantra immediately on browser onend (identical to Sitaram)
        // so the last spoken chant before a speech-cycle rollover is never dropped.
        const endFlushWindow = 0;
        segmentStatesRef.current.forEach((seg, key) => {
          const flushed = flushPendingInterimSegment(seg, Date.now(), endFlushWindow);
          if (flushed.delta > 0) {
            segmentStatesRef.current.set(key, flushed.nextState);
            duplicateGuardRef.current = {
              lastAcceptedTimestampMs: seg.pendingSinceMs ?? Date.now(),
              lastAcceptedUtteranceId: key,
              lastAcceptedNormalized: duplicateGuardRef.current.lastAcceptedNormalized,
            };
            creditSessionDelta(flushed.delta);
          }
        });
        clearPendingFlushTimers();
        segmentStatesRef.current.clear();
        lastFinalTranscriptByIndexRef.current.clear();
        speechStartAtRef.current = null;

        if (statusRef.current === 'listening') {
          const runDurationMs =
            recognitionStartedAtRef.current > 0
              ? Math.max(0, Date.now() - recognitionStartedAtRef.current)
              : 0;
          const { delayMs, nextQuickEnds } = computeRecognizerRestartDelayMs({
            mode,
            runDurationMs,
            consecutiveQuickEnds: consecutiveQuickEndsRef.current,
            lastError: lastRecErrorRef.current,
          });
          consecutiveQuickEndsRef.current = nextQuickEnds;

          clearRestartTimer();
          restartTimerRef.current = window.setTimeout(() => {
            restartTimerRef.current = null;
            if (statusRef.current === 'listening' && recognitionRef.current === rec) {
              try {
                recognitionRunIdRef.current += 1;
                recognitionStartedAtRef.current = Date.now();
                lastRecErrorRef.current = null;
                rec.start();
              } catch {
                // Ignore rapid restart race
              }
            }
          }, delayMs);
        }
      };

      recognitionRef.current = rec;
      recognitionStartedAtRef.current = Date.now();
      rec.start();
    } catch {
      setErrorCode('SPEECH_SERVICE_UNAVAILABLE');
      setErrorMessage(
        isHindiLike
          ? 'हिंदी वॉइस पहचान शुरू नहीं हो सकी।'
          : 'Unable to start Hindi speech recognition.'
      );
      setSessionStatus('idle');
    }
  }, [
    isHindiLike,
    isNativeAndroid,
    isRadheMode,
    activeMantra,
    mode,
    stopWebRecognizer,
    clearRestartTimer,
    clearPendingFlushTimers,
    creditSessionDelta,
  ]);

  // Manual Start — requests microphone permission ONLY here & unlocks bhajan audio inside user gesture
  const handleStart = async () => {
    setErrorCode(null);
    setErrorMessage(null);
    setMalaCompletedAt(null);
    stopBhajanPlayback();

    if (isNativeAndroid) {
      try {
        if (window.AndroidJaapCounter?.startSessionWithMode) {
          window.AndroidJaapCounter.startSessionWithMode(nativeScopeUid, dailyTarget, mode);
        } else {
          window.AndroidJaapCounter?.startSession?.(nativeScopeUid, dailyTarget);
        }
      } catch {
        setErrorCode('UNKNOWN_ERROR');
        setErrorMessage(
          isHindiLike ? 'जाप सेवा शुरू करने में त्रुटि हुई।' : 'Failed to start Android Jaap service.'
        );
      }
      return;
    }

    // Unlock HTML5 media element during user gesture so bhajan plays with sound automatically at 108
    const media = bhajanMediaRef.current;
    if (media) {
      try {
        media.muted = true;
        const p = media.play();
        if (p && typeof p.then === 'function') {
          p.then(() => {
            media.pause();
            media.currentTime = 0;
            media.muted = isBhajanMuted;
          }).catch(() => {
            media.muted = isBhajanMuted;
          });
        }
      } catch {
        // Ignore autoplay prime failure
      }
    }

    // Request microphone permission FIRST inside the user gesture (when not already granted)
    // so browsers without SpeechRecognition also prompt for mic permission at Start Jaap.
    let micAlreadyGranted = false;
    try {
      if (navigator.permissions?.query) {
        const perm = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        if (perm.state === 'granted') {
          micAlreadyGranted = true;
        } else if (perm.state === 'denied') {
          setErrorCode('MICROPHONE_PERMISSION_DENIED');
          setErrorMessage(
            isHindiLike
              ? 'माइक्रोफोन की अनुमति अस्वीकृत है। जाप काउंटर चलाने के लिए कृपया माइक्रोफोन अनुमति दें।'
              : 'Microphone permission denied. Please grant microphone permission to start counting.'
          );
          return;
        }
      }
    } catch {
      // Permissions API unsupported for microphone on this browser — fall back to getUserMedia probe
    }

    if (!micAlreadyGranted && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        // Immediately stop raw media stream tracks — never record or store raw audio
        stream.getTracks().forEach((track) => track.stop());
        micAlreadyGranted = true;
      } catch {
        setErrorCode('MICROPHONE_PERMISSION_DENIED');
        setErrorMessage(
          isHindiLike
            ? 'माइक्रोफोन की अनुमति अस्वीकृत है। जाप काउंटर चलाने के लिए कृपया माइक्रोफोन अनुमति दें।'
            : 'Microphone permission denied. Please grant microphone permission to start counting.'
        );
        return;
      }
    }

    // Web path: verify SpeechRecognition support after microphone permission check
    if (!getBrowserSpeechRecognitionCtor()) {
      setErrorCode('OFFLINE_HINDI_UNAVAILABLE');
      setErrorMessage(
        isHindiLike
          ? 'इस ब्राउज़र में ऑफ़लाइन हिंदी वॉइस पहचान उपलब्ध नहीं है। पूर्ण ऑफ़लाइन और लॉक-स्क्रीन जाप के लिए Android APK उपयोग करें।'
          : 'Offline Hindi speech recognition is unavailable in this browser. Use the Android APK with offline Hindi (hi-IN) installed.'
      );
      return;
    }

    const now = Date.now();
    const sid = `jaap_${now}_${Math.random().toString(36).slice(2, 7)}`;
    segmentStatesRef.current.clear();
    duplicateGuardRef.current = createInitialDuplicateGuard();
    tempoStateRef.current = createInitialTempoState();
    setDetectedSpeedBand('normal');
    clearPendingFlushTimers();
    setActiveSessionId(sid);
    setActiveStartTime(now);
    setCurrentSessionCount(0);
    sessionCountRef.current = 0;
    setElapsedSeconds(0);
    elapsedRef.current = 0;
    setSessionStatus('listening');
    statusRef.current = 'listening';
    saveActiveRecoverySnapshot(
      {
        sessionId: sid,
        ownerUid,
        startTime: now,
        recognizedCount: 0,
        elapsedSeconds: 0,
        date: getLocalDateKey(now),
        updatedAt: now,
      },
      mode
    );
    startWebRecognizer();
  };

  const handleRequestMicrophonePermission = async () => {
    if (isNativeAndroid) {
      const micItem = getPermissionSnapshot().items.find((item) => item.id === 'microphone');
      if (micItem?.requiresSettings) {
        const opened = openPermissionSystemSettings('microphone') || openNativeAppSettings();
        if (opened) {
          showToast?.(
            isHindiLike
              ? 'App Settings में जाकर Microphone अनुमति चालू करें, फिर वापस आकर Start दबाएं।'
              : 'Enable Microphone permission in App Settings, then return and tap Start.'
          );
        }
        return;
      }
      const nextSnap = await requestSinglePermission('microphone');
      const updated = nextSnap.items.find((item) => item.id === 'microphone');
      if (updated?.status === 'Permission Granted') {
        setErrorCode(null);
        setErrorMessage(null);
        void handleStart();
      } else if (updated?.requiresSettings) {
        openPermissionSystemSettings('microphone') || openNativeAppSettings();
      } else {
        showToast?.(
          isHindiLike
            ? 'कृपया माइक्रोफोन अनुमति Allow करें।'
            : 'Please allow Microphone permission to start counting.'
        );
      }
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      showToast?.(
        isHindiLike
          ? 'इस ब्राउज़र में माइक्रोफोन एक्सेस उपलब्ध नहीं है।'
          : 'Microphone access is unavailable in this browser.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setErrorCode(null);
      setErrorMessage(null);
      if (getBrowserSpeechRecognitionCtor()) {
        void handleStart();
      } else {
        showToast?.(
          isHindiLike
            ? 'माइक्रोफोन अनुमति मिल गई है।'
            : 'Microphone permission granted.'
        );
      }
    } catch {
      setErrorCode('MICROPHONE_PERMISSION_DENIED');
      setErrorMessage(
        isHindiLike
          ? 'ब्राउज़र सेटिंग्स में माइक्रोफोन अनुमति बंद है। कृपया साइट सेटिंग्स से माइक्रोफोन चालू करें।'
          : 'Microphone permission is blocked in browser settings. Please allow Microphone in site settings.'
      );
      showToast?.(
        isHindiLike
          ? 'ब्राउज़र साइट सेटिंग्स में Microphone Allow करें।'
          : 'Allow Microphone in your browser site settings.'
      );
    }
  };

  const handlePause = () => {
    if (isNativeAndroid) {
      window.AndroidJaapCounter?.pauseSession?.(nativeScopeUid);
      return;
    }
    setSessionStatus('paused');
    statusRef.current = 'paused';
    stopWebRecognizer();
  };

  const handleResume = () => {
    setErrorCode(null);
    setErrorMessage(null);
    if (isNativeAndroid) {
      window.AndroidJaapCounter?.resumeSession?.(nativeScopeUid);
      return;
    }
    setSessionStatus('listening');
    statusRef.current = 'listening';
    startWebRecognizer();
  };

  const handleStop = () => {
    if (isNativeAndroid) {
      window.AndroidJaapCounter?.stopSession?.(nativeScopeUid);
      showToast?.(isHindiLike ? 'जाप सत्र सहेजा गया' : 'Jaap session saved');
      return;
    }

    stopWebRecognizer();
    const sid = activeSessionId;
    const start = activeStartTime;
    const count = currentSessionCount;
    const duration = elapsedSeconds;

    setSessionStatus('idle');
    statusRef.current = 'idle';
    setActiveSessionId(null);
    setActiveStartTime(null);
    setCurrentSessionCount(0);
    setElapsedSeconds(0);
    segmentStatesRef.current.clear();
    duplicateGuardRef.current = createInitialDuplicateGuard();
    clearPendingFlushTimers();
    saveActiveRecoverySnapshot(null, mode);

    if (sid && start) {
      const now = Date.now();
      const record: JaapSessionRecord = {
        id: sid,
        ownerUid,
        mantra: activeMantra,
        date: getLocalDateKey(start),
        startTime: start,
        endTime: now,
        recognizedCount: count,
        durationSeconds: Math.max(duration, Math.round((now - start) / 1000)),
        updatedAt: now,
      };
      const updated = saveJaapSessionRecord(record, mode);
      setSessions(updated);
      showToast?.(
        isHindiLike
          ? `सत्र सहेजा गया (${count} जाप)`
          : `Session saved (${count} Jaap)`
      );
    }
  };

  const handleApplyDailyTarget = (newTarget: number) => {
    const safe = Math.max(1, Math.min(1000008, Math.floor(newTarget || DEFAULT_DAILY_TARGET)));
    saveJaapDailyTarget(safe, mode);
    setDailyTarget(safe);
    setCustomTargetInput(String(safe));
    setIsEditingTarget(false);
    showToast?.(
      isHindiLike ? `दैनिक लक्ष्य ${safe} सेट किया गया` : `Daily target set to ${safe}`
    );
  };

  const handleConfirmResetTodayProgress = () => {
    stopWebRecognizer();
    stopBhajanPlayback();
    setMalaCompletedAt(null);
    setSessionStatus('idle');
    statusRef.current = 'idle';
    setActiveSessionId(null);
    setActiveStartTime(null);
    setCurrentSessionCount(0);
    sessionCountRef.current = 0;
    setElapsedSeconds(0);
    elapsedRef.current = 0;
    segmentStatesRef.current.clear();
    duplicateGuardRef.current = createInitialDuplicateGuard();
    clearPendingFlushTimers();
    saveActiveRecoverySnapshot(null, mode);

    const remaining = resetTodayJaapProgress(ownerUid, mode);
    setSessions(remaining);
    if (isNativeAndroid) {
      const todayMonth = getLocalDateKey().slice(0, 7);
      const remainingTotal = remaining.reduce((acc, s) => acc + Math.max(0, s.recognizedCount), 0);
      const remainingMonth = remaining
        .filter((s) => (s.date || getLocalDateKey(s.startTime)).slice(0, 7) === todayMonth)
        .reduce((acc, s) => acc + Math.max(0, s.recognizedCount), 0);
      setNativeTotalsOverride({ total: remainingTotal, today: 0, monthly: remainingMonth });
    }
    setConfirmingResetProgress(false);
    showToast?.(
      isHindiLike ? 'आज की जाप प्रगति रीसेट हो गई' : "Today's Jaap progress reset"
    );
  };

  // Totals & History Aggregations
  const computedTotals = useMemo(
    () =>
      computeJaapDashboardTotals({
        sessions,
        ownerUid,
        currentSessionCount: isNativeAndroid ? 0 : currentSessionCount,
        dailyTarget,
      }),
    [sessions, ownerUid, currentSessionCount, dailyTarget, isNativeAndroid]
  );

  const totalJaapCount =
    isNativeAndroid && nativeTotalsOverride
      ? Math.max(nativeTotalsOverride.total, computedTotals.totalJaapCount)
      : computedTotals.totalJaapCount;

  const todayJaapCount =
    isNativeAndroid && nativeTotalsOverride
      ? Math.max(nativeTotalsOverride.today, computedTotals.todayJaapCount)
      : computedTotals.todayJaapCount;

  const monthlyJaapCount =
    isNativeAndroid && nativeTotalsOverride
      ? Math.max(nativeTotalsOverride.monthly, computedTotals.monthlyJaapCount)
      : computedTotals.monthlyJaapCount;

  const progressPercent = Math.min(100, Math.round((todayJaapCount / Math.max(1, dailyTarget)) * 100));
  const completedMalasToday = Math.floor(todayJaapCount / 108);

  const historySummary = useMemo(
    () => aggregateJaapHistory(sessions, ownerUid),
    [sessions, ownerUid]
  );

  const activeBuckets = historySummary[historyTab];

  // SVG Radial Ring geometry
  const ringSize = 188;
  const strokeWidth = 10;
  const radius = (ringSize - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const ringOffset = circumference - (progressPercent / 100) * circumference;

  const isRecentlyMatched = lastMatchPulse > 0 && Date.now() - lastMatchPulse < 1500;

  return (
    <div className="space-y-4 pb-6 max-w-2xl mx-auto" data-no-translate="true" data-jaap-mode={mode}>
      {/* 108 Mala Completion Celebration + Automatic Audio-only Bhajan Player & Devotional Photo */}
      <section
        aria-live="polite"
        data-testid="jaap-mala-complete-banner"
        className={
          malaCompletedAt
            ? isRadheMode
              ? 'rounded-2xl border-2 border-[#BE185D] dark:border-[#EC4899] bg-gradient-to-b from-[#FFF5F9] to-[#FCE7F3] dark:from-[#26101C] dark:to-[#1A0D14] p-5 shadow-md space-y-4'
              : 'rounded-2xl border-2 border-[#D97706] dark:border-[#F59E0B] bg-gradient-to-b from-[#FFF7ED] to-[#FFEDD5] dark:from-[#26180B] dark:to-[#1C130A] p-5 shadow-md space-y-4'
            : 'hidden'
        }
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex-1 text-center pl-7">
            <div
              className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] ${
                isRadheMode
                  ? 'text-[#BE185D] dark:text-[#F9A8D4]'
                  : 'text-[#B45309] dark:text-[#FCD34D]'
              }`}
            >
              <Music className="w-3.5 h-3.5" />
              <span>
                {isHindiLike
                  ? `${MALA_AUTO_STOP_COUNT} जाप पूर्ण • 1 माला सिद्ध`
                  : `${MALA_AUTO_STOP_COUNT} Jaap Complete • 1 Mala`}
              </span>
            </div>
            <h2
              data-testid="jaap-completion-greeting"
              className={`mt-1.5 text-3xl sm:text-4xl font-black tracking-wide ${
                isRadheMode
                  ? 'text-[#9D174D] dark:text-[#FBCFE8]'
                  : 'text-[#9A3412] dark:text-[#FDE047]'
              }`}
            >
              ॥ {activeCompletionGreeting} ॥
            </h2>
            <p
              className={`mt-1 text-xs font-semibold ${
                isRadheMode
                  ? 'text-[#831843] dark:text-[#F9A8D4]'
                  : 'text-[#7C2D12] dark:text-[#FDBA74]'
              }`}
            >
              {isRadheMode
                ? isHindiLike
                  ? `जय श्री राधे कृष्ण — ${MALA_AUTO_STOP_COUNT} बार जाप पूर्ण होने पर काउंटर स्वतः बंद हो गया है।`
                  : `Jay Shri Radhe — Counter automatically stopped at ${MALA_AUTO_STOP_COUNT} Jaap and saved on your phone.`
                : isHindiLike
                  ? `Jay Shri Ram — ${MALA_AUTO_STOP_COUNT} बार जाप पूर्ण होने पर काउंटर स्वतः बंद हो गया है।`
                  : `Jay Shri Ram — Counter automatically stopped at ${MALA_AUTO_STOP_COUNT} Jaap and saved on your phone.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopBhajanPlayback();
              setMalaCompletedAt(null);
            }}
            aria-label={isHindiLike ? 'बंद करें' : 'Close completion banner'}
            className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              isRadheMode
                ? 'text-[#9D174D] dark:text-[#F9A8D4] hover:bg-[#FBCFE8]/60 dark:hover:bg-[#3D162C]'
                : 'text-[#9A3412] dark:text-[#FCD34D] hover:bg-[#FED7AA]/60 dark:hover:bg-[#3B2610]'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Devotional Photo displayed in place of video when 108 Jaap completes */}
        {malaCompletedAt && (
          <div
            className={`mx-auto max-w-[220px] rounded-xl overflow-hidden border-2 shadow-sm ${
              isRadheMode
                ? 'border-[#EC4899]/50 bg-[#FFF5F9] dark:bg-[#1A0D14]'
                : 'border-[#F59E0B]/50 bg-[#FFF7ED] dark:bg-[#1C130A]'
            }`}
          >
            <img
              src={activeCompletionImageUrl}
              alt={activeCompletionPhotoAlt}
              data-testid="jaap-completion-photo"
              className="w-full h-auto block"
            />
          </div>
        )}

        {/* Audio-only Bundled Bhajan Player (stays mounted so Start gesture unlocks autoplay without rendering video) */}
        <audio
          ref={bhajanMediaRef}
          src={activeBhajanMediaUrl}
          preload="auto"
          onPlay={() => {
            setIsBhajanPlaying(true);
            setBhajanAutoplayBlocked(false);
          }}
          onPause={() => setIsBhajanPlaying(false)}
          onEnded={() => setIsBhajanPlaying(false)}
          data-testid="jaap-bhajan-audio"
          className="hidden"
        />

        {/* Bhajan Playback & Next Mala Controls */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={handleToggleBhajan}
            data-testid="jaap-bhajan-toggle"
            className={`h-10 px-4 rounded-xl text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer ${
              isRadheMode
                ? 'bg-[#BE185D] hover:bg-[#9D174D]'
                : 'bg-[#C2410C] hover:bg-[#9A3412]'
            }`}
          >
            {isBhajanPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                <span>{isHindiLike ? 'भजन रोकें (Pause)' : 'Pause Bhajan'}</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>
                  {bhajanAutoplayBlocked
                    ? isHindiLike
                      ? 'भजन चलाएं (Play Bhajan)'
                      : 'Tap to Play Bhajan'
                    : isHindiLike
                      ? 'भजन चलाएं'
                      : 'Play Bhajan'}
                </span>
              </>
            )}
          </button>

          {!isNativeAndroid && (
            <button
              type="button"
              onClick={handleToggleBhajanMute}
              aria-label={isBhajanMuted ? 'Unmute bhajan' : 'Mute bhajan'}
              className={`h-10 px-3 rounded-xl border bg-white/80 text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                isRadheMode
                  ? 'border-[#EC4899]/50 dark:bg-[#2A1020] text-[#9D174D] dark:text-[#F9A8D4]'
                  : 'border-[#D97706]/50 dark:bg-[#2A1C0E] text-[#9A3412] dark:text-[#FCD34D]'
              }`}
            >
              {isBhajanMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              <span>{isBhajanMuted ? (isHindiLike ? 'आवाज़ चालू' : 'Unmute') : isHindiLike ? 'म्यूट' : 'Mute'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              stopBhajanPlayback();
              setMalaCompletedAt(null);
            }}
            data-testid="jaap-bhajan-stop"
            className="h-10 px-3 rounded-xl border border-[#991B1B]/30 bg-white/80 dark:bg-[#2A1515] text-[#991B1B] dark:text-[#FCA5A5] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>{isHindiLike ? 'भजन बंद करें' : 'Stop Bhajan'}</span>
          </button>

          <button
            type="button"
            onClick={handleStart}
            className="h-10 px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Mic className="w-3.5 h-3.5" />
            <span>{isHindiLike ? 'नई माला शुरू करें' : 'Start Next Mala'}</span>
          </button>
        </div>
      </section>

      {/* Sacred Fixed-Mantra Sanctuary Header */}
      <section
        className={`rounded-2xl border p-5 shadow-sm ${
          isRadheMode
            ? 'border-[#FBCFE8] dark:border-[#4A1D35] bg-[#FFF8FB] dark:bg-[#181216]'
            : 'border-[#E7D8C4] dark:border-[#3D2E1E] bg-[#FFFBF5] dark:bg-[#171412]'
        }`}
        aria-label={isRadheMode ? 'Radhe Jaap Counter Dashboard' : 'Ram Naam Jaap Counter Dashboard'}
      >
        <div className="flex flex-col items-center text-center">
          <div
            className={`flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] ${
              isRadheMode
                ? 'text-[#9D174D] dark:text-[#F9A8D4]'
                : 'text-[#9A3412] dark:text-[#FBBF24]'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>
              {isHindiLike ? 'निश्चित मंत्र (अपरिवर्तनीय)' : 'Fixed Sacred Mantra'}
            </span>
          </div>

          <h2
            className={`mt-2 text-3xl sm:text-4xl font-extrabold tracking-wide select-none ${
              isRadheMode
                ? 'text-[#9D174D] dark:text-[#F9A8D4]'
                : 'text-[#9A3412] dark:text-[#FCD34D]'
            }`}
            data-testid="jaap-fixed-mantra"
          >
            ॥ {activeMantra} ॥
          </h2>

          <p className="mt-1.5 text-xs text-[#6B5E53] dark:text-[#A8A29E] max-w-md">
            {isHindiLike
              ? `केवल पूर्ण उच्चारण "${activeMantra}" पर +1 गिनती होगी। ${MALA_AUTO_STOP_COUNT} जाप पूरे होते ही काउंटर स्वतः बंद होकर "${activeCompletionGreeting}" व भजन चलाएगा।`
              : `Counts +1 only on "${activeMantra}". Automatically stops at ${MALA_AUTO_STOP_COUNT} Jaap, displays "${activeCompletionGreeting}" and plays the bhajan.`}
          </p>
        </div>

        {/* Central Devotional Counter Ring & Session Controls */}
        <div className="mt-5 flex flex-col items-center">
          <div className="relative flex items-center justify-center" style={{ width: ringSize, height: ringSize }}>
            <svg width={ringSize} height={ringSize} className="-rotate-90">
              <circle
                cx={ringSize / 2}
                cy={ringSize / 2}
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeWidth={strokeWidth}
                className={isRadheMode ? 'text-[#FCE7F3] dark:text-[#2F1926]' : 'text-[#F1E4D1] dark:text-[#2A221B]'}
              />
              <circle
                cx={ringSize / 2}
                cy={ringSize / 2}
                r={radius}
                fill="none"
                stroke="currentColor"
                strokeWidth={strokeWidth}
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={ringOffset}
                className={`transition-all duration-75 ${
                  isRadheMode
                    ? 'text-[#BE185D] dark:text-[#EC4899]'
                    : 'text-[#C2410C] dark:text-[#F59E0B]'
                }`}
              />
            </svg>

            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
              <span
                className={`text-[11px] font-semibold uppercase tracking-wider ${
                  isRadheMode
                    ? 'text-[#831843] dark:text-[#F9A8D4]'
                    : 'text-[#7C5A3B] dark:text-[#D6B898]'
                }`}
              >
                {isHindiLike ? 'वर्तमान सत्र' : 'Current Session'}
              </span>
              <span
                className={`mt-0.5 text-4xl font-extrabold tabular-nums transition-transform duration-150 ${
                  isRecentlyMatched
                    ? isRadheMode
                      ? 'scale-105 text-[#BE185D] dark:text-[#F472B6]'
                      : 'scale-105 text-[#C2410C] dark:text-[#FBBF24]'
                    : 'text-[#1E1B18] dark:text-[#FAFAF9]'
                }`}
                data-testid="jaap-session-count"
              >
                {currentSessionCount.toLocaleString()}
              </span>
              <div className="mt-1 flex items-center gap-1.5 text-xs font-medium tabular-nums text-[#6B5E53] dark:text-[#A8A29E]">
                <Clock className="w-3.5 h-3.5" />
                <span>{formatJaapDuration(elapsedSeconds)}</span>
              </div>
              <span
                className={`mt-1 text-[11px] font-semibold ${
                  isRadheMode
                    ? 'text-[#9D174D] dark:text-[#F9A8D4]'
                    : 'text-[#9A3412] dark:text-[#FBBF24]'
                }`}
              >
                {sessionStatus === 'listening'
                  ? isHindiLike
                    ? `सुन रहा है • ${
                        detectedSpeedBand === 'fast'
                          ? 'तेज़ गति'
                          : detectedSpeedBand === 'slow'
                            ? 'धीमी गति'
                            : 'सामान्य गति'
                      }`
                    : `Listening • ${
                        detectedSpeedBand === 'fast'
                          ? 'Fast'
                          : detectedSpeedBand === 'slow'
                            ? 'Slow'
                            : 'Normal'
                      }`
                  : sessionStatus === 'paused'
                    ? isHindiLike
                      ? 'विराम (Paused)'
                      : 'Paused'
                    : isHindiLike
                      ? 'तैयार (Ready)'
                      : 'Ready'}
              </span>
            </div>
          </div>

          {/* Primary Action Controls: Start / Pause / Resume / Stop */}
          <div className="mt-5 w-full max-w-sm">
            {sessionStatus === 'idle' && (
              <button
                type="button"
                onClick={handleStart}
                data-testid="jaap-start-btn"
                className={`w-full h-12 rounded-xl active:scale-[0.99] text-white font-bold text-base shadow-sm flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                  isRadheMode
                    ? 'bg-[#BE185D] hover:bg-[#9D174D]'
                    : 'bg-[#C2410C] hover:bg-[#9A3412]'
                }`}
              >
                <Mic className="w-5 h-5" />
                <span>{isHindiLike ? 'जाप शुरू करें (Start)' : 'Start Jaap'}</span>
              </button>
            )}

            {sessionStatus === 'listening' && (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handlePause}
                  data-testid="jaap-pause-btn"
                  className="h-12 rounded-xl border border-[#D97706] bg-[#FEF3C7] dark:bg-[#3B2A10] text-[#92400E] dark:text-[#FCD34D] font-bold text-sm flex items-center justify-center gap-2 hover:bg-[#FDE68A] dark:hover:bg-[#4A3514] transition-colors cursor-pointer"
                >
                  <Pause className="w-4 h-4" />
                  <span>{isHindiLike ? 'विराम (Pause)' : 'Pause'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleStop}
                  data-testid="jaap-stop-btn"
                  className="h-12 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                  <span>{isHindiLike ? 'रोकें (Stop)' : 'Stop'}</span>
                </button>
              </div>
            )}

            {sessionStatus === 'paused' && (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handleResume}
                  data-testid="jaap-resume-btn"
                  className="h-12 rounded-xl bg-[#C2410C] hover:bg-[#9A3412] text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>{isHindiLike ? 'जारी रखें (Resume)' : 'Resume'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleStop}
                  data-testid="jaap-stop-btn"
                  className="h-12 rounded-xl border border-[#DC2626]/40 bg-[#FEF2F2] dark:bg-[#2F1517] text-[#991B1B] dark:text-[#FCA5A5] font-bold text-sm flex items-center justify-center gap-2 hover:bg-[#FEE2E2] transition-colors cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                  <span>{isHindiLike ? 'रोकें व सहेजें (Stop)' : 'Stop & Save'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Clear Error Banner (Mic Permission Denied / Offline Hindi Unavailable) */}
          {errorMessage && (
            <div
              role="alert"
              data-testid="jaap-error-banner"
              className="mt-4 w-full rounded-xl border border-[#FCA5A5] dark:border-[#7F1D1D] bg-[#FEF2F2] dark:bg-[#2A1215] p-3.5 text-left"
            >
              <div className="flex items-start gap-2.5">
                {errorCode === 'MICROPHONE_PERMISSION_DENIED' ? (
                  <MicOff className="w-5 h-5 text-[#B91C1C] dark:text-[#FCA5A5] shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-[#B91C1C] dark:text-[#FCA5A5] shrink-0 mt-0.5" />
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-[#991B1B] dark:text-[#FCA5A5]">
                    {errorCode === 'MICROPHONE_PERMISSION_DENIED'
                      ? isHindiLike
                        ? 'माइक्रोफोन अनुमति आवश्यक'
                        : 'Microphone Permission Denied'
                      : errorCode === 'OFFLINE_HINDI_UNAVAILABLE'
                        ? isHindiLike
                          ? 'ऑफ़लाइन हिंदी पहचान अनुपलब्ध'
                          : 'Offline Hindi Recognition Unavailable'
                        : isHindiLike
                          ? 'वॉइस पहचान त्रुटि'
                          : 'Speech Recognition Error'}
                  </p>
                  <p className="mt-1 text-xs text-[#7F1D1D] dark:text-[#FECACA] leading-relaxed">
                    {errorMessage}
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {errorCode === 'MICROPHONE_PERMISSION_DENIED' && (
                      <button
                        type="button"
                        data-testid="jaap-allow-mic-btn"
                        onClick={() => void handleRequestMicrophonePermission()}
                        className="h-9 px-3 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Mic className="w-3.5 h-3.5" />
                        <span>
                          {isHindiLike ? 'माइक्रोफोन अनुमति दें (Allow Mic)' : 'Allow Microphone'}
                        </span>
                      </button>
                    )}
                    {isNativeAndroid && errorCode === 'MICROPHONE_PERMISSION_DENIED' && (
                      <button
                        type="button"
                        onClick={() => {
                          openPermissionSystemSettings('microphone') || openNativeAppSettings();
                        }}
                        className="h-9 px-3 rounded-lg border border-[#FCA5A5] dark:border-[#7F1D1D] bg-white/70 dark:bg-[#1F1215] text-xs font-semibold text-[#991B1B] dark:text-[#FECACA] flex items-center gap-1.5 cursor-pointer"
                      >
                        <Settings className="w-3.5 h-3.5" />
                        <span>{isHindiLike ? 'App Settings खोलें' : 'Open App Settings'}</span>
                      </button>
                    )}
                    {isNativeAndroid && errorCode === 'OFFLINE_HINDI_UNAVAILABLE' && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const started = window.AndroidJaapCounter?.downloadOfflineHindiModel?.();
                            if (!started) {
                              window.AndroidJaapCounter?.openOfflineSpeechSettings?.();
                            }
                          }}
                          className="h-9 px-3 rounded-lg bg-[#991B1B] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Settings className="w-3.5 h-3.5" />
                          <span>
                            {isHindiLike ? 'ऑफ़लाइन हिंदी मॉडल डाउनलोड करें' : 'Install Offline Hindi Model'}
                          </span>
                        </button>
                      </>
                    )}
                    {!isNativeAndroid && errorCode === 'OFFLINE_HINDI_UNAVAILABLE' && (
                      <button
                        type="button"
                        data-testid="jaap-allow-mic-btn"
                        onClick={() => void handleRequestMicrophonePermission()}
                        className="h-9 px-3 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Mic className="w-3.5 h-3.5" />
                        <span>
                          {isHindiLike ? 'माइक्रोफोन अनुमति जांचें' : 'Allow Microphone'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setErrorCode(null);
                        setErrorMessage(null);
                      }}
                      className="h-9 px-3 rounded-lg border border-[#FCA5A5] dark:border-[#7F1D1D] text-xs font-semibold text-[#991B1B] dark:text-[#FECACA] flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{isHindiLike ? 'बंद करें' : 'Dismiss'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Daily Progress Bar */}
        <div className="mt-6 pt-4 border-t border-[#E7D8C4] dark:border-[#2E251D]">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#57493D] dark:text-[#D6D3D1]">
            <span>{isHindiLike ? 'दैनिक लक्ष्य प्रगति' : 'Daily Target Progress'}</span>
            <div className="flex items-center gap-2">
              <span className="tabular-nums">
                {todayJaapCount.toLocaleString()} / {dailyTarget.toLocaleString()} ({progressPercent}%)
              </span>
              {!confirmingResetProgress && (
                <button
                  type="button"
                  onClick={() => setConfirmingResetProgress(true)}
                  disabled={todayJaapCount === 0 && currentSessionCount === 0}
                  data-testid="jaap-reset-progress-btn"
                  title={isHindiLike ? 'आज की प्रगति रीसेट करें' : "Reset today's progress"}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#E7D8C4] dark:border-[#3D2E1E] bg-[#FFF7ED] dark:bg-[#261C14] hover:bg-[#FFEDD5] dark:hover:bg-[#36271A] text-[11px] font-bold text-[#9A3412] dark:text-[#FBBF24] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{isHindiLike ? 'रीसेट' : 'Reset'}</span>
                </button>
              )}
            </div>
          </div>
          {confirmingResetProgress && (
            <div
              data-testid="jaap-reset-confirm-bar"
              className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[#FDBA74] dark:border-[#7C2D12] bg-[#FFF7ED] dark:bg-[#2A180D] px-2.5 py-2 text-[11px]"
            >
              <span className="font-semibold text-[#9A3412] dark:text-[#FDBA74]">
                {isHindiLike
                  ? 'क्या आज की प्रगति को 0 पर रीसेट करें?'
                  : "Reset today's progress to 0?"}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmingResetProgress(false)}
                  data-testid="jaap-reset-cancel-btn"
                  className="px-2.5 py-1 rounded-md border border-[#E7D8C4] dark:border-[#3D2E1E] bg-white dark:bg-[#171A21] text-[#57493D] dark:text-[#D6D3D1] font-bold cursor-pointer"
                >
                  {isHindiLike ? 'नहीं' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={handleConfirmResetTodayProgress}
                  data-testid="jaap-reset-confirm-btn"
                  className="px-2.5 py-1 rounded-md bg-[#991B1B] hover:bg-[#7F1D1D] text-white font-bold cursor-pointer"
                >
                  {isHindiLike ? 'हाँ, रीसेट करें' : 'Yes, Reset'}
                </button>
              </div>
            </div>
          )}
          <div
            className="mt-2 h-2.5 w-full rounded-full bg-[#F1E4D1] dark:bg-[#2A221B] overflow-hidden"
            role="progressbar"
            aria-valuenow={progressPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Daily Jaap Progress"
          >
            <div
              className={`h-full rounded-full transition-all duration-75 ${
                isRadheMode
                  ? 'bg-gradient-to-r from-[#EC4899] to-[#BE185D] dark:from-[#F472B6] dark:to-[#DB2777]'
                  : 'bg-gradient-to-r from-[#D97706] to-[#C2410C] dark:from-[#F59E0B] dark:to-[#EA580C]'
              }`}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#78716C] dark:text-[#A8A29E] tabular-nums">
            <span>
              {isHindiLike
                ? `आज पूर्ण माला: ${completedMalasToday} (१०८ = १ माला)`
                : `Completed Malas today: ${completedMalasToday} (108 = 1 Mala)`}
            </span>
            <span>
              {todayJaapCount >= dailyTarget
                ? isHindiLike
                  ? 'आज का लक्ष्य पूर्ण'
                  : 'Daily goal completed'
                : isHindiLike
                  ? `शेष: ${(dailyTarget - todayJaapCount).toLocaleString()}`
                  : `Remaining: ${(dailyTarget - todayJaapCount).toLocaleString()}`}
            </span>
          </div>
        </div>
      </section>

      {/* Key Metrics Grid: Daily, Monthly, Lifetime Totals + Daily Target */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5" aria-label="Jaap Statistics">
        <div className="rounded-xl border border-[#E7D8C4] dark:border-[#2E251D] bg-white dark:bg-[#171A21] p-3.5">
          <div className="text-[11px] font-semibold text-[#78716C] dark:text-[#94A3B8]">
            {isHindiLike ? 'आज का जाप' : 'Daily Jaap'}
          </div>
          <div
            className={`mt-1 text-xl sm:text-2xl font-extrabold tabular-nums ${
              isRadheMode ? 'text-[#BE185D] dark:text-[#F472B6]' : 'text-[#C2410C] dark:text-[#FBBF24]'
            }`}
            data-testid="jaap-today-count"
          >
            {todayJaapCount.toLocaleString()}
          </div>
        </div>

        <div className="rounded-xl border border-[#E7D8C4] dark:border-[#2E251D] bg-white dark:bg-[#171A21] p-3.5">
          <div className="text-[11px] font-semibold text-[#78716C] dark:text-[#94A3B8]">
            {isHindiLike ? 'इस माह का जाप' : 'Monthly Jaap'}
          </div>
          <div
            className="mt-1 text-xl sm:text-2xl font-extrabold tabular-nums text-[#1E1B18] dark:text-white"
            data-testid="jaap-monthly-count"
          >
            {monthlyJaapCount.toLocaleString()}
          </div>
        </div>

        <div className="rounded-xl border border-[#E7D8C4] dark:border-[#2E251D] bg-white dark:bg-[#171A21] p-3.5">
          <div className="text-[11px] font-semibold text-[#78716C] dark:text-[#94A3B8]">
            {isHindiLike ? 'कुल जाप (Lifetime)' : 'Lifetime Jaap'}
          </div>
          <div
            className="mt-1 text-xl sm:text-2xl font-extrabold tabular-nums text-[#1E1B18] dark:text-white"
            data-testid="jaap-total-count"
          >
            {totalJaapCount.toLocaleString()}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setCustomTargetInput(String(dailyTarget));
            setIsEditingTarget((v) => !v);
          }}
          data-testid="jaap-target-toggle"
          className="rounded-xl border border-[#E7D8C4] dark:border-[#2E251D] bg-white dark:bg-[#171A21] p-3.5 text-left hover:border-[#D97706] transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#78716C] dark:text-[#94A3B8]">
            <span>{isHindiLike ? 'दैनिक लक्ष्य' : 'Daily Target'}</span>
            <Target
              className={`w-3.5 h-3.5 ${
                isRadheMode ? 'text-[#BE185D] dark:text-[#F472B6]' : 'text-[#C2410C] dark:text-[#F59E0B]'
              }`}
            />
          </div>
          <div
            className="mt-1 text-xl sm:text-2xl font-extrabold tabular-nums text-[#1E1B18] dark:text-white"
            data-testid="jaap-daily-target"
          >
            {dailyTarget.toLocaleString()}
          </div>
        </button>
      </section>

      {/* Daily Target Selector Panel */}
      {isEditingTarget && (
        <section className="rounded-xl border border-[#E7D8C4] dark:border-[#2E251D] bg-[#FFFBF5] dark:bg-[#171A21] p-4 space-y-3">
          <div className="text-xs font-bold text-[#1E1B18] dark:text-white">
            {isHindiLike ? 'दैनिक जाप लक्ष्य चुनें' : 'Set Daily Jaap Target'}
          </div>
          <div className="grid grid-cols-4 gap-2">
            {TARGET_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleApplyDailyTarget(preset)}
                className={`h-11 rounded-lg text-sm font-bold tabular-nums border transition-colors cursor-pointer ${
                  dailyTarget === preset
                    ? isRadheMode
                      ? 'bg-[#BE185D] text-white border-[#BE185D]'
                      : 'bg-[#C2410C] text-white border-[#C2410C]'
                    : 'bg-white dark:bg-[#1F2430] text-[#1E1B18] dark:text-white border-[#E7D8C4] dark:border-[#2E3545]'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={1}
              max={1000008}
              value={customTargetInput}
              onChange={(e) => setCustomTargetInput(e.target.value)}
              className="flex-1 h-11 rounded-lg border border-[#E7D8C4] dark:border-[#2E3545] bg-white dark:bg-[#11151E] px-3 text-sm font-semibold tabular-nums text-[#1E1B18] dark:text-white"
              aria-label="Custom daily target"
            />
            <button
              type="button"
              onClick={() => handleApplyDailyTarget(Number(customTargetInput))}
              className={`h-11 px-4 rounded-lg text-white text-sm font-bold cursor-pointer ${
                isRadheMode ? 'bg-[#BE185D]' : 'bg-[#C2410C]'
              }`}
            >
              {isHindiLike ? 'सहेजें' : 'Save'}
            </button>
          </div>
        </section>
      )}

      {/* Daily / Weekly / Monthly History Breakdown (Strictly isolated per mantra & Firebase UID) */}
      <section
        className="rounded-2xl border border-[#E7D8C4] dark:border-[#2E251D] bg-white dark:bg-[#171A21] p-4 space-y-3"
        aria-label={isHindiLike ? 'जाप इतिहास' : 'Jaap History'}
        data-testid="jaap-history-section"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calendar
              className={`w-4 h-4 ${
                isRadheMode ? 'text-[#BE185D] dark:text-[#F472B6]' : 'text-[#C2410C] dark:text-[#F59E0B]'
              }`}
            />
            <h3 className="text-sm font-bold text-[#1E1B18] dark:text-white">
              {isHindiLike ? `${activeMantra} जाप इतिहास` : `${activeMantra} Jaap History`}
            </h3>
          </div>
          <div className="flex items-center rounded-lg border border-[#E7D8C4] dark:border-[#2E3545] p-0.5 bg-[#FFFBF5] dark:bg-[#11151E]">
            {(['daily', 'weekly', 'monthly'] as HistoryTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setHistoryTab(tab);
                  setExpandedBucketKey(null);
                }}
                data-testid={`jaap-history-tab-${tab}`}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                  historyTab === tab
                    ? isRadheMode
                      ? 'bg-[#BE185D] text-white'
                      : 'bg-[#C2410C] text-white'
                    : 'text-[#6B5E53] dark:text-[#94A3B8]'
                }`}
              >
                {tab === 'daily'
                  ? isHindiLike
                    ? 'दैनिक'
                    : 'Daily'
                  : tab === 'weekly'
                    ? isHindiLike
                      ? 'साप्ताहिक'
                      : 'Weekly'
                    : isHindiLike
                      ? 'मासिक'
                      : 'Monthly'}
              </button>
            ))}
          </div>
        </div>

        {activeBuckets.length === 0 ? (
          <p className="text-xs text-[#78716C] dark:text-[#94A3B8] text-center py-4">
            {isHindiLike
              ? `अभी कोई "${activeMantra}" जाप सत्र सहेजा नहीं गया है।`
              : `No saved "${activeMantra}" Jaap sessions yet.`}
          </p>
        ) : (
          <div className="space-y-2">
            {activeBuckets.slice(0, 12).map((bucket) => {
              const isExpanded = expandedBucketKey === bucket.key;
              return (
                <div
                  key={bucket.key}
                  className="rounded-xl border border-[#F1E4D1] dark:border-[#262B36] bg-[#FFFDF9] dark:bg-[#12161F] overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedBucketKey(isExpanded ? null : bucket.key)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#1E1B18] dark:text-white tabular-nums">
                        {bucket.label}
                      </div>
                      <div className="text-[11px] text-[#78716C] dark:text-[#94A3B8] tabular-nums">
                        {bucket.sessionCount} {isHindiLike ? 'सत्र' : 'sessions'} •{' '}
                        {formatJaapDuration(bucket.totalDurationSeconds)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-sm font-extrabold tabular-nums ${
                          isRadheMode
                            ? 'text-[#BE185D] dark:text-[#F472B6]'
                            : 'text-[#C2410C] dark:text-[#FBBF24]'
                        }`}
                      >
                        {bucket.totalJaap.toLocaleString()}
                      </span>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-[#78716C]" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#78716C]" />
                      )}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="px-3.5 pb-3 pt-1 border-t border-[#F1E4D1] dark:border-[#262B36] space-y-1.5">
                      {bucket.sessions.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between text-[11px] text-[#57493D] dark:text-[#CBD5E1] tabular-nums"
                        >
                          <span>
                            {formatClockTime(s.startTime)} – {formatClockTime(s.endTime)} (
                            {formatJaapDuration(s.durationSeconds)})
                          </span>
                          <span className="font-bold">{s.recognizedCount.toLocaleString()}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Privacy & Offline / Screen-Off Capability Disclosure */}
        <div className="pt-2 border-t border-[#F1E4D1] dark:border-[#262B36]">
          <button
            type="button"
            onClick={() => setShowInfoDetails((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-semibold text-[#6B5E53] dark:text-[#94A3B8] cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#15803D] dark:text-[#4ADE80]" />
              <span>
                {isHindiLike
                  ? 'ऑफ़लाइन वॉइस, लॉक-स्क्रीन व Google Account सिंक विवरण'
                  : 'Offline Speech, Screen-Off & Google Account Sync Details'}
              </span>
            </span>
            {showInfoDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
          {showInfoDetails && (
            <div className="mt-2.5 space-y-1.5 text-[11px] text-[#6B5E53] dark:text-[#94A3B8] leading-relaxed">
              <p className="flex items-start gap-1.5">
                <Smartphone className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#9A3412] dark:text-[#FBBF24]" />
                <span>
                  {isHindiLike
                    ? 'ऑन-डिवाइस ऑफ़लाइन हिंदी वॉइस पहचान (बिना किसी अतिरिक्त शुल्क या सब्सक्रिप्शन के) धीमी, सामान्य और तेज़ गति में स्वतः समायोजित होकर गिनती करता है।'
                    : 'Free on-device offline Hindi recognition adapts automatically to slow, normal, and fast chanting with zero extra fees or subscriptions.'}
                </span>
              </p>
              <p className="flex items-start gap-1.5">
                <BatteryCharging className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#15803D] dark:text-[#4ADE80]" />
                <span>
                  {isHindiLike
                    ? 'Android APK में स्क्रीन लॉक/ऑफ़ रहने पर भी गिनती जारी रहती है और आपके Google अकाउंट में सुरक्षित रूप से सिंक होती है।'
                    : 'In the Android APK, background counting keeps working even when the screen is off and syncs privately to your Google Account.'}
                </span>
              </p>
              {nativeCapabilities && (
                <p className="flex items-start gap-1.5">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    {nativeCapabilities.onDeviceRecognitionAvailable
                      ? isHindiLike
                        ? 'ऑन-डिवाइस ऑफ़लाइन हिंदी इंजन सक्रिय है।'
                        : 'On-device offline Hindi speech engine ready.'
                      : nativeCapabilities.message}
                  </span>
                </p>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
