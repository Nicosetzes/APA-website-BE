// Parámetros del resumen anual ("Resumen APA <año>" y "Premios APA <año>",
// `/api/year-reviews/*`). Las decisiones D1-D15 están en
// `.agents/tasks/year-review-2026/plan.md`; acá viven todos los números para
// poder ajustarlos sin tocar los builders (`service/yearReview`).

const { normalizeText } = require("./tournamentRecap")
const { FAVORITE_LEVELS } = require("./assistant")

// Se publica en cada contexto y se guarda en `generation.contextVersion`. Subirla
// cuando cambie la forma del contexto.
const CONTEXT_VERSION = "year-review-4"

// D4: partidos mínimos del año para recibir el resumen. Es el ÚNICO lugar donde
// vive el número: el contexto lo expone en `data.config.minMatches` y n8n y el
// FE lo leen de ahí.
const YEAR_REVIEW_MIN_MATCHES = 50

// D7: partidos mínimos contra un rival en el año para que pueda ser "tu hijo" o
// "tu papá". También es el mínimo de una pareja para la Rivalidad del Año (D9).
const HEAD_TO_HEAD_MIN_MATCHES = 10

// Partidos mínimos con un equipo para que sea "tu mejor equipo" del año.
const YEAR_REVIEW_TEAM_MIN_MATCHES = 5

// Primer año que se puede pedir (el historial APA arranca en 2016).
const FIRST_YEAR = 2016
const LAST_YEAR = 2100

// D6: personajes (arquetipos), en orden de evaluación. Gana la primera regla que se cumple y
// cada jugador recibe exactamente uno (`competitor` es el fallback). Los
// umbrales son datos: no se ajustan a los datos de un año.
const ARCHETYPE_RULES = [
    { key: "collector", label: "El Virrey Bianchi", minTitles: 2 },
    { key: "king", label: "Magnus Carlsen", minLeaderDaysShare: 0.5 },
    { key: "rocket", label: "Charly Alcaraz", minRatingChange: 30 },
    {
        key: "giantKiller",
        label: "José Mourinho",
        minUnderdogMatches: 30,
        minUnderdogDifference: 5,
    },
    {
        key: "knockoutBeast",
        label: "Michael Jordan",
        minKnockoutMatches: 10,
        minKnockoutEdge: 5,
    },
    {
        key: "wall",
        label: "Gianluigi Buffon",
        rankingMetric: "goalsAgainstPerMatch",
    },
    {
        key: "scorer",
        label: "Cristiano Ronaldo",
        rankingMetric: "goalsForPerMatch",
    },
    { key: "tireless", label: "Javier Zanetti", rankingMetric: "matches" },
    { key: "rollercoaster", label: "Mario Balotelli", minRatingRange: 75 },
    { key: "rebuilding", label: "Ricky Centurión", maxRatingChange: -30 },
    { key: "competitor", label: "Ted Lasso" },
]

// D10: premios, en el orden en que se muestran.
const AWARD_KEYS = [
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
]
// Premios de un partido que gana uno solo: el ganador es `players[0]`.
const AWARDS_WON_BY_FIRST_PLAYER = ["upsetOfTheYear", "biggestWin"]

const AWARD_LABELS = {
    playerOfTheYear: "Jugador del Año (MVP)",
    biggestRatingGain: "Rendimiento del Año",
    mostImprovedPlayer: "Más Mejorado del Año (MIP)",
    matchOfTheYear: "Partido del Año",
    upsetOfTheYear: "Batacazo del Año",
    biggestWin: "Goleada del Año",
    topAttack: "Atacante del Año",
    topDefense: "Defensor del Año",
    rivalryOfTheYear: "Rivalidad del Año",
    mostActive: "Manija del Año",
    mostDraws: "Gallartie del Año",
    worstEffectiveness: "Merienda del Año",
}

// D8: Partido del Año. Es el puntaje de los destacados del recap de torneo
// (`config/tournamentRecap.js`, `HIGHLIGHT_*`) con la cercanía en lugar del
// margen: premia un partido dramático, no una goleada.
//   score = round(100 * peso de etapa * (45% sorpresa + 20% cercanía +
//           35% calidad) + bonus por cruce cerrado)
// `closenessByMargin[d]` es la cercanía con diferencia de gol `d` (un partido
// definido por penales vale 1); desde `closenessByMargin.length` vale 0.
// Cantidad de partidos de las listas de la comunidad: los mejores partidos y las
// mayores sorpresas del año.
const TOP_MATCHES_LIMIT = 10
const TOP_SURPRISES_LIMIT = 10
// Vuelta de una serie a dos piernas: si la serie terminó con una diferencia
// global de más de `freeGap` goles, el partido no movió la aguja y su puntaje se
// multiplica por `max(floor, 1 - step * (diferencia - freeGap))`.
// `underdogMinRivalExpected`: si el rival del ganador tenía al menos ese puntaje
// esperado (el corte de "favorito" del asistente, 64,5 %), la cercanía vale 1
// sin importar el margen.
const MATCH_OF_THE_YEAR = {
    weights: { surprise: 0.45, closeness: 0.2, quality: 0.35 },
    closenessByMargin: [1, 1, 2 / 3, 1 / 3],
    underdogMinRivalExpected:
        FAVORITE_LEVELS.find((level) => level.label === "favorito").minScore /
        1000,
    seriesRelevance: { freeGap: 1, step: 0.1, floor: 0.5 },
}

