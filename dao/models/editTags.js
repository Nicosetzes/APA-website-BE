const mongoose = require("mongoose")

const collection = "editTags"

const EDIT_TAG_NAME_MAX_LENGTH = 40

// Clave de unicidad: el nombre en minúsculas y con los espacios internos
// colapsados, así "Goles" y "  goles " no conviven como tags distintos.
const normalizeEditTagName = (name) =>
    String(name ?? "")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase()

const editTagSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
            minlength: 1,
            maxlength: EDIT_TAG_NAME_MAX_LENGTH,
        },
        normalizedName: {
            type: String,
            required: true,
        },
    },
    { collection, timestamps: true }
)

editTagSchema.pre("validate", function setNormalizedName(next) {
    if (typeof this.name === "string") {
        this.name = this.name.replace(/\s+/g, " ")
        this.normalizedName = normalizeEditTagName(this.name)
    }
    next()
})

editTagSchema.index(
    { normalizedName: 1 },
    { unique: true, name: "uniq_edit_tag_normalized_name_v1" }
)

module.exports = mongoose.model(collection, editTagSchema)
module.exports.EDIT_TAG_NAME_MAX_LENGTH = EDIT_TAG_NAME_MAX_LENGTH
module.exports.normalizeEditTagName = normalizeEditTagName
