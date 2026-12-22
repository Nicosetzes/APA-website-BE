// Secciones del resumen de un jugador que salen solo de sus partidos del año:
// totales, rachas, equipos, momentos, curiosidades y cara a cara (D1, D7).
// Todo se cuenta sobre los eventos del motor: un partido definido por penales
// es un empate (resultado 0,5) para V/E/D, puntos y rachas.
const {
    HEAD_TO_HEAD_MIN_MATCHES,
    MONTH_LABELS,
    YEAR_REVIEW_TEAM_MIN_MATCHES,
} = require("../../config/yearReview")
const { eventProbability } = require("../playerRatings/eventProbability")
const { displayName, round, toIso } = require("../playerRatings/presentation")
const { isKnockoutMatch } = require("../../utils/matchPhase")

const isCount = (value) => Number.isInteger(value) && value >= 0

const compareNames = (a, b) => String(a).localeCompare(String(b), "es")

// Equipo de un lado del evento (`{ id, name }`) o `null`, como el historial.
const teamOf = (side) => {
    const name =
        typeof side?.team === "string" && side.team !== "" ? side.team : null
    const teamId = side?.teamId ?? null
    return name === null && teamId === null ? null : { id: teamId, name }
}

// Un evento del año desde el punto de vista de un jugador.
const toEntry = (event, playerId) => {
    const isP1 = event.p1.id === playerId
    const hasShootout = isCount(event.shootoutP1) && isCount(event.shootoutP2)
    return {
        event,
        isP1,
        side: isP1 ? event.p1 : event.p2,
        opponent: isP1 ? event.p2 : event.p1,
        result: isP1 ? event.resultP1 : 1 - event.resultP1,
        expected: isP1 ? event.expectedP1 : 1 - event.expectedP1,
        goalsFor: isP1 ? event.scoreP1 : event.scoreP2,
        goalsAgainst: isP1 ? event.scoreP2 : event.scoreP1,
        penalties: hasShootout
            ? {
                  for: isP1 ? event.shootoutP1 : event.shootoutP2,
                  against: isP1 ? event.shootoutP2 : event.shootoutP1,
              }
            : null,
    }
}

// Partidos de cada jugador, en el orden del motor (`seq`).
const groupEntries = (events) => {
    const byPlayer = new Map()
    for (const event of events) {
        for (const side of [event.p1, event.p2]) {
            if (!byPlayer.has(side.id)) byPlayer.set(side.id, [])
            byPlayer.get(side.id).push(toEntry(event, side.id))
        }
    }
    return byPlayer
}

// Referencia a un partido desde el punto de vista del jugador (contrato "Match
// ref"). `roundOf(event)` da la ronda de playoff o `null`.
const createMatchRef =
    ({ names, roundOf, tournamentNameOf }) =>
    (entry) => {
        if (!entry) return null
        const { event, isP1, side, opponent } = entry
        // Mismo criterio que el historial: sin `kind`, solo resuelve `regular`.
        const kind = event.kind ?? (event.type === "regular" ? "win" : null)
        return {
            matchId: event.matchId,
            t: toIso(event.time),
            tournament: {
                id: event.tournamentId,
                name: tournamentNameOf(event),
            },
            type: event.type,
            round: roundOf(event),
            opponent: { id: opponent.id, name: displayName(names, opponent) },
            score: { for: entry.goalsFor, against: entry.goalsAgainst },
            penalties: entry.penalties,
            teams: { for: teamOf(side), against: teamOf(opponent) },
            expectedScore: round(entry.expected, 3),
            probability: eventProbability({
                kind,
                expectedP1: event.expectedP1,
                isP1,
            }),
        }
    }

const pointsPercentage = (wins, draws, matches) =>
    matches > 0 ? round(((3 * wins + draws) / (3 * matches)) * 100, 1) : null

