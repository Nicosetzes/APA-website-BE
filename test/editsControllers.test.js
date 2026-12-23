const assert = require("node:assert/strict")
const test = require("node:test")

const { buildEditsFilter, createGetEdits } = require("../controller/getEdits")
const { createDeleteEdit } = require("../controller/deleteEdit")
const { createDeleteEditsBulk } = require("../controller/deleteEditsBulk")
const { createPatchEditsTags } = require("../controller/patchEditsTags")
const { createGetEditTags } = require("../controller/getEditTags")
const { createPostEditTag } = require("../controller/postEditTag")
const { createDeleteEditTag } = require("../controller/deleteEditTag")

const createResponse = () => ({
    body: null,
    statusCode: 200,
    status(code) {
        this.statusCode = code
        return this
    },
    json(body) {
        this.body = body
        return this
    },
})

test("get edits uses validated pagination and stable response metadata", async () => {
    let pagination
    let countedFilter
    const controller = createGetEdits({
        countEdits: async (filter) => {
            countedFilter = filter
            return 120
        },
        findEdits: async (options) => {
            pagination = options
            return [{ _id: "edit" }]
        },
    })

    const response = createResponse()
    await controller({ query: { page: 2, limit: 50, tags: [] } }, response)

    assert.deepEqual(pagination, { filter: {}, skip: 50, limit: 50 })
    assert.deepEqual(countedFilter, {})
    assert.deepEqual(response.body.data, [{ _id: "edit", tags: [] }])
    assert.deepEqual(response.body.pagination, {
        currentPage: 2,
        totalPages: 3,
        totalEdits: 120,
        editsPerPage: 50,
        hasNextPage: true,
        hasPrevPage: true,
    })
})

test("get edits propagates persistence failures to the central handler", async () => {
    const expectedError = new Error("Mongo failed")
    const controller = createGetEdits({
        countEdits: async () => {
            throw expectedError
        },
        findEdits: async () => [],
    })

    await assert.rejects(
        controller({ query: { page: 1, limit: 9 } }, createResponse()),
        expectedError
    )
})

test("delete edit removes Mongo reference even if Cloudinary fails", async () => {
    const logs = []
    let deletedId
    const controller = createDeleteEdit({
        destroyAsset: async () => {
            throw new Error("Provider details must not be logged")
        },
        deleteEditById: async (id) => {
            deletedId = id
        },
        logger: { error: (event, fields) => logs.push({ event, fields }) },
    })
    const response = createResponse()

    await controller(
        {
            params: { id: "edit-id" },
            edit: { public_id: "edits/private-id" },
            requestId: "request-id",
        },
        response
    )

    assert.equal(deletedId, "edit-id")
    assert.deepEqual(logs, [
        {
            event: "cloudinary_delete_failed",
            fields: { requestId: "request-id" },
        },
    ])
    assert.equal(JSON.stringify(logs).includes("private-id"), false)
    assert.equal(response.body.deletedId, "edit-id")
})

test("delete edit propagates Mongo failures", async () => {
    const expectedError = new Error("Mongo failed")
    const controller = createDeleteEdit({
        destroyAsset: async () => {},
        deleteEditById: async () => {
            throw expectedError
        },
        logger: { error: () => {} },
    })

    await assert.rejects(
        controller(
            {
                params: { id: "edit-id" },
                edit: { public_id: "edits/id" },
            },
            createResponse()
        ),
        expectedError
    )
})

const TAG_A = "aaaaaaaaaaaaaaaaaaaaaaaa"
const TAG_B = "bbbbbbbbbbbbbbbbbbbbbbbb"
const EDIT_1 = "111111111111111111111111"
const EDIT_2 = "222222222222222222222222"
const EDIT_3 = "333333333333333333333333"

const runInline = async (work) => work("session")

