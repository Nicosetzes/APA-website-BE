const {
    HIGHLIGHT_CLOSE_BONUS,
    HIGHLIGHT_MARGIN_CAP,
    HIGHLIGHT_OVERALL_SCALE,
    HIGHLIGHT_ROUND_WEIGHT,
    HIGHLIGHT_STAGE_WEIGHT,
    HIGHLIGHT_WEIGHTS,
    HIGHLIGHTS_MAX,
    SURPRISES_MAX,
    UPSET_WINNER_EXPECTED_MAX,
} = require("../../config/tournamentRecap")

const clamp01 = (value) => Math.max(0, Math.min(1, value))

const isNumber = (value) => typeof value === "number" && Number.isFinite(value)

const average = (a, b) => (isNumber(a) && isNumber(b) ? (a + b) / 2 : null)

// Un partido entre dos jugadores distintos que se jugó de verdad y tiene
// evento del motor (cuotas y Elo previo).
const isRatedDuel = (entry) =>
    entry.valid &&
    entry.rated &&
    String(entry.p1.playerId) !== String(entry.p2.playerId)

const hasProvisionalSide = (entry) =>
    entry.p1.provisional === true || entry.p2.provisional === true

// Sorpresas: solo el modelo. Ganó el lado al que el modelo le daba menos de
// `UPSET_WINNER_EXPECTED_MAX`, sin lados provisorios (con pocos partidos
// previos las probabilidades no son confiables), de la mayor a la menor
// sorpresa.
const surpriseEntries = (entries) =>
    entries
        .filter(
            (entry) =>
                entry.valid &&
                !hasProvisionalSide(entry) &&
                entry.upset === true &&
                entry.expectedWinner !== null &&
                entry.expectedWinner < UPSET_WINNER_EXPECTED_MAX
        )
        .sort((a, b) => a.expectedWinner - b.expectedWinner || a.seq - b.seq)

// Escala del Elo del torneo: el Elo previo más bajo y el más alto de sus
// partidos. `null` si no hay datos o no hay diferencia.
const ratingScaleOf = (entries) => {
    const values = entries
        .filter(isRatedDuel)
        .flatMap(({ p1, p2 }) => [p1.ratingBefore, p2.ratingBefore])
        .filter(isNumber)
    if (values.length === 0) return null

    const min = Math.min(...values)
    const max = Math.max(...values)

    return max > min ? { min, max } : null
}

// Calidad del cruce (0 a 1): promedio entre el Elo promedio de los dos
// jugadores (en la escala del torneo) y el overall promedio de los dos equipos
// (en `HIGHLIGHT_OVERALL_SCALE`). Lo que falte no cuenta.
const matchupQuality = (entry, ratingScale) => {
    const parts = []
    const rating = average(entry.p1.ratingBefore, entry.p2.ratingBefore)
    if (rating !== null && ratingScale) {
        parts.push(
            clamp01(
                (rating - ratingScale.min) / (ratingScale.max - ratingScale.min)
            )
        )
    }

    const overall = average(entry.p1.ovr, entry.p2.ovr)
    if (overall !== null) {
        const { min, max } = HIGHLIGHT_OVERALL_SCALE
        parts.push(clamp01((overall - min) / (max - min)))
    }

    return parts.length
        ? parts.reduce((sum, part) => sum + part, 0) / parts.length
        : 0
}

const stageWeight = (entry) =>
    (entry.stage === "playoff" && HIGHLIGHT_ROUND_WEIGHT[entry.round]) ||
    HIGHLIGHT_STAGE_WEIGHT[entry.stage] ||
    1

// Puntaje de un partido para ordenar los destacados:
//   peso de la etapa x 100 x (sorpresa + margen + calidad, con sus pesos)
//   + bonus por cruce cerrado (eliminación a partido único: penales o un gol).
// Ninguna ronda queda primera por regla: la final pesa más, pero un partido de
// otra ronda con más méritos puede superarla.
const highlightScore = (entry, ratingScale) => {
    const margin = Math.abs(entry.score[0] - entry.score[1])
    // Con un lado provisorio la probabilidad previa no es confiable.
    const surprise =
        entry.expectedWinner !== null && !hasProvisionalSide(entry)
            ? 1 - entry.expectedWinner
            : 0
    const marginPart =
        Math.min(margin, HIGHLIGHT_MARGIN_CAP) / HIGHLIGHT_MARGIN_CAP
    const quality = matchupQuality(entry, ratingScale)

    let bonus = 0
    if (entry.odds?.kind === "advance") {
        if (entry.penalties) bonus = HIGHLIGHT_CLOSE_BONUS.penalties
        else if (margin === 1) bonus = HIGHLIGHT_CLOSE_BONUS.oneGoal
    }

    const weighted =
        HIGHLIGHT_WEIGHTS.surprise * surprise +
        HIGHLIGHT_WEIGHTS.margin * marginPart +
        HIGHLIGHT_WEIGHTS.quality * quality

    return Math.round(100 * stageWeight(entry) * weighted + bonus)
}

const reference = (entry, index) => ({
    rank: index + 1,
    seq: entry.seq,
    stage: entry.stage,
    round: entry.round,
})

// Partidos más destacados del torneo (cualquier fase), de mayor a menor
// puntaje; a igual puntaje, el que se jugó después (más cerca del cierre).
const buildHighlights = (entries) => {
    const ratingScale = ratingScaleOf(entries)

    return entries
        .filter(isRatedDuel)
        .map((entry) => ({ entry, score: highlightScore(entry, ratingScale) }))
        .sort((a, b) => b.score - a.score || b.entry.seq - a.entry.seq)
        .slice(0, HIGHLIGHTS_MAX)
        .map(({ entry }, index) => reference(entry, index))
}

// Sorpresas del torneo, de la mayor a la menor (ver `surpriseEntries`).
const buildSurprises = (entries) =>
    surpriseEntries(entries).slice(0, SURPRISES_MAX).map(reference)

module.exports = {
    buildHighlights,
    buildSurprises,
    highlightScore,
    matchupQuality,
    ratingScaleOf,
    surpriseEntries,
}
