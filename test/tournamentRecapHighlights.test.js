process.env.LOG_LEVEL = "silent"

const assert = require("node:assert/strict")
const test = require("node:test")

const {
    buildHighlights,
    buildSurprises,
    highlightScore,
    ratingScaleOf,
} = require("../controller/getTournamentRecapContext/highlights")
const {
    buildMatchEntries,
    markNotableRegulars,
} = require("../controller/getTournamentRecapContext/matchLog")
const {
    COMPACT_REGULAR_MATCH_LIMIT,
    HIGHLIGHT_CLOSE_BONUS,
    HIGHLIGHTS_MAX,
    SURPRISES_MAX,
} = require("../config/tournamentRecap")
const {
    LEO,
    LUCHO,
    MAX,
    NICO,
    SANTI,
    mkMatch,
    stubEvent,
    stubTimeline,
    team,
} = require("./fixtures/tournamentRecap")

const T = {
    portugal: team(1, "Portugal"),
    netherlands: team(2, "Netherlands"),
    france: team(3, "France"),
    usa: team(4, "USA"),
    hungary: team(5, "Hungary"),
    italy: team(6, "Italy"),
    poland: team(7, "Poland"),
    sweden: team(8, "Sweden"),
}

// Evento con Elo previo y overall a medida (el stub trae 1500 a los dos).
const event = (match, { expectedP1, r1, r2, ovr1, ovr2, games1, games2 }) => {
    const built = stubEvent(match, { expectedP1, ovr1, ovr2, games1, games2 })
    built.p1.before = r1
    built.p2.before = r2
    return built
}

const log = (rows, format = "super_cup") => {
    const matches = rows.map(({ match }) => match)
    const events = rows.filter(({ ev }) => ev).map(({ ev }) => ev)
    return buildMatchEntries({
        matches,
        timeline: stubTimeline(events),
        tournament: { format },
    })
}

const row = (spec, odds) => {
    const match = mkMatch(spec)
    return { match, ev: odds ? event(match, odds) : null }
}

// Supercopa APA 2026 (PROD): semi 8-4 con goleada y sorpresa, semi por
// penales, final 5-4 entre los dos de más Elo. Con estos números la final
// queda primera solo por mérito (en PROD, 93 contra 90 de la semi).
const supercopa = () => [
    row(
        {
            n: 1,
            type: "playoff",
            playoffId: 13,
            p1: MAX,
            t1: T.france,
            s1: 4,
            p2: LEO,
            t2: T.portugal,
            s2: 8,
        },
        { expectedP1: 0.563, r1: 1567.7, r2: 1599.9, ovr1: 86, ovr2: 84 }
    ),
    row(
        {
            n: 2,
            type: "playoff",
            playoffId: 14,
            p1: NICO,
            t1: T.netherlands,
            s1: 5,
            p2: LEO,
            t2: T.usa,
            s2: 5,
            pens: [5, 4],
        },
        { expectedP1: 0.777, r1: 1680.4, r2: 1599.9, ovr1: 82, ovr2: 77 }
    ),
    row(
        {
            n: 3,
            type: "playoff",
            playoffId: 15,
            p1: LEO,
            t1: T.portugal,
            s1: 5,
            p2: NICO,
            t2: T.netherlands,
            s2: 4,
        },
        { expectedP1: 0.449, r1: 1603.2, r2: 1677.1, ovr1: 84, ovr2: 82 }
    ),
    // Fase de grupos: un batacazo y un partido parejo entre los de abajo.
    row(
        {
            n: 4,
            group: "A",
            p1: SANTI,
            t1: T.hungary,
            s1: 5,
            p2: MAX,
            t2: T.italy,
            s2: 3,
        },
        { expectedP1: 0.114, r1: 1440, r2: 1580, ovr1: 76, ovr2: 82 }
    ),
    row(
        {
            n: 5,
            group: "B",
            p1: LUCHO,
            t1: T.poland,
            s1: 1,
            p2: SANTI,
            t2: T.sweden,
            s2: 1,
        },
        { expectedP1: 0.4, r1: 1225, r2: 1440, ovr1: 70, ovr2: 74 }
    ),
]

