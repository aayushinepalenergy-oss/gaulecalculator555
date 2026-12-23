/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE CALCULATOR — RAM NAAM JAAP COUNTER ENGINE
 *
 * Pure, deterministic mantra matching, fast-chanting chain parsing, low-latency
 * streaming segment delta tracking, duplicate detection, session lifecycle,
 * and Daily/Weekly/Monthly history aggregation.
 *
 * Core Invariants:
 * - TARGET_MANTRA is hardcoded to "सीताराम" and is never editable by users.
 * - Every complete utterance of "सीताराम" increments the counter by +1 (including rapid
 *   back-to-back chanting like "सीताराम सीताराम सीताराम" -> +3).
 * - Partial words ("सीता", "राम"), low-confidence hypotheses, unrelated devotional phrases
 *   ("राम राम", "जय श्री राम"), greetings ("नमस्ते"), and normal conversations
 *   ("सीताराम कैसे हो") always return increment = 0.
 * - Duplicate callbacks within the duplicate-guard window or with identical utterance IDs
 *   are rejected, and streaming interim + final results never double-count the same utterance.
 */

export const TARGET_MANTRA = 'सीताराम' as const;
export const RADHE_TARGET_MANTRA = 'राधे' as const;

export type JaapMantraMode = 'sitaram' | 'radhe_radhe';

export const MIN_CONFIDENCE_THRESHOLD = 0.60;
export const RADHE_MIN_CONFIDENCE_THRESHOLD = 0.60;
export const DEFAULT_DUPLICATE_WINDOW_MS = 160;
export const RADHE_DUPLICATE_WINDOW_MS = 160;
export const DEFAULT_INTERIM_STABILITY_MS = 60;
export const RADHE_INTERIM_STABILITY_MS = 60;
export const RADHE_MIN_MS_PER_CHANT = 180;
export const RADHE_CADENCE_GRACE_MS = 90;
export const DEFAULT_DAILY_TARGET = 108;
export const MALA_AUTO_STOP_COUNT = 108;
export const JAAP_COMPLETION_GREETING = 'जय श्री राम' as const;
export const JAAP_BHAJAN_MEDIA_URL =
  '/assets/aistudio/____________________reelitfeelit__hanuman__bajrangbali__ram_MP4__1_ed3cb962.mp4' as const;
export const JAAP_COMPLETION_IMAGE_URL =
  '/assets/aistudio/images_62b44765.jpeg' as const;

export const RADHE_COMPLETION_GREETING = 'जय श्री राधे' as const;
export const RADHE_BHAJAN_MEDIA_URL =
  '/assets/aistudio/Radhe_radhe____..._._._.____the_krishn_______the_krishn____._._._.__radhekrishna___jayshreekrishna___kanhalovers___krishnalove___krishnapremi___lordk__21f52b8c.mp4' as const;
export const RADHE_COMPLETION_IMAGE_URL =
  '/assets/aistudio/20aefa0b9ad45a2d0c72dd524dd4663a_9e940806.jpg' as const;

export function getTargetMantraForMode(mode: JaapMantraMode = 'sitaram'): string {
  return mode === 'radhe_radhe' ? RADHE_TARGET_MANTRA : TARGET_MANTRA;
}

export type JaapSessionStatus = 'idle' | 'listening' | 'paused';

export type JaapRecognitionErrorCode =
  | 'MICROPHONE_PERMISSION_DENIED'
  | 'OFFLINE_HINDI_UNAVAILABLE'
  | 'SPEECH_SERVICE_UNAVAILABLE'
  | 'AUDIO_CAPTURE_ERROR'
  | 'UNKNOWN_ERROR';

export interface SpeechAlternative {
  transcript: string;
  confidence?: number | null;
}

export interface UtteranceEvaluationInput {
  transcript: string;
  isFinal: boolean;
  confidence?: number | null;
  alternatives?: SpeechAlternative[];
  timestampMs?: number;
  utteranceId?: string;
}

export type UtteranceRejectReason =
  | 'none'
  | 'empty_transcript'
  | 'partial_result'
  | 'low_confidence'
  | 'non_target_phrase'
  | 'duplicate_utterance'
  | 'session_not_listening';

export interface UtteranceEvaluationResult {
  accepted: boolean;
  increment: number;
  normalizedTranscript: string;
  matchedVariant: string | null;
  confidence: number | null;
  reason: UtteranceRejectReason;
}

export interface DuplicateGuardState {
  lastAcceptedTimestampMs: number | null;
  lastAcceptedUtteranceId: string | null;
  lastAcceptedNormalized: string | null;
}

export interface SitaramChainParseResult {
  /** Number of complete exact "सीताराम" units found strictly from the start of the utterance. */
  completeCount: number;
  /** True only when the entire utterance contains zero non-target words and zero incomplete leftovers. */
  isPureComplete: boolean;
  /** True when complete units are followed strictly by an in-progress prefix of the next "सीताराम" (interim only). */
  hasValidPrefixTail: boolean;
  normalized: string;
}

export interface JaapSessionRecord {
  id: string;
  ownerUid: string;
  mantra: typeof TARGET_MANTRA | typeof RADHE_TARGET_MANTRA;
  date: string; // YYYY-MM-DD (local date)
  startTime: number;
  endTime: number;
  recognizedCount: number;
  durationSeconds: number;
  updatedAt: number;
}

export interface JaapHistoryBucket {
  key: string;
  label: string;
  totalJaap: number;
  totalDurationSeconds: number;
  sessionCount: number;
  sessions: JaapSessionRecord[];
}

export interface JaapHistorySummary {
  daily: JaapHistoryBucket[];
  weekly: JaapHistoryBucket[];
  monthly: JaapHistoryBucket[];
}

export interface JaapDashboardTotals {
  totalJaapCount: number;
  todayJaapCount: number;
  monthlyJaapCount: number;
  currentSessionCount: number;
  dailyTarget: number;
  progressPercent: number;
}

export type ChantingSpeedBand = 'slow' | 'normal' | 'fast';

/**
 * Adaptive Voice Activity Detection (VAD) & energy-envelope audio segmentation state.
 * Continuously estimates ambient noise floor so low-SNR room noise never triggers false counts,
 * and segments discrete acoustic voice bursts across slow, normal, and fast chanting.
 */
export interface AdaptiveVadState {
  hasAudioTelemetry: boolean;
  sampleCount: number;
  noiseFloorDb: number;
  isSpeechActive: boolean;
  burstCount: number;
  peakSnrDb: number;
  localPeakDb: number;
  dipDetected: boolean;
  lastVoiceAtMs: number | null;
  lastBurstAtMs: number | null;
  lastBurstEndedAtMs: number | null;
}

/**
 * Adaptive variable-speed tempo tracker (replaces fixed cooldown intervals).
 * Automatically learns the chanter's live repetition speed (slow / normal / fast)
 * and dynamically scales stability, duplicate echo protection, and burst envelopes.
 */
export interface AdaptiveTempoState {
  estimatedPeriodMs: number;
  speedBand: ChantingSpeedBand;
  confirmedIntervals: number;
  lastConfirmedAtMs: number | null;
}

export interface AdaptiveRecognitionParams {
  stabilityWindowMs: number;
  duplicateEchoWindowMs: number;
  adaptiveMinMsPerChant: number;
  speedBand: ChantingSpeedBand;
}

