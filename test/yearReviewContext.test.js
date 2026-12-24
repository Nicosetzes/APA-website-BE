const assert = require("node:assert/strict")
const test = require("node:test")

const {
    ARCHETYPE_RULES,
    AWARD_KEYS,
    CONTEXT_VERSION,
    YEAR_REVIEW_MIN_MATCHES,
} = require("../config/yearReview")
const { buildRatingsTimeline } = require("../service/playerRatings/timeline")
const {
    buildYearReviewContext,
    computeContextHash,
    hasYearStarted,
} = require("../service/yearReview")
const { pickArchetypes } = require("../service/yearReview/archetypes")
const { createSeriesGapOf } = require("../service/yearReview")
const { buildRankings } = require("../service/yearReview/rankings")
const {
    buildHeadToHead,
    buildTeams,
    groupEntries,
} = require("../service/yearReview/player")

const P = (id, name) => ({ id, name })
const ANA = P("a", "Ana")
const BETO = P("b", "Beto")
const CARO = P("c", "Caro")
const DANI = P("d", "Dani")
const USERS = [ANA, BETO, CARO, DANI].map(({ id, name }) => ({
    id,
    nickname: name,
}))

const LIGA = { id: "t-liga-2026", name: "Liga 2026" }
const LIGA_2025 = { id: "t-liga-2025", name: "Liga 2025" }

let counter = 0
const match = (playerP1, scoreP1, playerP2, scoreP2, playedAt, extra = {}) => {
    counter += 1
    return {
        _id: `m${String(counter).padStart(4, "0")}`,
        playerP1,
        teamP1: { id: 1, name: "Boca" },
        scoreP1,
        playerP2,
        teamP2: { id: 2, name: "River" },
        scoreP2,
        playedAt: new Date(playedAt),
        playedAtPrecision: "exact",
        tournament: LIGA,
        type: "regular",
        played: true,
        valid: true,
        ...extra,
    }
}

// `count` partidos entre dos jugadores a partir de `from` (uno por hora), con
// el resultado que devuelve `score(i)` como `[golesP1, golesP2]`.
const series = (playerP1, playerP2, count, from, score) =>
    Array.from({ length: count }, (_, index) => {
        const [scoreP1, scoreP2] = score(index)
        return match(
            playerP1,
            scoreP1,
            playerP2,
            scoreP2,
            new Date(Date.parse(from) + index * 60 * 60 * 1000)
        )
    })

// Escenario 2025-2027:
// - 2025: 5 partidos Ana-Beto y uno a las 05:59 ART del 1/1/2026 (todavía es
//   2025 por el corte de las 06:00).
// - 2026: Ana-Beto 20 (incluye el de las 06:00 ART del 1/1 y uno con fecha sin
//   hora a las 00:00 ART del 1/1), Ana-Caro 30, Beto-Caro 30, Caro-Dani 49.
//   Ana 50, Beto 50 y Caro 109 son elegibles; Dani (49) no.
// - 2027: un Ana-Beto que no cuenta.
const scenario = () => {
    counter = 0
    const matches = [
        ...series(ANA, BETO, 5, "2025-06-01T22:00:00Z", () => [2, 0]).map(
            (item) => ({ ...item, tournament: LIGA_2025 })
        ),
        match(BETO, 1, ANA, 0, "2026-01-01T08:59:00Z", {
            tournament: LIGA_2025,
        }),
        match(ANA, 3, BETO, 1, "2026-01-01T09:00:00Z"),
        match(ANA, 1, BETO, 0, "2026-01-01T03:00:00Z", {
            playedAtPrecision: "day",
        }),
        // Ana le gana 13 y pierde 5 a Beto en el resto: 15-5 en el año.
        ...series(ANA, BETO, 18, "2026-02-01T22:00:00Z", (i) =>
            i < 13 ? [2, 1] : [0, 1]
        ),
        // Caro domina a Ana: 20 victorias, 5 empates, 5 derrotas.
        ...series(CARO, ANA, 30, "2026-03-01T22:00:00Z", (i) =>
            i < 20 ? [3, 0] : i < 25 ? [1, 1] : [0, 1]
        ),
        ...series(BETO, CARO, 30, "2026-04-01T22:00:00Z", (i) =>
            i % 2 === 0 ? [1, 0] : [0, 1]
        ),
        ...series(CARO, DANI, 49, "2026-05-01T22:00:00Z", () => [1, 0]),
        match(ANA, 1, BETO, 0, "2027-03-01T22:00:00Z"),
    ]
    return matches
}

const PREVIEW_NOW = new Date("2026-12-22T15:00:00Z")
const FINAL_NOW = new Date("2027-01-01T13:00:00Z")

const contextFor = (now, matches = scenario()) =>
    buildYearReviewContext({
        timeline: buildRatingsTimeline(matches, { teamStrength: null }),
        users: USERS,
        tournaments: [],
        matches,
        year: 2026,
        now,
    })

