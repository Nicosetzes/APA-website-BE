const mongoose = require("mongoose")

const collection = "year-reviews"

const generationSchema = new mongoose.Schema(
    {
        model: { type: String, required: true, trim: true, maxlength: 100 },
        promptVersion: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100,
        },
        contextVersion: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100,
        },
        ratingVersion: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100,
        },
        drawModelVersion: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100,
        },
        contextHash: {
            type: String,
            required: true,
            trim: true,
            maxlength: 100,
        },
    },
    { _id: false }
)

// D13: un documento por año. `data` es el contexto que calculó el BE al guardar
// (n8n nunca manda números) y `narrative` son los textos del modelo.
const yearReviewSchema = new mongoose.Schema(
    {
        year: { type: Number, required: true },
        isPreview: { type: Boolean, required: true },
        period: { type: Object },
        contextVersion: { type: String, trim: true },
        data: { type: Object, required: true },
        narrative: {
            awards: { type: Object },
            players: { type: Array },
        },
        generation: { type: generationSchema, required: true },
        revision: { type: Number, min: 1 },
        createdAt: { type: Date, required: true },
    },
    { collection, timestamps: { createdAt: false, updatedAt: true } }
)

yearReviewSchema.index(
    { year: 1 },
    { unique: true, name: "uniq_year_review_year_v1" }
)

module.exports = mongoose.model(collection, yearReviewSchema)
