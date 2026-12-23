import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

process.env.CSRF_SECRET = "test-only-csrf-secret-0123456789-abcdefgh";
process.env.FRONTEND_URL = "https://plaza-frontend.test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/plaza_test";

const [
  { Post },
  { deletePost, listPosts, updatePost },
  {
    createPostSchema,
    decodePostCursor,
    postPaginationSchema,
    updatePostSchema,
  },
  {
    createPostController,
    deletePostController,
    listPostsController,
    updatePostController,
  },
  { default: postRoutes },
  { default: app },
] = await Promise.all([
  import("../dist/models/Post.js"),
  import("../dist/services/postService.js"),
  import("../dist/validators/postValidator.js"),
  import("../dist/controllers/postController.js"),
  import("../dist/routes/postRoutes.js"),
  import("../dist/app.js"),
]);

function createResponse() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

function makePost({ id, authorId, authorName, content, createdAt, updatedAt, hasBeenEdited = false }) {
  return {
    _id: new mongoose.Types.ObjectId(id),
    author: {
      _id: new mongoose.Types.ObjectId(authorId),
      name: authorName,
      credentialHash: "must-not-be-exposed",
      username: "private-username",
    },
    content,
    createdAt,
    updatedAt,
    hasBeenEdited,
  };
}

function makeLookupQuery(result) {
  return {
    select() {
      return this;
    },
    populate() {
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    },
  };
}

test("post schemas trim content, enforce its bounds, and reject extra identity fields", () => {
  assert.deepEqual(createPostSchema.parse({ content: "  hola  " }), {
    content: "hola",
  });
  assert.deepEqual(updatePostSchema.parse({ content: "texto" }), {
    content: "texto",
  });

  for (const content of ["", "   "]) {
    assert.equal(createPostSchema.safeParse({ content }).success, false);
  }
  assert.equal(createPostSchema.safeParse({ content: "x".repeat(501) }).success, false);
  assert.equal(createPostSchema.safeParse({ content: "ok", author: "forged" }).success, false);
  assert.equal(updatePostSchema.safeParse({ content: "ok", participantId: "forged" }).success, false);
});

test("creation uses the authenticated participant and returns a safe DTO", async (t) => {
  const originalSave = Post.prototype.save;
  const participantId = new mongoose.Types.ObjectId();
  let savedPost;

  Post.prototype.save = async function () {
    savedPost = this;
    this.createdAt = new Date("2026-01-01T00:00:00.000Z");
    this.updatedAt = this.createdAt;
    return this;
  };
  t.after(() => {
    Post.prototype.save = originalSave;
  });

  const res = createResponse();
  await createPostController(
    {
      participant: { id: participantId.toString(), name: "Session Name" },
      validatedBody: { content: "public content" },
    },
    res,
    (error) => {
      throw error;
    }
  );

  assert.equal(res.statusCode, 201);
  assert.equal(savedPost.author.toString(), participantId.toString());
  assert.equal(savedPost.hasBeenEdited, false);
  assert.deepEqual(Object.keys(res.body.data).sort(), [
    "authorId",
    "authorName",
    "content",
    "createdAt",
    "id",
    "updatedAt",
  ]);
  assert.equal(res.body.data.authorId, participantId.toString());
  assert.equal(res.body.data.authorName, "Session Name");
  assert.equal(res.body.data.updatedAt, null);
  assert.equal(JSON.stringify(res.body).includes("credentialHash"), false);
  assert.equal(JSON.stringify(res.body).includes("private-username"), false);
});