const playerOf = (data, id) =>
    data.players.find((player) => player.player.id === id)

test("the year review constants keep the agreed values", () => {
    assert.equal(CONTEXT_VERSION, "year-review-4")
    assert.equal(YEAR_REVIEW_MIN_MATCHES, 50)
    assert.equal(ARCHETYPE_RULES[0].key, "collector")
    assert.equal(ARCHETYPE_RULES.at(-1).key, "competitor")
})

test("events are split by the 06:00 ART boundary and date-only matches keep their calendar date", () => {
    const data = contextFor(FINAL_NOW)
    const ana = playerOf(data, "a")

    // 2026: 20 con Beto (incluye 06:00 ART y el de fecha sin hora) + 30 con
    // Caro. El de las 05:59 ART es de 2025 y el de 2027 no cuenta.
    assert.equal(ana.totals.matches, 50)
    assert.equal(ana.previousYear.totals.matches, 6)
    assert.equal(ana.previousYear.year, 2025)
    assert.equal(data.dataQuality.nonExactDateMatches, 1)
    assert.equal(data.dataQuality.undatedMatchesExcluded, 0)
    assert.equal(data.community.matches, 20 + 30 + 30 + 49)
})

test("eligibility needs at least 50 matches: 49 is listed as ineligible", () => {
    const data = contextFor(FINAL_NOW)

    assert.deepEqual(
        data.eligibility.eligible.map(({ player, matches }) => [
            player.name,
            matches,
        ]),
        [
            ["Caro", 109],
            ["Ana", 50],
            ["Beto", 50],
        ]
    )
    assert.deepEqual(data.eligibility.ineligible, [
        { player: { id: "d", name: "Dani" }, matches: 49 },
    ])
    assert.deepEqual(
        data.players.map(({ player }) => player.name),
        ["Ana", "Beto", "Caro"]
    )
    assert.deepEqual(data.config, { minMatches: 50, headToHeadMinMatches: 10 })
})

test("previousYear and comparison are null without matches in the previous year", () => {
    const data = contextFor(FINAL_NOW)
    const ana = playerOf(data, "a")
    const caro = playerOf(data, "c")

    assert.equal(caro.previousYear, null)
    assert.equal(caro.comparison, null)
    assert.equal(ana.comparison.matches, 50 - 6)
    assert.equal(
        ana.comparison.ratingChange,
        Math.round((ana.rating.change - ana.previousYear.ratingChange) * 10) /
            10
    )
})

test("the rating section is consistent with the start and end snapshots", () => {
    const data = contextFor(FINAL_NOW)

    for (const player of data.players) {
        const { rating } = player
        assert.ok(
            Math.abs(rating.start + rating.change - rating.end) < 0.11,
            player.player.name
        )
        assert.ok(rating.peak.rating >= rating.end)
        assert.ok(rating.low.rating <= rating.end)
        assert.ok(rating.daysAsLeader <= data.period.daysElapsed)
    }
    // Caro debuta en 2026: arranca del rating inicial y sin posición.
    assert.equal(playerOf(data, "c").rating.start, 1500)
    assert.equal(playerOf(data, "c").rating.startPosition, null)
    const leaders = data.players.filter((player) => player.rating.leaderAtEnd)
    assert.ok(leaders.length <= 1)
})

test("hijo and papá come from the year head-to-head with at least 10 matches", () => {
    const data = contextFor(FINAL_NOW)
    const ana = playerOf(data, "a").headToHead

    assert.equal(ana.hijo.rival.name, "Beto")
    assert.equal(ana.hijo.balance, 15 - 5)
    assert.equal(ana.papa.rival.name, "Caro")
    assert.equal(ana.papa.balance, 5 - 20)
    assert.equal(ana.mostPlayed.rival.name, "Caro")
    // Dani juega solo con Caro: para Caro es hijo (49-0).
    assert.equal(playerOf(data, "c").headToHead.hijo.rival.name, "Dani")
})

test("a preview has asOf and the hash ignores it", () => {
    const preview = contextFor(PREVIEW_NOW)
    const later = contextFor(new Date("2026-12-23T15:00:00Z"))
    const final = contextFor(FINAL_NOW)

    assert.equal(preview.isPreview, true)
    assert.equal(preview.period.asOf, PREVIEW_NOW.toISOString())
    assert.equal(preview.period.start, "2026-01-01T09:00:00.000Z")
    assert.equal(preview.period.end, "2027-01-01T09:00:00.000Z")
    assert.equal(final.isPreview, false)
    assert.equal(final.period.asOf, null)
    assert.equal(final.period.daysElapsed, 365)
    assert.equal(preview.period.daysElapsed, 356)

    // Mismo día recorrido y sin partidos nuevos: mismo hash.
    const sameDay = contextFor(new Date("2026-12-22T20:00:00Z"))
    assert.notEqual(sameDay.period.asOf, preview.period.asOf)
    assert.equal(computeContextHash(sameDay), computeContextHash(preview))
    // Un día más recorrido cambia `daysElapsed` (y el hash).
    assert.notEqual(computeContextHash(later), computeContextHash(preview))
})

