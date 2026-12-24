// Contexto del resumen anual: todos los números del "Resumen APA <año>" y de
// los "Premios APA <año>" (decisiones D1-D10 del plan). Es una función pura:
// no lee la base (para eso está `service/retrieveYearReviewContext`).
//
// Población (D1): los eventos del motor de ratings, igual que
// `/api/ratings/period` y `/api/ratings/history`. Un partido definido por
// penales es un empate para V/E/D, puntos y rachas.
const crypto = require("node:crypto")

const { getPlayoffRoundForId } = require("../../config/playoffFormats")
const {
    HEAD_TO_HEAD_MIN_MATCHES,
    YEAR_REVIEW_MIN_MATCHES,
} = require("../../config/yearReview")
const { buildRatingTransfers } = require("../playerRatings/history")
const { buildNameIndex, round } = require("../playerRatings/presentation")
const { pickArchetypes } = require("./archetypes")
const {
    awardsWonBy,
    buildAwards,
    topMatchesOfTheYear,
    topSurprisesOfTheYear,
} = require("./awards")
const { classifyYear, hasYearStarted } = require("./period")
const { buildRankings } = require("./rankings")
const {
    buildCuriosities,
    buildHeadToHead,
    buildMoments,
    buildStreaks,
    buildTeams,
    buildTotals,
    compareNames,
    createMatchRef,
    groupEntries,
    mostActiveMonthOf,
} = require("./player")
const { buildRatings } = require("./rating")
const { buildTournamentSections } = require("./tournaments")

const toPlain = (value) =>
    typeof value?.toObject === "function" ? value.toObject() : value

const difference = (current, previous, digits) =>
    current === null || previous === null
        ? null
        : round(current - previous, digits)

// Ronda de playoff de un evento: sale del `playoff_id` del partido
// (`retrieveAllMatches`) y del formato del torneo.
const createRoundOf = (matches, tournamentsById) => {
    const playoffIds = new Map()
    for (const match of matches) {
        if (match.type === "playoff" && Number.isInteger(match.playoff_id)) {
            playoffIds.set(String(match._id), match.playoff_id)
        }
    }
    return (event) => {
        if (event.type !== "playoff") return null
        const playoffId = playoffIds.get(event.matchId)
        if (playoffId === undefined) return null
        const format =
            event.tournamentFormat ??
            tournamentsById.get(event.tournamentId)?.format ??
            null
        return getPlayoffRoundForId(format, playoffId)
    }
}

const isPlayedValid = (match) => match.played !== false && match.valid !== false
const idOf = (reference) =>
    reference?.id === undefined || reference?.id === null
        ? null
        : String(reference.id)
// Diferencia global (en goles) con la que terminó una serie a dos piernas, para
// la VUELTA de esa serie (`event.leg === 2`). Es `null` si el partido no es una
// vuelta o si no hay una ida y una vuelta jugadas y válidas, con los mismos
// jugadores invertidos. La ida de la serie y el desempate no se evalúan.
const createSeriesGapOf = (matches) => {
    const series = new Map()
    for (const match of matches) {
        if (match.type !== "playoff" || !isPlayedValid(match)) continue
        if (!Number.isInteger(match.playoff_id)) continue
        if (match.leg !== 1 && match.leg !== 2) continue
        const key = `${idOf(match.tournament)}:${match.playoff_id}`
        if (!series.has(key)) series.set(key, {})
        series.get(key)[match.leg] = match
    }
    const gapByMatchId = new Map()
    for (const { 1: first, 2: second } of series.values()) {
        if (!first || !second) continue
        const sameUnits =
            idOf(first.playerP1) !== null &&
            idOf(first.playerP1) === idOf(second.playerP2) &&
            idOf(first.playerP2) === idOf(second.playerP1)
        if (!sameUnits) continue
        const aggregateP1 = first.scoreP1 + second.scoreP2
        const aggregateP2 = first.scoreP2 + second.scoreP1
        gapByMatchId.set(
            String(second._id),
            Math.abs(aggregateP1 - aggregateP2)
        )
    }
    return (event) =>
        event.leg === 2 ? gapByMatchId.get(event.matchId) ?? null : null
}
const buildDataQuality = ({ yearEvents, undatedEvents }) => {
    // D2: sin precisión cuenta como exacta.
    const nonExactDateMatches = yearEvents.filter(
        (event) =>
            event.playedAtPrecision !== null &&
            event.playedAtPrecision !== undefined &&
            event.playedAtPrecision !== "exact"
    ).length
    const warnings = []
    if (nonExactDateMatches > 0) {
        warnings.push(
            `${nonExactDateMatches} partido(s) del año tienen fecha sin hora: cuentan para el día calendario en que se cargaron.`
        )
    }
    if (undatedEvents > 0) {
        warnings.push(
            `${undatedEvents} partido(s) del historial no tienen fecha: no cuentan para ningún año (sí para el rating).`
        )
    }
    return {
        nonExactDateMatches,
        undatedMatchesExcluded: undatedEvents,
        warnings,
    }
}