// Claves de `captions` de cada jugador en el body de `POST /api/year-reviews`.
const PLAYER_CAPTION_KEYS = [
    "numbers",
    "rating",
    "tournaments",
    "headToHead",
    "moments",
    "form",
    "teams",
    "curiosities",
    "archetype",
]

// Largos máximos de los textos del body de `POST /api/year-reviews`.
const TEXT_LIMITS = {
    headline: 140,
    intro: 600,
    caption: 300,
    closing: 400,
    // Intro de cada lista de la comunidad (mejores partidos, sorpresas).
    listIntro: 400,
}
// Listas de la comunidad de la página de premios y la clave de su intro en
// `narrative.awards`.
const COMMUNITY_LISTS = [
    { key: "topMatches", introKey: "topMatchesIntro" },
    { key: "topSurprises", introKey: "topSurprisesIntro" },
]

const MONTH_LABELS = [
    "Enero",
    "Febrero",
    "Marzo",
    "Abril",
    "Mayo",
    "Junio",
    "Julio",
    "Agosto",
    "Septiembre",
    "Octubre",
    "Noviembre",
    "Diciembre",
]

// ---------------------------------------------------------------------------
// Coherencia de los textos (POST /api/year-reviews)
// ---------------------------------------------------------------------------

const issue = (path, code, message) => ({ path, code, message })

const includesText = (text, fragment) =>
    normalizeText(text).includes(normalizeText(fragment))

// Ganadores que tiene que nombrar el texto de cada premio. En el Batacazo es solo
// el que ganó el partido (`players[0]`), como en `awardsWon`; en el Partido y la
// Rivalidad del Año, los dos.
const awardWinners = (key, award) => {
    if (award.winner) return [award.winner]
    if (AWARDS_WON_BY_FIRST_PLAYER.includes(key)) {
        return award.players.slice(0, 1)
    }
    return award.players
}

// D7: si hay hijo (o papá), el texto del cara a cara lo dice y nombra al rival;
// si no hay, no puede inventar uno.
const checkRelation = ({ caption, relation, word, path, issues }) => {
    if (relation) {
        if (
            !includesText(caption, word) ||
            !includesText(caption, relation.rival.name)
        ) {
            issues.push(
                issue(
                    path,
                    `missing_${normalizeText(word)}`,
                    `El texto del cara a cara tiene que decir "${word}" y nombrar a ${relation.rival.name}`
                )
            )
        }
    } else if (includesText(caption, `tu ${word}`)) {
        issues.push(
            issue(
                path,
                `unexpected_${normalizeText(word)}`,
                `El texto del cara a cara menciona "tu ${word}", pero no hay`
            )
        )
    }
}