test("hasYearStarted opens the year at 06:00 ART on Jan 1", () => {
    assert.equal(hasYearStarted(2027, new Date("2027-01-01T08:59:59Z")), false)
    assert.equal(hasYearStarted(2027, new Date("2027-01-01T09:00:00Z")), true)
    assert.equal(hasYearStarted(2026, PREVIEW_NOW), true)
})

test("every player gets an archetype, rankings and the award keys they won", () => {
    const data = contextFor(FINAL_NOW)

    assert.deepEqual(Object.keys(data.awards), AWARD_KEYS)
    for (const player of data.players) {
        assert.ok(player.archetype.key)
        assert.ok(player.archetype.label)
        assert.match(player.archetype.reason, /\d/)
        assert.equal(player.rankings.matches.of, 3)
        for (const key of player.awardsWon) assert.ok(data.awards[key])
    }
    // Caro jugó más que nadie.
    assert.equal(data.awards.mostActive.winner.name, "Caro")
    assert.ok(playerOf(data, "c").awardsWon.includes("mostActive"))
    // Rivalidad: Beto-Caro (30 partidos, 15-15) es la más pareja.
    assert.deepEqual(
        data.awards.rivalryOfTheYear.players.map((player) => player.name),
        ["Beto", "Caro"]
    )
    assert.equal(data.awards.rivalryOfTheYear.value, 30)
})

// ---------------------------------------------------------------------------
// D5: puestos con empates
// ---------------------------------------------------------------------------
const rankingPlayer = (id, matches, goalsAgainstPerMatch) => ({
    player: { id },
    totals: {
        matches,
        pointsPercentage: 50,
        goalsForPerMatch: 1,
        goalsAgainstPerMatch,
    },
    rating: { change: 0 },
})
test("rankings share the position on ties and have no percentile", () => {
    const rankings = buildRankings([
        rankingPlayer("a", 100, 1.5),
        rankingPlayer("b", 80, 1.2),
        rankingPlayer("c", 80, 1.2),
        rankingPlayer("d", 60, 0.9),
        rankingPlayer("e", 40, 2),
    ])
    assert.deepEqual(rankings.get("a").matches, { value: 100, rank: 1, of: 5 })
    assert.deepEqual(rankings.get("b").matches, { value: 80, rank: 2, of: 5 })
    assert.equal(rankings.get("c").matches.rank, 2)
    assert.equal(rankings.get("d").matches.rank, 4)
    assert.equal(rankings.get("e").matches.rank, 5)
    // Menos goles recibidos es mejor.
    assert.equal(rankings.get("d").goalsAgainstPerMatch.rank, 1)
    assert.equal(rankings.get("e").goalsAgainstPerMatch.rank, 5)
    // Todos empatados: puesto 1.
    assert.deepEqual(rankings.get("a").pointsPercentage, {
        value: 50,
        rank: 1,
        of: 5,
    })
    assert.equal(Object.hasOwn(rankings.get("a").matches, "percentile"), false)
})
// ---------------------------------------------------------------------------
// D6: orden de los arquetipos
// ---------------------------------------------------------------------------

const archetypePlayer = (overrides = {}) => {
    const rank = (value, position = 3) => ({
        value,
        rank: position,
        of: 5,
    })
    return {
        totals: { matches: 120, pointsPercentage: 48.5 },
        tournaments: { titles: 0 },
        rating: {
            change: 10,
            daysAsLeader: 0,
            peak: { rating: 1560 },
            low: { rating: 1500 },
        },
        performanceVsExpected: {
            underdog: { matches: 5, differencePercentagePoints: 0 },
        },
        curiosities: {
            stages: {
                regular: { matches: 100, pointsPercentage: 50 },
                knockout: { matches: 20, pointsPercentage: 52 },
            },
        },
        rankings: {
            matches: rank(120),
            goalsForPerMatch: rank(1.5),
            goalsAgainstPerMatch: rank(1.4),
        },
        ...overrides,
    }
}

const archetypeOf = (player, daysElapsed = 300) =>
    pickArchetypes({
        players: [{ player: { id: "x", name: "X" }, ...player }],
        period: { daysElapsed },
        year: 2026,
    }).get("x")

test("the first archetype rule wins: collector beats king", () => {
    const king = {
        change: 10,
        daysAsLeader: 200,
        peak: { rating: 1560 },
        low: { rating: 1500 },
    }
    const both = archetypePlayer({ tournaments: { titles: 2 }, rating: king })
    const onlyKing = archetypePlayer({ rating: king })

    const collector = archetypeOf(both)
    assert.equal(collector.key, "collector")
    assert.equal(collector.label, "El Virrey Bianchi")
    assert.equal(collector.reason, "Ganaste 2 títulos en 2026.")
    assert.deepEqual(collector.evidence, { titles: 2 })

    const throne = archetypeOf(onlyKing)
    assert.equal(throne.key, "king")
    assert.match(throne.reason, /200 de los 300 días/)
    // Por debajo de la mitad de los días no es rey.
    assert.notEqual(archetypeOf(onlyKing, 401).key, "king")
})