const buildTotals = (entries) => {
    let wins = 0
    let draws = 0
    let losses = 0
    let goalsFor = 0
    let goalsAgainst = 0
    let cleanSheets = 0
    const days = new Set()

    for (const entry of entries) {
        if (entry.result === 1) wins += 1
        else if (entry.result === 0) losses += 1
        else draws += 1
        goalsFor += entry.goalsFor
        goalsAgainst += entry.goalsAgainst
        if (entry.goalsAgainst === 0) cleanSheets += 1
        if (entry.event.recapDate) days.add(entry.event.recapDate)
    }

    const matches = entries.length
    const perMatch = (goals) => (matches > 0 ? round(goals / matches, 2) : null)

    return {
        matches,
        wins,
        draws,
        losses,
        goalsFor,
        goalsAgainst,
        goalDifference: goalsFor - goalsAgainst,
        pointsPercentage: pointsPercentage(wins, draws, matches),
        winPercentage: matches > 0 ? round((wins / matches) * 100, 1) : null,
        cleanSheets,
        goalsForPerMatch: perMatch(goalsFor),
        goalsAgainstPerMatch: perMatch(goalsAgainst),
        activeDays: days.size,
    }
}

// Rachas del año (D1: los penales son empate).
const STREAK_RULES = {
    wins: (result) => result === 1,
    unbeaten: (result) => result !== 0,
    losses: (result) => result === 0,
    winless: (result) => result !== 1,
}

// La racha más larga que cumple `test`; ante igual largo, la que terminó
// primero.
const longestRun = (entries, test) => {
    let best = null
    let current = null
    for (const entry of entries) {
        if (!test(entry.result)) {
            current = null
            continue
        }
        if (!current) current = { length: 0, first: entry, last: entry }
        current.length += 1
        current.last = entry
        if (!best || current.length > best.length) best = { ...current }
    }
    return best
}

const presentRun = (run) =>
    run && {
        length: run.length,
        from: toIso(run.first.event.time),
        to: toIso(run.last.event.time),
        fromMatchId: run.first.event.matchId,
        toMatchId: run.last.event.matchId,
    }

// `runs` (con los eventos) sirve para los premios; `streaks` es lo publicado.
const buildStreaks = (entries) => {
    const runs = {}
    const streaks = {}
    for (const [key, test] of Object.entries(STREAK_RULES)) {
        runs[key] = longestRun(entries, test)
        streaks[key] = presentRun(runs[key])
    }
    return { runs, streaks }
}

const teamKey = (team) =>
    team.id !== null ? `id:${String(team.id)}` : `name:${team.name}`

const compareTeamUsage = (a, b) =>
    b.matches - a.matches ||
    (b.pointsPercentage ?? -1) - (a.pointsPercentage ?? -1) ||
    compareNames(a.team.name ?? "", b.team.name ?? "")

const compareTeamPerformance = (a, b) =>
    (b.pointsPercentage ?? -1) - (a.pointsPercentage ?? -1) ||
    b.matches - a.matches ||
    compareNames(a.team.name ?? "", b.team.name ?? "")

const isFiniteNumber = (value) =>
    typeof value === "number" && Number.isFinite(value)

