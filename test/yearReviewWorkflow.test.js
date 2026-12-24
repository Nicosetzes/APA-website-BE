process.env.LOG_LEVEL = "silent"

const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")

const {
    AWARD_KEYS,
    PLAYER_CAPTION_KEYS,
    TEXT_LIMITS,
} = require("../config/yearReview")
const {
    createGetYearReviewContext,
} = require("../controller/getYearReviewContext")
const { createPostYearReview } = require("../controller/postYearReview")
const { buildRatingsTimeline } = require("../service/playerRatings/timeline")
const retrieveYearReviewContext = require("../service/retrieveYearReviewContext")
const requestSchemas = require("../validation/requestSchemas")

const {
    API,
    DISCORD_MAX_LENGTH,
    HIJO_PAPA_RULE,
    MODEL_ID,
    OUTPUT_PATH,
    PROMPT_VERSION,
    SITE_URL,
    buildWorkflow,
} = require("../scripts/buildYearReviewWorkflow")

const exported = JSON.parse(fs.readFileSync(OUTPUT_PATH, "utf8"))
const nodeNamed = (name) => exported.nodes.find((node) => node.name === name)
const jsCodeOf = (name) => nodeNamed(name).parameters.jsCode
const systemMessageOf = (name) =>
    nodeNamed(name).parameters.messages.messageValues[0].message

test("the exported workflow is in sync with the build script", () => {
    assert.deepEqual(
        exported,
        buildWorkflow(),
        "Corré `npm run build:year-review-workflow` y commiteá el resultado"
    )
    assert.equal(exported.name, "APA Year Review")
    assert.equal(exported.active, false)
    assert.deepEqual(exported.settings, {
        executionOrder: "v1",
        timezone: "America/Argentina/Buenos_Aires",
    })
})

test("every connection points to nodes that exist and ids and names are unique", () => {
    const names = new Set(exported.nodes.map((node) => node.name))

    for (const [source, byType] of Object.entries(exported.connections)) {
        assert.ok(names.has(source), `origen inexistente: ${source}`)
        for (const outputs of Object.values(byType)) {
            for (const output of outputs) {
                for (const { node } of output) {
                    assert.ok(names.has(node), `destino inexistente: ${node}`)
                }
            }
        }
    }

    const ids = exported.nodes.map(({ id }) => id)
    assert.equal(new Set(ids).size, ids.length)
    assert.equal(names.size, exported.nodes.length)
})

test("both triggers reach Resolve Year and the schedule runs on Jan 1 at 10:00", () => {
    const schedule = nodeNamed("Yearly Check")
    assert.equal(schedule.type, "n8n-nodes-base.scheduleTrigger")
    assert.deepEqual(schedule.parameters.rule.interval, [
        { field: "cronExpression", expression: "0 10 1 1 *" },
    ])
    assert.equal(nodeNamed("Manual Run").type, "n8n-nodes-base.manualTrigger")

    const assignments = Object.fromEntries(
        nodeNamed("Manual Parameters").parameters.assignments.assignments.map(
            ({ name, type, value }) => [name, { type, value }]
        )
    )
    assert.deepEqual(assignments, {
        year: { type: "number", value: 2026 },
        postToDiscord: { type: "boolean", value: false },
    })

    const targets = (name) =>
        exported.connections[name].main[0].map(({ node }) => node)
    assert.deepEqual(targets("Manual Run"), ["Manual Parameters"])
    assert.deepEqual(targets("Manual Parameters"), ["Resolve Year"])
    assert.deepEqual(targets("Yearly Check"), ["Resolve Year"])
})

test("every backend request uses the recap secret and only /api/year-reviews", () => {
    const requests = exported.nodes.filter(
        (node) => node.type === "n8n-nodes-base.httpRequest"
    )
    assert.deepEqual(
        requests.map(({ name }) => name),
        ["Fetch Year Review Context", "Save Year Review"]
    )

    for (const request of requests) {
        const url = request.parameters.url.replace(/^=/, "")
        assert.ok(url.startsWith(`${API}/year-reviews`), request.name)
        assert.equal(request.parameters.authentication, "genericCredentialType")
        assert.equal(
            request.parameters.genericAuthType,
            "httpTemplatedCustomAuth"
        )
        assert.deepEqual(request.credentials, {
            httpTemplatedCustomAuth: {
                id: "eEEa5jdwBTKCqsnj",
                name: "APA BE Recap Secret",
            },
        })
    }
    assert.equal(
        nodeNamed("Fetch Year Review Context").parameters.options.timeout,
        60000
    )
    assert.equal(nodeNamed("Save Year Review").parameters.method, "POST")
    assert.equal(
        nodeNamed("Save Year Review").parameters.url,
        `${API}/year-reviews`
    )
})

