const { HttpError } = require("../../middleware/httpErrors")
const { retrieveYearReviewContext } = require("./../../service")
const { hasYearStarted } = require("../../service/yearReview")

// GET /api/year-reviews/context?year=YYYY: todos los números del resumen anual
// para que n8n escriba los textos. Lo pide el workflow con el secreto de recaps.
// Sirve para cualquier año que ya empezó (D3): el año en curso sale como vista
// previa (`isPreview: true`, `period.asOf`). Solo lectura.
const createGetYearReviewContext = (dependencies = {}) => {
    const retrieveContext =
        dependencies.retrieveYearReviewContext || retrieveYearReviewContext
    const clock = dependencies.now || (() => new Date())

    return async (req, res) => {
        const { year } = req.query
        const now = clock()

        if (!hasYearStarted(year, now)) {
            throw new HttpError(
                409,
                "YEAR_NOT_STARTED",
                `El año ${year} todavía no empezó`
            )
        }

        const { contextVersion, meta, data } = await retrieveContext({
            year,
            now,
        })

        return res.json({ success: true, contextVersion, meta, data })
    }
}

const getYearReviewContext = createGetYearReviewContext()

module.exports = getYearReviewContext
module.exports.createGetYearReviewContext = createGetYearReviewContext