const emptyOverallBucket = () => ({
    matches: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    expectedSum: 0,
})
// `null` si no hubo partidos en esa situación.
const finishOverallBucket = ({ expectedSum, ...bucket }) => {
    if (bucket.matches === 0) return null
    // Mismo criterio que `performanceVsExpected`: victoria 1, empate 0,5.
    const actual = round(
        ((bucket.wins + bucket.draws / 2) / bucket.matches) * 100,
        1
    )
    const expected = round((expectedSum / bucket.matches) * 100, 1)
    return {
        ...bucket,
        pointsPercentage: pointsPercentage(
            bucket.wins,
            bucket.draws,
            bucket.matches
        ),
        actualPercentage: actual,
        expectedPercentage: expected,
        differencePercentagePoints: round(actual - expected, 1),
    }
}
const buildTeams = (entries, matchRef) => {
    const byTeam = new Map()
    for (const entry of entries) {
        const team = teamOf(entry.side)
        if (!team) continue
        const key = teamKey(team)
        if (!byTeam.has(key)) {
            byTeam.set(key, {
                team,
                matches: 0,
                wins: 0,
                draws: 0,
                losses: 0,
                goalsFor: 0,
                goalsAgainst: 0,
            })
        }
        const row = byTeam.get(key)
        if (row.team.name === null) row.team = team
        row.matches += 1
        if (entry.result === 1) row.wins += 1
        else if (entry.result === 0) row.losses += 1
        else row.draws += 1
        row.goalsFor += entry.goalsFor
        row.goalsAgainst += entry.goalsAgainst
    }

    const rows = [...byTeam.values()].map((row) => ({
        ...row,
        pointsPercentage: pointsPercentage(row.wins, row.draws, row.matches),
    }))
    const byUsage = [...rows].sort(compareTeamUsage)
    const best =
        rows
            .filter((row) => row.matches >= YEAR_REVIEW_TEAM_MIN_MATCHES)
            .sort(compareTeamPerformance)[0] ?? null

    // Victorias con un equipo de menor overall que el del rival. La mayor
    // diferencia; ante empate, la primera.
    let count = 0
    let biggest = null
    // Rendimiento según el overall del equipo propio contra el del rival: más,
    // igual o menos. `expected` es el puntaje esperado del motor (ya incluye
    // el término de equipo), así que la diferencia mide el rendimiento sobre lo
    // que decía el rating.
    const buckets = {
        higher: emptyOverallBucket(),
        equal: emptyOverallBucket(),
        lower: emptyOverallBucket(),
    }
    for (const entry of entries) {
        const own = entry.side.teamOverall
        const rival = entry.opponent.teamOverall
        if (!isFiniteNumber(own) || !isFiniteNumber(rival)) continue
        const bucket =
            buckets[own > rival ? "higher" : own < rival ? "lower" : "equal"]
        bucket.matches += 1
        bucket.expectedSum += entry.expected
        if (entry.result === 1) bucket.wins += 1
        else if (entry.result === 0) bucket.losses += 1
        else bucket.draws += 1
        if (entry.result !== 1 || !(own < rival)) continue
        count += 1
        const gap = rival - own
        if (!biggest || gap > biggest.gap) biggest = { entry, gap }
    }

    return {
        mostUsed: byUsage[0] ?? null,
        best,
        list: byUsage.slice(0, 5),
        byOverall: {
            higher: finishOverallBucket(buckets.higher),
            equal: finishOverallBucket(buckets.equal),
            lower: finishOverallBucket(buckets.lower),
        },
        underdogWins: {
            count,
            biggestGap: biggest
                ? { match: matchRef(biggest.entry), gap: round(biggest.gap) }
                : null,
        },
    }
}

// Mayor goleada a favor y en contra: más diferencia, después más goles del
// ganador y, ante empate, la primera.
const pickMoment = (entries, isResult, margin, goals) => {
    let best = null
    for (const entry of entries) {
        if (!isResult(entry)) continue
        if (
            !best ||
            margin(entry) > margin(best) ||
            (margin(entry) === margin(best) && goals(entry) > goals(best))
        ) {
            best = entry
        }
    }
    return best
}

const buildMoments = (entries, matchRef) => ({
    biggestWin: matchRef(
        pickMoment(
            entries,
            (entry) => entry.goalsFor > entry.goalsAgainst,
            (entry) => entry.goalsFor - entry.goalsAgainst,
            (entry) => entry.goalsFor
        )
    ),
    biggestLoss: matchRef(
        pickMoment(
            entries,
            (entry) => entry.goalsFor < entry.goalsAgainst,
            (entry) => entry.goalsAgainst - entry.goalsFor,
            (entry) => entry.goalsAgainst
        )
    ),
})

// Mes con más partidos (`{ month, label, matches }`); ante empate, el primero.
const mostActiveMonthOf = (events) => {
    const counts = new Map()
    for (const event of events) {
        if (!event.recapDate) continue
        const month = Number(event.recapDate.slice(5, 7))
        counts.set(month, (counts.get(month) ?? 0) + 1)
    }
    let best = null
    for (const [month, matches] of [...counts].sort((a, b) => a[0] - b[0])) {
        if (!best || matches > best.matches) {
            best = { month, label: MONTH_LABELS[month - 1], matches }
        }
    }
    return best
}

const busiestDayOf = (events) => {
    const counts = new Map()
    for (const event of events) {
        if (!event.recapDate) continue
        counts.set(event.recapDate, (counts.get(event.recapDate) ?? 0) + 1)
    }
    let best = null
    for (const [date, matches] of [...counts].sort((a, b) =>
        a[0] < b[0] ? -1 : 1
    )) {
        if (!best || matches > best.matches) best = { date, matches }
    }
    return best
}

const stageSummary = (entries) => {
    let wins = 0
    let draws = 0
    for (const entry of entries) {
        if (entry.result === 1) wins += 1
        else if (entry.result !== 0) draws += 1
    }
    return {
        matches: entries.length,
        pointsPercentage: pointsPercentage(wins, draws, entries.length),
    }
}

