const editsModel = require("./../../dao/models/edits")
const cloudinary = require("../../cloudinary")
const logger = require("../../utils/logger")

// La Admin API de Cloudinary acepta hasta 100 public_ids por llamada.
const CLOUDINARY_DELETE_BATCH_SIZE = 100

const chunk = (items, size) => {
    const chunks = []
    for (let index = 0; index < items.length; index += size) {
        chunks.push(items.slice(index, index + size))
    }
    return chunks
}

// POST /api/edits/bulk-delete: borra varios edits de una vez. Igual que el
// borrado individual, primero intenta borrar las imágenes en Cloudinary y,
// aunque eso falle, borra las referencias en Mongo (el fallo queda logueado).
// Los ids que ya no existen se informan en `notFoundIds` sin cortar el resto.
const createDeleteEditsBulk = (dependencies = {}) => {
    const findEdits =
        dependencies.findEdits ||
        ((ids) =>
            editsModel
                .find({ _id: { $in: ids } })
                .select("_id public_id")
                .lean())
    const destroyAssets =
        dependencies.destroyAssets ||
        ((publicIds) => cloudinary.api.delete_resources(publicIds))
    const deleteEdits =
        dependencies.deleteEdits ||
        ((ids) => editsModel.deleteMany({ _id: { $in: ids } }))
    const requestLogger = dependencies.logger || logger

    return async (req, res) => {
        const { ids } = req.body
        const edits = await findEdits(ids)
        const foundIds = edits.map((edit) => String(edit._id))
        const foundIdSet = new Set(foundIds)
        const notFoundIds = ids.filter((id) => !foundIdSet.has(id))

        if (foundIds.length > 0) {
            const publicIds = edits.map((edit) => edit.public_id)
            const batches = chunk(publicIds, CLOUDINARY_DELETE_BATCH_SIZE)
            const results = await Promise.allSettled(
                batches.map((batch) => destroyAssets(batch))
            )
            const failedBatches = results.filter(
                ({ status }) => status === "rejected"
            ).length

            if (failedBatches > 0) {
                requestLogger.error("cloudinary_bulk_delete_failed", {
                    requestId: req.requestId || null,
                    failedBatches,
                    totalBatches: batches.length,
                })
            }

            await deleteEdits(foundIds)
        }

        return res.json({
            success: true,
            deletedCount: foundIds.length,
            deletedIds: foundIds,
            notFoundIds,
        })
    }
}

const deleteEditsBulk = createDeleteEditsBulk()

module.exports = deleteEditsBulk
module.exports.CLOUDINARY_DELETE_BATCH_SIZE = CLOUDINARY_DELETE_BATCH_SIZE
module.exports.createDeleteEditsBulk = createDeleteEditsBulk