test("the workflow carries no secrets and Discord uses a webhook credential picked in n8n", () => {
    const text = JSON.stringify(exported)

    assert.doesNotMatch(text, /discord(app)?\.com\/api\/webhooks/i)
    assert.doesNotMatch(text, /sk-ant/)
    assert.doesNotMatch(text, /x-recap-secret/i)

    const discord = nodeNamed("Post to Discord")
    assert.equal(discord.type, "n8n-nodes-base.discord")
    assert.equal(discord.typeVersion, 2)
    assert.equal(discord.parameters.authentication, "webhook")
    assert.equal(discord.parameters.content, "={{ $json.content }}")
    assert.equal(discord.credentials, undefined)

    // Discord solo se alcanza por la rama "sí" de Should Announce?.
    assert.deepEqual(
        exported.connections["Should Announce?"].main[0].map(
            ({ node }) => node
        ),
        ["Build Discord Message"]
    )
    const condition =
        nodeNamed("Should Announce?").parameters.conditions.conditions[0]
            .leftValue
    assert.match(condition, /postToDiscord === true/)
    assert.match(condition, /isPreview === false/)
})

test("both writers use Sonnet with the Anthropic credential and a structured output", () => {
    for (const [writer, model, parser] of [
        ["Write Player Review", "Claude Sonnet", "Player Output Parser"],
        ["Write Awards", "Claude Sonnet Awards", "Awards Output Parser"],
    ]) {
        assert.equal(nodeNamed(writer).parameters.hasOutputParser, true)
        assert.equal(nodeNamed(model).parameters.model.value, MODEL_ID)
        assert.deepEqual(nodeNamed(model).credentials, {
            anthropicApi: { id: "DKph8trx1jxMnZO8", name: "Anthropic account" },
        })
        assert.deepEqual(exported.connections[model].ai_languageModel[0], [
            { node: writer, type: "ai_languageModel", index: 0 },
        ])
        assert.deepEqual(exported.connections[parser].ai_outputParser[0], [
            { node: writer, type: "ai_outputParser", index: 0 },
        ])
    }

    const playerSchema = JSON.parse(
        nodeNamed("Player Output Parser").parameters.inputSchema
    )
    assert.deepEqual(playerSchema.properties.captions.required, [
        ...PLAYER_CAPTION_KEYS,
    ])
    // El parser no corta por largo ni por claves de más: eso lo controla el
    // nodo de verificación, que dice qué campo falló.
    assert.equal(playerSchema.properties.headline.maxLength, undefined)
    assert.equal(
        playerSchema.properties.captions.additionalProperties,
        undefined
    )
    const awardsSchema = JSON.parse(
        nodeNamed("Awards Output Parser").parameters.inputSchema
    )
    assert.deepEqual(Object.keys(awardsSchema.properties.captions.properties), [
        ...AWARD_KEYS,
    ])
})

test("the prompts state the hijo/papá rule and have no expressions", () => {
    const player = systemMessageOf("Write Player Review")
    const awards = systemMessageOf("Write Awards")

    assert.ok(player.includes(HIJO_PAPA_RULE))
    assert.match(HIJO_PAPA_RULE, /at least 10 matches/)
    assert.match(player, /archetype\.reason/)
    assert.match(
        player,
        /never call anyone "tu hijo" or "tu papá" if the field is null/
    )

    for (const prompt of [player, awards]) {
        assert.match(prompt, /GOLDEN RULES/)
        assert.match(prompt, /NEVER calculate/)
        assert.match(prompt, /voseo/)
        assert.doesNotMatch(prompt, /\{\{|\}\}/)
    }
})

// ---------------------------------------------------------------------------
// Arnés: ejecuta el código de los nodos Code con la salida real del controlador
// ---------------------------------------------------------------------------

