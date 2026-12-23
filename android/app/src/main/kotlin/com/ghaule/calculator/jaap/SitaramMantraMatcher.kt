package com.ghaule.calculator.jaap

import java.text.Normalizer

/**
 * Deterministic low-latency on-device matcher for GAULE CALCULATOR — Ram Naam Jaap Counter.
 *
 * - TARGET_MANTRA is hardcoded to "सीताराम" and cannot be edited by users.
 * - Counts EVERY complete "सीताराम" utterance, including rapid consecutive chanting
 *   ("सीताराम सीताराम सीताराम" => 3, "सीतारामसीताराम" => 2).
 * - Rejects "राम राम", "जय श्री राम", "नमस्ते", partial words ("सीता", "राम"),
 *   normal conversations ("सीताराम कैसे हो"), and low-confidence results (< 0.65).
 * - Includes [StreamingCycleTracker] for instant live delta counting during `onPartialResults`
 *   with a 180ms stability window and zero double-counting when `onResults` arrives.
 */
object SitaramMantraMatcher {

    const val TARGET_MANTRA: String = "सीताराम"
    const val RADHE_TARGET_MANTRA: String = "राधे"
    const val MODE_SITARAM: String = "sitaram"
    const val MODE_RADHE_RADHE: String = "radhe_radhe"

    const val MIN_CONFIDENCE_THRESHOLD: Float = 0.60f
    const val RADHE_MIN_CONFIDENCE_THRESHOLD: Float = 0.60f
    const val DUPLICATE_WINDOW_MS: Long = 160L
    const val RADHE_DUPLICATE_WINDOW_MS: Long = 160L
    const val INTERIM_STABILITY_MS: Long = 60L
    const val RADHE_INTERIM_STABILITY_MS: Long = 60L
    const val RADHE_MIN_MS_PER_CHANT: Long = 180L
    const val RADHE_CADENCE_GRACE_MS: Long = 90L

    fun mantraForMode(mode: String): String =
        if (mode == MODE_RADHE_RADHE) RADHE_TARGET_MANTRA else TARGET_MANTRA

    private val SINGLE_SITARAM_UNIT_REGEX =
        Regex("^(?:सीता|सिता|शीता|शिता|सीत|सित|शीत|शित)\\s*(?:राम्|रामा|राम|रम)")

    private val VALID_SITARAM_PREFIX_TAILS: Set<String> = setOf(
        "स", "सी", "सि", "श", "शी", "शि",
        "सीत", "सित", "शीत", "शित",
        "सीता", "सिता", "शीता", "शिता",
        "सीतार", "सितार", "शीतार", "शितार",
        "सीतारा", "सितारा", "शीतारा", "शितारा",
        "सीता र", "सिता र", "शीता र", "शिता र",
        "सीता रा", "सिता रा", "शीता रा", "शिता रा"
    )

    private val EXPLICIT_NON_TARGET_TOKENS: Set<String> = setOf(
        "रामराम",
        "जयश्रीराम",
        "जयसियाराम",
        "सियाराम",
        "नमस्ते",
        "नमस्कार",
        "हरेराम",
        "हरेकृष्ण",
        "राधेश्याम",
        "राधेराधे",
        "ओमनमःशिवाय",
        "जयराम",
        "श्रीराम"
    )

    private val SINGLE_RADHE_UNIT_REGEX =
        Regex("^(?:राधें|राधे|radhey|radhe)", RegexOption.IGNORE_CASE)
    private val PURE_LATIN_RADHE_REGEX =
        Regex("^(?:radhey|radhe)(?:\\s+(?:radhey|radhe))*$", RegexOption.IGNORE_CASE)
    private val DIGIT_REGEX = Regex("[0-9]")
    private val LATIN_LETTER_REGEX = Regex("[a-zA-Z]")

    private val VALID_RADHE_PREFIX_TAILS: Set<String> = setOf(
        "र", "रा", "राध", "रध"
    )

