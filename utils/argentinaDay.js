const ARGENTINA_OFFSET_MS = 3 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

const getArgentinaDayRange = (date) => {
    const [year, month, day] = date.split("-").map(Number)
    const start = new Date(Date.UTC(year, month - 1, day) + ARGENTINA_OFFSET_MS)

    return { start, end: new Date(start.getTime() + DAY_MS) }
}

const getArgentinaRecapDayRange = (date) => {
    const calendarDay = getArgentinaDayRange(date)
    const start = new Date(calendarDay.start.getTime() + 6 * 60 * 60 * 1000)

    return { start, end: new Date(start.getTime() + DAY_MS) }
}

// Día argentino (UTC-3 fijo, sin horario de verano) de un instante, como
// `YYYY-MM-DD`. A las 02:59Z todavía es el día anterior; a las 03:00Z empieza el
// siguiente.
const getArgentinaToday = (now = new Date()) =>
    new Date(now.getTime() - ARGENTINA_OFFSET_MS).toISOString().slice(0, 10)

// Corre una fecha `YYYY-MM-DD` una cantidad entera de días (negativa hacia el
// pasado). Es aritmética de calendario: no depende de la hora.
const shiftArgentinaDate = (date, days) => {
    const [year, month, day] = date.split("-").map(Number)

    return new Date(Date.UTC(year, month - 1, day) + days * DAY_MS)
        .toISOString()
        .slice(0, 10)
}

// Corte de la "fecha" de juego: va de las 06:00 a las 06:00 (ART), igual que el
// `Compute Day Stats` del daily-recap, así que una sesión nocturna que termina
// de madrugada sigue siendo del día anterior.
const RECAP_DAY_SHIFT_MS = 6 * 60 * 60 * 1000

const DATE_ONLY_PRECISIONS = ["day", "month", "year", "approx"]

// Año argentino de recap (D2 del resumen anual): del 1/1 a las 06:00 ART al 1/1
// siguiente a las 06:00 ART, en milisegundos `[start, end)`.
const getArgentinaYearRange = (year) => ({
    start: Date.UTC(year, 0, 1, 9),
    end: Date.UTC(year + 1, 0, 1, 9),
})

// Fecha de recap (`YYYY-MM-DD`) de un partido (D2):
// - sin fecha: `null`;
// - fecha exacta (o sin precisión): el día de 06:00 a 06:00 ART;
// - fecha sin hora (`day`, `month`, `year`, `approx`): el día calendario ART en
//   que se cargó, para que un valor guardado a las 00:00 ART del 1/1 no caiga en
//   el año anterior.
const getRecapDateOf = (time, precision) => {
    if (time === null || time === undefined) return null
    const ms = time instanceof Date ? time.getTime() : new Date(time).getTime()
    if (Number.isNaN(ms)) return null

    const shift = DATE_ONLY_PRECISIONS.includes(precision)
        ? ARGENTINA_OFFSET_MS
        : ARGENTINA_OFFSET_MS + RECAP_DAY_SHIFT_MS

    return new Date(ms - shift).toISOString().slice(0, 10)
}

module.exports = {
    getArgentinaDayRange,
    getArgentinaRecapDayRange,
    getArgentinaToday,
    getArgentinaYearRange,
    getRecapDateOf,
    shiftArgentinaDate,
}
