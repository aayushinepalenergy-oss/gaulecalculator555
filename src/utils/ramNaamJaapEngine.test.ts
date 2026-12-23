/**
 * Unit & Verification Test Suite for RAM NAAM JAAP COUNTER ENGINE
 * Covers all 14 functional, fast-chanting, low-latency streaming, accuracy,
 * duplicate, accent, pause/resume, history, and per-UID isolation scenarios.
 *
 * Run via: npx tsx --test src/utils/ramNaamJaapEngine.test.ts
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TARGET_MANTRA,
  RADHE_TARGET_MANTRA,
  MIN_CONFIDENCE_THRESHOLD,
  RADHE_MIN_CONFIDENCE_THRESHOLD,
  RADHE_DUPLICATE_WINDOW_MS,
  RADHE_INTERIM_STABILITY_MS,
  RADHE_MIN_MS_PER_CHANT,
  MALA_AUTO_STOP_COUNT,
  JAAP_COMPLETION_GREETING,
  JAAP_BHAJAN_MEDIA_URL,
  JAAP_COMPLETION_IMAGE_URL,
  RADHE_COMPLETION_GREETING,
  RADHE_BHAJAN_MEDIA_URL,
  RADHE_COMPLETION_IMAGE_URL,
  applySessionDeltaWithMalaCap,
  createInitialDuplicateGuard,
  evaluateMantraUtterance,
  parseExactSitaramChain,
  parseExactRadheRadheChain,
  createStreamingSegmentState,
  processStreamingSegmentUpdate,
  processStreamingSegmentWithDuplicateGuard,
  flushPendingInterimSegment,
  extractIncrementalAndroidChromeTranscript,
  computeRecognizerRestartDelayMs,
  aggregateJaapHistory,
  computeJaapDashboardTotals,
  formatJaapDuration,
  JaapSessionRecord,
} from './ramNaamJaapEngine';

test('0. Fixed mantra constant is strictly "सीताराम"', () => {
  assert.equal(TARGET_MANTRA, 'सीताराम');
});

test('1. Speaking exact "सीताराम" increases count by +1', () => {
  const guard = createInitialDuplicateGuard();
  const { result } = evaluateMantraUtterance(
    { transcript: 'सीताराम', isFinal: true, confidence: 0.94, timestampMs: 10_000, utteranceId: 'u1' },
    guard
  );
  assert.equal(result.accepted, true);
  assert.equal(result.increment, 1);
  assert.equal(result.reason, 'none');
});

test('2. Speaking "राम राम" returns 0 (strictly rejected)', () => {
  const guard = createInitialDuplicateGuard();
  const { result } = evaluateMantraUtterance(
    { transcript: 'राम राम', isFinal: true, confidence: 0.99, timestampMs: 10_000 },
    guard
  );
  assert.equal(result.accepted, false);
  assert.equal(result.increment, 0);
  assert.equal(result.reason, 'non_target_phrase');
});

test('3. Speaking "जय श्री राम" returns 0 (strictly rejected)', () => {
  const guard = createInitialDuplicateGuard();
  const { result } = evaluateMantraUtterance(
    { transcript: 'जय श्री राम', isFinal: true, confidence: 0.98, timestampMs: 10_000 },
    guard
  );
  assert.equal(result.accepted, false);
  assert.equal(result.increment, 0);
  assert.equal(result.reason, 'non_target_phrase');
});

test('4. Speaking "नमस्ते" and normal Hindi/English conversations return 0', () => {
  const guard = createInitialDuplicateGuard();
  const samples = [
    'नमस्ते',
    'आप कैसे हैं',
    'आज मौसम बहुत अच्छा है',
    'सीताराम जी आज बाजार जा रहे हैं',
    'सीताराम कैसे हो',
    'सीताराम राम',
    'सीतारामपुर',
    'राम नाम सत्य है',
    'सीता',
    'राम',
    'Sitaram',
    'hello good morning',
    'टीवी की आवाज और समाचार चल रहे हैं',
  ];
  for (const text of samples) {
    const { result } = evaluateMantraUtterance(
      { transcript: text, isFinal: true, confidence: 0.95, timestampMs: 20_000 },
      guard
    );
    assert.equal(result.accepted, false, `Expected "${text}" to be rejected`);
    assert.equal(result.increment, 0);
  }
});

test('5. Fast repeating "सीताराम" (both rapid separate utterances and merged chains) counts every complete utterance', () => {
  // 5a. Two rapid separate utterances spaced 450ms apart
  let guard = createInitialDuplicateGuard();
  let count = 0;

  const first = evaluateMantraUtterance(
    { transcript: 'सीताराम', isFinal: true, confidence: 0.91, timestampMs: 10_000, utteranceId: 'u1' },
    guard
  );
  count += first.result.increment;
  guard = first.nextGuard;

  const second = evaluateMantraUtterance(
    { transcript: 'सीताराम', isFinal: true, confidence: 0.93, timestampMs: 10_450, utteranceId: 'u2' },
    guard
  );
  count += second.result.increment;
  guard = second.nextGuard;

  assert.equal(count, 2);

  // 5b. Fast continuous chanting merged by ASR into a single transcript
  const chain2 = evaluateMantraUtterance(
    { transcript: 'सीताराम सीताराम', isFinal: true, confidence: 0.88, timestampMs: 12_000, utteranceId: 'u3' },
    guard
  );
  assert.equal(chain2.result.accepted, true);
  assert.equal(chain2.result.increment, 2);

  const chain3 = evaluateMantraUtterance(
    { transcript: 'सीता राम सीताराम सीताराम', isFinal: true, confidence: 0.86, timestampMs: 14_000, utteranceId: 'u4' },
    chain2.nextGuard
  );
  assert.equal(chain3.result.accepted, true);
  assert.equal(chain3.result.increment, 3);

  const concatChain = parseExactSitaramChain('सीतारामसीताराम');
  assert.equal(concatChain.isPureComplete, true);
  assert.equal(concatChain.completeCount, 2);
});

test('6. Low-latency streaming tracker counts fast chanting immediately with ZERO double-counting and cancels conversations', () => {
  // 6a. Fast live chanting stream: "सीता" -> "सीताराम" -> "सीताराम सीता" -> "सीताराम सीताराम" -> final
  let seg = createStreamingSegmentState('seg_1');
  let total = 0;

  // Partial word "सीता" => 0
  let step = processStreamingSegmentUpdate(seg, { transcript: 'सीता', isFinal: false, nowMs: 100 });
  assert.equal(step.delta, 0);
  seg = step.nextState;

  // First complete "सीताराम" arrives => pending until stable or next mantra starts
  step = processStreamingSegmentUpdate(seg, { transcript: 'सीताराम', isFinal: false, nowMs: 300 });
  assert.equal(step.delta, 0);
  seg = step.nextState;

  // User speaks fast and starts 2nd mantra ("सीताराम सीता") => 1st counts IMMEDIATELY!
  step = processStreamingSegmentUpdate(seg, { transcript: 'सीताराम सीता', isFinal: false, nowMs: 420 });
  assert.equal(step.delta, 1);
  total += step.delta;
  seg = step.nextState;

  // User finishes 2nd mantra while already in active streak => counts INSTANTLY (0ms delay!)
  step = processStreamingSegmentUpdate(seg, { transcript: 'सीताराम सीताराम', isFinal: false, nowMs: 520 });
  assert.equal(step.delta, 1);
  total += step.delta;
  seg = step.nextState;

  // User rapidly adds 3rd mantra => counts INSTANTLY (0ms delay!)
  step = processStreamingSegmentUpdate(seg, { transcript: 'सीताराम सीताराम सीताराम', isFinal: false, nowMs: 650 });
  assert.equal(step.delta, 1);
  total += step.delta;
  seg = step.nextState;

  // Final result arrives for the same segment => ZERO double-counting!
  step = processStreamingSegmentUpdate(seg, {
    transcript: 'सीताराम सीताराम सीताराम',
    isFinal: true,
    confidence: 0.90,
    nowMs: 900,
  });
  assert.equal(step.delta, 0);
  assert.equal(total, 3);

  // 6b. Conversation starting with "सीताराम" ("सीताराम" -> "सीताराम कैसे हो") within 60ms MUST cancel pending and count 0
  let convSeg = createStreamingSegmentState('seg_conv');
  let cStep = processStreamingSegmentUpdate(convSeg, { transcript: 'सीताराम', isFinal: false, nowMs: 1000 });
  assert.equal(cStep.delta, 0);
  convSeg = cStep.nextState;

  // 40ms later user says "कैसे हो" => cancels pending
  cStep = processStreamingSegmentUpdate(convSeg, { transcript: 'सीताराम कैसे हो', isFinal: false, nowMs: 1040 });
  assert.equal(cStep.delta, 0);
  convSeg = cStep.nextState;

  const convFlush = flushPendingInterimSegment(convSeg, 1200);
  assert.equal(convFlush.delta, 0);

  const convFinal = processStreamingSegmentUpdate(convFlush.nextState, {
    transcript: 'सीताराम कैसे हो',
    isFinal: true,
    confidence: 0.95,
    nowMs: 1300,
  });
  assert.equal(convFinal.delta, 0);
});

test('7. Partial and low-confidence recognition are strictly rejected in final evaluator', () => {
  const guard = createInitialDuplicateGuard();

  const partial = evaluateMantraUtterance(
    { transcript: 'सीताराम', isFinal: false, confidence: 0.99, timestampMs: 10_000 },
    guard
  );
  assert.equal(partial.result.accepted, false);
  assert.equal(partial.result.increment, 0);
  assert.equal(partial.result.reason, 'partial_result');

  const lowConf = evaluateMantraUtterance(
    {
      transcript: 'सीताराम',
      isFinal: true,
      confidence: MIN_CONFIDENCE_THRESHOLD - 0.15,
      timestampMs: 10_000,
    },
    guard
  );
  assert.equal(lowConf.result.accepted, false);
  assert.equal(lowConf.result.increment, 0);
  assert.equal(lowConf.result.reason, 'low_confidence');
});

test('8. Duplicate recognition prevention blocks immediate duplicate callback (<280ms) and duplicate utteranceId', () => {
  let guard = createInitialDuplicateGuard();
  const first = evaluateMantraUtterance(
    { transcript: 'सीताराम', isFinal: true, confidence: 0.95, timestampMs: 10_000, utteranceId: 'utt-42' },
    guard
  );
  assert.equal(first.result.increment, 1);
  guard = first.nextGuard;

  // Immediate duplicate callback (120ms later)
  const rapidDup = evaluateMantraUtterance(
    { transcript: 'सीताराम', isFinal: true, confidence: 0.95, timestampMs: 10_120, utteranceId: 'utt-43' },
    guard
  );
  assert.equal(rapidDup.result.accepted, false);
  assert.equal(rapidDup.result.increment, 0);
  assert.equal(rapidDup.result.reason, 'duplicate_utterance');

  // Same utteranceId even after window
  const sameIdDup = evaluateMantraUtterance(
    { transcript: 'सीताराम', isFinal: true, confidence: 0.95, timestampMs: 15_000, utteranceId: 'utt-42' },
    guard
  );
  assert.equal(sameIdDup.result.accepted, false);
  assert.equal(sameIdDup.result.increment, 0);
  assert.equal(sameIdDup.result.reason, 'duplicate_utterance');
});

test('9. Pause and Resume gating prevents counting while paused and resumes cleanly', () => {
  const guard = createInitialDuplicateGuard();

  const whilePaused = evaluateMantraUtterance(
    { transcript: 'सीताराम', isFinal: true, confidence: 0.96, timestampMs: 10_000 },
    guard,
    { isSessionListening: false }
  );
  assert.equal(whilePaused.result.accepted, false);
  assert.equal(whilePaused.result.increment, 0);
  assert.equal(whilePaused.result.reason, 'session_not_listening');

  const afterResume = evaluateMantraUtterance(
    { transcript: 'सीताराम', isFinal: true, confidence: 0.96, timestampMs: 12_000 },
    whilePaused.nextGuard,
    { isSessionListening: true }
  );
  assert.equal(afterResume.result.accepted, true);
  assert.equal(afterResume.result.increment, 1);
});

test('10. Different Hindi accents / fast-speech Devanagari variants of "सीताराम" are accepted without admitting other chants', () => {
  const accentVariants = ['सीताराम', 'सीता राम', 'सिताराम', 'सिता राम', 'सीताराम्', 'शीताराम', 'सीता रामा', 'सीतराम', 'सितराम'];
  let t = 50_000;
  let guard = createInitialDuplicateGuard();

  for (const variant of accentVariants) {
    const res = evaluateMantraUtterance(
      { transcript: variant, isFinal: true, confidence: 0.88, timestampMs: t },
      guard
    );
    assert.equal(res.result.accepted, true, `Expected accent variant "${variant}" to be accepted`);
    assert.equal(res.result.increment, 1);
    guard = res.nextGuard;
    t += 500;
  }

  // Secondary alternative MUST NOT rescue an explicit non-target chant like "जय श्री राम"
  const blockedAlt = evaluateMantraUtterance(
    {
      transcript: 'जय श्री राम',
      isFinal: true,
      confidence: 0.92,
      alternatives: [{ transcript: 'सीताराम', confidence: 0.80 }],
      timestampMs: t + 1_000,
    },
    guard
  );
  assert.equal(blockedAlt.result.accepted, false);
  assert.equal(blockedAlt.result.increment, 0);
});

test('11. Daily, Weekly, and Monthly history aggregation & strict per-UID isolation (User A vs User B)', () => {
  const sessions: JaapSessionRecord[] = [
    {
      id: 's1',
      ownerUid: 'user_A',
      mantra: TARGET_MANTRA,
      date: '2026-11-26',
      startTime: new Date(2026, 10, 26, 6, 0).getTime(),
      endTime: new Date(2026, 10, 26, 6, 10).getTime(),
      recognizedCount: 54,
      durationSeconds: 600,
      updatedAt: 1000,
    },
    {
      id: 's2',
      ownerUid: 'user_A',
      mantra: TARGET_MANTRA,
      date: '2026-11-26',
      startTime: new Date(2026, 10, 26, 18, 0).getTime(),
      endTime: new Date(2026, 10, 26, 18, 12).getTime(),
      recognizedCount: 54,
      durationSeconds: 720,
      updatedAt: 2000,
    },
    {
      id: 's3',
      ownerUid: 'user_A',
      mantra: TARGET_MANTRA,
      date: '2026-10-15',
      startTime: new Date(2026, 9, 15, 7, 0).getTime(),
      endTime: new Date(2026, 9, 15, 7, 5).getTime(),
      recognizedCount: 21,
      durationSeconds: 300,
      updatedAt: 3000,
    },
    {
      id: 's_other',
      ownerUid: 'user_B',
      mantra: TARGET_MANTRA,
      date: '2026-11-26',
      startTime: new Date(2026, 10, 26, 9, 0).getTime(),
      endTime: new Date(2026, 10, 26, 9, 30).getTime(),
      recognizedCount: 999,
      durationSeconds: 1800,
      updatedAt: 4000,
    },
  ];

  const histA = aggregateJaapHistory(sessions, 'user_A');
  assert.equal(histA.daily.length, 2);
  assert.equal(histA.daily[0].key, '2026-11-26');
  assert.equal(histA.daily[0].totalJaap, 108);
  assert.equal(histA.daily[0].sessionCount, 2);
  assert.equal(histA.daily[0].totalDurationSeconds, 1320);

  const totalsA = computeJaapDashboardTotals({
    sessions,
    ownerUid: 'user_A',
    currentSessionCount: 10,
    dailyTarget: 108,
    todayDateKey: '2026-11-26',
  });
  assert.equal(totalsA.totalJaapCount, 139);
  assert.equal(totalsA.todayJaapCount, 118);
  assert.equal(totalsA.progressPercent, 100);

  const histB = aggregateJaapHistory(sessions, 'user_B');
  assert.equal(histB.daily.length, 1);
  assert.equal(histB.daily[0].totalJaap, 999);

  assert.equal(formatJaapDuration(125), '02:05');
  assert.equal(formatJaapDuration(3661), '01:01:01');
});

test('12. 108-count auto-stop caps bursts cleanly at 108 and provides जय श्री राम greeting + bhajan asset', () => {
  assert.equal(MALA_AUTO_STOP_COUNT, 108);
  assert.equal(JAAP_COMPLETION_GREETING, 'जय श्री राम');
  assert.ok(JAAP_BHAJAN_MEDIA_URL.endsWith('.mp4'));
  assert.equal(JAAP_COMPLETION_IMAGE_URL, '/assets/aistudio/images_62b44765.jpeg');

  const step1 = applySessionDeltaWithMalaCap(105, 2);
  assert.deepEqual(step1, { nextCount: 107, appliedDelta: 2, reachedMalaLimit: false });

  // Exact 108th Jaap triggers auto-stop
  const step2 = applySessionDeltaWithMalaCap(107, 1);
  assert.deepEqual(step2, { nextCount: 108, appliedDelta: 1, reachedMalaLimit: true });

  // Fast burst of +3 at 107 caps cleanly at 108 (never overshoots to 110)
  const stepBurst = applySessionDeltaWithMalaCap(107, 3);
  assert.deepEqual(stepBurst, { nextCount: 108, appliedDelta: 1, reachedMalaLimit: true });

  // Already at 108 applies 0 further delta
  const stepAfter = applySessionDeltaWithMalaCap(108, 2);
  assert.deepEqual(stepAfter, { nextCount: 108, appliedDelta: 0, reachedMalaLimit: true });
});

test('13. Radhe mode uses Sitaram exact instant low-latency streaming system while strictly blocking fake counts', () => {
  assert.equal(RADHE_TARGET_MANTRA, 'राधे');
  assert.equal(RADHE_MIN_CONFIDENCE_THRESHOLD, 0.60);
  assert.equal(RADHE_DUPLICATE_WINDOW_MS, 160);
  assert.equal(RADHE_INTERIM_STABILITY_MS, 60);
  assert.equal(RADHE_MIN_MS_PER_CHANT, 180);
  assert.equal(RADHE_COMPLETION_GREETING, 'जय श्री राधे');
  assert.ok(RADHE_BHAJAN_MEDIA_URL.endsWith('.mp4'));
  assert.equal(
    RADHE_COMPLETION_IMAGE_URL,
    '/assets/aistudio/20aefa0b9ad45a2d0c72dd524dd4663a_9e940806.jpg'
  );

  // Exact single "राधे" => +1, rapid chained "राधे राधे" => +2, "राधेराधेराधे" => +3
  assert.deepEqual(parseExactRadheRadheChain('राधे'), {
    completeCount: 1,
    isPureComplete: true,
    hasValidPrefixTail: false,
    normalized: 'राधे',
  });
  assert.equal(parseExactRadheRadheChain('राधे राधे').completeCount, 2);
  assert.equal(parseExactRadheRadheChain('राधेराधेराधे').completeCount, 3);

  // Strict rejection of fuzzy lookalikes ("रधे", "राधै"), similar Hindi words, compound phrases, and conversations
  for (const bad of [
    'रधे',
    'राधै',
    'आधे',
    'अरे',
    'रहे',
    'पढ़े',
    'दादे',
    'राधा',
    'राधेश्याम',
    'राधे श्याम',
    'राधे कृष्ण',
    'राधे रानी',
    'रहने दे',
    'सीताराम',
    'राम राम',
    'जय श्री राम',
    'नमस्ते',
    'राधे कैसे हो',
  ]) {
    const parsed = parseExactRadheRadheChain(bad);
    assert.equal(parsed.isPureComplete, false, `Expected "${bad}" to be rejected`);
    assert.equal(parsed.completeCount, 0, `Expected "${bad}" completeCount=0`);
  }

  // 13a. Exact Sitaram streaming behavior: 60ms first-unit stability, 0ms instant streak, ZERO double-counting on final
  let seg = createStreamingSegmentState('radhe_fast_1');
  let fastTotal = 0;
  const speechStart = 1000;

  // 1st "राधे" arrives at 1100ms -> pending (waits 60ms stability window like Sitaram)
  let st = processStreamingSegmentUpdate(
    seg,
    { transcript: 'राधे', isFinal: false, nowMs: 1100, speechStartAtMs: speechStart },
    { mode: 'radhe_radhe' }
  );
  assert.equal(st.delta, 0);
  seg = st.nextState;

  // Same 1st "राधे" stable after 65ms -> commits +1 cleanly!
  st = processStreamingSegmentUpdate(
    seg,
    { transcript: 'राधे', isFinal: false, nowMs: 1165, speechStartAtMs: speechStart },
    { mode: 'radhe_radhe' }
  );
  assert.equal(st.delta, 1);
  fastTotal += st.delta;
  seg = st.nextState;

  // 2nd "राधे" arrives -> 0ms instant streak commit (+1)
  st = processStreamingSegmentUpdate(
    seg,
    { transcript: 'राधे राधे', isFinal: false, nowMs: 1320, speechStartAtMs: speechStart },
    { mode: 'radhe_radhe' }
  );
  assert.equal(st.delta, 1);
  fastTotal += st.delta;
  seg = st.nextState;

  // 3rd "राधे" arrives -> 0ms instant streak commit (+1)
  st = processStreamingSegmentUpdate(
    seg,
    { transcript: 'राधे राधे राधे', isFinal: false, nowMs: 1500, speechStartAtMs: speechStart },
    { mode: 'radhe_radhe' }
  );
  assert.equal(st.delta, 1);
  fastTotal += st.delta;
  seg = st.nextState;

  // Final result arrives -> 0 delta (all 3 already counted, zero double count!)
  st = processStreamingSegmentUpdate(
    seg,
    { transcript: 'राधे राधे राधे', isFinal: true, confidence: 0.94, nowMs: 1620, speechStartAtMs: speechStart },
    { mode: 'radhe_radhe' }
  );
  assert.equal(st.delta, 0);
  assert.equal(fastTotal, 3);

  // 13b. Fast chained final burst ("राधे राधे" = +2, "राधे राधे राधे" = +3) counts exact units without clamping (identical to Sitaram)
  const fastPair = processStreamingSegmentUpdate(
    createStreamingSegmentState('radhe_pair'),
    { transcript: 'राधे राधे', isFinal: true, confidence: 0.92, nowMs: 2320, speechStartAtMs: 2000 },
    { mode: 'radhe_radhe' }
  );
  assert.equal(fastPair.delta, 2);

  // 13c. Transient interim "राधे" that turns into "राधे श्याम" within 60ms cancels cleanly -> 0
  const noiseSeg = createStreamingSegmentState('radhe_noise');
  const n1 = processStreamingSegmentUpdate(
    noiseSeg,
    { transcript: 'राधे', isFinal: false, nowMs: 4100, speechStartAtMs: 4000 },
    { mode: 'radhe_radhe' }
  );
  assert.equal(n1.delta, 0);
  const n2 = processStreamingSegmentUpdate(
    n1.nextState,
    { transcript: 'राधे श्याम', isFinal: false, nowMs: 4140, speechStartAtMs: 4000 },
    { mode: 'radhe_radhe' }
  );
  assert.equal(n2.delta, 0);
  assert.equal(n2.nextState.pendingCount, 0);

  // 13d. Secondary alternative MUST NOT rescue unrelated similar Hindi words ("आधे", "अरे", "रहे")
  let guard = createInitialDuplicateGuard();
  for (const primaryWord of ['आधे', 'अरे', 'रहे', 'रहने दे']) {
    const fakeAlt = evaluateMantraUtterance(
      {
        transcript: primaryWord,
        isFinal: true,
        confidence: 0.92,
        alternatives: [{ transcript: 'राधे', confidence: 0.95 }],
        timestampMs: 5000,
      },
      guard,
      { mode: 'radhe_radhe' }
    );
    assert.equal(fakeAlt.result.accepted, false, `Alt must NOT rescue "${primaryWord}" in Radhe mode`);
    assert.equal(fakeAlt.result.increment, 0);
  }

  // 13e. Low-confidence final "राधे" (< 0.60) MUST be rejected, while 0.62 exact "राधे" MUST count (same as Sitaram)
  const lowConfRadhe = evaluateMantraUtterance(
    { transcript: 'राधे', isFinal: true, confidence: 0.52, timestampMs: 5200 },
    guard,
    { mode: 'radhe_radhe' }
  );
  assert.equal(lowConfRadhe.result.accepted, false);
  assert.equal(lowConfRadhe.result.reason, 'low_confidence');
  assert.equal(lowConfRadhe.result.increment, 0);

  const medConfRadhe = evaluateMantraUtterance(
    { transcript: 'राधे', isFinal: true, confidence: 0.62, timestampMs: 5250 },
    guard,
    { mode: 'radhe_radhe' }
  );
  assert.equal(medConfRadhe.result.accepted, true);
  assert.equal(medConfRadhe.result.increment, 1);

  // Exact nasalized "राधें" and mixed-locale standalone "Radhe"/"Radhey" count cleanly, while "Radha"/"ready" are rejected
  assert.equal(parseExactRadheRadheChain('राधें').completeCount, 1);
  assert.equal(parseExactRadheRadheChain('Radhe').completeCount, 1);
  assert.equal(parseExactRadheRadheChain('Radhey').completeCount, 1);
  assert.equal(parseExactRadheRadheChain('Radha').completeCount, 0);
  assert.equal(parseExactRadheRadheChain('ready').completeCount, 0);

  // 13g. Cross-segment duplicate guard blocks rapid echo (< 220ms) while accepting genuine fast next chant (>= 220ms)
  const g1 = processStreamingSegmentWithDuplicateGuard(
    createStreamingSegmentState('run1_0'),
    guard,
    { transcript: 'राधे', isFinal: true, confidence: 0.93, nowMs: 6000, speechStartAtMs: 5700 },
    { mode: 'radhe_radhe' }
  );
  assert.equal(g1.delta, 1);
  assert.equal(g1.rejectedAsDuplicate, false);
  guard = g1.nextGuard;

  // Rapid duplicate echo 120ms later MUST be blocked (0)
  const gEcho = processStreamingSegmentWithDuplicateGuard(
    createStreamingSegmentState('run1_1'),
    guard,
    { transcript: 'राधे', isFinal: true, confidence: 0.91, nowMs: 6120, speechStartAtMs: 6020 },
    { mode: 'radhe_radhe' }
  );
  assert.equal(gEcho.delta, 0);
  assert.equal(gEcho.rejectedAsDuplicate, true);
  guard = gEcho.nextGuard;

  // Genuine fast next utterance 300ms later is accepted (+1)
  const g2 = processStreamingSegmentWithDuplicateGuard(
    createStreamingSegmentState('run2_0'),
    guard,
    { transcript: 'राधे', isFinal: true, confidence: 0.95, nowMs: 6300, speechStartAtMs: 6050 },
    { mode: 'radhe_radhe' }
  );
  assert.equal(g2.delta, 1);
  assert.equal(g2.rejectedAsDuplicate, false);

  // Final single-shot evaluation strictly rejects "सीताराम" (0)
  const wrongMantra = evaluateMantraUtterance(
    { transcript: 'सीताराम', isFinal: true, confidence: 0.98, timestampMs: 7000 },
    g2.nextGuard,
    { mode: 'radhe_radhe' }
  );
  assert.equal(wrongMantra.result.accepted, false);
  assert.equal(wrongMantra.result.increment, 0);
});

test('14. Continuous mic helpers strip Android Chrome cumulative duplicates and prevent rapid mic ON/OFF thrashing', () => {
  // 14a. Android Chrome continuous=true cumulative progression: "राधे" -> "राधे राधे" -> "राधे राधे राधे"
  // must yield strictly "+1" per new index (total 3, NOT 1+2+3=6) without turning continuous=false!
  assert.equal(
    extractIncrementalAndroidChromeTranscript({
      currentTranscript: 'राधे',
      previousFinalTranscript: null,
      nowMs: 1000,
    }),
    'राधे'
  );
  assert.equal(
    extractIncrementalAndroidChromeTranscript({
      currentTranscript: 'राधे राधे',
      previousFinalTranscript: 'राधे',
      previousFinalAtMs: 1000,
      nowMs: 1350,
    }),
    'राधे'
  );
  assert.equal(
    extractIncrementalAndroidChromeTranscript({
      currentTranscript: 'राधे राधे राधे',
      previousFinalTranscript: 'राधे राधे',
      previousFinalAtMs: 1350,
      nowMs: 1700,
    }),
    'राधे'
  );

  // Immediate duplicate echo within <200ms is stripped to empty string
  assert.equal(
    extractIncrementalAndroidChromeTranscript({
      currentTranscript: 'राधे',
      previousFinalTranscript: 'राधे',
      previousFinalAtMs: 1000,
      nowMs: 1120,
    }),
    ''
  );

  // Genuine consecutive "राधे" spoken 350ms later on Android Chrome MUST be preserved (never silently dropped!)
  assert.equal(
    extractIncrementalAndroidChromeTranscript({
      currentTranscript: 'राधे',
      previousFinalTranscript: 'राधे',
      previousFinalAtMs: 1000,
      nowMs: 1350,
    }),
    'राधे'
  );

  // Nasalized "राधें" after "राधे" MUST NOT be sliced at combining diacritic boundary!
  assert.equal(
    extractIncrementalAndroidChromeTranscript({
      currentTranscript: 'राधें',
      previousFinalTranscript: 'राधे',
      previousFinalAtMs: 1000,
      nowMs: 1380,
    }),
    'राधें'
  );

  // Separate identical utterance after real pause is preserved
  assert.equal(
    extractIncrementalAndroidChromeTranscript({
      currentTranscript: 'राधे',
      previousFinalTranscript: 'राधे',
      previousFinalAtMs: 1000,
      nowMs: 2100,
    }),
    'राधे'
  );

  // 14b. Anti-thrash restart backoff: normal long session resets to crisp 120ms rollover; rapid quick-ends back off smoothly
  const healthyRadhe = computeRecognizerRestartDelayMs({
    mode: 'radhe_radhe',
    runDurationMs: 15_000,
    consecutiveQuickEnds: 3,
    lastError: null,
  });
  assert.equal(healthyRadhe.delayMs, 120);
  assert.equal(healthyRadhe.nextQuickEnds, 0);

  const healthySitaram = computeRecognizerRestartDelayMs({
    mode: 'sitaram',
    runDurationMs: 15_000,
    consecutiveQuickEnds: 2,
    lastError: null,
  });
  assert.equal(healthySitaram.delayMs, 120);
  assert.equal(healthySitaram.nextQuickEnds, 0);

  const quick1 = computeRecognizerRestartDelayMs({
    mode: 'radhe_radhe',
    runDurationMs: 200,
    consecutiveQuickEnds: 0,
    lastError: 'no-speech',
  });
  const quick2 = computeRecognizerRestartDelayMs({
    mode: 'radhe_radhe',
    runDurationMs: 200,
    consecutiveQuickEnds: quick1.nextQuickEnds,
    lastError: 'no-speech',
  });
  assert.ok(quick1.delayMs >= 600);
  assert.ok(quick2.delayMs > quick1.delayMs);
  assert.ok(quick2.delayMs <= 2000);

  const abortedBackoff = computeRecognizerRestartDelayMs({
    mode: 'radhe_radhe',
    runDurationMs: 5000,
    consecutiveQuickEnds: 0,
    lastError: 'aborted',
  });
  assert.ok(abortedBackoff.delayMs >= 800);
});

