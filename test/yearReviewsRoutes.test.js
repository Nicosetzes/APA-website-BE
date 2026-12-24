process.env.LOG_LEVEL = "silent"

const assert = require("node:assert/strict")
const { once } = require("node:events")
const test = require("node:test")

const { createApp } = require("../app")
const { CONTEXT_VERSION } = require("../config/yearReview")
const matchesModel = require("../dao/models/matches")
const tournamentsModel = require("../dao/models/tournaments")
const usersModel = require("../dao/models/users")
const yearReviewsModel = require("../dao/models/yearReviews")
const { RECAP_SECRET_HEADER } = require("../middleware/requireRecapSecret")
const retrieveRatingMatches = require("../service/retrieveRatingMatches")
const { computeContextHash } = require("../service/yearReview")

const SECRET = "test-recap-secret"
const TOURNAMENT_ID = "aaaaaaaaaaaaaaaaaaaaaaaa"

const NICO = { id: "u-nico", name: "Nico" }
const MAX = { id: "u-max", name: "Max" }

// 50 partidos Nico-Max en marzo de 2026: los dos son elegibles.
const MATCHES = Array.from({ length: 50 }, (_, index) => ({
    _id: `bbbbbbbbbbbbbbbbbbbb${String(index).padStart(4, "0")}`,
    playerP1: NICO,
    teamP1: { id: 9, name: "Liverpool" },
    scoreP1: index % 3,
    playerP2: MAX,
    teamP2: { id: 6, name: "Chelsea" },
    scoreP2: 1,
    playedAt: new Date(Date.UTC(2026, 2, 1, 22) + index * 60 * 60 * 1000),
    playedAtPrecision: "exact",
    tournament: { id: TOURNAMENT_ID, name: "Liga 2026" },
    type: "regular",
    played: true,
    valid: true,
}))

const TOURNAMENTS = [
    {
        _id: TOURNAMENT_ID,
        name: "Liga 2026",
        format: "league",
        ongoing: true,
        players: [NICO, MAX],
    },
]

const withApp = async (t, callback) => {
    const previousSecret = process.env.RECAP_SECRET
    process.env.RECAP_SECRET = SECRET
    t.after(() => {
        if (previousSecret === undefined) delete process.env.RECAP_SECRET
        else process.env.RECAP_SECRET = previousSecret
    })
    retrieveRatingMatches.invalidate()

    const state = {
        reads: [],
        upserts: [],
        failures: [],
        updatedExisting: false,
        stored: [],
        selects: [],
    }
    t.mock.method(yearReviewsModel, "findOneAndUpdate", async (...args) => {
        state.upserts.push(args)
        const failure = state.failures.shift()
        if (failure) throw failure

        return {
            value: {
                ...args[1].$set,
                revision: state.updatedExisting ? 2 : 1,
            },
            lastErrorObject: { updatedExisting: state.updatedExisting },
        }
    })
    t.mock.method(yearReviewsModel, "findOne", (filter) => {
        const query = {
            select(fields) {
                state.selects.push(["findOne", filter, fields])
                return query
            },
            lean: async () =>
                state.stored.find((review) => review.year === filter.year) ??
                null,
        }
        return query
    })
    t.mock.method(yearReviewsModel, "find", (filter) => {
        const query = {
            select(fields) {
                state.selects.push(["find", filter, fields])
                return query
            },
            sort(order) {
                state.selects.push(["sort", order])
                return query
            },
            lean: async () => state.stored,
        }
        return query
    })
    t.mock.method(matchesModel, "find", (filter, projection) => {
        state.reads.push(["matches", filter])
        return { lean: async () => MATCHES }
    })
    t.mock.method(tournamentsModel, "find", (filter, projection) => {
        state.reads.push(["tournaments", projection])
        return { lean: async () => TOURNAMENTS }
    })
    t.mock.method(usersModel, "find", async () => {
        state.reads.push(["users"])
        return [
            { id: NICO.id, nickname: "Nico" },
            { id: MAX.id, nickname: "Max" },
        ]
    })

    const app = createApp({
        ensureDatabase: async () => {},
        getDatabaseStatus: () => ({ state: "connected", name: "apa_test" }),
    })
    const server = app.listen(0)
    await once(server, "listening")

    try {
        const baseUrl = `http://127.0.0.1:${server.address().port}`
        await callback({ baseUrl, state })
    } finally {
        server.close()
        await once(server, "close")
    }
}

