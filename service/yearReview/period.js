// Período del resumen anual (D2, D3): qué eventos del motor son del año, las
// fotos del ranking al empezar y al terminar el año y si es una vista previa.
const { rankPlayers, snapshotBefore } = require("../playerRatings")
const { toIso } = require("../playerRatings/presentation")
const {
    getArgentinaYearRange,
    getRecapDateOf,
} = require("../../utils/argentinaDay")

const DAY_MS = 24 * 60 * 60 * 1000

const DAY_BOUNDARY = "06:00 America/Argentina/Buenos_Aires"

const toTime = (value) => {
    if (value === null || value === undefined) return null
    const time = value instanceof Date ? value.getTime() : Number(value)
    return Number.isFinite(time) ? time : null
}

const yearOf = (recapDate) =>
    recapDate === null ? null : Number(recapDate.slice(0, 4))

// D3: un año se puede pedir desde que empezó (1/1 a las 06:00 ART).
const hasYearStarted = (year, now) =>
    getArgentinaYearRange(year).start <= toTime(now)

// Días de `from` a `to` (`YYYY-MM-DD`), ambos incluidos.
const daysBetween = (from, to) =>
    Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1)

// Eventos del motor con `seq` (posición en `timeline.events`, como
// `periodSource.js`), su fecha de recap (D2) y su año.
const decorateEvents = (events) =>
    events.map((event, index) => {
        const recapDate = getRecapDateOf(event.time, event.playedAtPrecision)
        return {
            ...event,
            seq: index + 1,
            recapDate,
            recapYear: yearOf(recapDate),
        }
    })

// Ranking que deja aplicar los eventos sin fecha y los de los años anteriores a
// `year` (D2): la foto al empezar `year`.
const rankingBeforeYear = (events, year, initialRating) =>
    rankPlayers(
        snapshotBefore(
            events.filter(
                (event) => event.recapYear === null || event.recapYear < year
            ),
            null,
            initialRating
        )
    )

const classifyYear = ({ timeline, year, now }) => {
    const nowMs = toTime(now)
    const range = getArgentinaYearRange(year)
    const isPreview = nowMs < range.end
    const initial = timeline.config.initialRating
    const events = decorateEvents(timeline.events)

    const yearEvents = events.filter((event) => event.recapYear === year)
    const previousYearEvents = events.filter(
        (event) => event.recapYear === year - 1
    )

    // Último día recorrido: el 31/12 o, en una vista previa, la fecha de hoy.
    const yearEnd = `${year}-12-31`
    const today = getRecapDateOf(nowMs, "exact")
    const lastDate = today < yearEnd ? today : yearEnd
    const firstDate = `${year}-01-01`

    return {
        events,
        yearEvents,
        previousYearEvents,
        // Fotos al empezar el año anterior, al empezar el año y al terminarlo.
        previousStartRanking: rankingBeforeYear(events, year - 1, initial),
        startRanking: rankingBeforeYear(events, year, initial),
        endRanking: rankingBeforeYear(events, year + 1, initial),
        firstDate,
        lastDate,
        isPreview,
        undatedEvents: events.filter((event) => event.recapDate === null)
            .length,
        period: {
            start: toIso(range.start),
            end: toIso(range.end),
            asOf: isPreview ? toIso(nowMs) : null,
            dayBoundary: DAY_BOUNDARY,
            daysElapsed: daysBetween(firstDate, lastDate),
        },
    }
}

module.exports = { DAY_BOUNDARY, classifyYear, hasYearStarted, toTime }