const asItems = (list) => list.map((json) => ({ json }))

// `$now` mínimo: lo que usan Resolve Year y Assemble Year Review.
const nowStub = (iso) => {
    const ms = Date.parse(iso)
    return {
        setZone: () => ({
            minus: ({ hours = 0 }) => ({
                year: new Date(ms - (3 + hours) * 3600 * 1000).getUTCFullYear(),
            }),
        }),
        toISO: () => new Date(ms).toISOString(),
    }
}

// `input`: los json que recibe el nodo. `nodes`: la salida de los nodos que
// consulta con `$("Nombre")` (`item` es el ítem emparejado, el primero).
const runCodeNode = (
    name,
    { input = [], nodes = {}, now = "2027-01-01T13:00:00Z" } = {}
) => {
    const items = asItems(input)
    const $input = { first: () => items[0], all: () => items }
    const $ = (nodeName) => {
        if (!(nodeName in nodes)) throw new Error(`nodo sin stub: ${nodeName}`)
        const list = asItems(nodes[nodeName])
        return { first: () => list[0], all: () => list, item: list[0] }
    }
    const fn = new Function("$input", "$", "$json", "$now", jsCodeOf(name))
    return fn($input, $, items[0]?.json, nowStub(now))
}

const P = (id, name) => ({ id, name })
const ANA = P("a", "Ana")
const BETO = P("b", "Beto")
const CARO = P("c", "Caro")
const USERS = [ANA, BETO, CARO].map(({ id, name }) => ({ id, nickname: name }))

// 2026: Ana le gana 20 de 30 a Beto (su hijo) y Caro le gana 20 de 30 a Ana (su
// papá); Beto y Caro empatan la serie 15 a 15.
const scenario = () => {
    let counter = 0
    const match = (playerP1, scoreP1, playerP2, scoreP2, playedAt) => {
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
            tournament: { id: "t-liga-2026", name: "Liga 2026" },
            type: "regular",
            played: true,
            valid: true,
        }
    }
    const series = (playerP1, playerP2, from, score) =>
        Array.from({ length: 30 }, (_, index) => {
            const [scoreP1, scoreP2] = score(index)
            return match(
                playerP1,
                scoreP1,
                playerP2,
                scoreP2,
                Date.parse(from) + index * 3600 * 1000
            )
        })
    return [
        ...series(ANA, BETO, "2026-02-01T22:00:00Z", (i) =>
            i < 20 ? [2, 1] : [0, 1]
        ),
        ...series(CARO, ANA, "2026-03-01T22:00:00Z", (i) =>
            i < 20 ? [3, 0] : [0, 1]
        ),
        ...series(BETO, CARO, "2026-04-01T22:00:00Z", (i) =>
            i % 2 ? [1, 0] : [0, 1]
        ),
    ]
}

// El servicio real de contexto sobre el escenario, sin DB.
const retrieveScenarioContext = (args) => {
    const matches = scenario()
    return retrieveYearReviewContext(args, {
        retrieveRatingsTimeline: async () =>
            buildRatingsTimeline(matches, { teamStrength: null }),
        retrieveAllUsers: async () => USERS,
        retrieveTournamentsForStatistics: async () => [],
        retrieveAllMatches: async () => matches,
    })
}
// La respuesta de GET /api/year-reviews/context, armada por el controlador real.
const fetchContext = async () => {
    const handler = createGetYearReviewContext({
        retrieveYearReviewContext: retrieveScenarioContext,
        now: () => new Date("2027-01-01T13:00:00Z"),
    })
    let body
    await handler(
        { query: { year: 2026 } },
        { json: (value) => (body = value) }
    )
    return body
}

const winnersOf = (key, award) => {
    if (award.winner) return [award.winner]
    return key === "upsetOfTheYear" ? award.players.slice(0, 1) : award.players
}

