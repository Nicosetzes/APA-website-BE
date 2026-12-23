const mongoose = require("mongoose")
const editsModel = require("./../../dao/models/edits")
const editTagsModel = require("./../../dao/models/editTags")
const { HttpError } = require("../../middleware/httpErrors")
const withTransaction = require("../../utils/withTransaction")

const deleteTagAndUnassign = async (id, session) => {
    const tag = await editTagsModel.findByIdAndDelete(id, { session })
    if (!tag) return null

    const tagId = new mongoose.Types.ObjectId(id)
    const result = await editsModel.updateMany(
        { tags: tagId },
        { $pull: { tags: tagId } },
        { session }
    )

    return { removedFromEdits: result.modifiedCount }
}

// DELETE /api/edit-tags/:id: borra el tag y lo quita de todos los edits que
// lo tenían, en una sola transacción. Los edits no se borran.
const createDeleteEditTag = (dependencies = {}) => {
    const deleteTag = dependencies.deleteTag || deleteTagAndUnassign
    const runInTransaction = dependencies.withTransaction || withTransaction

    return async (req, res) => {
        const { id } = req.params
        const result = await runInTransaction((session) =>
            deleteTag(id, session)
        )

        if (!result) {
            throw new HttpError(
                404,
                "EDIT_TAG_NOT_FOUND",
                "No se encontró el tag"
            )
        }

        return res.json({
            success: true,
            deletedId: id,
            removedFromEdits: result.removedFromEdits,
        })
    }
}

const deleteEditTag = createDeleteEditTag()

module.exports = deleteEditTag
module.exports.createDeleteEditTag = createDeleteEditTag