const getContext = (baseUrl, query, headers = {}) =>
    globalThis.fetch(`${baseUrl}/api/year-reviews/context${query}`, {
        headers,
    })

const authorized = { [RECAP_SECRET_HEADER]: SECRET }

test("the year review context rejects a missing or wrong secret without reading", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        for (const headers of [{}, { [RECAP_SECRET_HEADER]: "nope" }]) {
            const response = await getContext(baseUrl, "?year=2026", headers)
            assert.equal(response.status, 401)
            assert.equal(
                (await response.json()).error.code,
                "INVALID_RECAP_SECRET"
            )
        }
        assert.equal(state.reads.length, 0)
    })
})

test("the year review context is closed when the secret is not configured", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        delete process.env.RECAP_SECRET
        const response = await getContext(baseUrl, "?year=2026", authorized)
        assert.equal(response.status, 503)
        assert.equal(
            (await response.json()).error.code,
            "RECAP_SECRET_NOT_CONFIGURED"
        )
        assert.equal(state.reads.length, 0)
    })
})

test("the year review context validates the year", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        for (const query of [
            "",
            "?year=abc",
            "?year=2015",
            "?year=2101",
            "?year=2026.5",
            "?year=2026&detail=full",
        ]) {
            const response = await getContext(baseUrl, query, authorized)
            assert.equal(response.status, 400, query)
            assert.equal((await response.json()).error.code, "VALIDATION_ERROR")
        }
        assert.equal(state.reads.length, 0)
    })
})

test("the year review context answers 409 for a year that has not started", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        const response = await getContext(baseUrl, "?year=2100", authorized)
        assert.equal(response.status, 409)
        assert.equal((await response.json()).error.code, "YEAR_NOT_STARTED")
        assert.equal(state.reads.length, 0)
    })
})

test("the year review context returns the contract shape", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        const response = await getContext(baseUrl, "?year=2026", authorized)
        assert.equal(response.status, 200)
        const body = await response.json()

        assert.equal(body.success, true)
        assert.equal(body.contextVersion, CONTEXT_VERSION)
        assert.equal(body.meta.ratingVersion, "2.0")
        assert.equal(typeof body.meta.drawModelVersion, "string")
        assert.match(body.meta.contextHash, /^[a-f0-9]{64}$/)
        assert.equal(body.meta.contextHash, computeContextHash(body.data))
        assert.deepEqual(Object.keys(body.data), [
            "year",
            "isPreview",
            "period",
            "config",
            "eligibility",
            "community",
            "players",
            "awards",
            "topMatches",
            "topSurprises",
            "dataQuality",
        ])
        assert.equal(body.data.year, 2026)
        assert.deepEqual(
            body.data.players.map(({ player }) => player.name),
            ["Max", "Nico"]
        )
        assert.equal(body.data.community.matches, 50)
        assert.equal(body.data.community.tournaments, 1)

        // 2025 no tiene partidos: mismo contrato, sin jugadores.
        const empty = await (
            await getContext(baseUrl, "?year=2025", authorized)
        ).json()
        assert.equal(empty.data.isPreview, false)
        assert.equal(empty.data.period.asOf, null)
        assert.deepEqual(empty.data.players, [])
        assert.ok(state.reads.length > 0)
    })
})

// ---------------------------------------------------------------------------
// POST /api/year-reviews y lecturas públicas
// ---------------------------------------------------------------------------

const fetchContext = async (baseUrl, year = 2026) =>
    (await getContext(baseUrl, `?year=${year}`, authorized)).json()

const winnersOf = (award) => (award.winner ? [award.winner] : award.players)

