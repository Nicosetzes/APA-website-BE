const yearReviewsModel = require("../../dao/models/yearReviews")

const LIST_FIELDS = "-_id year isPreview createdAt revision data.players.player"

const findYearReviews = () =>
    yearReviewsModel.find({}).select(LIST_FIELDS).sort({ year: -1 }).lean()

// GET /api/year-reviews: los resúmenes anuales guardados, del más nuevo al más
// viejo, con los jugadores que tienen resumen. Público.
const createGetYearReviews = (dependencies = {}) => {
    const retrieveReviews = dependencies.findYearReviews || findYearReviews

    return async (req, res) => {
        const reviews = await retrieveReviews()

        return res.json({
            success: true,
            data: reviews.map((review) => ({
                year: review.year,
                isPreview: review.isPreview,
                createdAt: review.createdAt,
                revision: review.revision,
                players: (review.data?.players ?? []).map(
                    ({ player }) => player
                ),
            })),
        })
    }
}

const getYearReviews = createGetYearReviews()

module.exports = getYearReviews
module.exports.createGetYearReviews = createGetYearReviews