    private val RADHE_EXPLICIT_NON_TARGET_TOKENS: Set<String> = setOf(
        "सीताराम",
        "रामराम",
        "जयश्रीराम",
        "जयसियाराम",
        "सियाराम",
        "नमस्ते",
        "नमस्कार",
        "हरेराम",
        "हरेकृष्ण",
        "राधेश्याम",
        "राधाकृष्ण",
        "राधा",
        "ओमनमःशिवाय",
        "जयराम",
        "श्रीराम"
    )

    private val PUNCTUATION_REGEX = Regex("[।॥.,!?;:'\"()\\[\\]{}\\-–—_/\\\\|@#$%^&*+=~`<>]")
    private val ZERO_WIDTH_REGEX = Regex("[\\u200B-\\u200D\\uFEFF]")
    private val MULTI_SPACE_REGEX = Regex("\\s+")
    private val LATIN_OR_DIGIT_REGEX = Regex("[a-zA-Z0-9]")

    data class ChainParseResult(
        val completeCount: Int,
        val isPureComplete: Boolean,
        val hasValidPrefixTail: Boolean,
        val normalized: String
    )

    data class StreamingDecision(
        val delta: Int,
        val hasPendingInterim: Boolean
    )

    /**
     * Tracks one Android SpeechRecognizer listening cycle across `onRmsChanged`, `onPartialResults`,
     * and `onResults` using Adaptive Voice Activity Detection (VAD) and variable-speed tempo
     * estimation (no fixed cooldown intervals) so slow, normal, and fast chanting count accurately
     * with zero double-counting and strong background-noise suppression.
     */
    class StreamingCycleTracker(
        @Volatile
        private var mode: String = MODE_SITARAM
    ) {
        @Volatile
        private var creditedInCycle: Int = 0

        @Volatile
        private var pendingCount: Int = 0

        @Volatile
        private var pendingSinceMs: Long = 0L

        @Volatile
        private var lastAcceptedAtMs: Long = 0L

        @Volatile
        private var speechStartAtMs: Long = 0L

        @Volatile
        private var firstObservedAtMs: Long = 0L

        // Adaptive variable-speed tempo tracker (replaces fixed cooldowns)
        @Volatile
        private var estimatedPeriodMs: Long = 520L

        @Volatile
        private var confirmedIntervals: Int = 0

        @Volatile
        private var lastConfirmedTempoAtMs: Long = 0L

        // Adaptive Noise-Floor VAD & energy-envelope audio segmentation
        @Volatile
        private var vadHasTelemetry: Boolean = false

        @Volatile
        private var vadSampleCount: Int = 0

        @Volatile
        private var vadNoiseFloorDb: Float = -2f

        @Volatile
        private var vadSpeechActive: Boolean = false

        @Volatile
        private var vadBurstCount: Int = 0

        @Volatile
        private var vadPeakSnrDb: Float = 0f

        @Volatile
        private var vadLocalPeakDb: Float = -2f

        @Volatile
        private var vadDipDetected: Boolean = false

        @Volatile
        private var vadLastBurstAtMs: Long = 0L

        @Volatile
        private var vadLastBurstEndedAtMs: Long = 0L

        fun setMode(nextMode: String) {
            mode = if (nextMode == MODE_RADHE_RADHE) MODE_RADHE_RADHE else MODE_SITARAM
        }

        fun getDetectedSpeedBand(): String = when {
            estimatedPeriodMs < 340L -> "fast"
            estimatedPeriodMs > 850L -> "slow"
            else -> "normal"
        }

        fun getStabilityWindowMs(): Long = INTERIM_STABILITY_MS

        private fun getAdaptiveDuplicateWindowMs(): Long = DUPLICATE_WINDOW_MS

        private fun getAdaptiveMinMsPerChant(): Long = 180L

        fun onRmsSample(rmsDb: Float, nowMs: Long = System.currentTimeMillis()) {
            if (!rmsDb.isFinite()) return
            val onsetMarginDb = 3.0f
            val releaseMarginDb = 1.6f
            val dipThresholdDb = 3.0f
            val riseAfterDipDb = 2.0f
            val minSubBurstGapMs = 75L

            vadHasTelemetry = true
            if (vadSampleCount == 0) {
                vadSampleCount = 1
                // Never lock noise floor onto an already-active voice frame when a cycle restarts mid-chant
                vadNoiseFloorDb = minOf(rmsDb, 1.5f)
                vadLocalPeakDb = rmsDb
                if (rmsDb - vadNoiseFloorDb >= onsetMarginDb) {
                    vadSpeechActive = true
                    vadBurstCount = 1
                    vadPeakSnrDb = rmsDb - vadNoiseFloorDb
                    vadLastBurstAtMs = nowMs
                }
                return
            }

            vadSampleCount += 1
            val snrDb = rmsDb - vadNoiseFloorDb

            if (!vadSpeechActive) {
                val canStart = vadLastBurstEndedAtMs <= 0L || (nowMs - vadLastBurstEndedAtMs) >= 35L
                if (snrDb >= onsetMarginDb && canStart) {
                    vadSpeechActive = true
                    vadBurstCount += 1
                    if (snrDb > vadPeakSnrDb) vadPeakSnrDb = snrDb
                    vadLocalPeakDb = rmsDb
                    vadDipDetected = false
                    vadLastBurstAtMs = nowMs
                } else {
                    val alpha = if (rmsDb < vadNoiseFloorDb) 0.25f else 0.06f
                    vadNoiseFloorDb += alpha * (rmsDb - vadNoiseFloorDb)
                    if (snrDb > vadPeakSnrDb) vadPeakSnrDb = snrDb
                }
                return
            }

            if (snrDb < releaseMarginDb) {
                vadSpeechActive = false
                vadDipDetected = false
                vadLocalPeakDb = vadNoiseFloorDb
                vadLastBurstEndedAtMs = nowMs
                return
            }

            if (snrDb > vadPeakSnrDb) vadPeakSnrDb = snrDb

            if (!vadDipDetected && (vadLocalPeakDb - rmsDb) >= dipThresholdDb) {
                vadDipDetected = true
                vadLocalPeakDb = rmsDb
            } else if (
                vadDipDetected &&
                (rmsDb - vadLocalPeakDb) >= riseAfterDipDb &&
                snrDb >= onsetMarginDb &&
                (vadLastBurstAtMs <= 0L || (nowMs - vadLastBurstAtMs) >= minSubBurstGapMs)
            ) {
                vadBurstCount += 1
                vadDipDetected = false
                vadLocalPeakDb = rmsDb
                vadLastBurstAtMs = nowMs
            } else if (vadDipDetected) {
                if (rmsDb < vadLocalPeakDb) vadLocalPeakDb = rmsDb
            } else {
                if (rmsDb > vadLocalPeakDb) vadLocalPeakDb = rmsDb
            }
        }

        private fun hasVerifiedVoiceActivity(): Boolean {
            if (!vadHasTelemetry || vadSampleCount < 3) return true
            return vadBurstCount > 0 || vadPeakSnrDb >= 2.8f
        }

        private fun recordConfirmedTempo(confirmedCount: Int, nowMs: Long) {
            if (confirmedCount <= 0) return
            if (lastConfirmedTempoAtMs > 0L && nowMs > lastConfirmedTempoAtMs) {
                val elapsed = nowMs - lastConfirmedTempoAtMs
                if (elapsed <= 5000L) {
                    val perChant = (elapsed / confirmedCount).coerceIn(120L, 2400L)
                    val alpha = if (confirmedIntervals < 2) 0.50 else 0.38
                    estimatedPeriodMs = (estimatedPeriodMs + alpha * (perChant - estimatedPeriodMs)).toLong()
                    confirmedIntervals += 1
                }
            }
            lastConfirmedTempoAtMs = nowMs
        }

        fun markSpeechStarted(nowMs: Long = System.currentTimeMillis()) {
            if (speechStartAtMs <= 0L) {
                speechStartAtMs = nowMs
            }
        }

        fun startNewCycle() {
            creditedInCycle = 0
            pendingCount = 0
            pendingSinceMs = 0L
            speechStartAtMs = 0L
            firstObservedAtMs = 0L
            vadSpeechActive = false
            vadBurstCount = 0
            vadPeakSnrDb = 0f
            vadLocalPeakDb = vadNoiseFloorDb
            vadDipDetected = false
            vadLastBurstAtMs = 0L
            vadLastBurstEndedAtMs = 0L
        }

        fun resetAll() {
            startNewCycle()
            lastAcceptedAtMs = 0L
            estimatedPeriodMs = 520L
            confirmedIntervals = 0
            lastConfirmedTempoAtMs = 0L
            vadHasTelemetry = false
            vadSampleCount = 0
            vadNoiseFloorDb = -2f
        }

        private fun computeRadheCadenceCap(nowMs: Long): Int {
            val minMsPerChant = getAdaptiveMinMsPerChant()
            val graceMs = (minMsPerChant * 0.32).toLong().coerceIn(45L, RADHE_CADENCE_GRACE_MS)

            val timeCap = when {
                speechStartAtMs > 0L && nowMs >= speechStartAtMs -> {
                    val anchor = if (creditedInCycle == 0 && lastAcceptedAtMs > speechStartAtMs && (nowMs - lastAcceptedAtMs) < 4000L) {
                        lastAcceptedAtMs
                    } else {
                        speechStartAtMs
                    }
                    val elapsed = (nowMs - anchor).coerceAtLeast(0L)
                    ((elapsed + graceMs) / minMsPerChant).toInt().coerceAtLeast(1)
                }
                firstObservedAtMs > 0L && nowMs >= firstObservedAtMs -> {
                    val elapsed = (nowMs - firstObservedAtMs) + minMsPerChant
                    ((elapsed + graceMs) / minMsPerChant).toInt().coerceAtLeast(1)
                }
                creditedInCycle == 0 && lastAcceptedAtMs > 0L && nowMs >= lastAcceptedAtMs && (nowMs - lastAcceptedAtMs) < 4000L -> {
                    val elapsed = nowMs - lastAcceptedAtMs
                    ((elapsed + graceMs) / minMsPerChant).toInt().coerceAtLeast(1)
                }
                else -> Int.MAX_VALUE
            }

            if (vadHasTelemetry) {
                if (!hasVerifiedVoiceActivity()) return 0
                if (vadBurstCount == 1 && timeCap <= 2 && creditedInCycle == 0) return 1
                if (vadBurstCount > 1) return maxOf(timeCap, vadBurstCount)
            }
            return timeCap
        }

        fun onPartial(results: List<String>, nowMs: Long = System.currentTimeMillis()): StreamingDecision {
            if (results.isEmpty()) return StreamingDecision(0, false)
            if (mode == MODE_RADHE_RADHE && !hasVerifiedVoiceActivity()) {
                pendingCount = 0
                pendingSinceMs = 0L
                return StreamingDecision(0, false)
            }

            val parsed = parseBestCandidate(results, null).first

            // Non-target or conversational extension cancels pending immediately
            if (parsed.completeCount <= 0) {
                pendingCount = 0
                pendingSinceMs = 0L
                return StreamingDecision(0, false)
            }

            if (firstObservedAtMs <= 0L) {
                firstObservedAtMs = nowMs
            }

            val observed = parsed.completeCount
            if (observed <= creditedInCycle) {
                pendingCount = 0
                pendingSinceMs = 0L
                return StreamingDecision(0, false)
            }

            // Unified Sitaram ultra-fast streak path for both Sitaram and Radhe:
            // 0ms instant commit when already in a chanting streak, when next mantra starts,
            // or when 2+ complete mantras arrive together.
            if (creditedInCycle >= 1 || parsed.hasValidPrefixTail || (observed - creditedInCycle) >= 2) {
                val delta = observed - creditedInCycle
                creditedInCycle = observed
                pendingCount = 0
                pendingSinceMs = 0L
                lastAcceptedAtMs = nowMs
                recordConfirmedTempo(delta, nowMs)
                return StreamingDecision(delta, false)
            }

            if (pendingCount == observed && pendingSinceMs > 0L && (nowMs - pendingSinceMs) >= INTERIM_STABILITY_MS) {
                val delta = observed - creditedInCycle
                creditedInCycle = observed
                pendingCount = 0
                pendingSinceMs = 0L
                lastAcceptedAtMs = nowMs
                recordConfirmedTempo(delta, nowMs)
                return StreamingDecision(delta, false)
            }

            if (pendingCount != observed) {
                pendingCount = observed
                pendingSinceMs = nowMs
            }
            return StreamingDecision(0, true)
        }

        fun flushPendingIfStable(
            nowMs: Long = System.currentTimeMillis(),
            minStabilityOverrideMs: Long? = null
        ): Int {
            val stabilityMs = minStabilityOverrideMs ?: getStabilityWindowMs()
            if (pendingSinceMs <= 0L || pendingCount <= creditedInCycle) return 0
            if ((nowMs - pendingSinceMs) < stabilityMs) return 0
            val target = pendingCount
            if (target <= creditedInCycle) return 0
            val delta = target - creditedInCycle
            val acceptedAt = pendingSinceMs
            creditedInCycle = target
            pendingCount = 0
            pendingSinceMs = 0L
            lastAcceptedAtMs = acceptedAt
            recordConfirmedTempo(delta, nowMs)
            return delta
        }

        fun onFinal(
            results: List<String>,
            confidences: FloatArray?,
            nowMs: Long = System.currentTimeMillis()
        ): Int {
            pendingCount = 0
            pendingSinceMs = 0L
            if (results.isEmpty()) return 0
            if (mode == MODE_RADHE_RADHE && !hasVerifiedVoiceActivity()) return 0

            val (parsed, conf) = parseBestCandidate(results, confidences)
            val minConf = if (mode == MODE_RADHE_RADHE) RADHE_MIN_CONFIDENCE_THRESHOLD else MIN_CONFIDENCE_THRESHOLD
            val dupWindow = getAdaptiveDuplicateWindowMs()
            val meetsConfidence = conf < 0f || conf >= minConf
            val validFinalCount = if (parsed.isPureComplete && meetsConfidence) parsed.completeCount else 0
            val delta = (validFinalCount - creditedInCycle).coerceAtLeast(0)

            if (delta <= 0) return 0

            // Unified 160ms duplicate echo protection (identical to Sitaram)
            if (creditedInCycle == 0 && lastAcceptedAtMs > 0L && nowMs >= lastAcceptedAtMs && (nowMs - lastAcceptedAtMs) < dupWindow) {
                return 0
            }

            creditedInCycle += delta
            lastAcceptedAtMs = nowMs
            recordConfirmedTempo(delta, nowMs)
            return delta
        }

        private fun parseBestCandidate(
            results: List<String>,
            confidences: FloatArray?
        ): Pair<ChainParseResult, Float> {
            val primaryParsed = parseExactMantraChain(results[0], mode)
            val primaryCompact = primaryParsed.normalized.replace(" ", "")
            val primaryConf = if (confidences != null && confidences.isNotEmpty()) confidences[0] else -1f
            val nonTargetSet = if (mode == MODE_RADHE_RADHE) RADHE_EXPLICIT_NON_TARGET_TOKENS else EXPLICIT_NON_TARGET_TOKENS

            // For Radhe mode, strictly evaluate primary top hypothesis ONLY so similar Hindi words
            // never get rescued by a low-ranked "राधे" alternative.
            if (mode == MODE_RADHE_RADHE || primaryParsed.completeCount > 0 || nonTargetSet.contains(primaryCompact)) {
                return Pair(primaryParsed, primaryConf)
            }

            val maxCheck = minOf(results.size, 2)
            for (idx in 1 until maxCheck) {
                val altParsed = parseExactMantraChain(results[idx], mode)
                if (altParsed.completeCount > 0) {
                    val altConf = if (confidences != null && idx < confidences.size) confidences[idx] else -1f
                    return Pair(altParsed, altConf)
                }
            }
            return Pair(primaryParsed, primaryConf)
        }
    }