// Body coherente armado desde el contexto, como lo haría n8n.
const buildBody = ({ contextVersion, meta, data }) => ({
    year: data.year,
    awards: {
        headline: `Premios APA ${data.year}`,
        intro: "Un año largo.",
        captions: Object.fromEntries(
            Object.entries(data.awards)
                .filter(([, award]) => award)
                .map(([key, award]) => [
                    key,
                    `Premio para ${winnersOf(award)
                        .map(({ name }) => name)
                        .join(" y ")}.`,
                ])
        ),
        ...(data.topMatches.length
            ? { topMatchesIntro: "Los partidos que más se sufrieron." }
            : {}),
        ...(data.topSurprises.length
            ? { topSurprisesIntro: "Los resultados que nadie vio venir." }
            : {}),
    },
    players: data.players.map(({ player, archetype, headToHead }) => ({
        playerId: player.id,
        headline: `El año de ${player.name}`,
        intro: "Un año largo.",
        captions: {
            numbers: "Muchos partidos.",
            rating: "Subió y bajó.",
            tournaments: "Jugó la liga.",
            headToHead:
                [
                    headToHead.hijo &&
                        `${headToHead.hijo.rival.name} es tu hijo.`,
                    headToHead.papa &&
                        `${headToHead.papa.rival.name} es tu papá.`,
                ]
                    .filter(Boolean)
                    .join(" ") || "Cara a cara parejo.",
            moments: "Grandes noches.",
            form: "Rachas largas.",
            teams: "Siempre el mismo equipo.",
            curiosities: "Jugó todo en marzo.",
            archetype: `Sos ${archetype.label}.`,
        },
        closing: "Hasta el año que viene.",
    })),
    generation: {
        model: "claude-test",
        promptVersion: "year-review-prompt-1",
        contextVersion,
        ratingVersion: meta.ratingVersion,
        drawModelVersion: meta.drawModelVersion,
        contextHash: meta.contextHash,
    },
    createdAt: "2027-01-01T07:00:00.000-03:00",
})

const postReview = (baseUrl, body, headers = authorized) =>
    globalThis.fetch(`${baseUrl}/api/year-reviews`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
    })

const STUB_BODY = {
    year: 2026,
    awards: { headline: "Premios", intro: "Intro", captions: {} },
    players: [
        {
            playerId: NICO.id,
            headline: "Nico",
            intro: "Intro",
            captions: {
                numbers: "a",
                rating: "a",
                tournaments: "a",
                headToHead: "a",
                moments: "a",
                form: "a",
                teams: "a",
                curiosities: "a",
                archetype: "a",
            },
            closing: "Chau",
        },
    ],
    generation: {
        model: "m",
        promptVersion: "p",
        contextVersion: CONTEXT_VERSION,
        ratingVersion: "2.0",
        drawModelVersion: "d",
        contextHash: "h",
    },
    createdAt: "2027-01-01T07:00:00.000-03:00",
}

test("POST /api/year-reviews rejects a missing or wrong secret without reading", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        for (const headers of [{}, { [RECAP_SECRET_HEADER]: "nope" }]) {
            const response = await postReview(baseUrl, STUB_BODY, headers)
            assert.equal(response.status, 401)
            assert.equal(
                (await response.json()).error.code,
                "INVALID_RECAP_SECRET"
            )
        }

        delete process.env.RECAP_SECRET
        const closed = await postReview(baseUrl, STUB_BODY)
        assert.equal(closed.status, 503)

        assert.equal(state.reads.length, 0)
        assert.equal(state.upserts.length, 0)
    })
})

test("POST /api/year-reviews validates the body", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        const player = STUB_BODY.players[0]
        const invalid = [
            { ...STUB_BODY, year: 2015 },
            { ...STUB_BODY, generation: undefined },
            // n8n no puede mandar números ni campos de más.
            { ...STUB_BODY, data: { players: [] } },
            {
                ...STUB_BODY,
                awards: { ...STUB_BODY.awards, captions: { otro: "x" } },
            },
            { ...STUB_BODY, players: [] },
            { ...STUB_BODY, players: [player, player] },
            {
                ...STUB_BODY,
                players: [{ ...player, headline: "x".repeat(141) }],
            },
            {
                ...STUB_BODY,
                players: [
                    {
                        ...player,
                        captions: { ...player.captions, archetype: undefined },
                    },
                ],
            },
            {
                ...STUB_BODY,
                players: [{ ...player, totals: { matches: 99 } }],
            },
        ]

        for (const body of invalid) {
            const response = await postReview(baseUrl, body)
            assert.equal(response.status, 400, JSON.stringify(body))
            assert.equal((await response.json()).error.code, "VALIDATION_ERROR")
        }
        assert.equal(state.reads.length, 0)
        assert.equal(state.upserts.length, 0)
    })
})