test("the final leads by merit: a semi with an upset rout comes right behind", () => {
    const highlights = buildHighlights(log(supercopa()))

    assert.deepEqual(
        highlights.map(({ rank, seq, round }) => [rank, seq, round]),
        [
            [1, 3, "final"],
            [2, 1, "semifinal"],
            // El batacazo de grupos (11%) queda arriba de la semi por penales
            // que ganó el favorito, como en PROD (68 contra 65).
            [3, 4, null],
            [4, 2, "semifinal"],
            [5, 5, null],
        ]
    )
    assert.deepEqual(Object.keys(highlights[0]), [
        "rank",
        "seq",
        "stage",
        "round",
    ])
})

test("a routine final won by the favorite can lose the top spot to a semi", () => {
    const rows = supercopa()
    // Misma final, pero la gana el favorito por 2 goles.
    rows[2] = row(
        {
            n: 3,
            type: "playoff",
            playoffId: 15,
            p1: LEO,
            t1: T.portugal,
            s1: 4,
            p2: NICO,
            t2: T.netherlands,
            s2: 6,
        },
        { expectedP1: 0.449, r1: 1603.2, r2: 1677.1, ovr1: 84, ovr2: 82 }
    )

    const [first, second] = buildHighlights(log(rows))

    assert.equal(first.round, "semifinal")
    assert.equal(first.seq, 1)
    assert.equal(second.round, "final")
})

test("close single-match knockouts get a bonus; league matches never do", () => {
    const entries = log(supercopa())
    const scale = ratingScaleOf(entries)
    const bySeq = new Map(entries.map((entry) => [entry.seq, entry]))

    const withoutBonus = (entry, ratingScale = scale) =>
        highlightScore(
            { ...entry, odds: { ...entry.odds, kind: null } },
            ratingScale
        )

    // Semi por penales y final por un gol.
    assert.equal(
        highlightScore(bySeq.get(2), scale) - withoutBonus(bySeq.get(2)),
        HIGHLIGHT_CLOSE_BONUS.penalties
    )
    assert.equal(
        highlightScore(bySeq.get(3), scale) - withoutBonus(bySeq.get(3)),
        HIGHLIGHT_CLOSE_BONUS.oneGoal
    )

    // Un 2-1 de liga no suma bonus.
    const league = log(
        [
            row(
                {
                    n: 1,
                    p1: NICO,
                    t1: T.portugal,
                    s1: 2,
                    p2: LEO,
                    t2: T.france,
                    s2: 1,
                },
                { expectedP1: 0.6, r1: 1600, r2: 1500, ovr1: 80, ovr2: 80 }
            ),
        ],
        "league"
    )
    assert.equal(league[0].odds.kind, "expected_points")
    assert.equal(highlightScore(league[0], null), withoutBonus(league[0], null))
})

test("better players and better teams make a better matchup", () => {
    const pair = (ovr) =>
        log(
            [
                row(
                    {
                        n: 1,
                        p1: NICO,
                        t1: T.portugal,
                        s1: 3,
                        p2: LEO,
                        t2: T.france,
                        s2: 1,
                    },
                    {
                        expectedP1: 0.6,
                        r1: 1650,
                        r2: 1600,
                        ovr1: ovr,
                        ovr2: ovr,
                    }
                ),
                row(
                    {
                        n: 2,
                        p1: SANTI,
                        t1: T.hungary,
                        s1: 3,
                        p2: LUCHO,
                        t2: T.poland,
                        s2: 1,
                    },
                    {
                        expectedP1: 0.6,
                        r1: 1400,
                        r2: 1250,
                        ovr1: ovr,
                        ovr2: ovr,
                    }
                ),
            ],
            "league"
        )

    // Mismo resultado y mismas cuotas: decide el Elo de los jugadores.
    const [top] = buildHighlights(pair(80))
    assert.equal(top.seq, 1)

    // Y a igual Elo, el overall de los equipos (fuera de escala no rompe).
    const entries = pair(80)
    const scale = ratingScaleOf(entries)
    const good = highlightScore(
        {
            ...entries[0],
            p1: { ...entries[0].p1, ovr: 88 },
            p2: { ...entries[0].p2, ovr: 88 },
        },
        scale
    )
    const poor = highlightScore(
        {
            ...entries[0],
            p1: { ...entries[0].p1, ovr: 55 },
            p2: { ...entries[0].p2, ovr: 55 },
        },
        scale
    )
    assert.ok(good > poor)
})

