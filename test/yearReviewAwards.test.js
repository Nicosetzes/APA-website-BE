const assert = require("node:assert/strict")
const test = require("node:test")

const { AWARD_KEYS, AWARD_LABELS } = require("../config/yearReview")
const { RATING_CONFIG } = require("../config/ratings")
const { findBiggestUpset } = require("../service/playerRatings/upsets")
const {
    awardsWonBy,
    buildAwards,
    matchOfTheYear,
    rivalryOfTheYear,
    scoreMatch,
    topMatchesOfTheYear,
    topSurprisesOfTheYear,
} = require("../service/yearReview/awards")
const { createMatchRef } = require("../service/yearReview/player")

const NAMES = new Map([
    ["a", "Ana"],
    ["b", "Beto"],
    ["c", "Caro"],
    ["d", "Dani"],
])

const side = (id, overrides = {}) => ({
    id,
    name: id,
    before: 1500,
    games: 50,
    team: null,
    teamId: null,
    teamOverall: null,
    ...overrides,
})

const event = (seq, p1, scoreP1, p2, scoreP2, extra = {}) => ({
    seq,
    matchId: `e${seq}`,
    time: Date.UTC(2026, 6, 1) + seq * 60 * 60 * 1000,
    recapDate: "2026-07-01",
    tournament: "Copa",
    tournamentId: "t1",
    type: "regular",
    kind: "win",
    scoreP1,
    scoreP2,
    expectedP1: 0.5,
    resultP1: scoreP1 > scoreP2 ? 1 : scoreP1 < scoreP2 ? 0 : 0.5,
    delta: 0,
    shootoutP1: null,
    shootoutP2: null,
    shootoutWinner: null,
    playedAtPrecision: "exact",
    p1: side(p1),
    p2: side(p2),
    ...extra,
})

const noRound = () => null
const matchRef = createMatchRef({
    names: NAMES,
    roundOf: noRound,
    tournamentNameOf: (item) => item.tournament,
})

// ---------------------------------------------------------------------------
// D8: Partido del Año
// ---------------------------------------------------------------------------

test("the match score uses surprise, closeness, quality, stage weight and the close bonus", () => {
    const final = event(1, "a", 1, "b", 1, {
        type: "playoff",
        kind: "advance",
        expectedP1: 0.3,
        shootoutP1: 5,
        shootoutP2: 4,
        shootoutWinner: "p1",
        p1: side("a", { teamOverall: 80 }),
        p2: side("b", { teamOverall: 80 }),
    })
    const scored = scoreMatch(final, {
        ratingScale: { min: 1400, max: 1600 },
        provisionalMatches: RATING_CONFIG.provisionalMatches,
        roundOf: () => "final",
    })

    // 0,45 * 0,7 + 0,2 * 1 + 0,35 * ((0,5 + 0,667) / 2), por 1,5 de la
    // final y +15 por penales en un cruce de partido único.
    assert.equal(scored.winner, "p1")
    assert.equal(scored.parts.stageWeight, 1.5)
    assert.equal(scored.parts.surprise, 0.7)
    assert.equal(scored.parts.closeness, 1)
    assert.equal(scored.parts.quality, 0.583)
    assert.equal(scored.parts.closeBonus, 15)
    assert.equal(scored.score, 123)
})

test("a plain draw or a provisional side has no surprise; closeness drops with the margin", () => {
    const options = {
        ratingScale: null,
        provisionalMatches: 10,
        roundOf: noRound,
    }
    const draw = scoreMatch(event(1, "a", 2, "b", 2), options)
    assert.equal(draw.winner, null)
    assert.equal(draw.parts.surprise, 0)
    assert.equal(draw.parts.closeness, 1)

    const provisional = scoreMatch(
        event(2, "a", 1, "b", 0, {
            expectedP1: 0.2,
            p1: side("a", { games: 3 }),
        }),
        options
    )
    assert.equal(provisional.parts.surprise, 0)

    const surprise = scoreMatch(
        event(3, "a", 1, "b", 0, { expectedP1: 0.2 }),
        options
    )
    assert.equal(surprise.parts.surprise, 0.8)

    const margin = (scoreP1, scoreP2) =>
        scoreMatch(event(4, "a", scoreP1, "b", scoreP2), options).parts
            .closeness
    assert.equal(margin(2, 0), 0.667)
    assert.equal(margin(3, 0), 0.333)
    assert.equal(margin(4, 0), 0)
    assert.equal(margin(7, 0), 0)
    // Un gol en liga no suma el bonus de cruce cerrado.
    assert.equal(
        scoreMatch(event(5, "a", 1, "b", 0), options).parts.closeBonus,
        0
    )
})