test("archetype rules follow the D6 order down to the fallback", () => {
    const rocket = archetypePlayer({
        rating: {
            change: 50,
            daysAsLeader: 0,
            peak: { rating: 1600 },
            low: { rating: 1500 },
        },
    })
    assert.equal(archetypeOf(rocket).key, "rocket")

    const giantKiller = archetypePlayer({
        performanceVsExpected: {
            underdog: { matches: 30, differencePercentagePoints: 8 },
        },
    })
    assert.equal(archetypeOf(giantKiller).key, "giantKiller")

    const knockout = archetypePlayer({
        curiosities: {
            stages: {
                regular: { matches: 100, pointsPercentage: 40 },
                knockout: { matches: 10, pointsPercentage: 50 },
            },
        },
    })
    assert.equal(archetypeOf(knockout).key, "knockoutBeast")

    const wallAndScorer = archetypePlayer({
        rankings: {
            matches: { value: 120, rank: 1 },
            goalsForPerMatch: { value: 2, rank: 1 },
            goalsAgainstPerMatch: { value: 0.9, rank: 1 },
        },
    })
    assert.equal(archetypeOf(wallAndScorer).key, "wall")

    const rebuilding = archetypePlayer({
        rating: {
            change: -50,
            daysAsLeader: 0,
            peak: { rating: 1550 },
            low: { rating: 1490 },
        },
    })
    assert.equal(archetypeOf(rebuilding).key, "rebuilding")
    assert.match(archetypeOf(rebuilding).reason, /bajó 50 puntos/)

    const competitor = archetypeOf(archetypePlayer())
    assert.equal(competitor.key, "competitor")
    assert.equal(
        competitor.reason,
        "Jugaste 120 partidos y sacaste el 48,5 % de los puntos."
    )
})

// ---------------------------------------------------------------------------
// D7: hijo y papá
// ---------------------------------------------------------------------------

let seq = 0
const duel = (rival, scoreFor, scoreAgainst) => {
    seq += 1
    return {
        seq,
        matchId: `h${seq}`,
        time: Date.UTC(2026, 5, 1) + seq * 60000,
        recapDate: "2026-06-01",
        tournament: "Liga",
        tournamentId: "t1",
        type: "regular",
        kind: "win",
        scoreP1: scoreFor,
        scoreP2: scoreAgainst,
        expectedP1: 0.5,
        resultP1:
            scoreFor > scoreAgainst ? 1 : scoreFor < scoreAgainst ? 0 : 0.5,
        delta: 0,
        p1: { id: "me", name: "Yo", before: 1500, games: 50 },
        p2: { id: rival, name: rival, before: 1500, games: 50 },
    }
}

const repeat = (count, make) => Array.from({ length: count }, make)

const headToHeadOf = (events) =>
    buildHeadToHead({
        entries: groupEntries(events).get("me"),
        playerId: "me",
        transfers: [],
        names: new Map(),
    })

test("hijo/papá need 10 matches and a strictly positive/negative balance", () => {
    const h2h = headToHeadOf([
        // 9 partidos con saldo +9: no alcanza el mínimo.
        ...repeat(9, () => duel("nueve", 1, 0)),
        // 10 partidos con saldo +2.
        ...repeat(6, () => duel("diez", 1, 0)),
        ...repeat(4, () => duel("diez", 0, 1)),
        // 12 partidos con saldo 0: ni hijo ni papá.
        ...repeat(6, () => duel("parejo", 1, 0)),
        ...repeat(6, () => duel("parejo", 0, 1)),
    ])

    assert.equal(h2h.hijo.rival.id, "diez")
    assert.equal(h2h.hijo.balance, 2)
    assert.equal(h2h.papa, null)
    assert.equal(h2h.mostPlayed.rival.id, "parejo")
})

test("hijo ties go to more matches, then higher points percentage, then name", () => {
    const more = headToHeadOf([
        ...repeat(6, () => duel("diez", 1, 0)),
        ...repeat(4, () => duel("diez", 0, 1)),
        ...repeat(7, () => duel("doce", 1, 0)),
        ...repeat(5, () => duel("doce", 0, 1)),
    ])
    assert.equal(more.hijo.rival.id, "doce")

    // Mismo saldo (+2) y partidos (12): gana el de más puntos (7V 5D = 58,3 %
    // contra 6V 2E 4D = 55,6 %).
    const points = headToHeadOf([
        ...repeat(6, () => duel("conEmpates", 1, 0)),
        ...repeat(4, () => duel("conEmpates", 0, 1)),
        ...repeat(2, () => duel("conEmpates", 1, 1)),
        ...repeat(7, () => duel("sinEmpates", 1, 0)),
        ...repeat(5, () => duel("sinEmpates", 0, 1)),
    ])
    assert.equal(points.hijo.rival.id, "sinEmpates")
    assert.equal(points.hijo.pointsPercentage, 58.3)

    const byName = headToHeadOf([
        ...repeat(10, () => duel("Zulu", 1, 0)),
        ...repeat(10, () => duel("Alfa", 1, 0)),
    ])
    assert.equal(byName.hijo.rival.id, "Alfa")
})