test("listing sorts by date and id and continues with a stable cursor", async (t) => {
  const originalFind = Post.find;
  const firstDate = new Date("2026-01-02T00:00:00.000Z");
  const secondDate = new Date("2026-01-01T00:00:00.000Z");
  const firstPageRows = [
    makePost({
      id: "000000000000000000000003",
      authorId: "000000000000000000000010",
      authorName: "Newest",
      content: "one",
      createdAt: firstDate,
      updatedAt: firstDate,
    }),
    makePost({
      id: "000000000000000000000002",
      authorId: "000000000000000000000011",
      authorName: "Second",
      content: "two",
      createdAt: firstDate,
      updatedAt: firstDate,
    }),
    makePost({
      id: "000000000000000000000001",
      authorId: "000000000000000000000012",
      authorName: "Older",
      content: "three",
      createdAt: secondDate,
      updatedAt: secondDate,
    }),
  ];
  const calls = [];
  let currentRows = firstPageRows;

  Post.find = (filter) => {
    const call = { filter };
    calls.push(call);
    return {
      select() {
        return this;
      },
      sort(value) {
        call.sort = value;
        return this;
      },
      limit(value) {
        call.limit = value;
        return this;
      },
      populate() {
        return this;
      },
      lean() {
        return Promise.resolve(currentRows);
      },
    };
  };
  t.after(() => {
    Post.find = originalFind;
  });

  const firstPage = await listPosts({ limit: 2 });
  assert.deepEqual(calls[0].sort, { createdAt: -1, _id: -1 });
  assert.equal(calls[0].limit, 3);
  assert.deepEqual(firstPage.posts.map((post) => post.id), [
    "000000000000000000000003",
    "000000000000000000000002",
  ]);
  assert.equal(
    decodePostCursor(firstPage.nextCursor).id,
    "000000000000000000000002"
  );

  currentRows = [firstPageRows[2]];
  const secondPage = await listPosts({ limit: 2, cursor: firstPage.nextCursor });
  assert.deepEqual(calls[1].filter.$or, [
    { createdAt: { $lt: firstDate } },
    {
      createdAt: firstDate,
      _id: {
        $lt: new mongoose.Types.ObjectId("000000000000000000000002"),
      },
    },
  ]);
  assert.equal(secondPage.posts[0].id, "000000000000000000000001");
  assert.equal(secondPage.nextCursor, null);

  await listPosts();
  assert.equal(calls[2].limit, 21);
});

test("pagination parameters are bounded and strictly validated", () => {
  assert.deepEqual(postPaginationSchema.parse({}), {});
  assert.deepEqual(postPaginationSchema.parse({ limit: "50" }), { limit: 50 });
  assert.equal(postPaginationSchema.safeParse({ limit: "51" }).success, false);
  assert.equal(postPaginationSchema.safeParse({ limit: "0" }).success, false);
  assert.equal(postPaginationSchema.safeParse({ page: "2" }).success, false);
  assert.equal(postPaginationSchema.safeParse({ cursor: "invalid" }).success, false);
});

test("editing an owned post updates only content and sets its edit timestamp", async (t) => {
  const originalFindById = Post.findById;
  const participantId = "000000000000000000000010";
  const updatedAt = new Date("2026-02-01T00:00:00.000Z");
  const post = makePost({
    id: "000000000000000000000001",
    authorId: participantId,
    authorName: "Author",
    content: "old",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  });
  post.save = async function () {
    this.updatedAt = updatedAt;
    return this;
  };
  Post.findById = () => makeLookupQuery(post);
  t.after(() => {
    Post.findById = originalFindById;
  });

  const result = await updatePost(post._id.toString(), participantId, "new");

  assert.equal(post.content, "new");
  assert.equal(post.hasBeenEdited, true);
  assert.equal(result.updatedAt, updatedAt);
  assert.equal(result.authorName, "Author");
});

