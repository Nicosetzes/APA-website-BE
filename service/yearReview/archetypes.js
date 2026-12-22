// D6: arquetipo del jugador. Las reglas (`ARCHETYPE_RULES`) se evalúan en
// orden y gana la primera que se cumple; `competitor` es el fallback. Cada
// resultado trae `reason`, una oración en voseo con los números, que el modelo
// solo narra.
const { ARCHETYPE_RULES } = require("../../config/yearReview")
const { round } = require("../playerRatings/presentation")

// Número con coma decimal ("52,3"); con `signed`, siempre con signo.
const formatNumber = (value, { signed = false } = {}) => {
    const text = String(Math.abs(value)).replace(".", ",")
    if (value < 0) return `-${text}`
    return signed ? `+${text}` : text
}

const plural = (count, singular, pluralForm) =>
    `${formatNumber(count)} ${count === 1 ? singular : pluralForm}`

// Cada evaluador devuelve `{ evidence, reason }` si la regla se cumple, o
// `null`.
const EVALUATORS = {
    collector: (rule, { player, year }) => {
        const { titles } = player.tournaments
        if (!(titles >= rule.minTitles)) return null
        return {
            evidence: { titles },
            reason: `Ganaste ${plural(
                titles,
                "título",
                "títulos"
            )} en ${year}.`,
        }
    },
    king: (rule, { player, period }) => {
        const days = player.rating.daysAsLeader
        const total = period.daysElapsed
        if (!(total > 0)) return null
        const share = days / total
        if (!(share >= rule.minLeaderDaysShare)) return null
        return {
            evidence: { daysAsLeader: days, daysElapsed: total },
            reason: `Fuiste #1 del Rating APA ${formatNumber(
                days
            )} de los ${formatNumber(total)} días del año (${formatNumber(
                round(share * 100)
            )} %).`,
        }
    },
    rocket: (rule, { player }) => {
        const { change } = player.rating
        if (!(change >= rule.minRatingChange)) return null
        return {
            evidence: { ratingChange: change },
            reason: `Tu rating subió ${formatNumber(change)} puntos en el año.`,
        }
    },
    giantKiller: (rule, { player }) => {
        const { matches, differencePercentagePoints: difference } =
            player.performanceVsExpected.underdog
        if (!(matches >= rule.minUnderdogMatches)) return null
        if (!(difference >= rule.minUnderdogDifference)) return null
        return {
            evidence: {
                underdogMatches: matches,
                differencePercentagePoints: difference,
            },
            reason: `Jugaste ${plural(
                matches,
                "partido",
                "partidos"
            )} sin ser favorito y sacaste ${formatNumber(
                difference
            )} puntos porcentuales más de lo que esperaba el Elo.`,
        }
    },
    knockoutBeast: (rule, { player }) => {
        const { knockout, regular } = player.curiosities.stages
        if (!(knockout.matches >= rule.minKnockoutMatches)) return null
        if (knockout.pointsPercentage === null) return null
        if (regular.pointsPercentage === null) return null
        const edge = round(knockout.pointsPercentage - regular.pointsPercentage)
        if (!(edge >= rule.minKnockoutEdge)) return null
        return {
            evidence: {
                knockoutMatches: knockout.matches,
                knockoutPointsPercentage: knockout.pointsPercentage,
                regularPointsPercentage: regular.pointsPercentage,
                edge,
            },
            reason: `En eliminación sacaste el ${formatNumber(
                knockout.pointsPercentage
            )} % de los puntos en ${plural(
                knockout.matches,
                "partido",
                "partidos"
            )}, ${formatNumber(
                edge
            )} puntos más que en fase regular (${formatNumber(
                regular.pointsPercentage
            )} %).`,
        }
    },
    wall: (rule, { player }) => {
        const entry = player.rankings[rule.rankingMetric]
        if (entry.rank !== 1) return null
        return {
            evidence: { goalsAgainstPerMatch: entry.value, rank: 1 },
            reason: `Fuiste el que menos goles recibió por partido: ${formatNumber(
                entry.value
            )}.`,
        }
    },
    scorer: (rule, { player }) => {
        const entry = player.rankings[rule.rankingMetric]
        if (entry.rank !== 1) return null
        return {
            evidence: { goalsForPerMatch: entry.value, rank: 1 },
            reason: `Fuiste el que más goles hizo por partido: ${formatNumber(
                entry.value
            )}.`,
        }
    },
    tireless: (rule, { player }) => {
        const entry = player.rankings[rule.rankingMetric]
        if (entry.rank !== 1) return null
        return {
            evidence: { matches: entry.value, rank: 1 },
            reason: `Fuiste el que más partidos jugó: ${formatNumber(
                entry.value
            )}.`,
        }
    },
    rollercoaster: (rule, { player }) => {
        const { peak, low } = player.rating
        const range = round(peak.rating - low.rating)
        if (!(range >= rule.minRatingRange)) return null
        return {
            evidence: { peak: peak.rating, low: low.rating, range },
            reason: `Entre tu máximo (${formatNumber(
                peak.rating
            )}) y tu mínimo (${formatNumber(low.rating)}) hubo ${formatNumber(
                range
            )} puntos de rating.`,
        }
    },
    rebuilding: (rule, { player, year }) => {
        const { change } = player.rating
        if (!(change <= rule.maxRatingChange)) return null
        return {
            evidence: { ratingChange: change },
            reason: `Tu rating bajó ${formatNumber(
                Math.abs(change)
            )} puntos en el año: ${year + 1} es para recuperarlo.`,
        }
    },
    competitor: (rule, { player }) => ({
        evidence: {
            matches: player.totals.matches,
            pointsPercentage: player.totals.pointsPercentage,
        },
        reason: `Jugaste ${plural(
            player.totals.matches,
            "partido",
            "partidos"
        )} y sacaste el ${formatNumber(
            player.totals.pointsPercentage
        )} % de los puntos.`,
    }),
}

// `player` necesita `tournaments`, `rating`, `performanceVsExpected`,
// `curiosities`, `rankings` y `totals`.
const pickArchetype = ({ player, period, year }) => {
    for (const rule of ARCHETYPE_RULES) {
        const result = EVALUATORS[rule.key](rule, { player, period, year })
        if (result) {
            return {
                key: rule.key,
                label: rule.label,
                reason: result.reason,
                evidence: result.evidence,
            }
        }
    }
    // Inalcanzable mientras `competitor` siga al final de las reglas.
    throw new Error("ARCHETYPE_RULES no tiene fallback")
}

module.exports = { formatNumber, pickArchetype }
