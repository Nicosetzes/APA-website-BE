const assert = require("node:assert/strict")
const test = require("node:test")

const { checkYearReviewCoherence } = require("../config/yearReview")

const NICO = { id: "u-nico", name: "Nico" }
const MATIAS = { id: "u-matias", name: "Matías" }
const LEO = { id: "u-leo", name: "Leo" }

// Contexto mínimo: solo lo que mira el chequeo.
const buildContext = () => ({
    players: [
        {
            player: MATIAS,
            archetype: { key: "wall", label: "La Muralla" },
            headToHead: { hijo: null, papa: { rival: NICO } },
        },
        {
            player: NICO,
            archetype: { key: "rocket", label: "El Cohete" },
            headToHead: { hijo: { rival: MATIAS }, papa: { rival: LEO } },
        },
        {
            player: LEO,
            archetype: { key: "competitor", label: "El Competidor" },
            headToHead: { hijo: { rival: NICO }, papa: null },
        },
    ],
    awards: {
        playerOfTheYear: { key: "playerOfTheYear", winner: NICO },
        biggestRatingGain: null,
        upsetOfTheYear: { key: "upsetOfTheYear", players: [LEO, NICO] },
        matchOfTheYear: { key: "matchOfTheYear", players: [NICO, MATIAS] },
        rivalryOfTheYear: null,
        mostDraws: { key: "mostDraws", winner: MATIAS },
        mostActive: { key: "mostActive", winner: LEO },
    },
})

const captions = (overrides = {}) => ({
    numbers: "Muchos partidos.",
    rating: "Subió.",
    tournaments: "Jugó todo.",
    headToHead: "Cara a cara parejo.",
    moments: "Grandes noches.",
    form: "Rachas largas.",
    teams: "Siempre el mismo equipo.",
    curiosities: "Jugó mucho en marzo.",
    archetype: "Arquetipo.",
    ...overrides,
})

const buildBody = () => ({
    year: 2026,
    awards: {
        headline: "Premios APA 2026",
        intro: "Un año largo.",
        captions: {
            playerOfTheYear: "Nico fue el jugador del año.",
            upsetOfTheYear: "Leo dio el golpe.",
            matchOfTheYear: "Nico y Matías jugaron el mejor partido.",
            mostDraws: "Matías empató todo.",
            mostActive: "Leo jugó más que nadie.",
        },
    },
    players: [
        {
            playerId: MATIAS.id,
            headline: "El año de Matías",
            intro: "Un año sólido.",
            captions: captions({
                archetype: "Sos La Muralla.",
                headToHead: "Nico es tu papá.",
            }),
            closing: "Hasta el año que viene.",
        },
        {
            playerId: NICO.id,
            headline: "Un gran año",
            intro: "Nico la rompió.",
            captions: captions({
                archetype: "Sos El Cohete.",
                headToHead: "Matías es tu hijo y Leo es tu papá.",
            }),
            closing: "Hasta el año que viene.",
        },
        {
            playerId: LEO.id,
            headline: "Leo, siempre presente",
            intro: "Un año de muchos partidos.",
            captions: captions({
                archetype: "Sos El Competidor.",
                headToHead: "Nico es tu hijo.",
            }),
            closing: "Hasta el año que viene.",
        },
    ],
})

const check = (mutate) => {
    const body = buildBody()
    mutate?.(body)
    return checkYearReviewCoherence({ context: buildContext(), body })
}

const codes = (result) => result.issues.map(({ path, code }) => [path, code])

test("a coherent year review passes", () => {
    assert.deepEqual(check(), { ok: true, issues: [] })
})

test("the player set must equal the eligible set", () => {
    assert.deepEqual(codes(check((body) => body.players.pop())), [
        ["players", "missing_player"],
    ])

    const extra = check((body) =>
        body.players.push({ ...body.players[0], playerId: "u-otro" })
    )
    assert.deepEqual(codes(extra), [
        ["players.3.playerId", "unexpected_player"],
    ])

    const duplicate = check((body) => body.players.push(body.players[0]))
    assert.deepEqual(codes(duplicate), [
        ["players.3.playerId", "duplicate_player"],
    ])
})

test("the award caption keys must equal the awards with a winner", () => {
    const missing = check((body) => delete body.awards.captions.mostActive)
    assert.deepEqual(codes(missing), [["awards.captions", "missing_caption"]])

    const unexpected = check((body) => {
        body.awards.captions.rivalryOfTheYear = "Nico y Leo."
    })
    assert.deepEqual(codes(unexpected), [
        ["awards.captions.rivalryOfTheYear", "unexpected_caption"],
    ])
})

