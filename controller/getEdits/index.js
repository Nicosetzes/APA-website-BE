const mongoose = require("mongoose")
const editsModel = require("./../../dao/models/edits")

// Filtro por tags: un edit entra si tiene alguno de los tags pedidos o, con
// `untagged`, si no tiene ninguno. Sin tags ni `untagged` devuelve todos.
const buildEditsFilter = ({ tags = [], untagged = false } = {}) => {
    const conditions = []

    if (tags.length > 0) {
        conditions.push({
            tags: {
                $in: tags.map((id) => new mongoose.Types.ObjectId(id)),
            },
        })
    }

    if (untagged) {
        conditions.push({ "tags.0": { $exists: false } })
    }

    if (conditions.length === 0) return {}
    if (conditions.length === 1) return conditions[0]
    return { $or: conditions }
}

const findEditsPage = ({ filter, skip, limit }) =>
    editsModel
        .find(filter)
        .populate("user", "name nickname")
        .populate("tags", "name")
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean()

const createGetEdits = (dependencies = {}) => {
    const countEdits =
        dependencies.countEdits ||
        ((filter) => editsModel.countDocuments(filter))
    const findEdits = dependencies.findEdits || findEditsPage

    return async (req, res) => {
        const { page, limit, tags, untagged } = req.query
        const filter = buildEditsFilter({ tags, untagged })
        const skip = (page - 1) * limit
        const [totalEdits, edits] = await Promise.all([
            countEdits(filter),
            findEdits({ filter, skip, limit }),
        ])
        const totalPages = Math.ceil(totalEdits / limit)

        return res.json({
            success: true,
            data: edits.map((edit) => ({ ...edit, tags: edit.tags || [] })),
            pagination: {
                currentPage: page,
                totalPages,
                totalEdits,
                editsPerPage: limit,
                hasNextPage: page < totalPages,
                hasPrevPage: page > 1,
            },
        })
    }
}

const getEdits = createGetEdits()

module.exports = getEdits
module.exports.buildEditsFilter = buildEditsFilter
module.exports.createGetEdits = createGetEdits