test("the match of the year breaks ties with the later match and tells it from the winner", () => {
    const award = matchOfTheYear({
        yearEvents: [event(1, "a", 0, "b", 1), event(2, "c", 0, "d", 1)],
        config: RATING_CONFIG,
        roundOf: noRound,
        matchRef,
        names: NAMES,
    })

    assert.equal(award.key, "matchOfTheYear")
    assert.equal(award.label, "Partido del Año")
    assert.equal(award.detail.match.matchId, "e2")
    assert.deepEqual(
        award.players.map((player) => player.name),
        ["Dani", "Caro"]
    )
    assert.deepEqual(award.detail.match.score, { for: 1, against: 0 })
    assert.equal(award.detail.decided, true)
    assert.equal(
        matchOfTheYear({
            yearEvents: [],
            config: RATING_CONFIG,
            roundOf: noRound,
            matchRef,
            names: NAMES,
        }),
        null
    )
})

// ---------------------------------------------------------------------------
// D9: Rivalidad del Año
// ---------------------------------------------------------------------------

let seq = 100
const games = (count, p1, scoreP1, p2, scoreP2) =>
    Array.from({ length: count }, () => {
        seq += 1
        return event(seq, p1, scoreP1, p2, scoreP2)
    })

test("the rivalry score rewards many even and tight meetings; ties go to more matches", () => {
    const events = [
        // Ana-Beto: 10 empates, todos parejos: 10 * 1 * 1 = 10.
        ...games(10, "a", 1, "b", 1),
        // Caro-Dani: 20 partidos 10-10 por 3 goles: 20 * 1 * 0,5 = 10.
        ...games(10, "c", 3, "d", 0),
        ...games(10, "d", 3, "c", 0),
        // Ana-Caro: 9 partidos no alcanzan el mínimo.
        ...games(9, "a", 1, "c", 1),
    ]
    const award = rivalryOfTheYear({
        yearEvents: events,
        eligibleIds: ["a", "b", "c", "d"],
        names: NAMES,
    })

    assert.equal(award.value, 10)
    assert.deepEqual(
        award.players.map((player) => player.name),
        ["Caro", "Dani"]
    )
    assert.equal(award.detail.matches, 20)
    assert.equal(award.detail.closeMatches, 0)
    assert.deepEqual(
        award.detail.records.map(({ wins, losses }) => [wins, losses]),
        [
            [10, 10],
            [10, 10],
        ]
    )
})

test("rivalry ties with the same matches go to the smaller win gap, and only eligible pairs count", () => {
    const events = [
        // Ana-Beto: 12 partidos 6-6, 8 por un gol: 12 * 1 * (0,5 + 0,5 * 8/12) = 10.
        ...games(4, "a", 1, "b", 0),
        ...games(4, "b", 1, "a", 0),
        ...games(2, "a", 3, "b", 0),
        ...games(2, "b", 3, "a", 0),
        // Caro-Dani: 12 partidos 7-5, todos por un gol: 12 * 10/12 * 1 = 10.
        ...games(7, "c", 1, "d", 0),
        ...games(5, "d", 1, "c", 0),
    ]
    const award = rivalryOfTheYear({
        yearEvents: events,
        eligibleIds: ["a", "b", "c", "d"],
        names: NAMES,
    })
    assert.deepEqual(
        award.players.map((player) => player.id),
        ["a", "b"]
    )
    assert.equal(award.value, 10)

    assert.equal(
        rivalryOfTheYear({
            yearEvents: events,
            eligibleIds: ["a", "c"],
            names: NAMES,
        }),
        null
    )
})

// ---------------------------------------------------------------------------
// D10: el resto de los premios
// ---------------------------------------------------------------------------

const yearPlayer = (id, { titles = 0, end = 1500, change = 0, ...rest }) => ({
    player: { id, name: NAMES.get(id) },
    previousYear:
        rest.previousChange === undefined
            ? null
            : { year: 2025, ratingChange: rest.previousChange },
    comparison:
        rest.previousChange === undefined
            ? null
            : { ratingChange: change - rest.previousChange },
    totals: {
        draws: rest.draws ?? 0,
        matches: rest.matches ?? 100,
        pointsPercentage: rest.pointsPercentage ?? 50,
        activeDays: rest.activeDays ?? 30,
    },
    rating: { start: end - change, end, change },
    tournaments: { titles },
    streaks: { wins: rest.streak ?? null },
})