test("edits filter matches any requested tag and optionally untagged edits", () => {
    assert.deepEqual(buildEditsFilter({ tags: [], untagged: false }), {})

    const byTags = buildEditsFilter({ tags: [TAG_A, TAG_B] })
    assert.deepEqual(byTags.tags.$in.map(String), [TAG_A, TAG_B])

    assert.deepEqual(buildEditsFilter({ untagged: true }), {
        "tags.0": { $exists: false },
    })

    const both = buildEditsFilter({ tags: [TAG_A], untagged: true })
    assert.equal(both.$or.length, 2)
    assert.deepEqual(both.$or[0].tags.$in.map(String), [TAG_A])
    assert.deepEqual(both.$or[1], { "tags.0": { $exists: false } })
})

test("bulk delete removes Cloudinary assets in batches and reports missing ids", async () => {
    const destroyed = []
    let deletedIds
    const controller = createDeleteEditsBulk({
        findEdits: async () => [
            { _id: EDIT_1, public_id: "edits/one" },
            { _id: EDIT_2, public_id: "edits/two" },
        ],
        destroyAssets: async (publicIds) => {
            destroyed.push(publicIds)
        },
        deleteEdits: async (ids) => {
            deletedIds = ids
        },
        logger: { error: () => assert.fail("nothing should be logged") },
    })

    const response = createResponse()
    await controller({ body: { ids: [EDIT_1, EDIT_2, EDIT_3] } }, response)

    assert.deepEqual(destroyed, [["edits/one", "edits/two"]])
    assert.deepEqual(deletedIds, [EDIT_1, EDIT_2])
    assert.deepEqual(response.body, {
        success: true,
        deletedCount: 2,
        deletedIds: [EDIT_1, EDIT_2],
        notFoundIds: [EDIT_3],
    })
})

test("bulk delete splits Cloudinary calls in batches of 100", async () => {
    const edits = Array.from({ length: 250 }, (_, index) => ({
        _id: String(index).padStart(24, "0"),
        public_id: `edits/${index}`,
    }))
    const batchSizes = []
    const controller = createDeleteEditsBulk({
        findEdits: async () => edits,
        destroyAssets: async (publicIds) => {
            batchSizes.push(publicIds.length)
        },
        deleteEdits: async () => {},
    })

    await controller(
        { body: { ids: edits.map(({ _id }) => _id) } },
        createResponse()
    )

    assert.deepEqual(batchSizes, [100, 100, 50])
})

test("bulk delete still removes Mongo references when Cloudinary fails", async () => {
    const logs = []
    let deletedIds
    const controller = createDeleteEditsBulk({
        findEdits: async () => [{ _id: EDIT_1, public_id: "edits/private" }],
        destroyAssets: async () => {
            throw new Error("Provider details must not be logged")
        },
        deleteEdits: async (ids) => {
            deletedIds = ids
        },
        logger: { error: (event, fields) => logs.push({ event, fields }) },
    })

    const response = createResponse()
    await controller(
        { body: { ids: [EDIT_1] }, requestId: "request-id" },
        response
    )

    assert.deepEqual(deletedIds, [EDIT_1])
    assert.deepEqual(logs, [
        {
            event: "cloudinary_bulk_delete_failed",
            fields: {
                requestId: "request-id",
                failedBatches: 1,
                totalBatches: 1,
            },
        },
    ])
    assert.equal(JSON.stringify(logs).includes("private"), false)
    assert.equal(response.body.deletedCount, 1)
})

test("bulk delete skips writes when none of the edits exist", async () => {
    const controller = createDeleteEditsBulk({
        findEdits: async () => [],
        destroyAssets: async () => assert.fail("no assets to delete"),
        deleteEdits: async () => assert.fail("no edits to delete"),
    })

    const response = createResponse()
    await controller({ body: { ids: [EDIT_1] } }, response)

    assert.deepEqual(response.body, {
        success: true,
        deletedCount: 0,
        deletedIds: [],
        notFoundIds: [EDIT_1],
    })
})

