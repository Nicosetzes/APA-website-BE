const { DRAW_MODEL } = require("../../config/drawModel")
const { CONTEXT_VERSION } = require("../../config/yearReview")
const { buildYearReviewContext, computeContextHash } = require("../yearReview")
const retrieveAllMatches = require("../retrieveAllMatches")
const retrieveAllUsers = require("../retrieveAllUsers")
const retrieveRatingsTimeline = require("../retrieveRatingsTimeline")
const retrieveTournamentsForStatistics = require("../retrieveTournamentsForStatistics")

// Contexto del resumen anual de `year` calculado con los datos actuales (lo usan
// `GET /api/year-reviews/context` y, al guardar, `POST /api/year-reviews`). Una
// lectura de cada fuente, en paralelo; si alguna falla, falla todo (nunca se
// arma un contexto incompleto). Devuelve `{ contextVersion, meta, data }`.
const retrieveYearReviewContext = async (
    { year, now = new Date() },
    dependencies = {}
) => {
    const retrieveTimeline =
        dependencies.retrieveRatingsTimeline || retrieveRatingsTimeline
    const retrieveUsers = dependencies.retrieveAllUsers || retrieveAllUsers
    const retrieveTournaments =
        dependencies.retrieveTournamentsForStatistics ||
        retrieveTournamentsForStatistics
    const retrieveMatches =
        dependencies.retrieveAllMatches || retrieveAllMatches

    const [timeline, users, tournaments, matches] = await Promise.all([
        retrieveTimeline(),
        retrieveUsers(),
        retrieveTournaments(),
        // Con los playoff sin jugar o `valid: false`: la fase alcanzada los
        // necesita, como las rachas por torneo de `/api/statistics`.
        retrieveMatches({ includeAllPlayoffs: true }),
    ])

    const data = buildYearReviewContext({
        timeline,
        users: users || [],
        tournaments: tournaments || [],
        matches: matches || [],
        year,
        now,
    })

    return {
        contextVersion: CONTEXT_VERSION,
        meta: {
            ratingVersion: timeline.config.version,
            drawModelVersion: DRAW_MODEL.version,
            contextHash: computeContextHash(data),
        },
        data,
    }
}

module.exports = retrieveYearReviewContext