test("papá ties go to more matches, then lower points percentage", () => {
    // Saldo -2 y 12 partidos los dos: 4V 2E 6D = 38,9 % contra 5V 7D = 41,7 %.
    const h2h = headToHeadOf([
        ...repeat(4, () => duel("conEmpates", 1, 0)),
        ...repeat(6, () => duel("conEmpates", 0, 1)),
        ...repeat(2, () => duel("conEmpates", 1, 1)),
        ...repeat(5, () => duel("sinEmpates", 1, 0)),
        ...repeat(7, () => duel("sinEmpates", 0, 1)),
    ])
    assert.equal(h2h.papa.rival.id, "conEmpates")
    assert.equal(h2h.papa.balance, -2)
    assert.equal(h2h.hijo, null)
})

test("a penalty shootout counts as a draw for the balance", () => {
    const h2h = headToHeadOf(
        repeat(10, () => ({
            ...duel("penales", 1, 1),
            shootoutP1: 5,
            shootoutP2: 4,
            shootoutWinner: "p1",
        }))
    )
    assert.equal(h2h.rivals[0].draws, 10)
    assert.equal(h2h.hijo, null)
})

// ---------------------------------------------------------------------------
// Torneos cancelados y rendimiento según el overall
// ---------------------------------------------------------------------------
test("a cancelled tournament (valid: false) is left out of the tournaments section", () => {
    const matches = scenario()
    const tournament = (valid) => ({
        _id: LIGA.id,
        name: LIGA.name,
        format: "league",
        ongoing: false,
        valid,
        cloudinary_id: "tournaments/liga",
    })
    const listOf = (valid) => {
        const data = buildYearReviewContext({
            timeline: buildRatingsTimeline(matches, { teamStrength: null }),
            users: USERS,
            tournaments: [tournament(valid)],
            matches,
            year: 2026,
            now: PREVIEW_NOW,
        })
        return playerOf(data, "a").tournaments.list.map((entry) => entry.id)
    }
    assert.ok(listOf(undefined).includes(LIGA.id))
    assert.deepEqual(listOf(false), [])
})
const overallEntry = (own, rival, result, expected) => ({
    side: { team: "Boca", teamId: 1, teamOverall: own },
    opponent: { team: "River", teamId: 2, teamOverall: rival },
    result,
    expected,
    goalsFor: result === 1 ? 2 : 0,
    goalsAgainst: result === 0 ? 2 : 0,
})
test("teams.byOverall groups the record by the own team overall against the rival", () => {
    const teams = buildTeams(
        [
            overallEntry(85, 80, 1, 0.7),
            overallEntry(85, 80, 0.5, 0.6),
            overallEntry(80, 80, 1, 0.5),
            overallEntry(80, 80, 0, 0.5),
            overallEntry(70, 80, 1, 0.3),
            overallEntry(70, 82, 0, 0.3),
            overallEntry(70, 82, 0, 0.5),
            overallEntry(null, 80, 1, 0.5),
        ],
        () => ({})
    )
    assert.deepEqual(teams.byOverall.higher, {
        matches: 2,
        wins: 1,
        draws: 1,
        losses: 0,
        pointsPercentage: 66.7,
        actualPercentage: 75,
        expectedPercentage: 65,
        differencePercentagePoints: 10,
    })
    assert.equal(teams.byOverall.equal.matches, 2)
    assert.equal(teams.byOverall.lower.matches, 3)
    assert.equal(teams.byOverall.lower.wins, 1)
    // Los partidos sin overall de alguno de los dos no entran en ningún grupo.
    assert.equal(
        teams.byOverall.higher.matches +
            teams.byOverall.equal.matches +
            teams.byOverall.lower.matches,
        7
    )
    assert.equal(teams.underdogWins.count, 1)
})
test("teams.byOverall is null for a situation that never happened", () => {
    const teams = buildTeams([overallEntry(85, 80, 1, 0.7)], () => ({}))
    assert.equal(teams.byOverall.equal, null)
    assert.equal(teams.byOverall.lower, null)
})
test("each tournament of the section carries its Cloudinary image id", () => {
    const matches = scenario()
    const data = buildYearReviewContext({
        timeline: buildRatingsTimeline(matches, { teamStrength: null }),
        users: USERS,
        tournaments: [
            {
                _id: LIGA.id,
                name: LIGA.name,
                format: "league",
                ongoing: false,
                cloudinary_id: "tournaments/liga",
            },
        ],
        matches,
        year: 2026,
        now: PREVIEW_NOW,
    })
    const [entry] = playerOf(data, "a").tournaments.list
    assert.equal(entry.cloudinaryId, "tournaments/liga")
})