/**
 * Exact Devanagari pattern for one complete "सीताराम" unit (supporting genuine Hindi accent,
 * fast-speech vowel compression like "सीतराम"/"सितराम", and ASR spacing variations).
 */
const SINGLE_SITARAM_UNIT_REGEX =
  /^(?:सीता|सिता|शीता|शिता|सीत|सित|शीत|शित)\s*(?:राम्|रामा|राम|रम)/;

/**
 * Valid in-progress Devanagari prefixes of "सीताराम" allowed ONLY as a trailing partial tail
 * during live interim streaming (never counted themselves, never accepted as a final result).
 */
const VALID_SITARAM_PREFIX_TAILS: ReadonlySet<string> = new Set([
  'स',
  'सी',
  'सि',
  'श',
  'शी',
  'शि',
  'सीत',
  'सित',
  'शीत',
  'शित',
  'सीता',
  'सिता',
  'शीता',
  'शिता',
  'सीतार',
  'सितार',
  'शीतार',
  'शितार',
  'सीतारा',
  'सितारा',
  'शीतारा',
  'शितारा',
  'सीता र',
  'सिता र',
  'शीता र',
  'शिता र',
  'सीता रा',
  'सिता रा',
  'शीता रा',
  'शिता रा',
]);

/**
 * Phrases that MUST always be rejected even if they appear as a top hypothesis
 * alongside a secondary alternative.
 */
const EXPLICIT_NON_TARGET_TOKENS: ReadonlySet<string> = new Set([
  'रामराम',
  'जयश्रीराम',
  'जयसियाराम',
  'सियाराम',
  'नमस्ते',
  'नमस्कार',
  'हरेराम',
  'हरेकृष्ण',
  'राधेश्याम',
  'राधेराधे',
  'ओमनमःशिवाय',
  'जयराम',
  'श्रीराम',
]);

/**
 * Strict exact pattern for one complete single "राधे" unit (including nasalized "राधें"
 * and exact standalone Latin transliteration "radhe"/"radhey" from mixed-locale Android devices).
 * Intentionally excludes loose fuzzy variants ("रधे", "राधै") so common Hindi words
 * like "रहे", "आधे", "सधे", "लदे" never trigger fake Radhe counts.
 */
const SINGLE_RADHE_UNIT_REGEX = /^(?:राधें|राधे|radhey|radhe)/i;

/**
 * Valid in-progress Devanagari prefixes of single "राधे" allowed ONLY as a trailing partial tail
 * during live interim streaming (never counted by themselves, never accepted as a final result).
 */
const VALID_RADHE_PREFIX_TAILS: ReadonlySet<string> = new Set([
  'र',
  'रा',
  'राध',
  'रध',
]);

/**
 * Phrases explicitly rejected by the Radhe counter even if a secondary ASR alternative matches.
 */
const RADHE_EXPLICIT_NON_TARGET_TOKENS: ReadonlySet<string> = new Set([
  'सीताराम',
  'रामराम',
  'जयश्रीराम',
  'जयसियाराम',
  'सियाराम',
  'नमस्ते',
  'नमस्कार',
  'हरेराम',
  'हरेकृष्ण',
  'राधेश्याम',
  'राधाकृष्ण',
  'राधा',
  'ओमनमःशिवाय',
  'जयराम',
  'श्रीराम',
]);

/**
 * Normalizes a Devanagari utterance:
 * - Unicode NFC normalization
 * - Removes danda, double danda, punctuation, zero-width chars
 * - Collapses whitespace
 */
