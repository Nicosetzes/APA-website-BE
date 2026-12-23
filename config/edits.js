// Tamaños de página que acepta GET /api/edits. El FE ofrece los mismos valores
// en su selector; 50 es el valor por defecto para revisar muchos edits de una vez.
const EDITS_PAGE_SIZES = [9, 50, 100]
const DEFAULT_EDITS_PAGE_SIZE = 50

// Máximo de edits por operación masiva (borrar o cambiar tags). La selección
// del FE se conserva entre páginas, así que puede juntar varias páginas.
const MAX_BULK_EDITS = 500

// Máximo de tags por filtro y por operación de alta/baja de tags.
const MAX_EDIT_TAGS_PER_REQUEST = 50

module.exports = {
    DEFAULT_EDITS_PAGE_SIZE,
    EDITS_PAGE_SIZES,
    MAX_BULK_EDITS,
    MAX_EDIT_TAGS_PER_REQUEST,
}
