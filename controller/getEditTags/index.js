const editsModel = require("./../../dao/models/edits")
const editTagsModel = require("./../../dao/models/editTags")

const findTags = () =>
    editTagsModel
        .find()
        .select("_id name")
        .collation({ locale: "es", strength: 1 })
        .sort({ name: 1 })
        .lean()

const countEditsByTag = () =>
    editsModel.aggregate([
        { $unwind: "$tags" },
        { $group: { _id: "$tags", count: { $sum: 1 } } },
    ])

const countUntaggedEdits = () =>
    editsModel.countDocuments({ "tags.0": { $exists: false } })

// GET /api/edit-tags: lista los tags (compartidos por todos los usuarios)
// ordenados por nombre, con la cantidad de edits de cada uno para el filtro.
const createGetEditTags = (dependencies = {}) => {
    const listTags = dependencies.findTags || findTags
    const countByTag = dependencies.countEditsByTag || countEditsByTag
    const countUntagged = dependencies.countUntaggedEdits || countUntaggedEdits

    return async (req, res) => {
        const [tags, counts, untaggedCount] = await Promise.all([
            listTags(),
            countByTag(),
            countUntagged(),
        ])
        const countById = new Map(
            counts.map(({ _id, count }) => [String(_id), count])
        )

        return res.json({
            success: true,
            data: tags.map((tag) => ({
                _id: tag._id,
                name: tag.name,
                editCount: countById.get(String(tag._id)) || 0,
            })),
            untaggedCount,
        })
    }
}

const getEditTags = createGetEditTags()

module.exports = getEditTags
module.exports.createGetEditTags = createGetEditTags