test("editing a foreign or missing post returns the appropriate status", async (t) => {
  const originalFindById = Post.findById;
  const foreignPost = makePost({
    id: "000000000000000000000001",
    authorId: "000000000000000000000011",
    authorName: "Other",
    content: "text",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  Post.findById = (id) => makeLookupQuery(
    id.toString() === foreignPost._id.toString() ? foreignPost : null
  );
  t.after(() => {
    Post.findById = originalFindById;
  });

  await assert.rejects(
    updatePost(foreignPost._id.toString(), "000000000000000000000010", "new"),
    (error) => error.status === 403
  );
  await assert.rejects(
    updatePost("000000000000000000000002", "000000000000000000000010", "new"),
    (error) => error.status === 404
  );
});

test("deleting an owned post succeeds, while foreign and missing posts are rejected", async (t) => {
  const originals = { findById: Post.findById, deleteOne: Post.deleteOne };
  const participantId = "000000000000000000000010";
  const ownedPost = makePost({
    id: "000000000000000000000001",
    authorId: participantId,
    authorName: "Author",
    content: "text",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const foreignPost = makePost({
    id: "000000000000000000000002",
    authorId: "000000000000000000000011",
    authorName: "Other",
    content: "text",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const deleteCalls = [];
  Post.findById = (id) => makeLookupQuery(
    [ownedPost, foreignPost].find((post) => post._id.toString() === id.toString()) ?? null
  );
  Post.deleteOne = async (filter) => {
    deleteCalls.push(filter);
    return { deletedCount: 1 };
  };
  t.after(() => {
    Post.findById = originals.findById;
    Post.deleteOne = originals.deleteOne;
  });

  assert.deepEqual(await deletePost(ownedPost._id.toString(), participantId), {
    id: ownedPost._id.toString(),
  });
  assert.equal(deleteCalls[0].author, participantId);
  await assert.rejects(
    deletePost(foreignPost._id.toString(), participantId),
    (error) => error.status === 403
  );
  await assert.rejects(
    deletePost("000000000000000000000003", participantId),
    (error) => error.status === 404
  );
});

test("controllers return 400 for invalid pagination and expose only DTO fields", async (t) => {
  const originalFind = Post.find;
  Post.find = () => ({
    select() {
      return this;
    },
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    populate() {
      return this;
    },
    lean() {
      return Promise.resolve([
        makePost({
          id: "000000000000000000000001",
          authorId: "000000000000000000000010",
          authorName: "Public Name",
          content: "content",
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        }),
      ]);
    },
  });
  t.after(() => {
    Post.find = originalFind;
  });

  const invalid = createResponse();
  await listPostsController({ query: { limit: "100" } }, invalid, (error) => {
    throw error;
  });
  assert.equal(invalid.statusCode, 400);

  const valid = createResponse();
  await listPostsController({ query: {} }, valid, (error) => {
    throw error;
  });
  assert.equal(valid.statusCode, 200);
  assert.deepEqual(Object.keys(valid.body.data.posts[0]).sort(), [
    "authorId",
    "authorName",
    "content",
    "createdAt",
    "id",
    "updatedAt",
  ]);
  assert.equal(JSON.stringify(valid.body).includes("credentialHash"), false);
  assert.equal(JSON.stringify(valid.body).includes("private-username"), false);
});

test("post routes require authentication and validate Origin on mutations", () => {
  assert.ok(
    app.router.stack.some(
      (layer) => layer.name === "router" && layer.rawPath === "/api/posts"
    )
  );

  const routes = postRoutes.stack
    .filter((layer) => layer.route)
    .map((layer) => ({
      path: layer.route.path,
      methods: layer.route.methods,
      handlers: layer.route.stack.map((item) => item.handle.name),
    }));

  assert.deepEqual(
    routes.map(({ path, methods }) => `${Object.keys(methods).find((key) => methods[key])} ${path}`),
    ["get /", "post /", "patch /:id", "delete /:id"]
  );

  for (const route of routes) {
    const authIndex = route.handlers.indexOf("authenticateParticipant");
    assert.notEqual(authIndex, -1);
    if (!route.methods.get) {
      assert.equal(route.handlers[0], "validateOrigin");
      assert.ok(authIndex > 0);
    }
  }
});

test("delete and update controllers use the authenticated participant ID", async (t) => {
  const originals = { update: Post.findById, delete: Post.deleteOne };
  const participantId = "000000000000000000000010";
  const post = makePost({
    id: "000000000000000000000001",
    authorId: participantId,
    authorName: "Author",
    content: "text",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  post.save = async function () {
    this.updatedAt = new Date();
    return this;
  };
  Post.findById = () => makeLookupQuery(post);
  Post.deleteOne = async (filter) => ({
    deletedCount: filter.author === participantId ? 1 : 0,
  });
  t.after(() => {
    Post.findById = originals.update;
    Post.deleteOne = originals.delete;
  });

  const updated = createResponse();
  await updatePostController(
    {
      params: { id: post._id.toString() },
      participant: { id: participantId },
      validatedBody: { content: "updated" },
    },
    updated,
    (error) => {
      throw error;
    }
  );
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.body.data.authorId, participantId);

  const deleted = createResponse();
  await deletePostController(
    {
      params: { id: post._id.toString() },
      participant: { id: participantId },
    },
    deleted,
    (error) => {
      throw error;
    }
  );
  assert.equal(deleted.statusCode, 200);
});
