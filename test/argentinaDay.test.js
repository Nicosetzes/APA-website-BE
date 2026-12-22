const assert = require("node:assert/strict")
const test = require("node:test")

const {
    getArgentinaDayRange,
    getArgentinaRecapDayRange,
    getArgentinaToday,
    getArgentinaYearRange,
    getRecapDateOf,
    shiftArgentinaDate,
} = require("../utils/argentinaDay")

test("getArgentinaToday uses the fixed UTC-3 day boundary", () => {
    assert.equal(
        getArgentinaToday(new Date("2026-10-21T02:59:59.999Z")),
        "2026-10-20"
    )
    assert.equal(
        getArgentinaToday(new Date("2026-10-21T03:00:00.000Z")),
        "2026-10-21"
    )
    assert.equal(
        getArgentinaToday(new Date("2026-01-01T01:00:00.000Z")),
        "2025-12-31"
    )
})

test("getArgentinaToday defaults to the current instant", () => {
    const before = getArgentinaToday(new Date())
    const today = getArgentinaToday()

    assert.match(today, /^\d{4}-\d{2}-\d{2}$/)
    assert.ok(today >= before)
})

test("recap day ranges start at 06:00 Argentina time without gaps", () => {
    const first = getArgentinaRecapDayRange("2026-10-27")
    const next = getArgentinaRecapDayRange("2026-10-28")

    assert.equal(first.start.toISOString(), "2026-10-27T09:00:00.000Z")
    assert.equal(first.end.toISOString(), "2026-10-28T09:00:00.000Z")
    assert.equal(first.end.getTime(), next.start.getTime())
})

test("shiftArgentinaDate moves calendar days across months and years", () => {
    assert.equal(shiftArgentinaDate("2026-10-21", -7), "2026-10-14")
    assert.equal(shiftArgentinaDate("2026-03-02", -7), "2026-02-23")
    assert.equal(shiftArgentinaDate("2026-01-03", -7), "2025-12-27")
    assert.equal(shiftArgentinaDate("2028-03-01", -1), "2028-02-29")
    assert.equal(shiftArgentinaDate("2026-12-30", 3), "2027-01-02")
    assert.equal(shiftArgentinaDate("2026-10-21", 0), "2026-10-21")
})

test("a shifted date still starts at 03:00Z", () => {
    const { start } = getArgentinaDayRange(
        shiftArgentinaDate(
            getArgentinaToday(new Date("2026-10-21T10:00:00Z")),
            -7
        )
    )

    assert.equal(start.toISOString(), "2026-10-14T03:00:00.000Z")
})

test("getArgentinaYearRange goes from Jan 1 06:00 ART to the next Jan 1 06:00 ART", () => {
    const { start, end } = getArgentinaYearRange(2026)

    assert.equal(new Date(start).toISOString(), "2026-01-01T09:00:00.000Z")
    assert.equal(new Date(end).toISOString(), "2027-01-01T09:00:00.000Z")
    assert.equal(getArgentinaYearRange(2027).start, end)
})

test("getRecapDateOf uses the 06:00 ART boundary for exact times", () => {
    // 05:59 ART del 1/1: todavía es la fecha del 31/12.
    assert.equal(
        getRecapDateOf(new Date("2026-01-01T08:59:59.999Z"), "exact"),
        "2025-12-31"
    )
    assert.equal(
        getRecapDateOf(new Date("2026-01-01T09:00:00.000Z"), "exact"),
        "2026-01-01"
    )
    // Sin precisión cuenta como exacta; también acepta milisegundos.
    assert.equal(
        getRecapDateOf(Date.parse("2026-01-01T08:59:00.000Z"), undefined),
        "2025-12-31"
    )
})

test("getRecapDateOf keeps the calendar date of date-only values", () => {
    // 00:00 ART del 1/1 cargado como día: es del año nuevo.
    assert.equal(
        getRecapDateOf(new Date("2026-01-01T03:00:00.000Z"), "day"),
        "2026-01-01"
    )
    // Los partidos con fecha sin hora se guardan a las 12:00 ART.
    assert.equal(
        getRecapDateOf(new Date("2025-06-10T15:00:00.000Z"), "day"),
        "2025-06-10"
    )
    assert.equal(
        getRecapDateOf(new Date("2025-06-01T15:00:00.000Z"), "month"),
        "2025-06-01"
    )
})

test("getRecapDateOf returns null without a date", () => {
    assert.equal(getRecapDateOf(null, "exact"), null)
    assert.equal(getRecapDateOf(undefined, "day"), null)
    assert.equal(getRecapDateOf("no-es-fecha", "exact"), null)
})
