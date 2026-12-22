const { HttpError } = require("../../middleware/httpErrors")
const {
    awardWithCaption,
    findYearReview,
    narrativeOf,
    yearReviewNotFound,
} = require("../getYearReview")

// GET /api/year-reviews/:year/players/:playerId: el resumen de un jugador
// ("Resumen APA <año>"). Público: cualquiera con el link ve el de cualquier
// jugador.
const createGetPlayerYearReview = (dependencies = {}) => {
    const retrieveReview = dependencies.findYearReview || findYearReview

    return async (req, res) => {
        const { year, playerId } = req.params
        const review = await retrieveReview(year)

        if (!review) throw yearReviewNotFound(year)

        const { data } = review
        const player = data.players.find(
            (entry) => entry.player.id === playerId
        )

        if (!player) {
            throw new HttpError(
                404,
                "YEAR_REVIEW_PLAYER_NOT_FOUND",
                `El jugador no tiene resumen de ${year}`
            )
        }

        const narrative = narrativeOf(review, playerId)

        return res.json({
            success: true,
            data: {
                year: review.year,
                isPreview: review.isPreview,
                period: review.period,
                config: data.config,
                player,
                narrative: {
                    headline: narrative?.headline ?? null,
                    intro: narrative?.intro ?? null,
                    captions: narrative?.captions ?? {},
                    closing: narrative?.closing ?? null,
                },
                awards: player.awardsWon.map((key) =>
                    awardWithCaption(review, key)
                ),
                players: data.players.map((entry) => entry.player),
                createdAt: review.createdAt,
                revision: review.revision,
            },
        })
    }
}

const getPlayerYearReview = createGetPlayerYearReview()

module.exports = getPlayerYearReview
module.exports.createGetPlayerYearReview = createGetPlayerYearReview