test("patch edits tags checks that added tags exist before updating", async () => {
    let updated
    const controller = createPatchEditsTags({
        countTags: async (ids, session) => {
            assert.equal(session, "session")
            return ids.length
        },
        updateTags: async (change, session) => {
            assert.equal(session, "session")
            updated = change
            return { matchedCount: 2, modifiedCount: 3 }
        },
        withTransaction: runInline,
    })

    const body = { ids: [EDIT_1, EDIT_2], add: [TAG_A], remove: [TAG_B] }
    const response = createResponse()
    await controller({ body }, response)

    assert.deepEqual(updated, body)
    assert.deepEqual(response.body, {
        success: true,
        matchedCount: 2,
        modifiedCount: 3,
    })
})

test("patch edits tags rejects tags that no longer exist", async () => {
    const controller = createPatchEditsTags({
        countTags: async () => 0,
        updateTags: async () => assert.fail("must not update"),
        withTransaction: runInline,
    })

    await assert.rejects(
        controller(
            { body: { ids: [EDIT_1], add: [TAG_A], remove: [] } },
            createResponse()
        ),
        { status: 404, code: "EDIT_TAG_NOT_FOUND" }
    )
})

test("patch edits tags only removing does not look tags up", async () => {
    const controller = createPatchEditsTags({
        countTags: async () => assert.fail("removing needs no lookup"),
        updateTags: async () => ({ matchedCount: 1, modifiedCount: 1 }),
        withTransaction: runInline,
    })

    const response = createResponse()
    await controller(
        { body: { ids: [EDIT_1], add: [], remove: [TAG_A] } },
        response
    )

    assert.equal(response.body.modifiedCount, 1)
})

test("get edit tags joins edit counts and reports untagged edits", async () => {
    const controller = createGetEditTags({
        findTags: async () => [
            { _id: TAG_A, name: "Duplicados" },
            { _id: TAG_B, name: "Goles" },
        ],
        countEditsByTag: async () => [{ _id: TAG_A, count: 4 }],
        countUntaggedEdits: async () => 7,
    })

    const response = createResponse()
    await controller({}, response)

    assert.deepEqual(response.body, {
        success: true,
        data: [
            { _id: TAG_A, name: "Duplicados", editCount: 4 },
            { _id: TAG_B, name: "Goles", editCount: 0 },
        ],
        untaggedCount: 7,
    })
})

test("post edit tag creates the tag and answers 201", async () => {
    const controller = createPostEditTag({
        createTag: async (name) => ({ _id: TAG_A, name }),
    })

    const response = createResponse()
    await controller({ body: { name: "Goles" } }, response)

    assert.equal(response.statusCode, 201)
    assert.deepEqual(response.body, {
        success: true,
        data: { _id: TAG_A, name: "Goles", editCount: 0 },
    })
})

test("post edit tag maps duplicate names to 409", async () => {
    const controller = createPostEditTag({
        createTag: async () => {
            const error = new Error("E11000 duplicate key")
            error.code = 11000
            throw error
        },
    })

    await assert.rejects(
        controller({ body: { name: "goles" } }, createResponse()),
        { status: 409, code: "EDIT_TAG_DUPLICATE" }
    )
})

test("post edit tag propagates other persistence failures", async () => {
    const expectedError = new Error("Mongo failed")
    const controller = createPostEditTag({
        createTag: async () => {
            throw expectedError
        },
    })

    await assert.rejects(
        controller({ body: { name: "Goles" } }, createResponse()),
        expectedError
    )
})

test("delete edit tag unassigns it inside the transaction", async () => {
    let deleted
    const controller = createDeleteEditTag({
        deleteTag: async (id, session) => {
            assert.equal(session, "session")
            deleted = id
            return { removedFromEdits: 5 }
        },
        withTransaction: runInline,
    })

    const response = createResponse()
    await controller({ params: { id: TAG_A } }, response)

    assert.equal(deleted, TAG_A)
    assert.deepEqual(response.body, {
        success: true,
        deletedId: TAG_A,
        removedFromEdits: 5,
    })
})

test("delete edit tag answers 404 when the tag does not exist", async () => {
    const controller = createDeleteEditTag({
        deleteTag: async () => null,
        withTransaction: runInline,
    })

    await assert.rejects(
        controller({ params: { id: TAG_A } }, createResponse()),
        { status: 404, code: "EDIT_TAG_NOT_FOUND" }
    )
})
