// D6: personaje (arquetipo) de cada jugador. Las reglas (`ARCHETYPE_RULES`) se
// evalúan en orden de prioridad y cada personaje es EXCLUSIVO: si lo cumplen
// varios jugadores se lo lleva el más fuerte (`STRENGTH`, con el desempate
// general), y los demás siguen con las reglas que quedan. Los que no se quedan
// con ninguno reciben `competitor` (Ted Lasso), el único personaje compartido.
// Cada resultado trae `reason`, una oración en voseo con los números, que el
// modelo solo narra.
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

// Fuerza con la que un jugador cumple cada regla: se comparan en orden y gana
// el mayor. Es la medida del personaje; `evidence` ya trae los números.
const STRENGTH = {
    collector: (evidence, { player }) => [
        evidence.titles,
        player.tournaments.finals ?? 0,
    ],
    king: (evidence) => [evidence.daysAsLeader / evidence.daysElapsed],
    rocket: (evidence) => [evidence.ratingChange],
    giantKiller: (evidence) => [
        evidence.differencePercentagePoints,
        evidence.underdogMatches,
    ],
    knockoutBeast: (evidence) => [evidence.edge, evidence.knockoutMatches],
    wall: (evidence) => [-evidence.goalsAgainstPerMatch],
    scorer: (evidence) => [evidence.goalsForPerMatch],
    tireless: (evidence, { player }) => [
        evidence.matches,
        player.totals.activeDays ?? 0,
    ],
    rollercoaster: (evidence) => [evidence.range],
    rebuilding: (evidence) => [-evidence.ratingChange],
}
const compareNumbers = (a, b) => {
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
        const difference = (b[index] ?? 0) - (a[index] ?? 0)
        if (difference !== 0) return difference
    }
    return 0
}
// Desempate general: mayor rating al cierre, mayor porcentaje de puntos y
// después el nombre.
const compareGeneral = (a, b) =>
    (b.rating?.end ?? 0) - (a.rating?.end ?? 0) ||
    (b.totals?.pointsPercentage ?? 0) - (a.totals?.pointsPercentage ?? 0) ||
    String(a.player.name).localeCompare(String(b.player.name), "es")
const toArchetype = (rule, result) => ({
    key: rule.key,
    label: rule.label,
    reason: result.reason,
    evidence: result.evidence,
})
// `players`: `[{ player: { id, name }, tournaments, rating, performanceVsExpected,
// curiosities, rankings, totals }]`. Devuelve un Map id -> personaje.
const pickArchetypes = ({ players, period, year }) => {
    const picked = new Map()
    const fallback = ARCHETYPE_RULES.find((rule) => rule.key === "competitor")
    for (const rule of ARCHETYPE_RULES) {
        if (rule === fallback) continue
        const candidates = players
            .filter((player) => !picked.has(player.player.id))
            .map((player) => ({
                player,
                result: EVALUATORS[rule.key](rule, { player, period, year }),
            }))
            .filter((candidate) => candidate.result)
        if (candidates.length === 0) continue
        const strengthOf = ({ player, result }) =>
            STRENGTH[rule.key](result.evidence, { player })
        candidates.sort(
            (a, b) =>
                compareNumbers(strengthOf(a), strengthOf(b)) ||
                compareGeneral(a.player, b.player)
        )
        const [winner] = candidates
        picked.set(winner.player.player.id, toArchetype(rule, winner.result))
    }
    // Los que no se quedaron con ninguno comparten el fallback.
    for (const player of players) {
        if (picked.has(player.player.id)) continue
        picked.set(
            player.player.id,
            toArchetype(
                fallback,
                EVALUATORS.competitor(fallback, { player, period, year })
            )
        )
    }
    return picked
}
module.exports = { formatNumber, pickArchetypes }
