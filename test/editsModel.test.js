const assert = require("node:assert/strict")
const test = require("node:test")
const mongoose = require("mongoose")

const editsModel = require("../dao/models/edits")
const editTagsModel = require("../dao/models/editTags")

test("edits normalize required Cloudinary strings", async () => {
    const edit = new editsModel({
        user: new mongoose.Types.ObjectId(),
        url: "  https://example.test/edit.png  ",
        public_id: "  edits/example  ",
    })

    await edit.validate()

    assert.equal(edit.url, "https://example.test/edit.png")
    assert.equal(edit.public_id, "edits/example")
})

test("edits reject missing owners and blank Cloudinary fields", () => {
    const edit = new editsModel({
        url: "   ",
        public_id: "   ",
    })

    const error = edit.validateSync()

    assert.ok(error.errors.user)
    assert.ok(error.errors.url)
    assert.ok(error.errors.public_id)
})

test("timestamps are managed only by the schema timestamps option", () => {
    assert.equal(editsModel.schema.options.timestamps, true)
    assert.ok(editsModel.schema.path("createdAt"))
    assert.ok(editsModel.schema.path("updatedAt"))
    assert.equal(editsModel.schema.path("createdAt").defaultValue, undefined)
})

test("edits default to no tags and keep tag references", async () => {
    const tagId = new mongoose.Types.ObjectId()
    const untagged = new editsModel({
        user: new mongoose.Types.ObjectId(),
        url: "https://example.test/edit.png",
        public_id: "edits/example",
    })
    const tagged = new editsModel({
        user: new mongoose.Types.ObjectId(),
        url: "https://example.test/edit.png",
        public_id: "edits/example",
        tags: [tagId],
    })

    await untagged.validate()
    await tagged.validate()

    assert.deepEqual([...untagged.tags], [])
    assert.deepEqual(tagged.tags.map(String), [String(tagId)])
    assert.ok(editsModel.schema.indexes().some(([fields]) => fields.tags === 1))
})

test("edit tags normalize names for case-insensitive uniqueness", async () => {
    const tag = new editTagsModel({ name: "  Goles   de   tiro libre " })

    await tag.validate()

    assert.equal(tag.name, "Goles de tiro libre")
    assert.equal(tag.normalizedName, "goles de tiro libre")
    assert.ok(
        editTagsModel.schema
            .indexes()
            .some(
                ([fields, options]) =>
                    fields.normalizedName === 1 && options.unique === true
            )
    )
})

test("edit tags reject blank and too long names", () => {
    const blank = new editTagsModel({ name: "   " })
    const tooLong = new editTagsModel({ name: "x".repeat(41) })

    assert.ok(blank.validateSync().errors.name)
    assert.ok(tooLong.validateSync().errors.name)
})