test("player of the year goes by titles, then end rating; biggest gain needs a positive change", () => {
    const players = [
        yearPlayer("a", { titles: 1, end: 1600, change: -5 }),
        yearPlayer("b", { titles: 2, end: 1450, change: -20 }),
        yearPlayer("c", { titles: 2, end: 1550, change: -1 }),
    ]
    const awards = buildAwards({
        players,
        yearEvents: [],
        eligibleIds: [],
        config: RATING_CONFIG,
        names: NAMES,
        roundOf: noRound,
        matchRef,
    })

    assert.deepEqual(Object.keys(awards), AWARD_KEYS)
    assert.equal(awards.playerOfTheYear.winner.name, "Caro")
    assert.equal(awards.playerOfTheYear.value, 2)
    assert.equal(awards.biggestRatingGain, null)
    assert.equal(awards.upsetOfTheYear, null)
    assert.equal(awards.matchOfTheYear, null)
    assert.equal(awards.rivalryOfTheYear, null)

    const gain = buildAwards({
        players: [
            yearPlayer("a", { end: 1580, change: 30 }),
            yearPlayer("b", { end: 1600, change: 30 }),
        ],
        yearEvents: [],
        eligibleIds: [],
        config: RATING_CONFIG,
        names: NAMES,
        roundOf: noRound,
        matchRef,
    }).biggestRatingGain
    assert.equal(gain.winner.name, "Beto")
    assert.equal(gain.label, "Rendimiento del Año")
})
const awardsOf = (players) =>
    buildAwards({
        players,
        yearEvents: [],
        eligibleIds: [],
        config: RATING_CONFIG,
        names: NAMES,
        roundOf: noRound,
        matchRef,
    })