// Salida "del modelo" coherente con el contexto de un jugador.
const playerReview = ({ player, archetype, headToHead }) => ({
    headline: `El año de ${player.name}`,
    intro: "Un año largo y parejo.",
    captions: {
        numbers: "Muchos partidos.",
        rating: "Subiste y bajaste.",
        tournaments: "Jugaste la liga.",
        headToHead:
            [
                headToHead.hijo && `${headToHead.hijo.rival.name} es tu hijo.`,
                headToHead.papa && `${headToHead.papa.rival.name} es tu papá.`,
            ]
                .filter(Boolean)
                .join(" ") || "Un cara a cara parejo.",
        moments: "Grandes noches.",
        form: "Rachas largas.",
        teams: "Siempre el mismo equipo.",
        curiosities: "Todo en el verano.",
        archetype: `Sos ${archetype.label}.`,
    },
    closing: "Hasta el año que viene.",
})

const awardsReview = (awards, data = {}) => ({
    headline: "Premios APA 2026",
    intro: "Llegaron los premios.",
    captions: Object.fromEntries(
        AWARD_KEYS.filter((key) => awards[key]).map((key) => [
            key,
            `Premio para ${winnersOf(key, awards[key])
                .map(({ name }) => name)
                .join(" y ")}.`,
        ])
    ),
    // Las intros de las listas nombran a alguien de cada lista.
    topMatchesIntro: data.topMatches?.length
        ? `El partido del año lo ganó ${data.topMatches[0].players[0].name}.`
        : "",
    topSurprisesIntro: data.topSurprises?.length
        ? `La sorpresa más grande fue de ${data.topSurprises[0].players[0].name}.`
        : "",
})

test("Resolve Year reports the finished year on Jan 1 and honors the manual parameters", () => {
    // Disparo del 1/1/2027 a las 10:00 ART (13:00Z): 2026, y publica.
    assert.deepEqual(
        runCodeNode("Resolve Year", {
            input: [{ timestamp: "2027-01-01T10:00:00.000-03:00" }],
            now: "2027-01-01T13:00:00Z",
        }),
        { json: { year: 2026, postToDiscord: true } }
    )
    assert.deepEqual(
        runCodeNode("Resolve Year", {
            input: [{ year: 2026, postToDiscord: false }],
        }),
        { json: { year: 2026, postToDiscord: false } }
    )
    assert.deepEqual(
        runCodeNode("Resolve Year", {
            input: [{ year: 2025, postToDiscord: true }],
        }),
        { json: { year: 2025, postToDiscord: true } }
    )
    for (const year of [2026.5, "abc", 2015]) {
        assert.throws(
            () => runCodeNode("Resolve Year", { input: [{ year }] }),
            /Resolve Year/
        )
    }
})