test("each award caption names its winners", () => {
    const result = check((body) => {
        body.awards.captions.playerOfTheYear = "El mejor del año."
        body.awards.captions.matchOfTheYear = "Nico jugó el mejor partido."
    })
    assert.deepEqual(codes(result), [
        ["awards.captions.playerOfTheYear", "missing_name"],
        ["awards.captions.matchOfTheYear", "missing_name"],
    ])
    assert.match(result.issues[1].message, /Matías/)

    // En el Batacazo alcanza con el que ganó el partido; tildes y mayúsculas no
    // importan.
    assert.equal(
        check((body) => {
            body.awards.captions.upsetOfTheYear = "LEO dio el golpe."
            body.awards.captions.mostDraws = "matias empató."
        }).ok,
        true
    )
    assert.deepEqual(
        codes(
            check((body) => {
                body.awards.captions.upsetOfTheYear = "Nico perdió."
            })
        ),
        [["awards.captions.upsetOfTheYear", "missing_name"]]
    )
})

test("the player's name appears in the headline or the intro", () => {
    const result = check((body) => {
        body.players[0].headline = "Un año sólido"
        body.players[0].intro = "Muy bien."
    })
    assert.deepEqual(codes(result), [["players.0.headline", "missing_name"]])

    // Sin tilde también vale.
    assert.equal(
        check((body) => {
            body.players[0].headline = "El año de Matias"
        }).ok,
        true
    )
})

test("the archetype caption carries the archetype label", () => {
    const result = check((body) => {
        body.players[1].captions.archetype = "Sos un cohete."
    })
    assert.deepEqual(codes(result), [
        ["players.1.captions.archetype", "missing_archetype"],
    ])
    assert.equal(
        check((body) => {
            body.players[0].captions.archetype = "sos la MURALLA"
        }).ok,
        true
    )
})

test("hijo and papá must match the context", () => {
    // Hay hijo y papá: el texto tiene que decir las dos palabras y los rivales.
    const missing = check((body) => {
        body.players[1].captions.headToHead = "Matías es tu hijo."
    })
    assert.deepEqual(codes(missing), [
        ["players.1.captions.headToHead", "missing_papa"],
    ])

    const wrongRival = check((body) => {
        body.players[2].captions.headToHead = "Matías es tu hijo."
    })
    assert.deepEqual(codes(wrongRival), [
        ["players.2.captions.headToHead", "missing_hijo"],
    ])

    // "papa" sin tilde cuenta como "papá".
    assert.equal(
        check((body) => {
            body.players[0].captions.headToHead = "NICO es tu papa."
        }).ok,
        true
    )

    // Sin hijo (o sin papá) en el contexto, el texto no puede inventarlo.
    const invented = check((body) => {
        body.players[0].captions.headToHead =
            "Nico es tu papá y Leo es tu hijo."
        body.players[2].captions.headToHead = "Nico es tu hijo y tu papa."
    })
    assert.deepEqual(codes(invented), [
        ["players.0.captions.headToHead", "unexpected_hijo"],
        ["players.2.captions.headToHead", "unexpected_papa"],
    ])
})
test("the list intros are required with a non-empty list and rejected with an empty one", () => {
    const withLists = (lists) => ({ ...buildContext(), ...lists })
    const run = (lists, awardsPatch) => {
        const body = buildBody()
        Object.assign(body.awards, awardsPatch)
        return checkYearReviewCoherence({ context: withLists(lists), body })
    }
    const full = { topMatches: [{ rank: 1 }], topSurprises: [{ rank: 1 }] }
    assert.deepEqual(codes(run(full, {})), [
        ["awards.topMatchesIntro", "missing_list_intro"],
        ["awards.topSurprisesIntro", "missing_list_intro"],
    ])
    assert.equal(
        run(full, {
            topMatchesIntro: "Partidazos.",
            topSurprisesIntro: "Golpes.",
        }).ok,
        true
    )
    assert.deepEqual(
        codes(
            run({ topMatches: [], topSurprises: [] }, { topMatchesIntro: "x" })
        ),
        [["awards.topMatchesIntro", "unexpected_list_intro"]]
    )
})
test("the personaje only appears in its own caption: it is the surprise of the last slide", () => {
    const spoiled = check((body) => {
        body.players[0].headline = "Matías, La Muralla del año"
        body.players[0].captions.numbers = "Fuiste La Muralla de los partidos."
    })
    assert.deepEqual(codes(spoiled), [
        ["players.0.headline", "archetype_spoiler"],
        ["players.0.captions.numbers", "archetype_spoiler"],
    ])
})