test("matches without a real duel never become highlights", () => {
    const rows = [
        // Los dos equipos de Leo.
        row(
            {
                n: 1,
                type: "playoff",
                playoffId: 1,
                p1: LEO,
                t1: T.usa,
                s1: 1,
                p2: LEO,
                t2: T.portugal,
                s2: 0,
            },
            { expectedP1: 0.5, r1: 1600, r2: 1600, ovr1: 80, ovr2: 80 }
        ),
        // Un W.O. sin evento de rating.
        {
            match: mkMatch({
                n: 2,
                type: "playoff",
                playoffId: 2,
                p1: NICO,
                t1: T.netherlands,
                s1: 0,
                p2: MAX,
                t2: T.france,
                s2: 0,
                valid: false,
            }),
            ev: null,
        },
        row(
            {
                n: 3,
                type: "playoff",
                playoffId: 3,
                p1: SANTI,
                t1: T.hungary,
                s1: 2,
                p2: LUCHO,
                t2: T.poland,
                s2: 0,
            },
            { expectedP1: 0.7, r1: 1440, r2: 1225, ovr1: 76, ovr2: 70 }
        ),
    ]

    assert.deepEqual(
        buildHighlights(log(rows)).map(({ seq }) => seq),
        [3]
    )
})

test("surprises come only from the model, biggest first, without provisional sides", () => {
    const rows = [
        // Ganó el de 25%.
        row(
            {
                n: 1,
                p1: LEO,
                t1: T.usa,
                s1: 2,
                p2: NICO,
                t2: T.netherlands,
                s2: 1,
            },
            { expectedP1: 0.248, r1: 1600, r2: 1680, ovr1: 82, ovr2: 85 }
        ),
        // Ganó el de 11%.
        ...supercopa().slice(3, 4),
        // Ganó el de 10%, pero Lucho era provisorio.
        row(
            {
                n: 6,
                p1: LUCHO,
                t1: T.sweden,
                s1: 6,
                p2: MAX,
                t2: T.italy,
                s2: 5,
                group: "C",
            },
            {
                expectedP1: 0.1,
                r1: 1225,
                r2: 1580,
                ovr1: 74,
                ovr2: 82,
                games1: 3,
            }
        ),
        // Ganó el favorito.
        row(
            {
                n: 7,
                p1: NICO,
                t1: T.netherlands,
                s1: 13,
                p2: LUCHO,
                t2: T.poland,
                s2: 1,
                group: "C",
            },
            { expectedP1: 0.9, r1: 1680, r2: 1225, ovr1: 85, ovr2: 70 }
        ),
    ]

    const surprises = buildSurprises(log(rows, "league"))

    assert.deepEqual(
        surprises.map(({ rank, seq }) => [rank, seq]),
        [
            [1, 2],
            [2, 1],
        ]
    )
})

test("highlights and surprises are capped", () => {
    const rows = Array.from({ length: 12 }, (_, index) =>
        row(
            {
                n: index + 1,
                p1: SANTI,
                t1: T.hungary,
                s1: 3,
                p2: NICO,
                t2: T.netherlands,
                s2: 1,
            },
            { expectedP1: 0.1, r1: 1440, r2: 1680, ovr1: 76, ovr2: 85 }
        )
    )
    const entries = log(rows, "league")

    assert.equal(buildHighlights(entries).length, HIGHLIGHTS_MAX)
    assert.equal(buildSurprises(entries).length, SURPRISES_MAX)
})

test("cited regular matches always enter compact without passing the limit", () => {
    const rows = Array.from({ length: 40 }, (_, index) =>
        row(
            {
                n: index + 1,
                group: "A",
                p1: NICO,
                t1: T.netherlands,
                // Los primeros 30 son goleadas (importancia 2), el resto no.
                s1: index < 30 ? 6 : 1,
                p2: LUCHO,
                t2: T.poland,
                s2: 0,
            },
            { expectedP1: 0.9, r1: 1680, r2: 1225, ovr1: 85, ovr2: 70 }
        )
    )
    const entries = log(rows, "league")
    const cited = new Set([35, 38])

    markNotableRegulars(entries, cited)

    const notable = entries.filter(({ notable }) => notable)
    assert.equal(notable.length, COMPACT_REGULAR_MATCH_LIMIT)
    for (const seq of cited) {
        assert.ok(
            notable.some((entry) => entry.seq === seq),
            `seq ${seq}`
        )
    }

    // Sin citas, vuelve a la selección por importancia.
    markNotableRegulars(entries)
    assert.ok(
        entries.filter(({ notable }) => notable).every(({ seq }) => seq <= 30)
    )
})
