const { HttpError } = require("../../middleware/httpErrors")
const yearReviewsModel = require("../../dao/models/yearReviews")
const { AWARD_KEYS } = require("../../config/yearReview")

const PUBLIC_FIELDS = "-_id -__v"

const findYearReview = (year) =>
    yearReviewsModel.findOne({ year }).select(PUBLIC_FIELDS).lean()

const yearReviewNotFound = (year) =>
    new HttpError(
        404,
        "YEAR_REVIEW_NOT_FOUND",
        `Todavía no hay resumen anual de ${year}`
    )

// Premio con el texto que escribió el modelo.
const awardWithCaption = (review, key) => ({
    ...review.data.awards[key],
    caption: review.narrative?.awards?.captions?.[key] ?? null,
})

const narrativeOf = (review, playerId) =>
    (review.narrative?.players ?? []).find(
        (entry) => String(entry.playerId) === playerId
    ) ?? null

// GET /api/year-reviews/:year: la portada del año ("Premios APA <año>") con los
// premios, la comunidad y una fila por jugador. Público; una vista previa sale
// con `isPreview: true`.
const createGetYearReview = (dependencies = {}) => {
    const retrieveReview = dependencies.findYearReview || findYearReview

    return async (req, res) => {
        const { year } = req.params
        const review = await retrieveReview(year)

        if (!review) throw yearReviewNotFound(year)

        const { data } = review

        return res.json({
            success: true,
            data: {
                year: review.year,
                isPreview: review.isPreview,
                period: review.period,
                config: data.config,
                community: data.community,
                awards: Object.fromEntries(
                    AWARD_KEYS.map((key) => [
                        key,
                        data.awards?.[key]
                            ? awardWithCaption(review, key)
                            : null,
                    ])
                ),
                awardsNarrative: {
                    headline: review.narrative?.awards?.headline ?? null,
                    intro: review.narrative?.awards?.intro ?? null,
                    topMatchesIntro:
                        review.narrative?.awards?.topMatchesIntro ?? null,
                    topSurprisesIntro:
                        review.narrative?.awards?.topSurprisesIntro ?? null,
                },
                topMatches: data.topMatches ?? [],
                topSurprises: data.topSurprises ?? [],
                players: data.players.map((entry) => ({
                    player: entry.player,
                    archetype: {
                        key: entry.archetype.key,
                        label: entry.archetype.label,
                    },
                    headline:
                        narrativeOf(review, entry.player.id)?.headline ?? null,
                    matches: entry.totals.matches,
                    pointsPercentage: entry.totals.pointsPercentage,
                    awardsWon: entry.awardsWon,
                })),
                createdAt: review.createdAt,
                revision: review.revision,
            },
        })
    }
}

const getYearReview = createGetYearReview()

module.exports = getYearReview
module.exports.createGetYearReview = createGetYearReview
module.exports.findYearReview = findYearReview
module.exports.yearReviewNotFound = yearReviewNotFound
module.exports.awardWithCaption = awardWithCaption
module.exports.narrativeOf = narrativeOf
