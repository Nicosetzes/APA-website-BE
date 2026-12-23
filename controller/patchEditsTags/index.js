const mongoose = require("mongoose")
const editsModel = require("./../../dao/models/edits")
const editTagsModel = require("./../../dao/models/editTags")
const { HttpError } = require("../../middleware/httpErrors")
const withTransaction = require("../../utils/withTransaction")

const toObjectIds = (ids) => ids.map((id) => new mongoose.Types.ObjectId(id))

// Mongo no permite `$addToSet` y `$pull` sobre el mismo campo en un update,
// así que van en dos updates dentro de la misma transacción.
const updateEditsTags = async ({ ids, add, remove }, session) => {
    const filter = { _id: { $in: toObjectIds(ids) } }
    let matchedCount = 0
    let modifiedCount = 0

    if (add.length > 0) {
        const result = await editsModel.updateMany(
            filter,
            { $addToSet: { tags: { $each: toObjectIds(add) } } },
            { session }
        )
        matchedCount = result.matchedCount
        modifiedCount += result.modifiedCount
    }

    if (remove.length > 0) {
        const result = await editsModel.updateMany(
            filter,
            { $pull: { tags: { $in: toObjectIds(remove) } } },
            { session }
        )
        matchedCount = result.matchedCount
        modifiedCount += result.modifiedCount
    }

    return { matchedCount, modifiedCount }
}

// PATCH /api/edits/tags: agrega y/o quita tags a uno o varios edits. Sirve
// tanto para un edit suelto como para la selección masiva del FE.
const createPatchEditsTags = (dependencies = {}) => {
    const countTags =
        dependencies.countTags ||
        ((ids, session) =>
            editTagsModel
                .countDocuments({ _id: { $in: toObjectIds(ids) } })
                .session(session))
    const updateTags = dependencies.updateTags || updateEditsTags
    const runInTransaction = dependencies.withTransaction || withTransaction

    return async (req, res) => {
        const { ids, add, remove } = req.body

        const result = await runInTransaction(async (session) => {
            if (add.length > 0) {
                const existingTags = await countTags(add, session)
                if (existingTags !== add.length) {
                    throw new HttpError(
                        404,
                        "EDIT_TAG_NOT_FOUND",
                        "Alguno de los tags indicados ya no existe"
                    )
                }
            }

            return updateTags({ ids, add, remove }, session)
        })

        return res.json({
            success: true,
            matchedCount: result.matchedCount,
            modifiedCount: result.modifiedCount,
        })
    }
}

const patchEditsTags = createPatchEditsTags()

module.exports = patchEditsTags
module.exports.createPatchEditsTags = createPatchEditsTags