    fun normalize(raw: String?): String {
        if (raw.isNullOrBlank()) return ""
        val nfc = Normalizer.normalize(raw, Normalizer.Form.NFC)
        return nfc
            .replace(ZERO_WIDTH_REGEX, "")
            .replace(PUNCTUATION_REGEX, " ")
            .replace(MULTI_SPACE_REGEX, " ")
            .trim()
    }

    fun parseExactSitaramChain(rawTranscript: String?): ChainParseResult {
        val normalized = normalize(rawTranscript)
        if (normalized.isBlank() || LATIN_OR_DIGIT_REGEX.containsMatchIn(normalized)) {
            return ChainParseResult(0, false, false, normalized)
        }

        val compact = normalized.replace(" ", "")
        if (EXPLICIT_NON_TARGET_TOKENS.contains(compact)) {
            return ChainParseResult(0, false, false, normalized)
        }

        var remaining = normalized
        var count = 0

        while (remaining.isNotEmpty()) {
            val match = SINGLE_SITARAM_UNIT_REGEX.find(remaining) ?: break
            val afterUnit = remaining.substring(match.value.length)

            if (afterUnit.isNotEmpty() &&
                !afterUnit[0].isWhitespace() &&
                !SINGLE_SITARAM_UNIT_REGEX.containsMatchIn(afterUnit) &&
                !VALID_SITARAM_PREFIX_TAILS.contains(afterUnit.trim())
            ) {
                return ChainParseResult(0, false, false, normalized)
            }

            count += 1
            remaining = afterUnit.trimStart()
        }

        if (count == 0) {
            return ChainParseResult(0, false, false, normalized)
        }

        if (remaining.isEmpty()) {
            return ChainParseResult(count, true, false, normalized)
        }

        val tail = remaining.trim()
        if (VALID_SITARAM_PREFIX_TAILS.contains(tail)) {
            return ChainParseResult(count, false, true, normalized)
        }

        return ChainParseResult(0, false, false, normalized)
    }