test("POST /api/year-reviews answers 409 for a year that has not started", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        const response = await postReview(baseUrl, { ...STUB_BODY, year: 2100 })
        assert.equal(response.status, 409)
        assert.equal((await response.json()).error.code, "YEAR_NOT_STARTED")
        assert.equal(state.reads.length, 0)
        assert.equal(state.upserts.length, 0)
    })
})

test("POST /api/year-reviews answers 422 when nobody reached the minimum", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        const response = await postReview(baseUrl, { ...STUB_BODY, year: 2025 })
        assert.equal(response.status, 422)
        assert.equal(
            (await response.json()).error.code,
            "YEAR_REVIEW_WITHOUT_PLAYERS"
        )
        assert.equal(state.upserts.length, 0)
    })
})

test("POST /api/year-reviews stores the data recomputed by the BE (201)", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        const context = await fetchContext(baseUrl)
        const body = buildBody(context)
        const response = await postReview(baseUrl, body)

        assert.equal(response.status, 201)
        const saved = await response.json()
        assert.equal(saved.success, true)
        assert.equal(saved.replaced, false)
        assert.equal(saved.data.revision, 1)

        assert.equal(state.upserts.length, 1)
        const [filter, update, options] = state.upserts[0]
        assert.deepEqual(filter, { year: 2026 })
        assert.deepEqual(update.$inc, { revision: 1 })
        assert.equal(update.$set.revision, undefined)
        assert.deepEqual(options, {
            upsert: true,
            new: true,
            rawResult: true,
            runValidators: true,
            setDefaultsOnInsert: true,
        })

        const { $set } = update
        assert.deepEqual(Object.keys($set), [
            "year",
            "isPreview",
            "period",
            "contextVersion",
            "data",
            "narrative",
            "generation",
            "createdAt",
        ])
        assert.equal($set.year, 2026)
        assert.equal($set.isPreview, context.data.isPreview)
        assert.equal($set.contextVersion, CONTEXT_VERSION)
        // `data` es el contexto que recalculó el BE, no algo que mandó n8n.
        assert.equal(computeContextHash($set.data), context.meta.contextHash)
        assert.deepEqual($set.data.players, context.data.players)
        assert.deepEqual($set.period, $set.data.period)
        assert.deepEqual($set.narrative, {
            awards: body.awards,
            players: body.players,
        })
        assert.deepEqual($set.generation, body.generation)
        assert.equal(
            new Date($set.createdAt).toISOString(),
            "2027-01-01T10:00:00.000Z"
        )
    })
})

test("POST /api/year-reviews replaces an existing review (200)", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        state.updatedExisting = true
        const response = await postReview(
            baseUrl,
            buildBody(await fetchContext(baseUrl))
        )

        assert.equal(response.status, 200)
        const saved = await response.json()
        assert.equal(saved.replaced, true)
        assert.equal(saved.data.revision, 2)
    })
})

test("POST /api/year-reviews answers 409 when the context changed", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        const body = buildBody(await fetchContext(baseUrl))

        for (const generation of [
            { ...body.generation, contextHash: "0".repeat(64) },
            { ...body.generation, contextVersion: "year-review-0" },
        ]) {
            const response = await postReview(baseUrl, { ...body, generation })
            assert.equal(response.status, 409)
            assert.equal(
                (await response.json()).error.code,
                "YEAR_REVIEW_CONTEXT_CHANGED"
            )
        }
        assert.equal(state.upserts.length, 0)
    })
})