// ---------------------------------------------------------------------------
// D6: los personajes son exclusivos (salvo Ted Lasso)
// ---------------------------------------------------------------------------
const groupPlayer = (id, overrides = {}) => ({
    ...archetypePlayer(),
    player: { id, name: id.toUpperCase() },
    ...overrides,
})
const pickGroup = (players, daysElapsed = 300) =>
    pickArchetypes({ players, period: { daysElapsed }, year: 2026 })
const rating = (overrides = {}) => ({
    change: 10,
    daysAsLeader: 0,
    peak: { rating: 1560 },
    low: { rating: 1500 },
    end: 1500,
    ...overrides,
})
test("a personaje is exclusive: the Virrey goes to more titles, then more finals, then the final rating", () => {
    const players = [
        groupPlayer("a", {
            tournaments: { titles: 2, finals: 3 },
            rating: rating({ end: 1500 }),
        }),
        groupPlayer("b", {
            tournaments: { titles: 2, finals: 4 },
            rating: rating({ end: 1400 }),
        }),
        groupPlayer("c", {
            tournaments: { titles: 3, finals: 3 },
            rating: rating({ end: 1300 }),
        }),
    ]
    assert.equal(pickGroup(players).get("c").key, "collector")
    // Con los mismos títulos, más finales.
    const sameTitles = [players[0], players[1]]
    assert.equal(pickGroup(sameTitles).get("b").key, "collector")
    assert.notEqual(pickGroup(sameTitles).get("a").key, "collector")
    // Con los mismos títulos y finales, el mayor rating al cierre.
    const tied = [
        groupPlayer("a", {
            tournaments: { titles: 2, finals: 3 },
            rating: rating({ end: 1500 }),
        }),
        groupPlayer("b", {
            tournaments: { titles: 2, finals: 3 },
            rating: rating({ end: 1600 }),
        }),
    ]
    assert.equal(pickGroup(tied).get("b").key, "collector")
    assert.notEqual(pickGroup(tied).get("a").key, "collector")
})
test("who loses a personaje keeps going down the rules; the leftovers share Ted Lasso", () => {
    const king = { daysAsLeader: 250, end: 1600 }
    const players = [
        groupPlayer("a", {
            tournaments: { titles: 2, finals: 2 },
            rating: rating(king),
        }),
        groupPlayer("b", {
            tournaments: { titles: 2, finals: 1 },
            rating: rating(king),
        }),
        groupPlayer("c"),
        groupPlayer("d"),
    ]
    const picked = pickGroup(players)
    // A se lleva el Virrey; B, que también lo cumplía, sigue con el Rey.
    assert.equal(picked.get("a").key, "collector")
    assert.equal(picked.get("b").key, "king")
    // C y D no cumplen nada: comparten el fallback.
    assert.equal(picked.get("c").key, "competitor")
    assert.equal(picked.get("d").key, "competitor")
    assert.equal(picked.get("c").label, "Ted Lasso")
    // Todos los demás personajes son únicos.
    const keys = [...picked.values()]
        .map((archetype) => archetype.key)
        .filter((key) => key !== "competitor")
    assert.equal(new Set(keys).size, keys.length)
})
test("the rule order is the priority, and the rankings rules still need to be #1", () => {
    const bestOfBoth = groupPlayer("a", {
        rating: rating({ daysAsLeader: 250 }),
        rankings: {
            matches: { value: 120, rank: 1 },
            goalsForPerMatch: { value: 2, rank: 1 },
            goalsAgainstPerMatch: { value: 0.9, rank: 1 },
        },
    })
    const second = groupPlayer("b", {
        rankings: {
            matches: { value: 100, rank: 2 },
            goalsForPerMatch: { value: 1.8, rank: 2 },
            goalsAgainstPerMatch: { value: 1.2, rank: 2 },
        },
    })
    const picked = pickGroup([bestOfBoth, second])
    // A se queda con el Rey (va antes); el Muro, el Goleador y el Incansable
    // exigen ser #1 y A ya tiene personaje, así que nadie los recibe.
    assert.equal(picked.get("a").key, "king")
    assert.equal(picked.get("b").key, "competitor")
})
test("a tie for #1 goes to the strongest, then the general tie-break", () => {
    const tiedRank = {
        matches: { value: 120, rank: 1 },
        goalsForPerMatch: { value: 1.5, rank: 3 },
        goalsAgainstPerMatch: { value: 1.4, rank: 3 },
    }
    const players = [
        groupPlayer("a", {
            rankings: tiedRank,
            totals: { matches: 120, pointsPercentage: 50, activeDays: 30 },
        }),
        groupPlayer("b", {
            rankings: tiedRank,
            totals: { matches: 120, pointsPercentage: 50, activeDays: 40 },
        }),
    ]
    // Mismos partidos: más días con partidos se lleva a Forrest Gump.
    assert.equal(pickGroup(players).get("b").key, "tireless")
    assert.equal(pickGroup(players).get("a").key, "competitor")
})
// ---------------------------------------------------------------------------
// Finales y títulos: final valid:false, ligas y un solo conteo por torneo
// ---------------------------------------------------------------------------
const { getFinalPlayoffId } = require("../config/playoffFormats")
const tournamentsOf = ({ format, outcome, extraMatches = [] }) => {
    const base = scenario()
    const matches = [...base, ...extraMatches]
    const data = buildYearReviewContext({
        timeline: buildRatingsTimeline(base, { teamStrength: null }),
        users: USERS,
        tournaments: [
            {
                _id: LIGA.id,
                name: LIGA.name,
                format,
                ongoing: false,
                closedAt: new Date("2026-07-01T00:00:00Z"),
                closedAtPrecision: "exact",
                players: [ANA, BETO, CARO],
                outcome,
            },
        ],
        matches,
        year: 2026,
        now: FINAL_NOW,
    })
    return (id) => playerOf(data, id).tournaments
}
const ofPlayer = (player) => ({ player, team: { id: 1, name: "Boca" } })
test("a valid:false final between two teams of the same player is one title and one final", () => {
    const sameOwnerFinal = match(ANA, 3, ANA, 1, "2026-06-30T20:00:00Z", {
        type: "playoff",
        playoff_id: getFinalPlayoffId("playoff"),
        valid: false,
        playedAtPrecision: "exact",
    })
    const of = tournamentsOf({
        format: "playoff",
        outcome: { champion: ofPlayer(ANA), finalist: ofPlayer(ANA) },
        extraMatches: [sameOwnerFinal],
    })
    const ana = of("a")
    assert.equal(ana.titles, 1)
    assert.equal(ana.finals, 1)
    const entry = ana.list.find((item) => item.id === LIGA.id)
    assert.equal(entry.champion, true)
    assert.equal(entry.finalist, false)
    assert.equal(of("b").finals, 0)
})
test("in a league the runner-up counts as a finalist and the champion as a title", () => {
    const of = tournamentsOf({
        format: "league",
        outcome: { champion: ofPlayer(ANA), finalist: ofPlayer(BETO) },
    })
    assert.equal(of("a").titles, 1)
    assert.equal(of("a").finals, 1)
    assert.equal(of("b").titles, 0)
    assert.equal(of("b").finals, 1)
    assert.equal(of("c").finals, 0)
})
test("a league champion with both top-two teams counts one title and one final", () => {
    const of = tournamentsOf({
        format: "league",
        outcome: { champion: ofPlayer(ANA), finalist: ofPlayer(ANA) },
    })
    assert.equal(of("a").titles, 1)
    assert.equal(of("a").finals, 1)
    assert.equal(of("b").finals, 0)
})