const buildCuriosities = (entries) => {
    const events = entries.map((entry) => entry.event)
    return {
        mostActiveMonth: mostActiveMonthOf(events),
        busiestDay: busiestDayOf(events),
        stages: {
            regular: stageSummary(
                entries.filter((entry) => !isKnockoutMatch(entry.event))
            ),
            knockout: stageSummary(
                entries.filter((entry) => isKnockoutMatch(entry.event))
            ),
        },
    }
}

// D7: "tu hijo" es el rival (con al menos `HEAD_TO_HEAD_MIN_MATCHES` partidos)
// con el mayor saldo positivo (victorias - derrotas); "tu papá", el de menor
// saldo negativo. Desempates: más partidos, después el porcentaje de puntos
// (mayor para el hijo, menor para el papá) y por último el nombre.
const pickHijo = (rivals) =>
    rivals
        .filter((row) => row.balance > 0)
        .sort(
            (a, b) =>
                b.balance - a.balance ||
                b.matches - a.matches ||
                b.pointsPercentage - a.pointsPercentage ||
                compareNames(a.rival.name, b.rival.name)
        )[0] ?? null

const pickPapa = (rivals) =>
    rivals
        .filter((row) => row.balance < 0)
        .sort(
            (a, b) =>
                a.balance - b.balance ||
                b.matches - a.matches ||
                a.pointsPercentage - b.pointsPercentage ||
                compareNames(a.rival.name, b.rival.name)
        )[0] ?? null

const pickTransfer = (rivals, sign) => {
    const [best] = rivals
        .filter((row) => sign * row.ratingTransfer > 0)
        .sort(
            (a, b) =>
                sign * (b.ratingTransfer - a.ratingTransfer) ||
                b.matches - a.matches ||
                compareNames(a.rival.name, b.rival.name)
        )
    return best
        ? {
              rival: best.rival,
              points: best.ratingTransfer,
              matches: best.matches,
          }
        : null
}

// `transfers` es `buildRatingTransfers` sobre todos los eventos del año.
const buildHeadToHead = ({ entries, playerId, transfers, names }) => {
    const byRival = new Map()
    for (const entry of entries) {
        const id = entry.opponent.id
        if (!byRival.has(id)) {
            byRival.set(id, {
                rival: { id, name: displayName(names, entry.opponent) },
                matches: 0,
                wins: 0,
                draws: 0,
                losses: 0,
                goalsFor: 0,
                goalsAgainst: 0,
            })
        }
        const row = byRival.get(id)
        row.matches += 1
        if (entry.result === 1) row.wins += 1
        else if (entry.result === 0) row.losses += 1
        else row.draws += 1
        row.goalsFor += entry.goalsFor
        row.goalsAgainst += entry.goalsAgainst
    }

    const transferTo = new Map(
        transfers
            .filter((row) => row.fromPlayerId === playerId)
            .map((row) => [row.toPlayerId, row.points])
    )

    const rivals = [...byRival.values()]
        .map((row) => ({
            ...row,
            balance: row.wins - row.losses,
            pointsPercentage: pointsPercentage(
                row.wins,
                row.draws,
                row.matches
            ),
            ratingTransfer: transferTo.get(row.rival.id) ?? 0,
        }))
        .sort(
            (a, b) =>
                b.matches - a.matches ||
                compareNames(a.rival.name, b.rival.name)
        )
    const qualifying = rivals.filter(
        (row) => row.matches >= HEAD_TO_HEAD_MIN_MATCHES
    )

    return {
        rivals,
        hijo: pickHijo(qualifying),
        papa: pickPapa(qualifying),
        mostPlayed: rivals[0] ?? null,
        ratingTransfer: {
            tookMostFrom: pickTransfer(rivals, 1),
            lostMostTo: pickTransfer(rivals, -1),
        },
    }
}

module.exports = {
    buildCuriosities,
    buildHeadToHead,
    buildMoments,
    buildStreaks,
    buildTeams,
    buildTotals,
    busiestDayOf,
    compareNames,
    createMatchRef,
    groupEntries,
    mostActiveMonthOf,
    pointsPercentage,
    teamOf,
    toEntry,
}