test("the code nodes turn the real context into a body the backend accepts", async () => {
    const context = await fetchContext()
    assert.equal(context.success, true)
    assert.deepEqual(
        context.data.players.map(({ player }) => player.name),
        ["Ana", "Beto", "Caro"]
    )
    const ana = context.data.players[0]
    assert.equal(ana.headToHead.hijo.rival.name, "Beto")
    assert.equal(ana.headToHead.papa.rival.name, "Caro")

    // Prepare Player Inputs: un ítem por jugador elegible.
    const inputs = runCodeNode("Prepare Player Inputs", { input: [context] })
    assert.equal(inputs.length, context.data.players.length)
    inputs.forEach(({ json }, index) => {
        const player = context.data.players[index]
        assert.equal(json.playerId, player.player.id)
        assert.equal(json.playerName, player.player.name)
        assert.equal(json.contextVersion, context.contextVersion)
        assert.deepEqual(json.meta, context.meta)
        assert.deepEqual(json.agentData.player, player)
        assert.deepEqual(
            json.agentData.awardsWon.map(({ key }) => key),
            player.awardsWon
        )
        assert.deepEqual(Object.keys(json.agentData), [
            "year",
            "isPreview",
            "config",
            "player",
            "community",
            "awardsWon",
        ])
    })

    // Verify Player Review: acepta un texto coherente de cada jugador.
    const verified = inputs.map(({ json }) =>
        runCodeNode("Verify Player Review", {
            input: [{ output: playerReview(json.agentData.player) }],
            nodes: { "Prepare Player Inputs": [json] },
        })
    )
    verified.forEach(({ json }, index) => {
        assert.equal(json.playerId, inputs[index].json.playerId)
        assert.deepEqual(Object.keys(json.captions), PLAYER_CAPTION_KEYS)
    })

    // Collect Player Reviews → Verify Awards → Assemble Year Review.
    const fetched = { "Fetch Year Review Context": [context] }
    const [collected] = runCodeNode("Collect Player Reviews", {
        input: verified.map(({ json }) => json),
        nodes: fetched,
    })
    assert.equal(collected.json.players.length, 3)
    assert.deepEqual(
        Object.keys(collected.json.awardsData.awards),
        AWARD_KEYS.filter((key) => context.data.awards[key])
    )

    const awards = runCodeNode("Verify Awards", {
        input: [{ output: awardsReview(context.data.awards, context.data) }],
        nodes: { "Collect Player Reviews": [collected.json] },
    })
    const [assembled] = runCodeNode("Assemble Year Review", {
        input: [awards.json],
        nodes: {
            ...fetched,
            "Collect Player Reviews": [collected.json],
        },
    })
    const body = assembled.json
    assert.equal(body.year, 2026)
    assert.deepEqual(body.generation, {
        model: MODEL_ID,
        promptVersion: PROMPT_VERSION,
        contextVersion: context.contextVersion,
        ratingVersion: context.meta.ratingVersion,
        drawModelVersion: context.meta.drawModelVersion,
        contextHash: context.meta.contextHash,
    })
    assert.equal(PROMPT_VERSION, "year-review-v11")

    const { error, value } = requestSchemas.postYearReview.body.validate(
        JSON.parse(JSON.stringify(body))
    )
    assert.equal(error, undefined, error?.message)
    // Save Year Review: el controlador real recalcula el contexto, compara el
    // hash (D13) y corre checkYearReviewCoherence; acepta el body tal cual.
    let stored
    let status
    let saved
    await createPostYearReview({
        retrieveYearReviewContext: retrieveScenarioContext,
        now: () => new Date("2027-01-01T13:05:00Z"),
        persistReview: async (document) => {
            stored = document
            return {
                value: { ...document, revision: 1 },
                lastErrorObject: { updatedExisting: false },
            }
        },
    })(
        { body: value },
        {
            status(code) {
                status = code
                return this
            },
            json(payload) {
                saved = payload
                return this
            },
        }
    )
    assert.equal(status, 201)
    assert.equal(saved.data.isPreview, false)
    assert.deepEqual(stored.narrative, {
        awards: body.awards,
        players: body.players,
    })
})

test("Verify Player Review rejects a personaje revealed outside its own caption", async () => {
    const context = await fetchContext()
    const [{ json: anaInput }] = runCodeNode("Prepare Player Inputs", {
        input: [context],
    })
    const label = anaInput.agentData.player.archetype.label
    const review = playerReview(anaInput.agentData.player)
    const verify = (output) =>
        runCodeNode("Verify Player Review", {
            input: [{ output }],
            nodes: { "Prepare Player Inputs": [anaInput] },
        })
    assert.equal(verify(review).json.playerId, "a")
    assert.throws(
        () => verify({ ...review, headline: `Ana, ${label} del año` }),
        /headline adelanta el personaje/
    )
    assert.throws(
        () =>
            verify({
                ...review,
                captions: { ...review.captions, numbers: `Sos ${label}.` },
            }),
        /captions\.numbers adelanta el personaje/
    )
})
test("Verify Player Review rejects a missing hijo and an over-length text", async () => {
    const context = await fetchContext()
    const [{ json: anaInput }] = runCodeNode("Prepare Player Inputs", {
        input: [context],
    })
    const ana = anaInput.agentData.player
    const verify = (output) =>
        runCodeNode("Verify Player Review", {
            input: [{ output }],
            nodes: { "Prepare Player Inputs": [anaInput] },
        })
    const valid = playerReview(ana)

    // Acepta la salida como texto JSON.
    assert.equal(verify(JSON.stringify(valid)).json.playerId, "a")

    const cases = [
        [
            { captions: { headToHead: "Caro es tu papá." } },
            /tiene que decir "hijo" y nombrar a Beto/,
        ],
        [
            { captions: { headToHead: "Caro es tu papa y Ana tu hija." } },
            /nombrar a Beto/,
        ],
        [
            { captions: { rating: "x".repeat(TEXT_LIMITS.caption + 1) } },
            /captions\.rating tiene 301 caracteres/,
        ],
        [{ headline: "Un año más", intro: "Sin nombre." }, /no nombran a Ana/],
        [{ captions: { archetype: "Sos otra cosa." } }, /captions\.archetype/],
    ]
    for (const [patch, expected] of cases) {
        const output = {
            ...valid,
            ...patch,
            captions: { ...valid.captions, ...patch.captions },
        }
        assert.throws(() => verify(output), expected)
    }

    // Todos los problemas en un solo error.
    assert.throws(
        () =>
            verify({
                ...valid,
                captions: { ...valid.captions, headToHead: "Parejo." },
            }),
        (error) => /hijo/.test(error.message) && /papá/.test(error.message)
    )

    // Beto no tiene hijo: no puede inventarlo.
    const betoInput = runCodeNode("Prepare Player Inputs", {
        input: [context],
    })[1].json
    assert.equal(betoInput.agentData.player.headToHead.hijo, null)
    const beto = playerReview(betoInput.agentData.player)
    assert.throws(
        () =>
            runCodeNode("Verify Player Review", {
                input: [
                    {
                        output: {
                            ...beto,
                            captions: {
                                ...beto.captions,
                                headToHead: `${beto.captions.headToHead} Caro es tu hijo.`,
                            },
                        },
                    },
                ],
                nodes: { "Prepare Player Inputs": [betoInput] },
            }),
        /dice "tu hijo", pero no hay/
    )
})