test("Charly Alcaraz needs +30, Michael Jordan +5 pp and Ricky Centurión -30", () => {
    const withChange = (change) =>
        archetypePlayer({
            rating: {
                change,
                daysAsLeader: 0,
                peak: { rating: 1560 },
                low: { rating: 1500 },
            },
        })
    assert.equal(archetypeOf(withChange(30)).key, "rocket")
    assert.equal(archetypeOf(withChange(29.9)).key, "competitor")
    assert.equal(archetypeOf(withChange(-30)).key, "rebuilding")
    assert.equal(archetypeOf(withChange(-29.9)).key, "competitor")
    const withEdge = (knockout) =>
        archetypePlayer({
            curiosities: {
                stages: {
                    regular: { matches: 100, pointsPercentage: 40 },
                    knockout: { matches: 10, pointsPercentage: knockout },
                },
            },
        })
    assert.equal(archetypeOf(withEdge(45)).key, "knockoutBeast")
    assert.equal(archetypeOf(withEdge(44.9)).key, "competitor")
    // El que más subió, la mayor ventaja y la mayor caída se los llevan.
    const picked = pickGroup([
        groupPlayer("a", { rating: { ...withChange(35).rating, end: 1600 } }),
        groupPlayer("b", { rating: { ...withChange(45).rating, end: 1500 } }),
        groupPlayer("c", { rating: { ...withChange(-35).rating, end: 1400 } }),
        groupPlayer("d", { rating: { ...withChange(-60).rating, end: 1300 } }),
    ])
    assert.equal(picked.get("b").key, "rocket")
    assert.equal(picked.get("d").key, "rebuilding")
    assert.equal(picked.get("a").key, "competitor")
    assert.equal(picked.get("c").key, "competitor")
    assert.equal(picked.get("a").label, "Ted Lasso")
})
test("José Mourinho needs +5 pp over the expected as an underdog, and goes before Michael Jordan", () => {
    const underdog = (difference, matches = 30) => ({
        underdog: { matches, differencePercentagePoints: difference },
    })
    assert.equal(
        archetypeOf(archetypePlayer({ performanceVsExpected: underdog(5) }))
            .key,
        "giantKiller"
    )
    assert.equal(
        archetypeOf(archetypePlayer({ performanceVsExpected: underdog(4.9) }))
            .key,
        "competitor"
    )
    assert.equal(
        archetypeOf(archetypePlayer({ performanceVsExpected: underdog(9, 29) }))
            .key,
        "competitor"
    )
    // Quien cumple los dos se queda con José Mourinho, que va antes.
    const both = archetypePlayer({
        performanceVsExpected: underdog(9),
        curiosities: {
            stages: {
                regular: { matches: 100, pointsPercentage: 40 },
                knockout: { matches: 10, pointsPercentage: 50 },
            },
        },
    })
    assert.equal(archetypeOf(both).key, "giantKiller")
    // Entre dos candidatos a Mourinho gana la mayor diferencia.
    const picked = pickGroup([
        groupPlayer("a", { performanceVsExpected: underdog(6.3, 39) }),
        groupPlayer("b", { performanceVsExpected: underdog(5.4, 59) }),
    ])
    assert.equal(picked.get("a").key, "giantKiller")
    assert.equal(picked.get("b").key, "competitor")
})

