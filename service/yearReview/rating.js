// Rating APA del jugador en el año: lo mismo que `GET /api/ratings/history`
// (`buildHistoryPayload`) con las fotos del ranking al empezar y al terminar el
// año (D2), más los días como #1 y los reinados.
const { buildHistoryPayload } = require("../playerRatings/history")
const { createLeadershipTracker } = require("../playerRatings/leadership")
const { shiftArgentinaDate } = require("../../utils/argentinaDay")

// Días como #1: se agrupan los eventos del año por fecha de recap y se recorren
// las fechas del 1/1 a `lastDate`. Después de aplicar los partidos de cada
// fecha (en orden `seq`), esa fecha cuenta para quien quedó #1. `reigns` es 1
// si el jugador ya era #1 al empezar el año más las veces que llegó al #1
// durante el año.
const trackLeadership = ({
    yearEvents,
    startRanking,
    provisionalMatches,
    firstDate,
    lastDate,
}) => {
    const tracker = createLeadershipTracker({
        provisionalMatches,
        seed: startRanking,
    })
    const leaderAtStart = tracker.leader()
    const reigns = new Map()
    const days = new Map()
    if (leaderAtStart !== null) reigns.set(leaderAtStart, 1)

    const byDate = new Map()
    for (const event of [...yearEvents].sort((a, b) => a.seq - b.seq)) {
        if (!byDate.has(event.recapDate)) byDate.set(event.recapDate, [])
        byDate.get(event.recapDate).push(event)
    }

    const apply = (event) => {
        const before = tracker.leader()
        tracker.apply(event)
        const after = tracker.leader()
        if (after !== null && after !== before) {
            reigns.set(after, (reigns.get(after) ?? 0) + 1)
        }
    }

    for (let date = firstDate; date <= lastDate; ) {
        for (const event of byDate.get(date) ?? []) apply(event)
        byDate.delete(date)
        const leader = tracker.leader()
        if (leader !== null) days.set(leader, (days.get(leader) ?? 0) + 1)
        date = shiftArgentinaDate(date, 1)
    }
    // Partidos con fecha posterior a hoy (no debería haber): igual cuentan para
    // el #1 al cierre, que tiene que coincidir con la foto final.
    for (const events of byDate.values()) {
        for (const event of events) apply(event)
    }

    return { leaderAtStart, leaderAtEnd: tracker.leader(), reigns, days }
}

const buildRatings = ({
    yearEvents,
    startRanking,
    endRanking,
    config,
    names,
    year,
    playerIds,
    firstDate,
    lastDate,
}) => {
    const byPlayer = new Map()
    if (playerIds.length === 0) return byPlayer

    const history = buildHistoryPayload({
        previousRanking: startRanking,
        currentRanking: endRanking,
        periodEvents: yearEvents,
        config,
        names,
        dateFrom: `${year}-01-01`,
        dateTo: `${year}-12-31`,
        playerIds,
    })
    const leadership = trackLeadership({
        yearEvents,
        startRanking,
        provisionalMatches: config.provisionalMatches,
        firstDate,
        lastDate,
    })

    for (const row of history.data.players) {
        const { summary } = row
        const id = row.player.id
        byPlayer.set(id, {
            rating: {
                // Quien debuta en el año arranca del rating inicial.
                start: row.start ? row.start.rating : config.initialRating,
                end: row.end.rating,
                change: summary.ratingChange,
                peak: { rating: summary.max.rating, t: summary.max.t },
                low: { rating: summary.min.rating, t: summary.min.t },
                startPosition: summary.previousPosition,
                endPosition: summary.position,
                positionChange: summary.positionChange,
                provisional: summary.provisional,
                leaderMatches: summary.leaderMatches,
                daysAsLeader: leadership.days.get(id) ?? 0,
                reigns: leadership.reigns.get(id) ?? 0,
                leaderAtStart: leadership.leaderAtStart === id,
                leaderAtEnd: leadership.leaderAtEnd === id,
            },
            performanceVsExpected: summary.performanceVsExpected,
            upsets: {
                biggestUpsetWon: summary.biggestUpsetWon,
                worstUpsetLost: summary.worstUpsetLost,
            },
        })
    }

    return byPlayer
}

module.exports = { buildRatings, trackLeadership }
