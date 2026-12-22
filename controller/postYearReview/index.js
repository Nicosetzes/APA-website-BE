const yearReviewsModel = require("../../dao/models/yearReviews")
const { HttpError } = require("../../middleware/httpErrors")
const {
    CONTEXT_VERSION,
    checkYearReviewCoherence,
} = require("../../config/yearReview")
const { retrieveYearReviewContext } = require("./../../service")
const { hasYearStarted } = require("../../service/yearReview")

const MONGO_DUPLICATE_KEY = 11000

// Upsert por año. `revision` no se manda en el `$set`: `$inc` crea el campo en 1
// al insertar y suma 1 al reemplazar (un default en el schema chocaría con el
// `$inc` en la ruta de update).
const upsertYearReview = (review) =>
    yearReviewsModel.findOneAndUpdate(
        { year: review.year },
        { $set: review, $inc: { revision: 1 } },
        {
            upsert: true,
            new: true,
            rawResult: true,
            runValidators: true,
            setDefaultsOnInsert: true,
        }
    )

// POST /api/year-reviews: guarda el resumen anual que redactó n8n. D13: el BE
// recalcula el contexto y guarda SUS números (`data`); de n8n solo toma los
// textos. Si el contexto cambió desde que n8n lo pidió (partidos nuevos o otra
// versión), rechaza con 409 para que el workflow lo vuelva a pedir.
const createPostYearReview = (dependencies = {}) => {
    const retrieveContext =
        dependencies.retrieveYearReviewContext || retrieveYearReviewContext
    const persistReview = dependencies.persistReview || upsertYearReview
    const clock = dependencies.now || (() => new Date())

    return async (req, res) => {
        const { year, awards, players, generation, createdAt } = req.body
        const now = clock()

        if (!hasYearStarted(year, now)) {
            throw new HttpError(
                409,
                "YEAR_NOT_STARTED",
                `El año ${year} todavía no empezó`
            )
        }

        const context = await retrieveContext({ year, now })

        if (context.data.players.length === 0) {
            throw new HttpError(
                422,
                "YEAR_REVIEW_WITHOUT_PLAYERS",
                `Nadie llegó a ${context.data.config.minMatches} partidos en ${year}: no hay resumen para guardar`
            )
        }

        if (
            generation.contextVersion !== CONTEXT_VERSION ||
            generation.contextHash !== context.meta.contextHash
        ) {
            throw new HttpError(
                409,
                "YEAR_REVIEW_CONTEXT_CHANGED",
                "El contexto del año cambió desde que se generaron los textos: hay que volver a pedirlo"
            )
        }

        const coherence = checkYearReviewCoherence({
            context: context.data,
            body: req.body,
        })

        if (!coherence.ok) {
            throw new HttpError(
                422,
                "YEAR_REVIEW_CONTENT_INVALID",
                "El resumen anual no cumple el contrato de contenido",
                coherence.issues.map(({ path, code, message }) => ({
                    source: "body",
                    path,
                    code,
                    message,
                }))
            )
        }

        const document = {
            year,
            isPreview: context.data.isPreview,
            period: context.data.period,
            contextVersion: context.contextVersion,
            data: context.data,
            narrative: { awards, players },
            generation,
            createdAt,
        }

        let result
        try {
            result = await persistReview(document)
        } catch (error) {
            // Dos corridas simultáneas sobre el mismo año: la segunda inserta a
            // la vez que la primera y choca con el índice único. Se reintenta
            // una vez, ahora como reemplazo.
            if (error?.code !== MONGO_DUPLICATE_KEY) throw error
            result = await persistReview(document)
        }

        const replaced = Boolean(result.lastErrorObject?.updatedExisting)

        return res.status(replaced ? 200 : 201).json({
            success: true,
            replaced,
            data: result.value,
        })
    }
}

const postYearReview = createPostYearReview()

module.exports = postYearReview
module.exports.createPostYearReview = createPostYearReview
