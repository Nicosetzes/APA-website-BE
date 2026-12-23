const editTagsModel = require("./../../dao/models/editTags")
const { HttpError } = require("../../middleware/httpErrors")

const MONGO_DUPLICATE_KEY = 11000

// POST /api/edit-tags: crea un tag compartido. El nombre es único sin
// distinguir mayúsculas ni espacios repetidos (índice sobre `normalizedName`).
const createPostEditTag = (dependencies = {}) => {
    const createTag =
        dependencies.createTag || ((name) => editTagsModel.create({ name }))

    return async (req, res) => {
        let tag
        try {
            tag = await createTag(req.body.name)
        } catch (cause) {
            if (cause?.code === MONGO_DUPLICATE_KEY) {
                throw new HttpError(
                    409,
                    "EDIT_TAG_DUPLICATE",
                    "Ya existe un tag con ese nombre",
                    [],
                    { cause }
                )
            }
            throw cause
        }

        return res.status(201).json({
            success: true,
            data: { _id: tag._id, name: tag.name, editCount: 0 },
        })
    }
}

const postEditTag = createPostEditTag()

module.exports = postEditTag
module.exports.createPostEditTag = createPostEditTag