test("POST /api/year-reviews answers 422 when the texts do not match the context", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        const context = await fetchContext(baseUrl)
        const firstAward = Object.keys(buildBody(context).awards.captions)[0]
        const cases = [
            [(body) => body.players.pop(), "missing_player"],
            [
                (body) => delete body.awards.captions[firstAward],
                "missing_caption",
            ],
            [
                (body) => {
                    body.players[0].captions.archetype = "Sos vos."
                },
                "missing_archetype",
            ],
        ]

        for (const [mutate, code] of cases) {
            const body = buildBody(context)
            mutate(body)
            const response = await postReview(baseUrl, body)
            assert.equal(response.status, 422, code)
            const { error } = await response.json()
            assert.equal(error.code, "YEAR_REVIEW_CONTENT_INVALID")
            assert.ok(
                error.details.some(
                    (detail) => detail.code === code && detail.source === "body"
                ),
                code
            )
        }
        assert.equal(state.upserts.length, 0)
    })
})

test("POST /api/year-reviews retries once on a duplicate key race", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        const body = buildBody(await fetchContext(baseUrl))
        const duplicate = () =>
            Object.assign(new Error("E11000"), { code: 11000 })

        state.failures = [duplicate()]
        const retried = await postReview(baseUrl, body)
        assert.equal(retried.status, 201)
        assert.equal(state.upserts.length, 2)

        state.upserts.length = 0
        state.failures = [duplicate(), duplicate()]
        const failed = await postReview(baseUrl, body)
        assert.equal(failed.status, 500)
        assert.equal(state.upserts.length, 2)

        state.upserts.length = 0
        state.failures = [new Error("otra falla")]
        const other = await postReview(baseUrl, body)
        assert.equal(other.status, 500)
        assert.equal(state.upserts.length, 1)
    })
})

// Guarda un resumen con el POST y lo deja como lo devolvería Mongo.
const storeReview = async (baseUrl, state) => {
    const body = buildBody(await fetchContext(baseUrl))
    const response = await postReview(baseUrl, body)
    assert.equal(response.status, 201)
    const { $set } = state.upserts.at(-1)[1]
    state.stored.push({ ...$set, revision: 1 })
    return body
}

const hasKeyDeep = (value, key) =>
    value !== null &&
    typeof value === "object" &&
    (Object.hasOwn(value, key) ||
        Object.values(value).some((child) => hasKeyDeep(child, key)))

const getPublic = (baseUrl, path) =>
    globalThis.fetch(`${baseUrl}/api/year-reviews${path}`)

test("GET /api/year-reviews lists the saved reviews without a secret", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        await storeReview(baseUrl, state)
        delete process.env.RECAP_SECRET

        const response = await getPublic(baseUrl, "")
        assert.equal(response.status, 200)
        const body = await response.json()

        assert.equal(body.success, true)
        assert.equal(body.data.length, 1)
        assert.deepEqual(Object.keys(body.data[0]), [
            "year",
            "isPreview",
            "createdAt",
            "revision",
            "players",
        ])
        assert.equal(body.data[0].year, 2026)
        assert.equal(body.data[0].revision, 1)
        assert.deepEqual(
            body.data[0].players.map(({ name }) => name),
            ["Max", "Nico"]
        )
        assert.deepEqual(state.selects, [
            [
                "find",
                {},
                "-_id year isPreview createdAt revision data.players.player",
            ],
            ["sort", { year: -1 }],
        ])
        assert.equal(hasKeyDeep(body, "_id"), false)

        const invalid = await getPublic(baseUrl, "?year=2026")
        assert.equal(invalid.status, 400)
    })
})