test("Verify Awards rejects missing winners and captions for awards without a winner", async () => {
    const context = await fetchContext()
    const [collected] = runCodeNode("Collect Player Reviews", {
        input: [],
        nodes: { "Fetch Year Review Context": [context] },
    })
    const verify = (output) =>
        runCodeNode("Verify Awards", {
            input: [{ output }],
            nodes: { "Collect Player Reviews": [collected.json] },
        })
    const valid = awardsReview(context.data.awards, context.data)

    assert.deepEqual(verify(valid).json.awards.captions, valid.captions)
    assert.throws(
        () =>
            verify({
                ...valid,
                captions: { ...valid.captions, mostActive: "El más activo." },
            }),
        /captions\.mostActive no nombra a/
    )
    // Un texto de un premio sin ganador se ignora: no viaja al backend.
    const extra = verify({
        ...valid,
        captions: { ...valid.captions, extra: "x" },
    })
    assert.equal(Object.hasOwn(extra.json.awards.captions, "extra"), false)
})
test("Verify Player Review ignores extra caption keys and trims a slightly long text at a sentence end", async () => {
    const context = await fetchContext()
    const [{ json: anaInput }] = runCodeNode("Prepare Player Inputs", {
        input: [context],
    })
    const review = playerReview(anaInput.agentData.player)
    const verify = (output) =>
        runCodeNode("Verify Player Review", {
            input: [{ output }],
            nodes: { "Prepare Player Inputs": [anaInput] },
        }).json
    // El caso real de Leo: el modelo metió "closing" dentro de captions.
    const withExtra = verify({
        ...review,
        captions: { ...review.captions, closing: "Otro cierre." },
    })
    assert.equal(Object.hasOwn(withExtra.captions, "closing"), false)
    assert.equal(withExtra.closing, review.closing)
    // Se pasa del máximo: se recorta en el último fin de oración que entra.
    const first = "a".repeat(TEXT_LIMITS.caption - 40) + "."
    const long = `${first} ${"b".repeat(60)}.`
    const trimmed = verify({
        ...review,
        captions: { ...review.captions, rating: long },
    })
    assert.equal(trimmed.captions.rating, first)
    // Sin un fin de oración que conserve el 60 % del máximo, es un error.
    assert.throws(
        () =>
            verify({
                ...review,
                captions: {
                    ...review.captions,
                    rating: `Hola. ${"c".repeat(TEXT_LIMITS.caption)}`,
                },
            }),
        /captions\.rating tiene/
    )
})