const buildCommunity = (yearEvents) => {
    const tournaments = new Set()
    const players = new Set()
    let goals = 0
    for (const event of yearEvents) {
        if (event.tournamentId) tournaments.add(event.tournamentId)
        players.add(event.p1.id)
        players.add(event.p2.id)
        goals += event.scoreP1 + event.scoreP2
    }
    return {
        matches: yearEvents.length,
        goals,
        tournaments: tournaments.size,
        activePlayers: players.size,
        mostActiveMonth: mostActiveMonthOf(yearEvents),
    }
}

const buildYearReviewContext = ({
    timeline,
    users = [],
    tournaments = [],
    matches = [],
    year,
    now,
}) => {
    const config = timeline.config
    const names = buildNameIndex(users || [])
    const plainTournaments = (tournaments || []).map(toPlain)
    const plainMatches = (matches || []).map(toPlain)
    const tournamentsById = new Map(
        plainTournaments.map((tournament) => [
            String(tournament._id),
            tournament,
        ])
    )
    const nameOf = (id, fallback) => names.get(id) ?? fallback
    const period = classifyYear({ timeline, year, now })
    const { yearEvents } = period

    // D4: elegibles con al menos `YEAR_REVIEW_MIN_MATCHES` partidos del año.
    const entriesByPlayer = groupEntries(yearEvents)
    const counted = [...entriesByPlayer].map(([id, entries]) => {
        const side = entries[0].side
        return {
            player: { id, name: nameOf(id, side.name) },
            matches: entries.length,
        }
    })
    const byMatches = (a, b) =>
        b.matches - a.matches || compareNames(a.player.name, b.player.name)
    const eligible = counted
        .filter((row) => row.matches >= YEAR_REVIEW_MIN_MATCHES)
        .sort(byMatches)
    const ineligible = counted
        .filter((row) => row.matches < YEAR_REVIEW_MIN_MATCHES)
        .sort(byMatches)
    const eligiblePlayers = [...eligible]
        .map((row) => row.player)
        .sort((a, b) => compareNames(a.name, b.name))
    const eligibleIds = eligiblePlayers.map((player) => player.id)

    const roundOf = createRoundOf(plainMatches, tournamentsById)
    const seriesGapOf = createSeriesGapOf(plainMatches)
    // Los partidos de torneos cancelados (`valid: false`) cuentan para el rating
    // y los totales, pero no compiten por los premios de partidos ni por la
    // lista de los mejores partidos del año.
    const matchAwardEvents = yearEvents.filter(
        (event) => tournamentsById.get(event.tournamentId)?.valid !== false
    )
    const matchRef = createMatchRef({
        names,
        roundOf,
        tournamentNameOf: (event) =>
            tournamentsById.get(event.tournamentId)?.name ??
            event.tournament ??
            null,
    })
    const ratings = buildRatings({
        yearEvents,
        startRanking: period.startRanking,
        endRanking: period.endRanking,
        config,
        names,
        year,
        playerIds: eligibleIds,
        firstDate: period.firstDate,
        lastDate: period.lastDate,
    })
    const tournamentSections = buildTournamentSections({
        yearEvents,
        matches: plainMatches,
        tournaments: plainTournaments,
        config,
        names,
        year,
        playerIds: eligibleIds,
    })
    const transfers = buildRatingTransfers(yearEvents)
    const previousEntries = groupEntries(period.previousYearEvents)
    const ratingAt = (ranking) =>
        new Map(ranking.map((player) => [player.id, player.rating]))
    const previousStart = ratingAt(period.previousStartRanking)
    const yearStart = ratingAt(period.startRanking)
    const initial = config.initialRating

    const players = eligiblePlayers.map((player) => {
        const entries = entriesByPlayer.get(player.id)
        const totals = buildTotals(entries)
        const previous = previousEntries.get(player.id) ?? []
        const previousTotals = previous.length ? buildTotals(previous) : null
        const previousYear = previousTotals
            ? {
                  year: year - 1,
                  totals: previousTotals,
                  ratingChange: round(
                      (yearStart.get(player.id) ?? initial) -
                          (previousStart.get(player.id) ?? initial)
                  ),
              }
            : null
        const rating = ratings.get(player.id)
        const { streaks } = buildStreaks(entries)

        return {
            player,
            totals,
            previousYear,
            comparison: previousYear
                ? {
                      matches: totals.matches - previousTotals.matches,
                      pointsPercentage: difference(
                          totals.pointsPercentage,
                          previousTotals.pointsPercentage,
                          1
                      ),
                      goalsForPerMatch: difference(
                          totals.goalsForPerMatch,
                          previousTotals.goalsForPerMatch,
                          2
                      ),
                      goalsAgainstPerMatch: difference(
                          totals.goalsAgainstPerMatch,
                          previousTotals.goalsAgainstPerMatch,
                          2
                      ),
                      ratingChange: difference(
                          rating.rating.change,
                          previousYear.ratingChange,
                          1
                      ),
                  }
                : null,
            rating: rating.rating,
            performanceVsExpected: rating.performanceVsExpected,
            upsets: rating.upsets,
            tournaments: tournamentSections.get(player.id),
            headToHead: buildHeadToHead({
                entries,
                playerId: player.id,
                transfers,
                names,
            }),
            streaks,
            teams: buildTeams(entries, matchRef),
            moments: buildMoments(entries, matchRef),
            curiosities: buildCuriosities(entries),
        }
    })

    const rankings = buildRankings(players)
    const withRankings = players.map((player) => ({
        ...player,
        rankings: rankings.get(player.player.id),
    }))
    // Cada personaje es exclusivo (salvo el fallback): se reparten entre todos.
    const archetypes = pickArchetypes({
        players: withRankings,
        period: period.period,
        year,
    })
    const awards = buildAwards({
        players,
        yearEvents,
        eligibleIds,
        config,
        names,
        roundOf,
        matchRef,
        seriesGapOf,
        matchAwardEvents,
    })

    return {
        year,
        isPreview: period.isPreview,
        period: period.period,
        config: {
            minMatches: YEAR_REVIEW_MIN_MATCHES,
            headToHeadMinMatches: HEAD_TO_HEAD_MIN_MATCHES,
        },
        eligibility: { eligible, ineligible },
        community: buildCommunity(yearEvents),
        players: withRankings.map((player) => ({
            ...player,
            archetype: archetypes.get(player.player.id),
            awardsWon: awardsWonBy(awards, player.player.id),
        })),
        awards,
        topMatches: topMatchesOfTheYear({
            yearEvents: matchAwardEvents,
            config,
            roundOf,
            matchRef,
            names,
            seriesGapOf,
        }),
        topSurprises: topSurprisesOfTheYear({
            yearEvents: matchAwardEvents,
            matchRef,
            names,
        }),
        dataQuality: buildDataQuality({
            yearEvents,
            undatedEvents: period.undatedEvents,
        }),
    }
}

// D13: sha256 del JSON de `data` sin `period.asOf`, así dos pedidos de una vista
// previa sin partidos nuevos dan el mismo hash.
const computeContextHash = (data) => {
    // eslint-disable-next-line no-unused-vars
    const { asOf, ...period } = data.period
    return crypto
        .createHash("sha256")
        .update(JSON.stringify({ ...data, period }))
        .digest("hex")
}

module.exports = {
    buildYearReviewContext,
    computeContextHash,
    createSeriesGapOf,
    hasYearStarted,
}