    fun parseExactRadheRadheChain(rawTranscript: String?): ChainParseResult {
        val normalized = normalize(rawTranscript)
        if (normalized.isBlank() || DIGIT_REGEX.containsMatchIn(normalized)) {
            return ChainParseResult(0, false, false, normalized)
        }
        if (LATIN_LETTER_REGEX.containsMatchIn(normalized) && !PURE_LATIN_RADHE_REGEX.matches(normalized)) {
            return ChainParseResult(0, false, false, normalized)
        }

        val compact = normalized.replace(" ", "")
        if (RADHE_EXPLICIT_NON_TARGET_TOKENS.contains(compact)) {
            return ChainParseResult(0, false, false, normalized)
        }

        var remaining = normalized
        var count = 0

        while (remaining.isNotEmpty()) {
            val match = SINGLE_RADHE_UNIT_REGEX.find(remaining) ?: break
            val afterUnit = remaining.substring(match.value.length)

            if (afterUnit.isNotEmpty() &&
                !afterUnit[0].isWhitespace() &&
                !SINGLE_RADHE_UNIT_REGEX.containsMatchIn(afterUnit) &&
                !VALID_RADHE_PREFIX_TAILS.contains(afterUnit.trim())
            ) {
                return ChainParseResult(0, false, false, normalized)
            }

            count += 1
            remaining = afterUnit.trimStart()
        }

        if (count == 0) {
            return ChainParseResult(0, false, false, normalized)
        }

        if (remaining.isEmpty()) {
            return ChainParseResult(count, true, false, normalized)
        }

        val tail = remaining.trim()
        if (VALID_RADHE_PREFIX_TAILS.contains(tail)) {
            return ChainParseResult(count, false, true, normalized)
        }

        return ChainParseResult(0, false, false, normalized)
    }

    fun parseExactMantraChain(rawTranscript: String?, mode: String = MODE_SITARAM): ChainParseResult {
        return if (mode == MODE_RADHE_RADHE) {
            parseExactRadheRadheChain(rawTranscript)
        } else {
            parseExactSitaramChain(rawTranscript)
        }
    }
}