export function normalizeDevanagariUtterance(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[।॥.,!?;:'"()[\]{}\-–—_/\\|@#$%^&*+=~`<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactNormalized(normalized: string): string {
  return normalized.replace(/\s+/g, '');
}

/**
 * Parses an utterance into a strict chain of complete "सीताराम" units.
 *
 * Examples:
 * - "सीताराम" => completeCount: 1, isPureComplete: true
 * - "सीताराम सीताराम सीताराम" => completeCount: 3, isPureComplete: true
 * - "सीतारामसीताराम" => completeCount: 2, isPureComplete: true
 * - "सीताराम सीता" => completeCount: 1, isPureComplete: false, hasValidPrefixTail: true
 * - "सीताराम कैसे हो" => completeCount: 0, isPureComplete: false, hasValidPrefixTail: false
 * - "राम राम" / "जय श्री राम" / "नमस्ते" / "सीता" / "राम" => completeCount: 0, isPureComplete: false
 */
export function parseExactSitaramChain(rawTranscript: string): SitaramChainParseResult {
  const normalized = normalizeDevanagariUtterance(rawTranscript);
  if (!normalized || /[a-zA-Z0-9]/.test(normalized)) {
    return {
      completeCount: 0,
      isPureComplete: false,
      hasValidPrefixTail: false,
      normalized,
    };
  }

  const compact = compactNormalized(normalized);
  if (EXPLICIT_NON_TARGET_TOKENS.has(compact)) {
    return {
      completeCount: 0,
      isPureComplete: false,
      hasValidPrefixTail: false,
      normalized,
    };
  }

  let remaining = normalized;
  let count = 0;

  while (remaining.length > 0) {
    const match = SINGLE_SITARAM_UNIT_REGEX.exec(remaining);
    if (!match) break;

    const afterUnit = remaining.slice(match[0].length);
    // Prevent matching a prefix of a longer unrelated word (e.g., "सीतारामपुर")
    if (
      afterUnit.length > 0 &&
      !/^\s/.test(afterUnit) &&
      !SINGLE_SITARAM_UNIT_REGEX.test(afterUnit) &&
      !VALID_SITARAM_PREFIX_TAILS.has(afterUnit.trim())
    ) {
      return {
        completeCount: 0,
        isPureComplete: false,
        hasValidPrefixTail: false,
        normalized,
      };
    }

    count += 1;
    remaining = afterUnit.trimStart();
  }

  if (count === 0) {
    return {
      completeCount: 0,
      isPureComplete: false,
      hasValidPrefixTail: false,
      normalized,
    };
  }

  if (remaining.length === 0) {
    return {
      completeCount: count,
      isPureComplete: true,
      hasValidPrefixTail: false,
      normalized,
    };
  }

  // Only allow trailing text if it is strictly an in-progress prefix of the next "सीताराम"
  const tail = remaining.trim();
  if (VALID_SITARAM_PREFIX_TAILS.has(tail)) {
    return {
      completeCount: count,
      isPureComplete: false,
      hasValidPrefixTail: true,
      normalized,
    };
  }

  // Any other word (e.g., "कैसे हो", "जी", "राम") invalidates the entire utterance
  return {
    completeCount: 0,
    isPureComplete: false,
    hasValidPrefixTail: false,
    normalized,
  };
}

/**
 * Parses an utterance into a strict chain of complete single "राधे" units.
 *
 * Examples:
 * - "राधे" => completeCount: 1, isPureComplete: true
 * - "राधे राधे" => completeCount: 2, isPureComplete: true
 * - "राधे राध" => completeCount: 1, isPureComplete: false, hasValidPrefixTail: true
 * - "राधे कैसे हो" / "राधेश्याम" / "सीताराम" / "राम राम" / "नमस्ते" => completeCount: 0, isPureComplete: false
 */
export function parseExactRadheRadheChain(rawTranscript: string): SitaramChainParseResult {
  const normalized = normalizeDevanagariUtterance(rawTranscript);
  if (!normalized || /[0-9]/.test(normalized)) {
    return {
      completeCount: 0,
      isPureComplete: false,
      hasValidPrefixTail: false,
      normalized,
    };
  }
  // Allow Latin letters ONLY when they form pure exact "radhe" / "radhey" words (for mixed-locale phones)
  if (/[a-zA-Z]/.test(normalized) && !/^(?:radhey|radhe)(?:\s+(?:radhey|radhe))*$/i.test(normalized)) {
    return {
      completeCount: 0,
      isPureComplete: false,
      hasValidPrefixTail: false,
      normalized,
    };
  }

  const compact = compactNormalized(normalized);
  if (RADHE_EXPLICIT_NON_TARGET_TOKENS.has(compact)) {
    return {
      completeCount: 0,
      isPureComplete: false,
      hasValidPrefixTail: false,
      normalized,
    };
  }

  let remaining = normalized;
  let count = 0;

  while (remaining.length > 0) {
    const match = SINGLE_RADHE_UNIT_REGEX.exec(remaining);
    if (!match) break;

    const afterUnit = remaining.slice(match[0].length);
    if (
      afterUnit.length > 0 &&
      !/^\s/.test(afterUnit) &&
      !SINGLE_RADHE_UNIT_REGEX.test(afterUnit) &&
      !VALID_RADHE_PREFIX_TAILS.has(afterUnit.trim())
    ) {
      return {
        completeCount: 0,
        isPureComplete: false,
        hasValidPrefixTail: false,
        normalized,
      };
    }

    count += 1;
    remaining = afterUnit.trimStart();
  }

  if (count === 0) {
    return {
      completeCount: 0,
      isPureComplete: false,
      hasValidPrefixTail: false,
      normalized,
    };
  }

  if (remaining.length === 0) {
    return {
      completeCount: count,
      isPureComplete: true,
      hasValidPrefixTail: false,
      normalized,
    };
  }

  const tail = remaining.trim();
  if (VALID_RADHE_PREFIX_TAILS.has(tail)) {
    return {
      completeCount: count,
      isPureComplete: false,
      hasValidPrefixTail: true,
      normalized,
    };
  }

  return {
    completeCount: 0,
    isPureComplete: false,
    hasValidPrefixTail: false,
    normalized,
  };
}

export function parseExactMantraChain(
  rawTranscript: string,
  mode: JaapMantraMode = 'sitaram'
): SitaramChainParseResult {
  return mode === 'radhe_radhe'
    ? parseExactRadheRadheChain(rawTranscript)
    : parseExactSitaramChain(rawTranscript);
}

function isExplicitNonTargetForMode(compact: string, mode: JaapMantraMode): boolean {
  return mode === 'radhe_radhe'
    ? RADHE_EXPLICIT_NON_TARGET_TOKENS.has(compact)
    : EXPLICIT_NON_TARGET_TOKENS.has(compact);
}

/**
 * Checks whether an utterance consists strictly of 1 or more complete "सीताराम" units
 * with zero extraneous words or partial trailing words.
 */
export function isExactSitaramUtterance(rawTranscript: string): {
  matched: boolean;
  count: number;
  normalized: string;
  compact: string;
} {
  const parsed = parseExactSitaramChain(rawTranscript);
  return {
    matched: parsed.isPureComplete && parsed.completeCount > 0,
    count: parsed.isPureComplete ? parsed.completeCount : 0,
    normalized: parsed.normalized,
    compact: compactNormalized(parsed.normalized),
  };
}

/**
 * Checks whether an utterance consists strictly of 1 or more complete "राधे राधे" units
 * with zero extraneous words or partial trailing words.
 */
export function isExactRadheRadheUtterance(rawTranscript: string): {
  matched: boolean;
  count: number;
  normalized: string;
  compact: string;
} {
  const parsed = parseExactRadheRadheChain(rawTranscript);
  return {
    matched: parsed.isPureComplete && parsed.completeCount > 0,
    count: parsed.isPureComplete ? parsed.completeCount : 0,
    normalized: parsed.normalized,
    compact: compactNormalized(parsed.normalized),
  };
}

export function createInitialDuplicateGuard(): DuplicateGuardState {
  return {
    lastAcceptedTimestampMs: null,
    lastAcceptedUtteranceId: null,
    lastAcceptedNormalized: null,
  };
}

/**
 * Evaluates a speech recognition final result against all Ram Naam Jaap Counter rules:
 * 1. Must be actively listening (if caller enforces session state)
 * 2. Must be a final result (partial results rejected by this single-shot evaluator)
 * 3. Must meet confidence threshold (>= 0.65) when confidence is reported
 * 4. Must strictly consist of exact complete "सीताराम" unit(s) (1 for single, N for fast chained chants)
 * 5. Must pass duplicate guard (unique utteranceId & outside duplicate window)
 */
export function evaluateMantraUtterance(
  input: UtteranceEvaluationInput,
  guard: DuplicateGuardState,
  options?: {
    isSessionListening?: boolean;
    duplicateWindowMs?: number;
    minConfidence?: number;
    mode?: JaapMantraMode;
  }
): { result: UtteranceEvaluationResult; nextGuard: DuplicateGuardState } {
  const isListening = options?.isSessionListening ?? true;
  const mode: JaapMantraMode = options?.mode ?? 'sitaram';
  const duplicateWindowMs =
    options?.duplicateWindowMs ??
    (mode === 'radhe_radhe' ? RADHE_DUPLICATE_WINDOW_MS : DEFAULT_DUPLICATE_WINDOW_MS);
  const minConfidence =
    options?.minConfidence ??
    (mode === 'radhe_radhe' ? RADHE_MIN_CONFIDENCE_THRESHOLD : MIN_CONFIDENCE_THRESHOLD);
  const nowMs = input.timestampMs ?? Date.now();

  if (!isListening) {
    return {
      result: {
        accepted: false,
        increment: 0,
        normalizedTranscript: normalizeDevanagariUtterance(input.transcript),
        matchedVariant: null,
        confidence: input.confidence ?? null,
        reason: 'session_not_listening',
      },
      nextGuard: guard,
    };
  }

  if (!input.isFinal) {
    return {
      result: {
        accepted: false,
        increment: 0,
        normalizedTranscript: normalizeDevanagariUtterance(input.transcript),
        matchedVariant: null,
        confidence: input.confidence ?? null,
        reason: 'partial_result',
      },
      nextGuard: guard,
    };
  }

  const primaryNormalized = normalizeDevanagariUtterance(input.transcript);
  if (!primaryNormalized) {
    return {
      result: {
        accepted: false,
        increment: 0,
        normalizedTranscript: '',
        matchedVariant: null,
        confidence: input.confidence ?? null,
        reason: 'empty_transcript',
      },
      nextGuard: guard,
    };
  }

  const primaryCompact = compactNormalized(primaryNormalized);
  const primaryIsExplicitOther = isExplicitNonTargetForMode(primaryCompact, mode);

  const candidates: SpeechAlternative[] = [
    { transcript: input.transcript, confidence: input.confidence },
  ];

  // For the short 2-syllable "राधे", NEVER fall back to secondary ASR alternatives because
  // unrelated Hindi words ("आधे", "अरे", "रहे", "पढ़े", "दादे") often list "राधे" as alt #2.
  if (mode !== 'radhe_radhe' && !primaryIsExplicitOther && Array.isArray(input.alternatives)) {
    for (const alt of input.alternatives.slice(0, 2)) {
      if (alt?.transcript && alt.transcript !== input.transcript) {
        candidates.push(alt);
      }
    }
  }

  let matchedVariant: string | null = null;
  let matchedCount = 0;
  let matchedConfidence: number | null = null;
  let sawLowConfidenceMatch = false;

  for (const candidate of candidates) {
    const check =
      mode === 'radhe_radhe'
        ? isExactRadheRadheUtterance(candidate.transcript)
        : isExactSitaramUtterance(candidate.transcript);
    if (!check.matched || check.count <= 0) continue;

    const conf =
      typeof candidate.confidence === 'number' && Number.isFinite(candidate.confidence)
        ? candidate.confidence
        : null;

    if (conf !== null && conf < minConfidence) {
      sawLowConfidenceMatch = true;
      continue;
    }

    matchedVariant = check.normalized;
    matchedCount = check.count;
    matchedConfidence = conf;
    break;
  }

  if (!matchedVariant || matchedCount <= 0) {
    return {
      result: {
        accepted: false,
        increment: 0,
        normalizedTranscript: primaryNormalized,
        matchedVariant: null,
        confidence:
          typeof input.confidence === 'number' && Number.isFinite(input.confidence)
            ? input.confidence
            : null,
        reason: sawLowConfidenceMatch ? 'low_confidence' : 'non_target_phrase',
      },
      nextGuard: guard,
    };
  }

  // Duplicate detection:
  // 1. Exact same utteranceId already accepted
  if (
    input.utteranceId &&
    guard.lastAcceptedUtteranceId &&
    input.utteranceId === guard.lastAcceptedUtteranceId
  ) {
    return {
      result: {
        accepted: false,
        increment: 0,
        normalizedTranscript: primaryNormalized,
        matchedVariant,
        confidence: matchedConfidence,
        reason: 'duplicate_utterance',
      },
      nextGuard: guard,
    };
  }

  // 2. Callback firing inside rapid duplicate-guard window (e.g., SpeechRecognizer duplicate flush)
  if (
    guard.lastAcceptedTimestampMs !== null &&
    nowMs - guard.lastAcceptedTimestampMs >= 0 &&
    nowMs - guard.lastAcceptedTimestampMs < duplicateWindowMs
  ) {
    return {
      result: {
        accepted: false,
        increment: 0,
        normalizedTranscript: primaryNormalized,
        matchedVariant,
        confidence: matchedConfidence,
        reason: 'duplicate_utterance',
      },
      nextGuard: guard,
    };
  }

  return {
    result: {
      accepted: true,
      increment: matchedCount,
      normalizedTranscript: primaryNormalized,
      matchedVariant,
      confidence: matchedConfidence,
      reason: 'none',
    },
    nextGuard: {
      lastAcceptedTimestampMs: nowMs,
      lastAcceptedUtteranceId: input.utteranceId ?? null,
      lastAcceptedNormalized: matchedVariant,
    },
  };
}

/**
 * Low-latency streaming tracker for continuous Web & Android speech recognition segments.
 *
 * Why this exists:
 * Waiting for ASR silence (`isFinal = true`) adds 1.5s–3.5s delay and drops fast chanting.
 * This tracker safely counts complete "सीताराम" units as they stream in:
 * - Interim partial words ("सीता", "राम") => 0.
 * - Conversational extensions ("सीताराम" -> "सीताराम कैसे हो") => pending interim is cancelled => 0.
 * - Fast chanting ("सीताराम" -> "सीताराम सीता" -> "सीताराम सीताराम") => counts immediately with zero double-counting!
 * - Final result reconciles any remaining delta once confidence >= MIN_CONFIDENCE_THRESHOLD.
 */
export interface StreamingSegmentState {
  segmentKey: string;
  creditedCount: number;
  pendingCount: number;
  pendingSinceMs: number | null;
  firstObservedAtMs?: number | null;
  finalized: boolean;
}

export function createStreamingSegmentState(segmentKey: string): StreamingSegmentState {
  return {
    segmentKey,
    creditedCount: 0,
    pendingCount: 0,
    pendingSinceMs: null,
    firstObservedAtMs: null,
    finalized: false,
  };
}

function clampNumber(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function createInitialVadState(): AdaptiveVadState {
  return {
    hasAudioTelemetry: false,
    sampleCount: 0,
    noiseFloorDb: -45,
    isSpeechActive: false,
    burstCount: 0,
    peakSnrDb: 0,
    localPeakDb: -45,
    dipDetected: false,
    lastVoiceAtMs: null,
    lastBurstAtMs: null,
    lastBurstEndedAtMs: null,
  };
}

/**
 * Resets per-segment acoustic burst counters while preserving the learned ambient noise floor.
 */
export function resetVadSegmentCounters(state: AdaptiveVadState): AdaptiveVadState {
  return {
    ...state,
    isSpeechActive: false,
    burstCount: 0,
    peakSnrDb: 0,
    localPeakDb: state.noiseFloorDb,
    dipDetected: false,
    lastBurstAtMs: null,
    lastBurstEndedAtMs: null,
  };
}

/**
 * Processes a live microphone RMS energy sample (works with both Android SpeechRecognizer dB
 * scale and Web Audio dBFS scale) to adaptively estimate background noise floor and segment
 * distinct voice bursts across slow, normal, and fast chanting.
 */
export function processVadRmsSample(
  state: AdaptiveVadState,
  rmsDb: number,
  nowMs: number = Date.now()
): AdaptiveVadState {
  if (!Number.isFinite(rmsDb)) return state;

  const onsetMarginDb = 3.0;
  const releaseMarginDb = 1.6;
  const dipThresholdDb = 3.0;
  const riseAfterDipDb = 2.0;
  const minSubBurstGapMs = 75;

  if (state.sampleCount === 0) {
    return {
      ...state,
      hasAudioTelemetry: true,
      sampleCount: 1,
      noiseFloorDb: rmsDb,
      localPeakDb: rmsDb,
    };
  }

  const nextSampleCount = state.sampleCount + 1;
  const snrDb = rmsDb - state.noiseFloorDb;

  if (!state.isSpeechActive) {
    const canStartNewBurst =
      state.lastBurstEndedAtMs === null || nowMs - state.lastBurstEndedAtMs >= 35;
    if (snrDb >= onsetMarginDb && canStartNewBurst) {
      return {
        ...state,
        hasAudioTelemetry: true,
        sampleCount: nextSampleCount,
        isSpeechActive: true,
        burstCount: state.burstCount + 1,
        peakSnrDb: Math.max(state.peakSnrDb, snrDb),
        localPeakDb: rmsDb,
        dipDetected: false,
        lastVoiceAtMs: nowMs,
        lastBurstAtMs: nowMs,
      };
    }

    // Track ambient noise floor adaptively (fast descent on quiet frames, slow rise on hum)
    const alpha = rmsDb < state.noiseFloorDb ? 0.25 : 0.06;
    const nextFloor = state.noiseFloorDb + alpha * (rmsDb - state.noiseFloorDb);
    return {
      ...state,
      hasAudioTelemetry: true,
      sampleCount: nextSampleCount,
      noiseFloorDb: nextFloor,
      peakSnrDb: Math.max(state.peakSnrDb, Math.max(0, snrDb)),
    };
  }

  // Inside active speech: release when energy falls near ambient noise floor
  if (snrDb < releaseMarginDb) {
    return {
      ...state,
      hasAudioTelemetry: true,
      sampleCount: nextSampleCount,
      isSpeechActive: false,
      dipDetected: false,
      localPeakDb: state.noiseFloorDb,
      lastBurstEndedAtMs: nowMs,
    };
  }

  // Adaptive intra-utterance segmentation: detect rapid continuous chants where vocal energy
  // dips between syllables and rises to a new peak without returning to full silence.
  let nextBurstCount = state.burstCount;
  let nextLocalPeak = state.localPeakDb;
  let nextDipDetected = state.dipDetected;
  let nextLastBurstAt = state.lastBurstAtMs;

  if (!nextDipDetected && state.localPeakDb - rmsDb >= dipThresholdDb) {
    nextDipDetected = true;
    nextLocalPeak = rmsDb;
  } else if (
    nextDipDetected &&
    rmsDb - state.localPeakDb >= riseAfterDipDb &&
    snrDb >= onsetMarginDb &&
    (state.lastBurstAtMs === null || nowMs - state.lastBurstAtMs >= minSubBurstGapMs)
  ) {
    nextBurstCount += 1;
    nextDipDetected = false;
    nextLocalPeak = rmsDb;
    nextLastBurstAt = nowMs;
  } else if (nextDipDetected) {
    nextLocalPeak = Math.min(state.localPeakDb, rmsDb);
  } else {
    nextLocalPeak = Math.max(state.localPeakDb, rmsDb);
  }

  return {
    ...state,
    hasAudioTelemetry: true,
    sampleCount: nextSampleCount,
    burstCount: nextBurstCount,
    peakSnrDb: Math.max(state.peakSnrDb, snrDb),
    localPeakDb: nextLocalPeak,
    dipDetected: nextDipDetected,
    lastVoiceAtMs: nowMs,
    lastBurstAtMs: nextLastBurstAt,
  };
}

export function hasVerifiedVoiceActivity(state?: AdaptiveVadState | null): boolean {
  if (!state || !state.hasAudioTelemetry) return true;
  if (state.sampleCount < 3) return true;
  return state.burstCount > 0 || state.peakSnrDb >= 2.8;
}

export function classifyChantingSpeed(estimatedPeriodMs: number): ChantingSpeedBand {
  if (estimatedPeriodMs < 340) return 'fast';
  if (estimatedPeriodMs > 850) return 'slow';
  return 'normal';
}

export function createInitialTempoState(): AdaptiveTempoState {
  return {
    estimatedPeriodMs: 520,
    speedBand: 'normal',
    confirmedIntervals: 0,
    lastConfirmedAtMs: null,
  };
}

/**
 * Updates the speaker's live chanting tempo from confirmed detections.
 * Adapts smoothly across slow (1.2-2.5s), normal (0.4-0.85s), and fast (0.14-0.32s) speeds.
 */
export function updateAdaptiveTempo(
  state: AdaptiveTempoState,
  confirmedCount: number,
  nowMs: number = Date.now()
): AdaptiveTempoState {
  if (confirmedCount <= 0) return state;

  if (state.lastConfirmedAtMs === null || nowMs <= state.lastConfirmedAtMs) {
    return {
      ...state,
      lastConfirmedAtMs: nowMs,
    };
  }

  const elapsedMs = nowMs - state.lastConfirmedAtMs;
  // Ignore long meditative pauses (> 5s) when estimating active repetition tempo
  if (elapsedMs > 5000) {
    return {
      ...state,
      lastConfirmedAtMs: nowMs,
    };
  }

  const observedPerChant = clampNumber(elapsedMs / confirmedCount, 120, 2400);
  const alpha = state.confirmedIntervals < 2 ? 0.5 : 0.38;
  const nextPeriod = Math.round(
    state.estimatedPeriodMs + alpha * (observedPerChant - state.estimatedPeriodMs)
  );

  return {
    estimatedPeriodMs: nextPeriod,
    speedBand: classifyChantingSpeed(nextPeriod),
    confirmedIntervals: state.confirmedIntervals + 1,
    lastConfirmedAtMs: nowMs,
  };
}

/**
 * Derives adaptive stability, echo-guard, and burst-envelope parameters dynamically from the
 * chanter's live repetition speed (no fixed cooldown intervals).
 */
export function getAdaptiveRecognitionParameters(
  tempo: AdaptiveTempoState,
  _mode: JaapMantraMode = 'radhe_radhe'
): AdaptiveRecognitionParams {
  // Unified with Sitaram's fast, responsive system for both Sitaram and Radhe:
  // 60ms first-unit stability, 0ms instant streak counting, and 160ms echo guard.
  return {
    stabilityWindowMs: DEFAULT_INTERIM_STABILITY_MS,
    duplicateEchoWindowMs: DEFAULT_DUPLICATE_WINDOW_MS,
    adaptiveMinMsPerChant: 180,
    speedBand: tempo.speedBand,
  };
}

/**
 * Computes the maximum number of "राधे" chants physically plausible in the elapsed speech window
 * using adaptive tempo + optional VAD acoustic burst counts so Google hi-IN LM auto-doubling
 * ("राधे" -> "राधे राधे") cannot fake-count while genuine fast chanting is never blocked.
 */
export function computeRadheCadenceCap(params: {
  nowMs: number;
  speechStartAtMs?: number | null;
  firstObservedAtMs?: number | null;
  lastAcceptedTimestampMs?: number | null;
  creditedCount: number;
  tempoState?: AdaptiveTempoState | null;
  vadState?: AdaptiveVadState | null;
}): number {
  const {
    nowMs,
    speechStartAtMs,
    firstObservedAtMs,
    lastAcceptedTimestampMs,
    creditedCount,
    tempoState,
    vadState,
  } = params;

  const minMsPerChant = tempoState
    ? getAdaptiveRecognitionParameters(tempoState, 'radhe_radhe').adaptiveMinMsPerChant
    : RADHE_MIN_MS_PER_CHANT;
  const graceMs = tempoState
    ? Math.round(clampNumber(minMsPerChant * 0.32, 45, RADHE_CADENCE_GRACE_MS))
    : RADHE_CADENCE_GRACE_MS;

  let timeCap = Number.POSITIVE_INFINITY;

  if (typeof speechStartAtMs === 'number' && Number.isFinite(speechStartAtMs) && nowMs >= speechStartAtMs) {
    const anchorMs =
      creditedCount === 0 &&
      typeof lastAcceptedTimestampMs === 'number' &&
      Number.isFinite(lastAcceptedTimestampMs) &&
      lastAcceptedTimestampMs > speechStartAtMs &&
      nowMs - lastAcceptedTimestampMs < 4000
        ? lastAcceptedTimestampMs
        : speechStartAtMs;
    const elapsedMs = Math.max(0, nowMs - anchorMs);
    timeCap = Math.max(1, Math.floor((elapsedMs + graceMs) / minMsPerChant));
  } else if (
    typeof firstObservedAtMs === 'number' &&
    Number.isFinite(firstObservedAtMs) &&
    nowMs >= firstObservedAtMs
  ) {
    const elapsedMs = nowMs - firstObservedAtMs + minMsPerChant;
    timeCap = Math.max(1, Math.floor((elapsedMs + graceMs) / minMsPerChant));
  } else if (
    creditedCount === 0 &&
    typeof lastAcceptedTimestampMs === 'number' &&
    Number.isFinite(lastAcceptedTimestampMs) &&
    nowMs >= lastAcceptedTimestampMs &&
    nowMs - lastAcceptedTimestampMs < 4000
  ) {
    const elapsedMs = nowMs - lastAcceptedTimestampMs;
    timeCap = Math.max(1, Math.floor((elapsedMs + graceMs) / minMsPerChant));
  }

  // If live VAD audio segmentation is active, cross-verify acoustic bursts:
  // - Single short acoustic burst (burstCount == 1) with brief duration blocks LM auto-doubling.
  // - Multiple detected acoustic bursts allow genuine ultra-fast continuous chanting without throttling!
  if (vadState && vadState.hasAudioTelemetry) {
    if (!hasVerifiedVoiceActivity(vadState)) {
      return 0;
    }
    if (vadState.burstCount === 1 && timeCap <= 2 && creditedCount === 0) {
      return 1;
    }
    if (vadState.burstCount > 1) {
      return Math.max(timeCap, vadState.burstCount);
    }
  }

  return timeCap;
}

export function processStreamingSegmentUpdate(
  state: StreamingSegmentState,
  input: {
    transcript: string;
    isFinal: boolean;
    confidence?: number | null;
    alternatives?: SpeechAlternative[];
    nowMs?: number;
    speechStartAtMs?: number | null;
  },
  options?: {
    stabilityWindowMs?: number;
    minConfidence?: number;
    mode?: JaapMantraMode;
    lastAcceptedTimestampMs?: number | null;
    tempoState?: AdaptiveTempoState | null;
    vadState?: AdaptiveVadState | null;
  }
): { delta: number; nextState: StreamingSegmentState } {
  if (state.finalized) {
    return { delta: 0, nextState: state };
  }

  const nowMs = input.nowMs ?? Date.now();
  const mode: JaapMantraMode = options?.mode ?? 'sitaram';
  const adaptiveParams = options?.tempoState
    ? getAdaptiveRecognitionParameters(options.tempoState, mode)
    : null;
  const stabilityMs =
    options?.stabilityWindowMs ??
    adaptiveParams?.stabilityWindowMs ??
    (mode === 'radhe_radhe' ? RADHE_INTERIM_STABILITY_MS : DEFAULT_INTERIM_STABILITY_MS);
  const minConf =
    options?.minConfidence ??
    (mode === 'radhe_radhe' ? RADHE_MIN_CONFIDENCE_THRESHOLD : MIN_CONFIDENCE_THRESHOLD);

  // If VAD audio telemetry explicitly reports pure background noise (zero verified voice activity),
  // suppress false triggers in Radhe mode while keeping clean finalized state.
  if (mode === 'radhe_radhe' && options?.vadState && !hasVerifiedVoiceActivity(options.vadState)) {
    return {
      delta: 0,
      nextState: {
        ...state,
        pendingCount: 0,
        pendingSinceMs: null,
        finalized: input.isFinal ? true : state.finalized,
      },
    };
  }

  const primaryParsed = parseExactMantraChain(input.transcript, mode);
  const primaryCompact = compactNormalized(primaryParsed.normalized);
  const primaryExplicitlyOther = isExplicitNonTargetForMode(primaryCompact, mode);

  let effectiveParsed = primaryParsed;
  let effectiveConfidence =
    typeof input.confidence === 'number' && Number.isFinite(input.confidence)
      ? input.confidence
      : null;

  // Check top-2 alternative ONLY for multi-syllable Sitaram when primary didn't match.
  // For short single-word "राधे", primary hypothesis ONLY prevents fake counts from similar words.
  if (
    mode !== 'radhe_radhe' &&
    effectiveParsed.completeCount === 0 &&
    !primaryExplicitlyOther &&
    Array.isArray(input.alternatives)
  ) {
    for (const alt of input.alternatives.slice(0, 2)) {
      if (!alt?.transcript) continue;
      const altParsed = parseExactMantraChain(alt.transcript, mode);
      if (altParsed.completeCount > 0) {
        effectiveParsed = altParsed;
        effectiveConfidence =
          typeof alt.confidence === 'number' && Number.isFinite(alt.confidence)
            ? alt.confidence
            : effectiveConfidence;
        break;
      }
    }
  }

  const nextFirstObservedAtMs =
    state.firstObservedAtMs != null
      ? state.firstObservedAtMs
      : effectiveParsed.completeCount > 0
        ? nowMs
        : null;

  if (input.isFinal) {
    // Final result: identical to Sitaram — require pure complete chain and acceptable confidence (>= 0.60)
    const meetsConf = effectiveConfidence === null || effectiveConfidence >= minConf;
    const validFinalCount =
      effectiveParsed.isPureComplete && meetsConf ? effectiveParsed.completeCount : 0;
    const delta = Math.max(0, validFinalCount - state.creditedCount);

    return {
      delta,
      nextState: {
        ...state,
        creditedCount: state.creditedCount + delta,
        pendingCount: 0,
        pendingSinceMs: null,
        firstObservedAtMs: nextFirstObservedAtMs,
        finalized: true,
      },
    };
  }

  // Interim result (unified Sitaram ultra-fast streaming engine for both Sitaram and Radhe):
  // If utterance contains any non-target words (e.g. "सीताराम कैसे हो" / "राधे श्याम"), cancel pending immediately!
  if (effectiveParsed.completeCount === 0) {
    return {
      delta: 0,
      nextState: {
        ...state,
        pendingCount: 0,
        pendingSinceMs: null,
        firstObservedAtMs: state.firstObservedAtMs ?? null,
      },
    };
  }

  const observedComplete = effectiveParsed.completeCount;
  if (observedComplete <= state.creditedCount) {
    return {
      delta: 0,
      nextState: {
        ...state,
        pendingCount: 0,
        pendingSinceMs: null,
      },
    };
  }

  // Ultra-fast streak path:
  // 1. User is already in an active "सीताराम" streak (creditedCount >= 1), OR
  // 2. User already started speaking the NEXT "सीताराम" (hasValidPrefixTail), OR
  // 3. 2+ uncredited complete units arrived in a rapid burst
  // => Commit immediately with 0ms delay!
  if (
    state.creditedCount >= 1 ||
    effectiveParsed.hasValidPrefixTail ||
    observedComplete - state.creditedCount >= 2
  ) {
    const delta = observedComplete - state.creditedCount;
    return {
      delta,
      nextState: {
        ...state,
        creditedCount: observedComplete,
        pendingCount: 0,
        pendingSinceMs: null,
      },
    };
  }

  // First "सीताराम" of a fresh segment on interim: commit after ultra-short stability window (~60ms)
  // so accidental conversation starts ("सीताराम कैसे हो") cancel cleanly while chanting feels instant.
  if (state.pendingCount === observedComplete && state.pendingSinceMs !== null) {
    if (nowMs - state.pendingSinceMs >= stabilityMs) {
      const delta = observedComplete - state.creditedCount;
      return {
        delta,
        nextState: {
          ...state,
          creditedCount: observedComplete,
          pendingCount: 0,
          pendingSinceMs: null,
        },
      };
    }
    return { delta: 0, nextState: state };
  }

  return {
    delta: 0,
    nextState: {
      ...state,
      pendingCount: observedComplete,
      pendingSinceMs: nowMs,
    },
  };
}

/**
 * Commits a pending interim count once its stability timer elapses (used by 180ms UI/service timer).
 */
export function flushPendingInterimSegment(
  state: StreamingSegmentState,
  nowMs: number = Date.now(),
  stabilityWindowMs: number = DEFAULT_INTERIM_STABILITY_MS
): { delta: number; nextState: StreamingSegmentState } {
  if (
    state.finalized ||
    state.pendingSinceMs === null ||
    state.pendingCount <= state.creditedCount
  ) {
    return { delta: 0, nextState: state };
  }

  if (nowMs - state.pendingSinceMs < stabilityWindowMs) {
    return { delta: 0, nextState: state };
  }

  const delta = state.pendingCount - state.creditedCount;
  return {
    delta,
    nextState: {
      ...state,
      creditedCount: state.pendingCount,
      pendingCount: 0,
      pendingSinceMs: null,
    },
  };
}

/**
 * Evaluates a streaming segment update AND enforces cross-segment / cross-restart duplicate
 * protection (preventing Chrome Android continuous-mode echo & recognizer-restart double counts).
 */
export function processStreamingSegmentWithDuplicateGuard(
  state: StreamingSegmentState,
  guard: DuplicateGuardState,
  input: {
    transcript: string;
    isFinal: boolean;
    confidence?: number | null;
    alternatives?: SpeechAlternative[];
    nowMs?: number;
    speechStartAtMs?: number | null;
  },
  options?: {
    stabilityWindowMs?: number;
    minConfidence?: number;
    duplicateWindowMs?: number;
    mode?: JaapMantraMode;
    tempoState?: AdaptiveTempoState | null;
    vadState?: AdaptiveVadState | null;
  }
): {
  delta: number;
  nextState: StreamingSegmentState;
  nextGuard: DuplicateGuardState;
  rejectedAsDuplicate: boolean;
} {
  const nowMs = input.nowMs ?? Date.now();
  const mode: JaapMantraMode = options?.mode ?? 'sitaram';
  const adaptiveParams = options?.tempoState
    ? getAdaptiveRecognitionParameters(options.tempoState, mode)
    : null;
  const duplicateWindowMs =
    options?.duplicateWindowMs ??
    adaptiveParams?.duplicateEchoWindowMs ??
    (mode === 'radhe_radhe' ? RADHE_DUPLICATE_WINDOW_MS : DEFAULT_DUPLICATE_WINDOW_MS);

  const wasFreshSegment = state.creditedCount === 0;
  const { delta, nextState } = processStreamingSegmentUpdate(state, input, {
    ...options,
    lastAcceptedTimestampMs: guard.lastAcceptedTimestampMs,
  });

  if (delta <= 0) {
    return {
      delta: 0,
      nextState,
      nextGuard: guard,
      rejectedAsDuplicate: false,
    };
  }

  // Enforce duplicate guard when a fresh segment tries to credit right after a previously
  // accepted segment (blocks Chrome Android duplicate result indices & restart echoes).
  if (
    wasFreshSegment &&
    guard.lastAcceptedTimestampMs !== null &&
    nowMs >= guard.lastAcceptedTimestampMs &&
    nowMs - guard.lastAcceptedTimestampMs < duplicateWindowMs
  ) {
    return {
      delta: 0,
      nextState: {
        ...nextState,
        creditedCount: state.creditedCount,
      },
      nextGuard: guard,
      rejectedAsDuplicate: true,
    };
  }

  return {
    delta,
    nextState,
    nextGuard: {
      lastAcceptedTimestampMs: nowMs,
      lastAcceptedUtteranceId: state.segmentKey,
      lastAcceptedNormalized: normalizeDevanagariUtterance(input.transcript),
    },
    rejectedAsDuplicate: false,
  };
}

/**
 * Formats an epoch timestamp into local YYYY-MM-DD date string.
 */
export function getLocalDateKey(epochMs: number = Date.now()): string {
  const d = new Date(epochMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Computes ISO week key (YYYY-Www) and Monday..Sunday range label for a YYYY-MM-DD date.
 */
export function getWeekBucketInfo(dateKey: string): { key: string; label: string } {
  const parts = dateKey.split('-').map(Number);
  const year = parts[0] || 2026;
  const month = (parts[1] || 1) - 1;
  const day = parts[2] || 1;
  const d = new Date(year, month, day);
  const dayOfWeek = (d.getDay() + 6) % 7;
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - dayOfWeek);
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);

  const thursday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 3);
  const jan1 = new Date(thursday.getFullYear(), 0, 1);
  const weekNum = Math.ceil(((thursday.getTime() - jan1.getTime()) / 86400000 + 1) / 7);
  const key = `${thursday.getFullYear()}-W${String(weekNum).padStart(2, '0')}`;

  const fmt = (dt: Date) =>
    `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  return {
    key,
    label: `${fmt(monday)} – ${fmt(sunday)}`,
  };
}

/**
 * Aggregates completed Jaap sessions into Daily, Weekly, and Monthly history buckets.
 * Strictly filters by ownerUid when provided so User A can never see User B's records.
 */
export function aggregateJaapHistory(
  sessions: JaapSessionRecord[],
  ownerUid?: string
): JaapHistorySummary {
  const filtered = (sessions || [])
    .filter((s) => {
      if (!s || s.recognizedCount < 0) return false;
      if (ownerUid && s.ownerUid !== ownerUid) return false;
      return true;
    })
    .slice()
    .sort((a, b) => b.startTime - a.startTime);

  const dailyMap = new Map<string, JaapHistoryBucket>();
  const weeklyMap = new Map<string, JaapHistoryBucket>();
  const monthlyMap = new Map<string, JaapHistoryBucket>();

  for (const session of filtered) {
    const dateKey = session.date || getLocalDateKey(session.startTime);
    const weekInfo = getWeekBucketInfo(dateKey);
    const monthKey = dateKey.slice(0, 7);

    const addToBucket = (map: Map<string, JaapHistoryBucket>, key: string, label: string) => {
      const existing = map.get(key);
      if (existing) {
        existing.totalJaap += session.recognizedCount;
        existing.totalDurationSeconds += Math.max(0, session.durationSeconds);
        existing.sessionCount += 1;
        existing.sessions.push(session);
      } else {
        map.set(key, {
          key,
          label,
          totalJaap: session.recognizedCount,
          totalDurationSeconds: Math.max(0, session.durationSeconds),
          sessionCount: 1,
          sessions: [session],
        });
      }
    };

    addToBucket(dailyMap, dateKey, dateKey);
    addToBucket(weeklyMap, weekInfo.key, weekInfo.label);
    addToBucket(monthlyMap, monthKey, monthKey);
  }

  const sortDesc = (a: JaapHistoryBucket, b: JaapHistoryBucket) => b.key.localeCompare(a.key);

  return {
    daily: Array.from(dailyMap.values()).sort(sortDesc),
    weekly: Array.from(weeklyMap.values()).sort(sortDesc),
    monthly: Array.from(monthlyMap.values()).sort(sortDesc),
  };
}

/**
 * Computes dashboard totals combining persisted completed sessions + live active session count.
 */
export function computeJaapDashboardTotals(params: {
  sessions: JaapSessionRecord[];
  ownerUid: string;
  currentSessionCount: number;
  dailyTarget: number;
  todayDateKey?: string;
}): JaapDashboardTotals {
  const todayKey = params.todayDateKey || getLocalDateKey();
  const monthPrefix = todayKey.slice(0, 7);
  const safeTarget = Math.max(1, Math.floor(params.dailyTarget || DEFAULT_DAILY_TARGET));
  const ownSessions = (params.sessions || []).filter((s) => s && s.ownerUid === params.ownerUid);

  const persistedTotal = ownSessions.reduce((acc, s) => acc + Math.max(0, s.recognizedCount), 0);
  const persistedToday = ownSessions
    .filter((s) => (s.date || getLocalDateKey(s.startTime)) === todayKey)
    .reduce((acc, s) => acc + Math.max(0, s.recognizedCount), 0);
  const persistedMonthly = ownSessions
    .filter((s) => (s.date || getLocalDateKey(s.startTime)).slice(0, 7) === monthPrefix)
    .reduce((acc, s) => acc + Math.max(0, s.recognizedCount), 0);

  const live = Math.max(0, Math.floor(params.currentSessionCount || 0));
  const totalJaapCount = persistedTotal + live;
  const todayJaapCount = persistedToday + live;
  const monthlyJaapCount = persistedMonthly + live;
  const progressPercent = Math.min(100, Math.round((todayJaapCount / safeTarget) * 100));

  return {
    totalJaapCount,
    todayJaapCount,
    monthlyJaapCount,
    currentSessionCount: live,
    dailyTarget: safeTarget,
    progressPercent,
  };
}

/**
 * Formats seconds into mm:ss or hh:mm:ss cleanly.
 */
export function formatJaapDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * Applies a recognized delta while strictly capping the session at `malaLimit` (108),
 * so fast bursts never overshoot 108 and auto-stop triggers cleanly on the 108th Jaap.
 */
export function applySessionDeltaWithMalaCap(
  currentCount: number,
  delta: number,
  malaLimit: number = MALA_AUTO_STOP_COUNT
): {
  nextCount: number;
  appliedDelta: number;
  reachedMalaLimit: boolean;
} {
  const safeCurrent = Math.max(0, Math.floor(currentCount || 0));
  const safeDelta = Math.max(0, Math.floor(delta || 0));
  const safeLimit = Math.max(1, Math.floor(malaLimit || MALA_AUTO_STOP_COUNT));

  if (safeCurrent >= safeLimit) {
    return {
      nextCount: safeLimit,
      appliedDelta: 0,
      reachedMalaLimit: true,
    };
  }

  const remaining = safeLimit - safeCurrent;
  const appliedDelta = Math.min(safeDelta, remaining);
  const nextCount = safeCurrent + appliedDelta;

  return {
    nextCount,
    appliedDelta,
    reachedMalaLimit: nextCount >= safeLimit,
  };
}

/**
 * Strips the already-counted prefix emitted by Android mobile Chrome's `continuous = true`
 * SpeechRecognition quirk where `results[i]` cumulatively repeats `results[i - 1]`
 * (e.g., `results[0] = "राधे"`, `results[1] = "राधे राधे"`, `results[2] = "राधे राधे राधे"`).
 * Keeping `continuous = true` + stripping the cumulative prefix keeps the mic continuously ON
 * (zero repeated mic ON/OFF toggling) while counting strictly +1 per chant instead of 1+2+3=6.
 */
export function extractIncrementalAndroidChromeTranscript(params: {
  currentTranscript: string;
  previousFinalTranscript: string | null | undefined;
  previousFinalAtMs?: number | null;
  nowMs?: number;
  duplicateEchoWindowMs?: number;
}): string {
  const {
    currentTranscript,
    previousFinalTranscript,
    previousFinalAtMs = null,
    nowMs = Date.now(),
    duplicateEchoWindowMs = 200,
  } = params;

  const currNorm = normalizeDevanagariUtterance(currentTranscript);
  const prevNorm = normalizeDevanagariUtterance(previousFinalTranscript || '');
  if (!currNorm || !prevNorm) return currentTranscript;

  if (currNorm === prevNorm) {
    // Only an immediate back-to-back duplicate echo (< duplicateEchoWindowMs, e.g. < 200ms)
    // is stripped; genuine consecutive chants (e.g. 250ms-800ms apart) are always preserved.
    if (previousFinalAtMs === null || Math.max(0, nowMs - previousFinalAtMs) < duplicateEchoWindowMs) {
      return '';
    }
    return currentTranscript;
  }

  if (currNorm.startsWith(`${prevNorm} `)) {
    return currNorm.slice(prevNorm.length).trim();
  }
  if (currNorm.startsWith(prevNorm)) {
    const suffix = currNorm.slice(prevNorm.length).trim();
    // Only treat as a concatenated cumulative chain (e.g. "राधेराधे") when the remainder
    // starts a new complete unit—never slice off a combining diacritic (e.g. "राधे" + "ं" = "राधें").
    if (SINGLE_RADHE_UNIT_REGEX.test(suffix) || SINGLE_SITARAM_UNIT_REGEX.test(suffix)) {
      return suffix;
    }
  }

  return currentTranscript;
}

/**
 * Computes a calm, anti-thrash restart delay when Web SpeechRecognition fires `onend`.
 * Prevents rapid-fire mic ON/OFF blinking when the browser hits `no-speech`, `aborted`,
 * or mic contention while keeping continuous chanting smooth after normal long sessions.
 */
export function computeRecognizerRestartDelayMs(params: {
  mode: JaapMantraMode;
  runDurationMs: number;
  consecutiveQuickEnds: number;
  lastError?: string | null;
}): { delayMs: number; nextQuickEnds: number } {
  const { mode, runDurationMs, consecutiveQuickEnds, lastError } = params;
  const safeQuick = Math.max(0, Math.floor(consecutiveQuickEnds || 0));
  const safeDuration = Math.max(0, runDurationMs || 0);

  if (lastError === 'aborted') {
    const nextQuickEnds = Math.min(safeQuick + 1, 5);
    return {
      delayMs: Math.min(2000, 600 + nextQuickEnds * 250),
      nextQuickEnds,
    };
  }

  if (safeDuration < 1200) {
    const nextQuickEnds = Math.min(safeQuick + 1, 5);
    return {
      delayMs: Math.min(2000, 350 + nextQuickEnds * 300),
      nextQuickEnds,
    };
  }

  return {
    delayMs: 120,
    nextQuickEnds: 0,
  };
}