// Revisa los textos del modelo contra el contexto que recalculó el BE (`context`
// es `data`). Como el chequeo del recap de torneo, es una defensa contra textos
// vacíos, cortados o mezclados entre jugadores, no contra errores de hecho.
// Todas las comparaciones ignoran tildes y mayúsculas. Devuelve
// `{ ok, issues: [{ path, code, message }] }`; los mensajes nunca repiten el
// texto recibido.
const checkYearReviewCoherence = ({ context, body }) => {
    const issues = []
    const contextPlayers = context?.players ?? []
    const bodyPlayers = body?.players ?? []

    // Jugadores: exactamente los elegibles, una vez cada uno.
    const expectedIds = new Set(contextPlayers.map(({ player }) => player.id))
    const seen = new Set()
    bodyPlayers.forEach((entry, index) => {
        const id = String(entry.playerId)
        if (!expectedIds.has(id)) {
            issues.push(
                issue(
                    `players.${index}.playerId`,
                    "unexpected_player",
                    "El jugador no recibe resumen este año"
                )
            )
        } else if (seen.has(id)) {
            issues.push(
                issue(
                    `players.${index}.playerId`,
                    "duplicate_player",
                    "El jugador aparece más de una vez"
                )
            )
        }
        seen.add(id)
    })
    for (const { player } of contextPlayers) {
        if (!seen.has(player.id)) {
            issues.push(
                issue(
                    "players",
                    "missing_player",
                    `Falta el resumen de ${player.name}`
                )
            )
        }
    }

    // Listas de la comunidad: una intro si la lista tiene partidos, y ninguna si
    // está vacía.
    for (const { key, introKey } of COMMUNITY_LISTS) {
        const hasList = (context?.[key] ?? []).length > 0
        const intro = body?.awards?.[introKey]
        if (hasList && typeof intro !== "string") {
            issues.push(
                issue(
                    `awards.${introKey}`,
                    "missing_list_intro",
                    "Falta la intro de la lista"
                )
            )
        } else if (!hasList && intro !== undefined) {
            issues.push(
                issue(
                    `awards.${introKey}`,
                    "unexpected_list_intro",
                    "La lista no tiene partidos este año"
                )
            )
        }
    }
    // Premios: un texto por cada premio con ganador, y solo esos.
    const awards = context?.awards ?? {}
    const captions = body?.awards?.captions ?? {}
    const expectedKeys = AWARD_KEYS.filter((key) => awards[key])
    for (const key of expectedKeys) {
        if (typeof captions[key] !== "string") {
            issues.push(
                issue(
                    "awards.captions",
                    "missing_caption",
                    `Falta el texto del premio ${AWARD_LABELS[key]}`
                )
            )
            continue
        }
        for (const winner of awardWinners(key, awards[key])) {
            if (!includesText(captions[key], winner.name)) {
                issues.push(
                    issue(
                        `awards.captions.${key}`,
                        "missing_name",
                        `El texto del premio ${AWARD_LABELS[key]} no nombra a ${winner.name}`
                    )
                )
            }
        }
    }
    for (const key of Object.keys(captions)) {
        if (!expectedKeys.includes(key)) {
            issues.push(
                issue(
                    `awards.captions.${key}`,
                    "unexpected_caption",
                    "Ese premio no tiene ganador este año"
                )
            )
        }
    }

    // Cada jugador: su nombre, su arquetipo y el cara a cara.
    const byId = new Map(
        contextPlayers.map((entry) => [entry.player.id, entry])
    )
    bodyPlayers.forEach((entry, index) => {
        const player = byId.get(String(entry.playerId))
        if (!player) return
        const base = `players.${index}`
        const name = player.player.name

        if (
            !includesText(entry.headline, name) &&
            !includesText(entry.intro, name)
        ) {
            issues.push(
                issue(
                    `${base}.headline`,
                    "missing_name",
                    `El titular o la introducción tienen que nombrar a ${name}`
                )
            )
        }

        const label = player.archetype?.label
        if (label && !includesText(entry.captions?.archetype, label)) {
            issues.push(
                issue(
                    `${base}.captions.archetype`,
                    "missing_archetype",
                    `El texto del arquetipo tiene que decir "${label}"`
                )
            )
        }
        // El personaje es una sorpresa del final: no puede aparecer en ningún
        // otro texto del jugador (el titular se ve también en la portada).
        if (label) {
            const others = [
                ["headline", entry.headline],
                ["intro", entry.intro],
                ["closing", entry.closing],
                ...PLAYER_CAPTION_KEYS.filter((key) => key !== "archetype").map(
                    (key) => [`captions.${key}`, entry.captions?.[key]]
                ),
            ]
            for (const [field, text] of others) {
                if (includesText(text, label)) {
                    issues.push(
                        issue(
                            `${base}.${field}`,
                            "archetype_spoiler",
                            "El personaje solo puede aparecer en el texto del personaje"
                        )
                    )
                }
            }
        }

        const headToHead = entry.captions?.headToHead
        const path = `${base}.captions.headToHead`
        checkRelation({
            caption: headToHead,
            relation: player.headToHead?.hijo,
            word: "hijo",
            path,
            issues,
        })
        checkRelation({
            caption: headToHead,
            relation: player.headToHead?.papa,
            word: "papá",
            path,
            issues,
        })
    })

    return { ok: issues.length === 0, issues }
}

module.exports = {
    ARCHETYPE_RULES,
    AWARD_KEYS,
    AWARD_LABELS,
    AWARDS_WON_BY_FIRST_PLAYER,
    checkYearReviewCoherence,
    CONTEXT_VERSION,
    FIRST_YEAR,
    HEAD_TO_HEAD_MIN_MATCHES,
    LAST_YEAR,
    MATCH_OF_THE_YEAR,
    TOP_MATCHES_LIMIT,
    TOP_SURPRISES_LIMIT,
    COMMUNITY_LISTS,
    MONTH_LABELS,
    PLAYER_CAPTION_KEYS,
    TEXT_LIMITS,
    YEAR_REVIEW_MIN_MATCHES,
    YEAR_REVIEW_TEAM_MIN_MATCHES,
}
