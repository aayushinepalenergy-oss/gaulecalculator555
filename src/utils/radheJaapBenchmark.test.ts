/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Comprehensive variable-speed, background-noise, offline-mode, screen-off lifecycle,
 * and multi-user isolation benchmark suite for the upgraded Radhe ("राधे") Jaap Counter.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RADHE_TARGET_MANTRA,
  TARGET_MANTRA,
  MALA_AUTO_STOP_COUNT,
  AdaptiveTempoState,
  AdaptiveVadState,
  DuplicateGuardState,
  JaapSessionRecord,
  createInitialDuplicateGuard,
  createInitialTempoState,
  createInitialVadState,
  resetVadSegmentCounters,
  processVadRmsSample,
  hasVerifiedVoiceActivity,
  updateAdaptiveTempo,
  getAdaptiveRecognitionParameters,
  createStreamingSegmentState,
  processStreamingSegmentWithDuplicateGuard,
  applySessionDeltaWithMalaCap,
  computeJaapDashboardTotals,
  aggregateJaapHistory,
  getLocalDateKey,
} from './ramNaamJaapEngine';
import {
  getActiveJaapOwnerUid,
  saveJaapSessionRecord,
  getStoredJaapSessions,
  saveActiveRecoverySnapshot,
  recoverInterruptedSessionIfAny,
} from './ramNaamJaapStorage';

/**
 * Helper to feed a realistic speech burst (quiet ambient floor -> voice peak -> release)
 * into the Adaptive VAD engine.
 */
function feedSpeechBurst(
  vad: AdaptiveVadState,
  startMs: number,
  options?: { floorDb?: number; peakDb?: number; durationMs?: number }
): AdaptiveVadState {
  const floorDb = options?.floorDb ?? -44;
  const peakDb = options?.peakDb ?? -24;
  const durationMs = options?.durationMs ?? 150;
  let state = vad;
  if (state.sampleCount === 0) {
    state = processVadRmsSample(state, floorDb, startMs - 60);
    state = processVadRmsSample(state, floorDb + 0.4, startMs - 40);
  }
  state = processVadRmsSample(state, floorDb + 0.2, startMs - 20);
  state = processVadRmsSample(state, peakDb - 2, startMs);
  state = processVadRmsSample(state, peakDb, startMs + Math.round(durationMs * 0.45));
  state = processVadRmsSample(state, peakDb - 3, startMs + Math.round(durationMs * 0.75));
  state = processVadRmsSample(state, floorDb + 0.5, startMs + durationMs);
  return state;
}

/**
 * Helper to feed a rapid continuous multi-chant acoustic envelope (energy dip/rise between
 * consecutive fast "राधे" chants without dropping to full room silence).
 */
function feedContinuousFastChainBursts(
  vad: AdaptiveVadState,
  startMs: number,
  chantCount: number,
  periodMs: number,
  floorDb: number = -44
): AdaptiveVadState {
  let state = vad;
  if (state.sampleCount === 0) {
    state = processVadRmsSample(state, floorDb, startMs - 80);
    state = processVadRmsSample(state, floorDb + 0.3, startMs - 50);
  }
  let t = startMs;
  for (let i = 0; i < chantCount; i++) {
    // High vocal peak for this chant (~20 dB SNR)
    state = processVadRmsSample(state, floorDb + 20, t);
    // Intra-utterance energy dip before next syllable (still above silence floor)
    if (i < chantCount - 1) {
      state = processVadRmsSample(state, floorDb + 12, t + Math.round(periodMs * 0.55));
    }
    t += periodMs;
  }
  // End of chain drops to floor
  state = processVadRmsSample(state, floorDb + 0.5, t + 40);
  return state;
}

const benchmarkReport = {
  slow: { expected: 0, detected: 0, falseCounts: 0 },
  normal: { expected: 0, detected: 0, falseCounts: 0 },
  fast: { expected: 0, detected: 0, falseCounts: 0 },
  mixed: { expected: 0, detected: 0, falseCounts: 0, bandsSeen: new Set<string>() },
  noiseTrials: { total: 0, falseCounts: 0 },
};