test("the labels and the order of the awards follow the agreed names", () => {
    // Filas de 3: ELO, partidos, ataque y defensa con la rivalidad, y el resto.
    assert.deepEqual(AWARD_KEYS, [
        "playerOfTheYear",
        "biggestRatingGain",
        "mostImprovedPlayer",
        "matchOfTheYear",
        "upsetOfTheYear",
        "biggestWin",
        "topAttack",
        "topDefense",
        "rivalryOfTheYear",
        "mostActive",
        "mostDraws",
        "worstEffectiveness",
    ])
    assert.equal(AWARD_KEYS.includes("streakOfTheYear"), false)
    const awards = awardsOf([
        yearPlayer("a", { titles: 1, matches: 100, draws: 1 }),
    ])
    assert.equal(awards.playerOfTheYear.label, "Jugador del Año (MVP)")
    assert.equal(awards.mostActive.label, "Manija del Año")
    assert.equal(awards.mostDraws.label, "Gallartie del Año")
    assert.equal(AWARD_LABELS.mostImprovedPlayer, "Más Mejorado del Año (MIP)")
    assert.equal(AWARD_LABELS.biggestWin, "Goleada del Año")
    assert.equal(AWARD_LABELS.topAttack, "Atacante del Año")
    assert.equal(AWARD_LABELS.topDefense, "Defensor del Año")
    assert.equal(AWARD_LABELS.worstEffectiveness, "Merienda del Año")
})
test("attack, defense and Merienda go by goals per match and points percentage", () => {
    const withGoals = (id, goalsFor, goalsAgainst, pointsPercentage) => {
        const player = yearPlayer(id, {})
        return {
            ...player,
            totals: {
                ...player.totals,
                matches: 100,
                goalsFor,
                goalsAgainst,
                goalsForPerMatch: goalsFor / 100,
                goalsAgainstPerMatch: goalsAgainst / 100,
                pointsPercentage,
                wins: 10,
                draws: 5,
                losses: 20,
            },
        }
    }
    const awards = awardsOf([
        withGoals("a", 450, 300, 70),
        withGoals("b", 400, 280, 55),
        withGoals("c", 380, 350, 40),
    ])
    assert.equal(awards.topAttack.winner.name, "Ana")
    assert.equal(awards.topAttack.value, 4.5)
    assert.deepEqual(awards.topAttack.detail, { goalsFor: 450, matches: 100 })
    assert.equal(awards.topDefense.winner.name, "Beto")
    assert.equal(awards.topDefense.value, 2.8)
    assert.deepEqual(awards.topDefense.detail, {
        goalsAgainst: 280,
        matches: 100,
    })
    assert.equal(awards.worstEffectiveness.winner.name, "Caro")
    assert.equal(awards.worstEffectiveness.value, 40)
    assert.deepEqual(awards.worstEffectiveness.detail, {
        wins: 10,
        draws: 5,
        losses: 20,
        matches: 100,
    })
    // Sin datos de goles no hay premio.
    assert.equal(awardsOf([yearPlayer("a", {})]).topAttack, null)
})
test("the goleada is the match with the biggest goal difference, told from the winner", () => {
    const events = [
        event(1, "a", 3, "b", 1),
        event(2, "c", 0, "d", 6),
        event(3, "a", 7, "c", 1),
        event(4, "b", 8, "d", 2),
        event(5, "a", 2, "b", 2),
    ]
    const awards = buildAwards({
        players: [],
        yearEvents: events,
        eligibleIds: [],
        config: RATING_CONFIG,
        names: NAMES,
        roundOf: noRound,
        matchRef,
    })
    // 6 goles de diferencia en el 7-1 y en el 8-2 y en el 0-6: gana el de más
    // goles del ganador (8-2).
    assert.deepEqual(
        awards.biggestWin.players.map((player) => player.name),
        ["Beto", "Dani"]
    )
    assert.equal(awards.biggestWin.value, 6)
    assert.equal(awards.biggestWin.detail.margin, 6)
    assert.equal(awards.biggestWin.label, "Goleada del Año")
    assert.equal(
        buildAwards({
            players: [],
            yearEvents: [event(1, "a", 2, "b", 2)],
            eligibleIds: [],
            config: RATING_CONFIG,
            names: NAMES,
            roundOf: noRound,
            matchRef,
        }).biggestWin,
        null
    )
    // Solo el ganador del partido se lleva el premio.
    assert.ok(awardsWonBy(awards, "b").includes("biggestWin"))
    assert.equal(awardsWonBy(awards, "d").includes("biggestWin"), false)
})
test("most improved player (MIP) compares the net rating change with the previous year", () => {
    const awards = awardsOf([
        // Mejora 40 (de -10 a +30).
        yearPlayer("a", { change: 30, end: 1550, previousChange: -10 }),
        // Mejora 55 (de +5 a +60): gana aunque no sea el que más subió el año.
        yearPlayer("b", { change: 60, end: 1500, previousChange: 5 }),
        // Empeora: no cuenta.
        yearPlayer("c", { change: -20, end: 1700, previousChange: 80 }),
        // Sin año anterior: no cuenta.
        yearPlayer("d", { change: 200, end: 1800 }),
    ])
    assert.equal(awards.mostImprovedPlayer.winner.name, "Beto")
    assert.equal(awards.mostImprovedPlayer.value, 55)
    assert.deepEqual(awards.mostImprovedPlayer.detail, {
        previousYear: 2025,
        previousChange: 5,
        change: 60,
    })
    assert.equal(awards.biggestRatingGain.winner.name, "Dani")
    assert.equal(
        awardsOf([yearPlayer("a", { change: -5, previousChange: 10 })])
            .mostImprovedPlayer,
        null
    )
    assert.equal(
        awardsOf([yearPlayer("a", { change: 30 })]).mostImprovedPlayer,
        null
    )
})
test("Gallartie del Año goes to the most draws, then the highest draw share", () => {
    const awards = awardsOf([
        yearPlayer("a", { draws: 20, matches: 200 }),
        yearPlayer("b", { draws: 20, matches: 100 }),
        yearPlayer("c", { draws: 5, matches: 50 }),
    ])
    assert.equal(awards.mostDraws.winner.name, "Beto")
    assert.equal(awards.mostDraws.value, 20)
    assert.deepEqual(awards.mostDraws.detail, {
        matches: 100,
        drawPercentage: 20,
    })
    assert.equal(awardsOf([yearPlayer("a", { draws: 0 })]).mostDraws, null)
})

test("most active breaks ties with active days", () => {
    const players = [
        yearPlayer("a", {
            matches: 120,
            activeDays: 30,
            streak: { length: 7 },
        }),
        yearPlayer("b", {
            matches: 120,
            activeDays: 45,
            streak: { length: 7 },
        }),
        yearPlayer("c", { matches: 90, streak: { length: 3 } }),
    ]
    const awards = buildAwards({
        players,
        yearEvents: [],
        eligibleIds: [],
        config: RATING_CONFIG,
        names: NAMES,
        roundOf: noRound,
        matchRef,
    })
    assert.equal(awards.mostActive.winner.name, "Beto")
    assert.deepEqual(awards.mostActive.detail, { activeDays: 45 })
})