test("GET /api/year-reviews/:year returns the awards page without a secret", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        const saved = await storeReview(baseUrl, state)
        delete process.env.RECAP_SECRET

        const response = await getPublic(baseUrl, "/2026")
        assert.equal(response.status, 200)
        const { success, data } = await response.json()
        const stored = state.stored[0]

        assert.equal(success, true)
        assert.deepEqual(Object.keys(data), [
            "year",
            "isPreview",
            "period",
            "config",
            "community",
            "awards",
            "awardsNarrative",
            "topMatches",
            "topSurprises",
            "players",
            "createdAt",
            "revision",
        ])
        assert.equal(data.year, 2026)
        assert.deepEqual(data.config, stored.data.config)
        assert.deepEqual(data.community, stored.data.community)
        assert.deepEqual(data.awardsNarrative, {
            headline: saved.awards.headline,
            intro: saved.awards.intro,
            topMatchesIntro: saved.awards.topMatchesIntro ?? null,
            topSurprisesIntro: saved.awards.topSurprisesIntro ?? null,
        })
        // Las listas de la comunidad salen del contexto guardado.
        assert.deepEqual(data.topMatches, stored.data.topMatches)
        assert.deepEqual(data.topSurprises, stored.data.topSurprises)
        for (const [key, award] of Object.entries(data.awards)) {
            if (stored.data.awards[key] === null) {
                assert.equal(award, null, key)
            } else {
                assert.deepEqual(award, {
                    ...stored.data.awards[key],
                    caption: saved.awards.captions[key],
                })
            }
        }
        const nico = data.players.find(({ player }) => player.id === NICO.id)
        const nicoYear = stored.data.players.find(
            ({ player }) => player.id === NICO.id
        )
        assert.deepEqual(nico, {
            player: NICO,
            archetype: {
                key: nicoYear.archetype.key,
                label: nicoYear.archetype.label,
            },
            headline: "El año de Nico",
            matches: 50,
            pointsPercentage: nicoYear.totals.pointsPercentage,
            awardsWon: nicoYear.awardsWon,
        })
        assert.deepEqual(state.selects.at(-1), [
            "findOne",
            { year: 2026 },
            "-_id -__v",
        ])
        assert.equal(hasKeyDeep(data, "_id"), false)
        assert.equal(hasKeyDeep(data, "__v"), false)
    })
})

test("GET /api/year-reviews/:year/players/:playerId returns one player's review without a secret", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        const saved = await storeReview(baseUrl, state)
        delete process.env.RECAP_SECRET

        const response = await getPublic(baseUrl, `/2026/players/${MAX.id}`)
        assert.equal(response.status, 200)
        const { success, data } = await response.json()
        const stored = state.stored[0]
        const maxYear = stored.data.players.find(
            ({ player }) => player.id === MAX.id
        )
        const maxNarrative = saved.players.find(
            ({ playerId }) => playerId === MAX.id
        )

        assert.equal(success, true)
        assert.deepEqual(Object.keys(data), [
            "year",
            "isPreview",
            "period",
            "config",
            "player",
            "narrative",
            "awards",
            "players",
            "createdAt",
            "revision",
        ])
        assert.deepEqual(data.player, maxYear)
        assert.deepEqual(data.narrative, {
            headline: maxNarrative.headline,
            intro: maxNarrative.intro,
            captions: maxNarrative.captions,
            closing: maxNarrative.closing,
        })
        assert.deepEqual(
            data.awards,
            maxYear.awardsWon.map((key) => ({
                ...stored.data.awards[key],
                caption: saved.awards.captions[key],
            }))
        )
        assert.deepEqual(data.players, [MAX, NICO])
        assert.equal(data.revision, 1)
        assert.equal(hasKeyDeep(data, "_id"), false)
        assert.equal(hasKeyDeep(data, "__v"), false)
    })
})

test("the public year review reads answer 404 and validate their params", async (t) => {
    await withApp(t, async ({ baseUrl, state }) => {
        await storeReview(baseUrl, state)
        delete process.env.RECAP_SECRET

        for (const [path, code] of [
            ["/2024", "YEAR_REVIEW_NOT_FOUND"],
            ["/2024/players/u-nico", "YEAR_REVIEW_NOT_FOUND"],
            ["/2026/players/u-otro", "YEAR_REVIEW_PLAYER_NOT_FOUND"],
        ]) {
            const response = await getPublic(baseUrl, path)
            assert.equal(response.status, 404, path)
            assert.equal((await response.json()).error.code, code)
        }

        for (const path of ["/abc", "/2015", "/2026?detail=full"]) {
            const response = await getPublic(baseUrl, path)
            assert.equal(response.status, 400, path)
        }
    })
})