test('Radhe Benchmark 1: Slow chanting (20 meditative chants @ 1200-1900ms spacing)', () => {
  const expected = 20;
  let detected = 0;
  let guard: DuplicateGuardState = createInitialDuplicateGuard();
  let tempo: AdaptiveTempoState = createInitialTempoState();
  let vad: AdaptiveVadState = createInitialVadState();

  let nowMs = 10_000;
  const intervals = [
    1300, 1450, 1600, 1250, 1800, 1500, 1700, 1350, 1900, 1400,
    1550, 1650, 1280, 1750, 1480, 1620, 1320, 1850, 1520, 1420,
  ];

  for (let i = 0; i < expected; i++) {
    const speechStartAtMs = nowMs;
    vad = resetVadSegmentCounters(vad);
    vad = feedSpeechBurst(vad, speechStartAtMs, { durationMs: 260 });

    const segKey = `slow_${i}`;
    let seg = createStreamingSegmentState(segKey);

    // Realistic streaming interim -> final callback for each slow chant
    const interim = processStreamingSegmentWithDuplicateGuard(
      seg,
      guard,
      {
        transcript: 'राधे',
        isFinal: false,
        confidence: 0.91,
        nowMs: speechStartAtMs + 140,
        speechStartAtMs,
      },
      { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
    );
    seg = interim.nextState;
    guard = interim.nextGuard;
    if (interim.delta > 0) {
      detected += interim.delta;
      tempo = updateAdaptiveTempo(tempo, interim.delta, speechStartAtMs + 140);
    }

    const fin = processStreamingSegmentWithDuplicateGuard(
      seg,
      guard,
      {
        transcript: 'राधे',
        isFinal: true,
        confidence: 0.94,
        nowMs: speechStartAtMs + 340,
        speechStartAtMs,
      },
      { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
    );
    seg = fin.nextState;
    guard = fin.nextGuard;
    if (fin.delta > 0) {
      detected += fin.delta;
      tempo = updateAdaptiveTempo(tempo, fin.delta, speechStartAtMs + 340);
    }

    nowMs += intervals[i];
  }

  benchmarkReport.slow = { expected, detected, falseCounts: Math.max(0, detected - expected) };
  assert.equal(detected, expected, 'Every slow Radhe chant must be counted exactly once');
  assert.equal(tempo.speedBand, 'slow', 'Tempo tracker must classify slow chanting as slow');
});

test('Radhe Benchmark 2: Normal chanting (30 chants @ 450-750ms spacing)', () => {
  const expected = 30;
  let detected = 0;
  let guard: DuplicateGuardState = createInitialDuplicateGuard();
  let tempo: AdaptiveTempoState = createInitialTempoState();
  let vad: AdaptiveVadState = createInitialVadState();

  let nowMs = 50_000;
  for (let i = 0; i < expected; i++) {
    const spacing = 480 + ((i * 67) % 240); // 480ms - 719ms
    const speechStartAtMs = nowMs;
    vad = resetVadSegmentCounters(vad);
    vad = feedSpeechBurst(vad, speechStartAtMs, { durationMs: 210 });

    const seg = createStreamingSegmentState(`normal_${i}`);
    const fin = processStreamingSegmentWithDuplicateGuard(
      seg,
      guard,
      {
        transcript: 'राधे',
        isFinal: true,
        confidence: 0.92,
        nowMs: speechStartAtMs + 260,
        speechStartAtMs,
      },
      { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
    );
    guard = fin.nextGuard;
    if (fin.delta > 0) {
      detected += fin.delta;
      tempo = updateAdaptiveTempo(tempo, fin.delta, speechStartAtMs + 260);
    }

    nowMs += spacing;
  }

  benchmarkReport.normal = { expected, detected, falseCounts: Math.max(0, detected - expected) };
  assert.equal(detected, expected, 'Every normal-speed Radhe chant must be counted exactly once');
  assert.equal(tempo.speedBand, 'normal', 'Tempo tracker must classify normal chanting as normal');
});

test('Radhe Benchmark 3: Fast chanting (40 chants @ 170-250ms spacing, zero fixed cooldown blocking)', () => {
  const expected = 40;
  let detected = 0;
  let guard: DuplicateGuardState = createInitialDuplicateGuard();
  let tempo: AdaptiveTempoState = createInitialTempoState();
  let vad: AdaptiveVadState = createInitialVadState();

  let nowMs = 100_000;
  // Simulate 10 rapid bursts of 4 continuous fast chants each (4 * 10 = 40 chants)
  for (let b = 0; b < 10; b++) {
    const chantsInBurst = 4;
    const periodMs = b % 2 === 0 ? 185 : 220;
    const speechStartAtMs = nowMs;

    vad = resetVadSegmentCounters(vad);
    vad = feedContinuousFastChainBursts(vad, speechStartAtMs, chantsInBurst, periodMs);
    assert.ok(
      vad.burstCount >= chantsInBurst,
      `Adaptive VAD should segment ${chantsInBurst} fast vocal bursts (got ${vad.burstCount})`
    );

    let seg = createStreamingSegmentState(`fast_burst_${b}`);
    // Live streaming growth inside the fast burst: 1 -> 2 -> 3 -> 4
    let transcript = '';
    for (let k = 1; k <= chantsInBurst; k++) {
      transcript = Array(k).fill('राधे').join(' ');
      const stepTime = speechStartAtMs + k * periodMs;
      const step = processStreamingSegmentWithDuplicateGuard(
        seg,
        guard,
        {
          transcript,
          isFinal: k === chantsInBurst,
          confidence: 0.9,
          nowMs: stepTime,
          speechStartAtMs,
        },
        { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
      );
      seg = step.nextState;
      guard = step.nextGuard;
      if (step.delta > 0) {
        detected += step.delta;
        tempo = updateAdaptiveTempo(tempo, step.delta, stepTime);
      }
    }

    nowMs += chantsInBurst * periodMs + 240;
  }

  const adaptiveParams = getAdaptiveRecognitionParameters(tempo, 'radhe_radhe');
  benchmarkReport.fast = { expected, detected, falseCounts: Math.max(0, detected - expected) };
  assert.equal(detected, expected, 'Fast continuous Radhe chanting must achieve 100% count accuracy without fixed cooldown drops');
  assert.equal(tempo.speedBand, 'fast', 'Tempo tracker must adaptively switch to fast band');
  assert.equal(adaptiveParams.stabilityWindowMs, 60, 'Unified Sitaram stability window must be 60ms');
  assert.equal(adaptiveParams.duplicateEchoWindowMs, 160, 'Unified Sitaram duplicate echo guard must be 160ms');
});

test('Radhe Benchmark 4: Variable-speed mixed session (slow -> fast -> normal -> fast)', () => {
  let detected = 0;
  let expected = 0;
  let guard: DuplicateGuardState = createInitialDuplicateGuard();
  let tempo: AdaptiveTempoState = createInitialTempoState();
  let vad: AdaptiveVadState = createInitialVadState();
  const bandsSeen = new Set<string>();

  let nowMs = 200_000;
  let segCounter = 0;

  const runSingleUtterances = (count: number, spacingMs: number, durMs: number) => {
    for (let i = 0; i < count; i++) {
      expected += 1;
      const speechStartAtMs = nowMs;
      vad = resetVadSegmentCounters(vad);
      vad = feedSpeechBurst(vad, speechStartAtMs, { durationMs: durMs });
      const seg = createStreamingSegmentState(`mix_${segCounter++}`);
      const res = processStreamingSegmentWithDuplicateGuard(
        seg,
        guard,
        {
          transcript: 'राधे',
          isFinal: true,
          confidence: 0.93,
          nowMs: speechStartAtMs + durMs,
          speechStartAtMs,
        },
        { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
      );
      guard = res.nextGuard;
      if (res.delta > 0) {
        detected += res.delta;
        tempo = updateAdaptiveTempo(tempo, res.delta, speechStartAtMs + durMs);
        bandsSeen.add(tempo.speedBand);
      }
      nowMs += spacingMs;
    }
  };

  // Phase A: Slow (6 chants @ 1400ms)
  runSingleUtterances(6, 1400, 250);
  // Phase B: Fast (12 chants across 3 rapid bursts of 4 @ 190ms)
  for (let b = 0; b < 3; b++) {
    expected += 4;
    const speechStartAtMs = nowMs;
    vad = resetVadSegmentCounters(vad);
    vad = feedContinuousFastChainBursts(vad, speechStartAtMs, 4, 190);
    const seg = createStreamingSegmentState(`mix_fast_${segCounter++}`);
    const res = processStreamingSegmentWithDuplicateGuard(
      seg,
      guard,
      {
        transcript: 'राधे राधे राधे राधे',
        isFinal: true,
        confidence: 0.91,
        nowMs: speechStartAtMs + 4 * 190,
        speechStartAtMs,
      },
      { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
    );
    guard = res.nextGuard;
    if (res.delta > 0) {
      detected += res.delta;
      tempo = updateAdaptiveTempo(tempo, res.delta, speechStartAtMs + 4 * 190);
      bandsSeen.add(tempo.speedBand);
    }
    nowMs += 4 * 190 + 220;
  }
  // Phase C: Normal (8 chants @ 620ms)
  runSingleUtterances(8, 620, 210);
  // Phase D: Fast again (4 single rapid chants @ 230ms)
  runSingleUtterances(4, 230, 150);

  benchmarkReport.mixed = {
    expected,
    detected,
    falseCounts: Math.max(0, detected - expected),
    bandsSeen,
  };
  assert.equal(detected, expected, 'Mixed variable-speed chanting must count every mantra accurately');
  assert.ok(bandsSeen.has('slow'), 'Mixed session should detect slow speed band');
  assert.ok(bandsSeen.has('fast'), 'Mixed session should detect fast speed band');
  assert.ok(bandsSeen.has('normal'), 'Mixed session should detect normal speed band');
});

test('Radhe Benchmark 5: Background noise, similar Hindi words, LM auto-doubling & duplicate echoes (60 adversarial trials)', () => {
  let falseCounts = 0;
  let totalTrials = 0;
  let guard: DuplicateGuardState = createInitialDuplicateGuard();
  const tempo: AdaptiveTempoState = createInitialTempoState();
  let nowMs = 300_000;

  // 1) 15 low-SNR background noise trials where ASR hallucinates "राधे" despite zero voice burst
  for (let i = 0; i < 15; i++) {
    totalTrials += 1;
    let noiseVad = createInitialVadState();
    // Steady fan/traffic room hum around -38 dB with minor +/-1.4 dB jitter (SNR < 2.5 dB)
    for (let f = 0; f < 6; f++) {
      noiseVad = processVadRmsSample(noiseVad, -38 + (f % 3) * 0.6, nowMs + f * 30);
    }
    assert.equal(hasVerifiedVoiceActivity(noiseVad), false, 'Ambient room hum must fail VAD check');

    const seg = createStreamingSegmentState(`noise_${i}`);
    const res = processStreamingSegmentWithDuplicateGuard(
      seg,
      guard,
      {
        transcript: 'राधे',
        isFinal: true,
        confidence: 0.85,
        nowMs: nowMs + 220,
        speechStartAtMs: nowMs,
      },
      { mode: 'radhe_radhe', tempoState: tempo, vadState: noiseVad }
    );
    guard = res.nextGuard;
    falseCounts += res.delta;
    nowMs += 500;
  }

  // 2) 25 phonetically similar Hindi words, unrelated mantras, TV/conversation phrases (even with strong VAD)
  const distractors = [
    'आधे', 'अरे', 'रहे', 'पढ़े', 'दादे', 'सधे', 'लदे', 'राधा', 'राधे राधा', 'राधेश्याम',
    'राधे श्याम', 'राधे कृष्ण', 'जय राधे', 'श्री राधे', 'सीताराम', 'राम राम', 'जय श्री राम',
    'नमस्ते', 'कैसे हो', 'राधे कैसे हो', 'अच्छा ठीक है', 'हरे कृष्ण', 'ओम नमः शिवाय',
    'रा', 'राध',
  ];
  for (let i = 0; i < distractors.length; i++) {
    totalTrials += 1;
    const vad = feedSpeechBurst(createInitialVadState(), nowMs);
    const seg = createStreamingSegmentState(`dist_${i}`);
    const res = processStreamingSegmentWithDuplicateGuard(
      seg,
      guard,
      {
        transcript: distractors[i],
        isFinal: true,
        confidence: 0.95,
        // Even if ASR suggests "राधे" as alternative #2, Radhe mode must NEVER accept alt #2
        alternatives: [{ transcript: 'राधे', confidence: 0.9 }],
        nowMs: nowMs + 260,
        speechStartAtMs: nowMs,
      },
      { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
    );
    guard = res.nextGuard;
    falseCounts += res.delta;
    nowMs += 600;
  }

  // 3) 10 low-confidence ASR hypotheses (< 0.58 threshold)
  for (let i = 0; i < 10; i++) {
    totalTrials += 1;
    const vad = feedSpeechBurst(createInitialVadState(), nowMs);
    const seg = createStreamingSegmentState(`lowconf_${i}`);
    const res = processStreamingSegmentWithDuplicateGuard(
      seg,
      guard,
      {
        transcript: 'राधे',
        isFinal: true,
        confidence: 0.35 + (i % 5) * 0.05, // 0.35..0.55 (< 0.58)
        nowMs: nowMs + 260,
        speechStartAtMs: nowMs,
      },
      { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
    );
    guard = res.nextGuard;
    falseCounts += res.delta;
    nowMs += 500;
  }

  // 4) 5 conversational cancellation trials (interim "राधे" followed by "राधे कैसे हो" / "राधे श्याम" within 60ms)
  const convExtensions = ['राधे कैसे हो', 'राधे श्याम', 'राधे कृष्ण', 'राधे रानी', 'राधे जी नमस्ते'];
  for (let i = 0; i < convExtensions.length; i++) {
    totalTrials += 1;
    const speechStartAtMs = nowMs;
    const vad = feedSpeechBurst(createInitialVadState(), speechStartAtMs, { durationMs: 180 });
    let seg = createStreamingSegmentState(`conv_cancel_${i}`);
    const step1 = processStreamingSegmentWithDuplicateGuard(
      seg,
      guard,
      {
        transcript: 'राधे',
        isFinal: false,
        confidence: 0.9,
        nowMs: speechStartAtMs + 40,
        speechStartAtMs,
      },
      { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
    );
    seg = step1.nextState;
    guard = step1.nextGuard;
    falseCounts += step1.delta;

    const step2 = processStreamingSegmentWithDuplicateGuard(
      seg,
      guard,
      {
        transcript: convExtensions[i],
        isFinal: true,
        confidence: 0.95,
        nowMs: speechStartAtMs + 80,
        speechStartAtMs,
      },
      { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
    );
    guard = step2.nextGuard;
    falseCounts += step2.delta;
    nowMs += 900;
  }

  // 5) 5 rapid duplicate echo callbacks within adaptive echo window
  for (let i = 0; i < 5; i++) {
    totalTrials += 1;
    const speechStartAtMs = nowMs;
    const vad = feedSpeechBurst(createInitialVadState(), speechStartAtMs);
    const first = processStreamingSegmentWithDuplicateGuard(
      createStreamingSegmentState(`echo_orig_${i}`),
      guard,
      {
        transcript: 'राधे',
        isFinal: true,
        confidence: 0.93,
        nowMs: speechStartAtMs + 220,
        speechStartAtMs,
      },
      { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
    );
    guard = first.nextGuard;
    assert.equal(first.delta, 1);

    // Duplicate callback 50ms later on a fresh segment key
    const echo = processStreamingSegmentWithDuplicateGuard(
      createStreamingSegmentState(`echo_dup_${i}`),
      guard,
      {
        transcript: 'राधे',
        isFinal: true,
        confidence: 0.93,
        nowMs: speechStartAtMs + 270,
        speechStartAtMs: speechStartAtMs + 250,
      },
      { mode: 'radhe_radhe', tempoState: tempo, vadState: vad }
    );
    guard = echo.nextGuard;
    falseCounts += echo.delta;
    nowMs += 800;
  }

  benchmarkReport.noiseTrials = { total: totalTrials, falseCounts };
  assert.equal(totalTrials, 60);
  assert.equal(falseCounts, 0, 'Zero false counts allowed across all 60 noise/distractor/echo trials');
});

test('Radhe Benchmark 6: Offline mode, screen-off 108 Mala auto-stop, crash recovery, separate counters & UID isolation', () => {
  // Mock browser localStorage + window to verify offline persistence & crash recovery without network
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  (globalThis as any).localStorage = mockLocalStorage;
  (globalThis as any).window = globalThis;

  const activeUid = getActiveJaapOwnerUid();
  const userB = 'uid_devotee_B_isolated';
  const now = Date.now();
  const todayKey = getLocalDateKey(now);
  const currentMonth = todayKey.slice(0, 7);
  const earlierThisMonthDate = `${currentMonth}-01`;
  const previousMonthDate = currentMonth.endsWith('-01')
    ? `${Number(currentMonth.slice(0, 4)) - 1}-12-15`
    : `${currentMonth.slice(0, 4)}-${String(Number(currentMonth.slice(5, 7)) - 1).padStart(2, '0')}-15`;

  // Save active user's Radhe sessions across previous month, earlier this month, and today
  const prevMonthRec: JaapSessionRecord = {
    id: 'radhe_prev_month',
    ownerUid: activeUid,
    mantra: RADHE_TARGET_MANTRA,
    date: previousMonthDate,
    startTime: now - 40 * 86400_000,
    endTime: now - 40 * 86400_000 + 300_000,
    recognizedCount: 216,
    durationSeconds: 300,
    updatedAt: now - 40 * 86400_000,
  };
  const earlierMonthRec: JaapSessionRecord = {
    id: 'radhe_earlier_month',
    ownerUid: activeUid,
    mantra: RADHE_TARGET_MANTRA,
    date: earlierThisMonthDate === todayKey ? todayKey : earlierThisMonthDate,
    startTime: now - 2 * 86400_000,
    endTime: now - 2 * 86400_000 + 180_000,
    recognizedCount: 54,
    durationSeconds: 180,
    updatedAt: now - 2 * 86400_000,
  };

  // Screen-off Foreground Service 108 Mala auto-stop simulation
  let screenOffSessionCount = 0;
  let malaCompleted = false;
  for (let i = 0; i < 120; i++) {
    const step = applySessionDeltaWithMalaCap(screenOffSessionCount, 1);
    screenOffSessionCount = step.nextCount;
    if (step.reachedMalaLimit) {
      malaCompleted = true;
      break;
    }
  }
  assert.equal(screenOffSessionCount, MALA_AUTO_STOP_COUNT);
  assert.equal(malaCompleted, true);

  const todayScreenOffRec: JaapSessionRecord = {
    id: 'radhe_today_screenoff',
    ownerUid: activeUid,
    mantra: RADHE_TARGET_MANTRA,
    date: todayKey,
    startTime: now - 120_000,
    endTime: now,
    recognizedCount: screenOffSessionCount,
    durationSeconds: 120,
    updatedAt: now,
  };

  saveJaapSessionRecord(prevMonthRec, 'radhe_radhe');
  saveJaapSessionRecord(earlierMonthRec, 'radhe_radhe');
  saveJaapSessionRecord(todayScreenOffRec, 'radhe_radhe');

  // Save a Sitaram session for the same user — must NEVER mix with Radhe counter!
  saveJaapSessionRecord(
    {
      id: 'sitaram_today_userA',
      ownerUid: activeUid,
      mantra: TARGET_MANTRA,
      date: todayKey,
      startTime: now - 60_000,
      endTime: now,
      recognizedCount: 333,
      durationSeconds: 60,
      updatedAt: now,
    },
    'sitaram'
  );

  // Screen-off interrupted session recovery (e.g. OS kills app mid-session)
  saveActiveRecoverySnapshot(
    {
      sessionId: 'radhe_interrupted_screenoff',
      ownerUid: activeUid,
      startTime: now - 45_000,
      recognizedCount: 19,
      elapsedSeconds: 45,
      date: todayKey,
      updatedAt: now - 1000,
    },
    'radhe_radhe'
  );
  const recovered = recoverInterruptedSessionIfAny('radhe_radhe');
  assert.ok(recovered, 'Interrupted screen-off session must recover cleanly offline');
  assert.equal(recovered?.recognizedCount, 19);

  // Verify Radhe vs Sitaram separation in offline storage
  const userARadheSessions = getStoredJaapSessions(activeUid, 'radhe_radhe');
  const userASitaramSessions = getStoredJaapSessions(activeUid, 'sitaram');

  assert.equal(userARadheSessions.length, 4, 'Active user Radhe should have 3 saved + 1 recovered sessions');
  assert.equal(userASitaramSessions.length, 1, 'Active user Sitaram counter must remain completely separate');

  // Inject another user's record into a combined array to assert strict UID isolation in totals & history
  const userBRecord: JaapSessionRecord = {
    id: 'radhe_today_userB',
    ownerUid: userB,
    mantra: RADHE_TARGET_MANTRA,
    date: todayKey,
    startTime: now - 30_000,
    endTime: now,
    recognizedCount: 777,
    durationSeconds: 30,
    updatedAt: now,
  };
  const mixedOwnerPool = [...userARadheSessions, userBRecord];

  const totalsA = computeJaapDashboardTotals({
    sessions: mixedOwnerPool,
    ownerUid: activeUid,
    currentSessionCount: 0,
    dailyTarget: 108,
    todayDateKey: todayKey,
  });
  const expectedTodayA =
    (earlierThisMonthDate === todayKey ? 54 : 0) + 108 + 19;
  const expectedMonthlyA = 54 + 108 + 19;
  const expectedLifetimeA = 216 + 54 + 108 + 19;

  assert.equal(totalsA.todayJaapCount, expectedTodayA, 'Daily total must be exact and exclude User B');
  assert.equal(totalsA.monthlyJaapCount, expectedMonthlyA, 'Monthly total must exclude previous month and User B');
  assert.equal(totalsA.totalJaapCount, expectedLifetimeA, 'Lifetime total must sum all own months only');

  const historyA = aggregateJaapHistory(mixedOwnerPool, activeUid);
  assert.equal(historyA.monthly.length, 2, 'Monthly history must aggregate User A into 2 distinct months');

  // Verify User B only sees their own 777 count
  const totalsB = computeJaapDashboardTotals({
    sessions: mixedOwnerPool,
    ownerUid: userB,
    currentSessionCount: 0,
    dailyTarget: 108,
    todayDateKey: todayKey,
  });
  assert.equal(totalsB.todayJaapCount, 777);
  assert.equal(totalsB.monthlyJaapCount, 777);
  assert.equal(totalsB.totalJaapCount, 777);

  // Print concise measured benchmark report
  const totalExpectedChants =
    benchmarkReport.slow.expected +
    benchmarkReport.normal.expected +
    benchmarkReport.fast.expected +
    benchmarkReport.mixed.expected;
  const totalDetectedChants =
    benchmarkReport.slow.detected +
    benchmarkReport.normal.detected +
    benchmarkReport.fast.detected +
    benchmarkReport.mixed.detected;
  const accuracyPct = ((totalDetectedChants / totalExpectedChants) * 100).toFixed(2);
  console.log(
    `[RADHE_BENCHMARK_SUMMARY] Slow=${benchmarkReport.slow.detected}/${benchmarkReport.slow.expected} | ` +
      `Normal=${benchmarkReport.normal.detected}/${benchmarkReport.normal.expected} | ` +
      `Fast=${benchmarkReport.fast.detected}/${benchmarkReport.fast.expected} | ` +
      `Mixed=${benchmarkReport.mixed.detected}/${benchmarkReport.mixed.expected} | ` +
      `OverallAccuracy=${accuracyPct}% (${totalDetectedChants}/${totalExpectedChants}) | ` +
      `NoiseAndDistractorFalseCounts=${benchmarkReport.noiseTrials.falseCounts}/${benchmarkReport.noiseTrials.total}`
  );
});
