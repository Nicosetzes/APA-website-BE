// Torneos del jugador en el año: rendimiento contra lo esperado
// (`buildTournamentComparisonsPayload` sobre los eventos del año), fase
// alcanzada (`buildTournamentFacts` + `RANK_PHASE`, lo mismo que las rachas de
// `/api/statistics`) y títulos y finales decididos en el año.
const {
    RANK_PHASE,
    ROUND_RANK,
    buildTournamentFacts,
} = require("../../controller/getStatistics/domain/tournamentStreaks")
const {
    buildTournamentComparisonsPayload,
} = require("../playerRatings/tournaments")
const { getRecapDateOf } = require("../../utils/argentinaDay")
const { compareNames } = require("./player")

const CHAMPION_RANK = RANK_PHASE.indexOf("champion")
const FINAL_RANK = ROUND_RANK.final

const toTime = (value) => {
    if (value === null || value === undefined) return null
    const time = new Date(value).getTime()
    return Number.isNaN(time) ? null : time
}

const isPlayedAndValid = (match) =>
    match.played !== false && match.valid !== false

const idOf = (reference) =>
    reference?.id === undefined || reference?.id === null
        ? null
        : String(reference.id)

const recapYearOf = (value, precision) => {
    const date = getRecapDateOf(toTime(value), precision)
    return date === null ? null : Number(date.slice(0, 4))
}

// Año en que se decidió el torneo: el de la última final jugada y, si no hay,
// el del cierre (`closedAt`) de un torneo terminado.
const decidedYearOf = (fact, tournament) => {
    let last = null
    for (const final of fact?.finals ?? []) {
        if (final.played === false) continue
        const time = toTime(final.playedAt)
        if (time === null) continue
        if (!last || time > last.time) last = { time, final }
    }
    if (last) {
        return recapYearOf(last.time, last.final.playedAtPrecision ?? null)
    }

    const source = tournament ?? fact
    if (!source || source.ongoing === true || !source.closedAt) return null
    return recapYearOf(source.closedAt, source.closedAtPrecision ?? null)
}

const performanceKey = (tournamentId, playerId) =>
    `${tournamentId}\u0000${playerId}`

// Mayor (o menor) diferencia contra lo esperado; ante empate, más partidos y
// después el nombre.
const pickExtreme = (entries, sign) =>
    [...entries].sort(
        (a, b) =>
            sign *
                (b.differencePercentagePoints - a.differencePercentagePoints) ||
            b.matches - a.matches ||
            compareNames(a.name ?? "", b.name ?? "")
    )[0] ?? null

const buildTournamentSections = ({
    yearEvents,
    matches,
    tournaments,
    config,
    names,
    year,
    playerIds,
}) => {
    const playedValid = []
    const extra = []
    for (const match of matches) {
        if (isPlayedAndValid(match)) playedValid.push(match)
        else extra.push(match)
    }
    const facts = new Map(
        buildTournamentFacts({
            matches: playedValid,
            extraPlayoffMatches: extra,
            tournaments,
        }).map((fact) => [fact.id, fact])
    )
    const documents = new Map(
        tournaments.map((tournament) => [String(tournament._id), tournament])
    )
    const comparisons = buildTournamentComparisonsPayload({
        periodEvents: yearEvents,
        config,
        names,
    }).data
    const performances = new Map(
        comparisons.performances.map((performance) => [
            performanceKey(performance.tournamentId, performance.playerId),
            performance,
        ])
    )

    const sections = new Map()
    for (const playerId of playerIds) {
        const list = []
        // `comparisons.tournaments` está en orden de su primer partido del año.
        for (const summary of comparisons.tournaments) {
            const performance = performances.get(
                performanceKey(summary.id, playerId)
            )
            if (!performance) continue

            const tournament = documents.get(summary.id) ?? null
            // Un torneo cancelado (`valid: false`) no aparece en el resumen.
            if (tournament?.valid === false) continue
            const fact = facts.get(summary.id) ?? null
            let phaseReached = null
            let champion = false
            let finalist = false
            if (fact) {
                const rank = fact.ranks.get(playerId)
                phaseReached = RANK_PHASE[rank] ?? null
                champion = rank === CHAMPION_RANK
                finalist = rank === FINAL_RANK
            } else if (tournament && tournament.ongoing === false) {
                // Sin playoff: campeón y subcampeón salen del cierre.
                champion =
                    idOf(tournament.outcome?.champion?.player) === playerId
                finalist =
                    !champion &&
                    idOf(tournament.outcome?.finalist?.player) === playerId
            }

            list.push({
                id: summary.id,
                name: tournament?.name ?? summary.name,
                format: tournament?.format ?? fact?.format ?? null,
                // Imagen (trofeo) del torneo en Cloudinary, o `null`.
                cloudinaryId: tournament?.cloudinary_id ?? null,
                ongoing: tournament ? tournament.ongoing === true : false,
                decidedInYear: decidedYearOf(fact, tournament) === year,
                matches: performance.matches,
                record: performance.record,
                ratingChange: performance.ratingChange,
                actualPercentage: performance.actualPercentage,
                expectedPercentage: performance.expectedPercentage,
                differencePercentagePoints:
                    performance.differencePercentagePoints,
                comparable: performance.comparable,
                phaseReached,
                champion,
                finalist,
            })
        }

        const comparable = list.filter((entry) => entry.comparable)
        const best = pickExtreme(comparable, 1)
        const worst = pickExtreme(comparable, -1)

        sections.set(playerId, {
            list,
            titles: list.filter(
                (entry) => entry.champion && entry.decidedInYear
            ).length,
            finals: list.filter(
                (entry) =>
                    (entry.champion || entry.finalist) && entry.decidedInYear
            ).length,
            best,
            // Con un solo torneo comparable no hay "peor" distinto del mejor.
            worst: worst && best && worst.id === best.id ? null : worst,
        })
    }

    return sections
}

module.exports = { buildTournamentSections, decidedYearOf }