test("the context lists the top matches of the year, with the award first", () => {
    const data = contextFor(FINAL_NOW)
    assert.ok(data.topMatches.length > 0)
    assert.ok(data.topMatches.length <= 10)
    assert.equal(data.topMatches[0].score, data.awards.matchOfTheYear.value)
    assert.deepEqual(
        data.topMatches[0].players,
        data.awards.matchOfTheYear.players
    )
})
test("only the second leg of a two-legged series carries the series gap", () => {
    const leg = (number, playoffId, p1, s1, p2, s2, extra = {}) =>
        match(p1, s1, p2, s2, "2026-10-19T20:00:00Z", {
            type: "playoff",
            playoff_id: playoffId,
            leg: number,
            ...extra,
        })
    const first = leg(1, 9, ANA, 9, BETO, 2)
    const second = leg(2, 9, BETO, 5, ANA, 4)
    // Serie cerrada: 1 gol de diferencia global.
    const closeFirst = leg(1, 10, ANA, 3, CARO, 2)
    const closeSecond = leg(2, 10, CARO, 2, ANA, 2)
    // Serie con una vuelta sin jugar o inválida: no hay diferencia global.
    const openFirst = leg(1, 11, ANA, 3, DANI, 0)
    const invalidSecond = leg(2, 11, DANI, 0, ANA, 2, { valid: false })
    const gapOf = createSeriesGapOf([
        first,
        second,
        closeFirst,
        closeSecond,
        openFirst,
        invalidSecond,
    ])
    const eventOf = (item) => ({ matchId: item._id, leg: item.leg })
    // ANA 13 - BETO 7: la vuelta ganada por BETO no movió la aguja.
    assert.equal(gapOf(eventOf(second)), 6)
    assert.equal(gapOf(eventOf(closeSecond)), 1)
    // La ida y los partidos sin vuelta válida no tienen diferencia.
    assert.equal(gapOf(eventOf(first)), null)
    assert.equal(gapOf(eventOf(invalidSecond)), null)
    assert.equal(gapOf({ matchId: "otro", leg: 2 }), null)
})
test("the top matches leave out the matches of cancelled tournaments", () => {
    const matches = scenario()
    const withTournament = (valid) =>
        buildYearReviewContext({
            timeline: buildRatingsTimeline(matches, { teamStrength: null }),
            users: USERS,
            tournaments: [
                {
                    _id: LIGA.id,
                    name: LIGA.name,
                    format: "league",
                    ongoing: false,
                    valid,
                },
            ],
            matches,
            year: 2026,
            now: FINAL_NOW,
        })
    const ofLiga = (data) =>
        data.topMatches.filter(
            (entry) => entry.detail.match.tournament?.id === LIGA.id
        ).length
    assert.ok(ofLiga(withTournament(undefined)) > 0)
    const cancelled = withTournament(false)
    assert.equal(ofLiga(cancelled), 0)
    assert.equal(
        cancelled.awards.matchOfTheYear?.detail.match.tournament?.id ===
            LIGA.id,
        false
    )
    // Los partidos siguen contando para los totales.
    assert.equal(
        playerOf(cancelled, "a").totals.matches,
        playerOf(withTournament(undefined), "a").totals.matches
    )
})
test("Mario Balotelli needs 75 points between the year's peak and low", () => {
    const withRange = (low) =>
        archetypePlayer({
            rating: {
                change: 10,
                daysAsLeader: 0,
                peak: { rating: 1575 },
                low: { rating: low },
            },
        })
    const balotelli = archetypeOf(withRange(1500))
    assert.equal(balotelli.key, "rollercoaster")
    assert.equal(balotelli.label, "Mario Balotelli")
    assert.match(balotelli.reason, /hubo 75 puntos de rating/)
    assert.equal(archetypeOf(withRange(1500.1)).key, "competitor")
})