test("the upset of the year is the same as /ratings/period highlights.biggestUpset", () => {
    const events = [
        event(1, "a", 2, "b", 0, { expectedP1: 0.4 }),
        event(2, "c", 0, "d", 1, { expectedP1: 0.75 }),
        event(3, "a", 1, "b", 1, { expectedP1: 0.1 }),
    ]
    const awards = buildAwards({
        players: [],
        yearEvents: events,
        eligibleIds: [],
        config: RATING_CONFIG,
        names: NAMES,
        roundOf: noRound,
        matchRef,
    })

    // Los mismos datos que `/ratings/period`, más los equipos de cada lado.
    assert.deepEqual(awards.upsetOfTheYear.detail, {
        ...findBiggestUpset(events, NAMES),
        teams: { winner: null, loser: null },
    })
    assert.deepEqual(
        awards.upsetOfTheYear.players.map((player) => player.name),
        ["Dani", "Caro"]
    )
    assert.equal(awards.upsetOfTheYear.value, 0.25)

    // El batacazo es solo del ganador; el Partido del Año, de los dos.
    assert.ok(awardsWonBy(awards, "d").includes("upsetOfTheYear"))
    assert.ok(!awardsWonBy(awards, "c").includes("upsetOfTheYear"))
    const [first, second] = awards.matchOfTheYear.players
    assert.ok(awardsWonBy(awards, first.id).includes("matchOfTheYear"))
    assert.ok(awardsWonBy(awards, second.id).includes("matchOfTheYear"))
})
test("the top matches of the year use the Partido del Año score, and the first one is the award", () => {
    const yearEvents = [
        event(1, "a", 0, "b", 1),
        event(2, "c", 0, "d", 1),
        event(3, "a", 5, "c", 0),
        event(4, "b", 2, "d", 2, { shootoutP1: 4, shootoutP2: 3 }),
    ]
    const args = {
        yearEvents,
        config: RATING_CONFIG,
        roundOf: noRound,
        matchRef,
        names: NAMES,
    }
    const top = topMatchesOfTheYear(args)
    assert.equal(top.length, 4)
    assert.deepEqual(
        top.map((entry) => entry.rank),
        [1, 2, 3, 4]
    )
    for (let index = 1; index < top.length; index += 1) {
        assert.ok(top[index - 1].score >= top[index].score)
    }
    // El primero es el Partido del Año.
    const award = matchOfTheYear(args)
    assert.equal(top[0].score, award.value)
    assert.deepEqual(top[0].players, award.players)
    assert.deepEqual(top[0].detail, award.detail)
    // El límite recorta la lista y sin partidos la lista es vacía.
    assert.equal(topMatchesOfTheYear({ ...args, limit: 2 }).length, 2)
    assert.deepEqual(topMatchesOfTheYear({ ...args, yearEvents: [] }), [])
})
test("a second leg that left the series decided by 2 or more goals weighs less", () => {
    const yearEvents = [
        event(1, "a", 5, "b", 4),
        event(2, "c", 5, "d", 4),
        event(3, "a", 5, "c", 4),
        event(4, "b", 5, "d", 4),
    ]
    const base = {
        yearEvents,
        config: RATING_CONFIG,
        roundOf: noRound,
        matchRef,
        names: NAMES,
    }
    const scoreOf = (matchId, seriesGapOf) =>
        topMatchesOfTheYear({ ...base, seriesGapOf }).find(
            (entry) => entry.detail.match.matchId === matchId
        )
    // El puntaje se redondea una sola vez, al final: puede diferir en 1.
    const near = (actual, expected) =>
        assert.ok(Math.abs(actual - expected) <= 1, `${actual} vs ${expected}`)
    const none = scoreOf("e1", undefined)
    assert.equal(none.detail.parts.seriesGap, null)
    assert.equal(none.detail.parts.seriesRelevance, 1)
    const gapOf = (gap) => (item) => item.matchId === "e1" ? gap : null
    // Serie cerrada (hasta 1 gol): no pierde peso.
    assert.equal(scoreOf("e1", gapOf(1)).score, none.score)
    // 2 goles: -10 %; 4 goles: -30 %; el piso es la mitad.
    near(scoreOf("e1", gapOf(2)).score, none.score * 0.9)
    assert.equal(scoreOf("e1", gapOf(2)).detail.parts.seriesGap, 2)
    near(scoreOf("e1", gapOf(4)).score, none.score * 0.7)
    assert.equal(scoreOf("e1", gapOf(9)).detail.parts.seriesRelevance, 0.5)
    near(scoreOf("e1", gapOf(9)).score, none.score * 0.5)
    // Los demás partidos no cambian.
    assert.equal(scoreOf("e2", gapOf(9)).score, scoreOf("e2", undefined).score)
})
test("an underdog win is not penalized by the margin when the rival was at least favorito (64.5%)", () => {
    const scored = (expectedP1, scoreP1, scoreP2) =>
        scoreMatch(event(1, "a", scoreP1, "b", scoreP2, { expectedP1 }), {
            ratingScale: null,
            provisionalMatches: RATING_CONFIG.provisionalMatches,
            roundOf: noRound,
        })
    // a gana 7-2 con 21 % de chances (b era favorito): cercanía 1.
    assert.equal(scored(0.21, 7, 2).parts.closeness, 1)
    // Justo en el corte (b con 64,5 %): también.
    assert.equal(scored(0.355, 7, 2).parts.closeness, 1)
    // a con 45 %: el duelo era parejo y la goleada sigue restando.
    assert.equal(scored(0.45, 7, 2).parts.closeness, 0)
    assert.equal(scored(0.36, 7, 2).parts.closeness, 0)
    // Si gana el favorito, el margen resta como siempre.
    assert.equal(scored(0.79, 7, 2).parts.closeness, 0)
    assert.equal(scored(0.79, 3, 2).parts.closeness, 1)
    // El batacazo por goleada puntúa como uno por un gol (sin el bonus de
    // cruce cerrado, que es solo de eliminación).
    assert.equal(scored(0.21, 7, 2).score, scored(0.21, 3, 2).score)
})
test("matches of cancelled tournaments do not compete for the match awards", () => {
    const cancelled = { tournament: "Liga cancelada", tournamentId: "t-x" }
    const yearEvents = [
        // La mayor goleada, el mayor batacazo y el mejor partido, en el
        // torneo cancelado.
        event(1, "a", 12, "b", 0, { ...cancelled, expectedP1: 0.05 }),
        event(2, "c", 3, "d", 1, { expectedP1: 0.4 }),
    ]
    const awards = buildAwards({
        players: [],
        yearEvents,
        matchAwardEvents: yearEvents.filter(
            (item) => item.tournamentId !== "t-x"
        ),
        eligibleIds: [],
        config: RATING_CONFIG,
        names: NAMES,
        roundOf: noRound,
        matchRef,
    })
    for (const key of ["matchOfTheYear", "upsetOfTheYear", "biggestWin"]) {
        assert.equal(awards[key].players[0].name, "Caro", key)
    }
})
test("the top surprises follow the Batacazo criterion and the first one is the award", () => {
    const yearEvents = [
        event(1, "a", 2, "b", 1, { expectedP1: 0.3 }),
        event(2, "c", 0, "d", 1, { expectedP1: 0.9 }),
        // Empate (y los penales, que también son 0,5): no cuentan.
        event(3, "a", 1, "c", 1, { expectedP1: 0.05 }),
        // Ganó el favorito: no es sorpresa.
        event(4, "b", 3, "d", 0, { expectedP1: 0.7 }),
        event(5, "b", 0, "a", 2, { expectedP1: 0.8 }),
    ]
    const top = topSurprisesOfTheYear({ yearEvents, matchRef, names: NAMES })
    assert.deepEqual(
        top.map((entry) => [entry.rank, entry.winnerExpectedScore]),
        [
            [1, 0.1],
            [2, 0.2],
            [3, 0.3],
        ]
    )
    // Ganador primero, contado desde él.
    assert.deepEqual(
        top[0].players.map((player) => player.name),
        ["Dani", "Caro"]
    )
    assert.deepEqual(top[0].detail.match.score, { for: 1, against: 0 })
    const upset = findBiggestUpset(yearEvents, NAMES)
    assert.equal(top[0].detail.match.matchId, upset.matchId)
    assert.equal(
        topSurprisesOfTheYear({ yearEvents, matchRef, names: NAMES, limit: 1 })
            .length,
        1
    )
})