test("Build Discord Message lists the awards and every player link, without mentions", async () => {
    const context = await fetchContext()
    const run = (data, headline = "Un año para el recuerdo") =>
        runCodeNode("Build Discord Message", {
            nodes: {
                "Fetch Year Review Context": [{ ...context, data }],
                "Verify Awards": [{ awards: { headline } }],
            },
        })[0].json.content

    const content = run(context.data)
    assert.ok(content.length <= DISCORD_MAX_LENGTH)
    assert.ok(content.startsWith("🏆 **Premios APA 2026**"))
    for (const { player } of context.data.players) {
        assert.ok(
            content.includes(`${SITE_URL}/year-review/2026/${player.id}`),
            player.name
        )
    }
    assert.ok(content.includes(`<${SITE_URL}/year-review/2026>`))
    for (const key of AWARD_KEYS.filter((k) => context.data.awards[k])) {
        assert.ok(content.includes(context.data.awards[key].label), key)
    }

    // Nada que Discord tome como mención, aunque venga en un texto.
    const hostile = run(context.data, "@everyone @here <@123> mirá")
    assert.doesNotMatch(hostile, /@everyone|@here|<@\d/)

    // Con muchos jugadores no pasa del límite y avisa cuántos quedaron afuera.
    const many = Array.from({ length: 80 }, (_, index) => ({
        ...context.data.players[0],
        player: { id: `jugador-${index}`, name: `Jugador ${index}` },
    }))
    const long = run({ ...context.data, players: many })
    assert.ok(long.length <= DISCORD_MAX_LENGTH, String(long.length))
    assert.match(long, /…y \d+ más en la página de premios/)
})
test("Verify Awards checks the list intros and the Discord message points to the lists", async () => {
    const context = await fetchContext()
    assert.ok(context.data.topMatches.length > 0)
    assert.ok(context.data.topSurprises.length > 0)
    const [collected] = runCodeNode("Collect Player Reviews", {
        input: [],
        nodes: { "Fetch Year Review Context": [context] },
    })
    // El modelo recibe las listas sin ids ni partes internas.
    const [first] = collected.json.awardsData.topMatches
    assert.deepEqual(Object.keys(first), [
        "rank",
        "players",
        "teams",
        "score",
        "penalties",
        "tournament",
        "phase",
        "date",
    ])
    const [surprise] = collected.json.awardsData.topSurprises
    assert.ok(Number.isInteger(surprise.chancePercent))
    assert.ok(["win", "advance"].includes(surprise.chanceKind))
    const verify = (output) =>
        runCodeNode("Verify Awards", {
            input: [{ output }],
            nodes: { "Collect Player Reviews": [collected.json] },
        })
    const valid = awardsReview(context.data.awards, context.data)
    const { awards } = verify(valid).json
    assert.equal(awards.topMatchesIntro, valid.topMatchesIntro)
    assert.equal(awards.topSurprisesIntro, valid.topSurprisesIntro)
    assert.throws(
        () => verify({ ...valid, topMatchesIntro: "" }),
        /topMatchesIntro está vacío/
    )
    assert.throws(
        () => verify({ ...valid, topSurprisesIntro: "Nadie lo vio venir." }),
        /topSurprisesIntro no nombra a ningún jugador/
    )
    assert.throws(
        () => verify({ ...valid, topMatchesIntro: "x".repeat(401) }),
        /topMatchesIntro tiene 401 caracteres/
    )
    // Con las listas vacías no viaja ninguna intro.
    const [empty] = runCodeNode("Collect Player Reviews", {
        input: [],
        nodes: {
            "Fetch Year Review Context": [
                {
                    ...context,
                    data: { ...context.data, topMatches: [], topSurprises: [] },
                },
            ],
        },
    })
    const emptyAwards = runCodeNode("Verify Awards", {
        input: [
            {
                output: {
                    ...valid,
                    topMatchesIntro: "",
                    topSurprisesIntro: "",
                },
            },
        ],
        nodes: { "Collect Player Reviews": [empty.json] },
    }).json.awards
    assert.equal(Object.hasOwn(emptyAwards, "topMatchesIntro"), false)
    assert.equal(Object.hasOwn(emptyAwards, "topSurprisesIntro"), false)
    const content = runCodeNode("Build Discord Message", {
        input: [],
        nodes: {
            "Fetch Year Review Context": [context],
            "Verify Awards": [{ awards }],
        },
    })[0].json.content
    assert.ok(
        content.includes(
            `🔎 Los mejores partidos del año, las mayores sorpresas y todos los premios: <${SITE_URL}/year-review/2026>`
        )
    )
    assert.equal(content.includes("Todos los premios:"), false)
})
