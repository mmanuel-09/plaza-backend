import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

process.env.CSRF_SECRET = "test-only-csrf-secret-0123456789-abcdefgh";
process.env.FRONTEND_URL = "https://plaza-frontend.test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/plaza_test";

const [
  { Conversation },
  { Message },
  { markConversationAsRead, getUnreadSummary },
  { conversationIdParamsSchema },
  { validateParams },
  {
    markConversationAsReadController,
    getUnreadSummaryController,
  },
  { default: conversationRoutes },
  { authenticateParticipant },
  {
    unreadSummaryIpLimiter,
    unreadSummaryParticipantLimiter,
  },
] = await Promise.all([
  import("../dist/models/conversation.js"),
  import("../dist/models/message.js"),
  import("../dist/services/conversationService.js"),
  import("../dist/validators/conversationValidator.js"),
  import("../dist/middlewares/validateParams.js"),
  import("../dist/controllers/conversationController.js"),
  import("../dist/routes/conversationRoutes.js"),
  import("../dist/middlewares/authenticateParticipant.js"),
  import("../dist/middlewares/rateLimiters.js"),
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

function createQuery(result) {
  return {
    select() {
      return this;
    },
    sort() {
      return this;
    },
    lean() {
      return Promise.resolve(result);
    },
  };
}

test("conversation read marker is stored in a participant-keyed date map", () => {
  assert.equal(Conversation.schema.path("lastReadAt").instance, "Map");
  assert.equal(Conversation.schema.path("lastReadAt").$__schemaType.instance, "Date");
});

test("marking read updates only the authenticated member's timestamp", async (t) => {
  const originalUpdateOne = Conversation.updateOne;
  const conversationId = "000000000000000000000001";
  const participantId = "000000000000000000000010";
  let updateCall;

  Conversation.updateOne = async (filter, update, options) => {
    updateCall = { filter, update, options };
    return { matchedCount: 1 };
  };

  t.after(() => {
    Conversation.updateOne = originalUpdateOne;
  });

  const before = Date.now();
  const result = await markConversationAsRead(conversationId, participantId);

  assert.deepEqual(updateCall.filter, {
    _id: new mongoose.Types.ObjectId(conversationId),
    participants: new mongoose.Types.ObjectId(participantId),
  });

  assert.deepEqual(updateCall.options, { timestamps: false });
  assert.ok(updateCall.update.$set[`lastReadAt.${participantId}`] instanceof Date);
  assert.ok(updateCall.update.$set[`lastReadAt.${participantId}`].getTime() >= before);

  assert.deepEqual(result, {
    conversationId,
    lastReadAt: updateCall.update.$set[`lastReadAt.${participantId}`],
  });
});

test("non-members cannot mark a conversation as read", async (t) => {
  const originalUpdateOne = Conversation.updateOne;

  Conversation.updateOne = async () => ({ matchedCount: 0 });

  t.after(() => {
    Conversation.updateOne = originalUpdateOne;
  });

  await assert.rejects(
    markConversationAsRead(
      "000000000000000000000001",
      "000000000000000000000011"
    ),
    (error) => error.status === 404
  );
});

test("conversation read endpoint validates ObjectId params and returns the read timestamp", async (t) => {
  assert.equal(
    conversationIdParamsSchema.safeParse({ id: "invalid" }).success,
    false
  );

  const originalUpdateOne = Conversation.updateOne;

  Conversation.updateOne = async () => ({ matchedCount: 1 });

  t.after(() => {
    Conversation.updateOne = originalUpdateOne;
  });

  const req = {
    params: { id: "000000000000000000000001" },
    participant: { id: "000000000000000000000010" },
  };

  const res = createResponse();
  let middlewareError;

  validateParams(conversationIdParamsSchema)(req, res, (error) => {
    middlewareError = error;
  });

  assert.equal(middlewareError, undefined);
  assert.deepEqual(req.validatedParams, req.params);

  await markConversationAsReadController(req, res, (error) => {
    throw error;
  });

  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.body.data).sort(), [
    "conversationId",
    "lastReadAt",
  ]);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.conversationId, req.params.id);
  assert.ok(res.body.data.lastReadAt instanceof Date);
});

test("PATCH /:id/read requires Origin validation, session authentication, and parameter validation", () => {
  const route = conversationRoutes.stack.find(
    (layer) => layer.route?.path === "/:id/read"
  );

  assert.ok(route);
  assert.equal(route.route.methods.patch, true);

  assert.deepEqual(
    route.route.stack.slice(0, 2).map((layer) => layer.handle.name),
    ["validateOrigin", "authenticateParticipant"]
  );

  assert.equal(
    route.route.stack[route.route.stack.length - 1].handle,
    markConversationAsReadController
  );
});

// PRUEBAS DEL RESUMEN DE MENSAJES NO LEÍDOS

test("unread summary returns an empty result without querying messages when there are no conversations", async (t) => {
  const originalConversationFind = Conversation.find;
  const originalMessageFind = Message.find;

  const participantId = "000000000000000000000010";
  let messageFindCalled = false;

  Conversation.find = (filter) => {
    assert.deepEqual(filter, {
      participants: new mongoose.Types.ObjectId(participantId),
    });

    return createQuery([]);
  };

  Message.find = () => {
    messageFindCalled = true;
    return createQuery([]);
  };

  t.after(() => {
    Conversation.find = originalConversationFind;
    Message.find = originalMessageFind;
  });

  const result = await getUnreadSummary(participantId);

  assert.deepEqual(result, {
    totalUnread: 0,
    byConversation: {},
    unreadMessages: [],
  });

  assert.equal(messageFindCalled, false);
});

test("unread summary counts incoming messages using individual Map and object read dates", async (t) => {
  const originalConversationFind = Conversation.find;
  const originalMessageFind = Message.find;

  const participantId = "000000000000000000000010";

  const conversationOne = "000000000000000000000101";
  const conversationTwo = "000000000000000000000102";
  const conversationThree = "000000000000000000000103";

  const senderId = "000000000000000000000020";

  const readAtOne = new Date("2026-12-19T10:00:00.000Z");
  const readAtTwo = new Date("2026-12-19T11:00:00.000Z");

  const conversations = [
    {
      _id: new mongoose.Types.ObjectId(conversationOne),
      lastReadAt: {
        [participantId]: readAtOne,
      },
    },
    {
      _id: new mongoose.Types.ObjectId(conversationTwo),
      lastReadAt: new Map([
        [participantId, readAtTwo],
      ]),
    },
    {
      _id: new mongoose.Types.ObjectId(conversationThree),
      lastReadAt: {},
    },
  ];

  const messages = [
    {
      _id: new mongoose.Types.ObjectId("000000000000000000000201"),
      conversation: new mongoose.Types.ObjectId(conversationOne),
      sender: new mongoose.Types.ObjectId(senderId),
      content: "Segundo mensaje",
      createdAt: new Date("2026-12-19T10:03:00.000Z"),
    },
    {
      _id: new mongoose.Types.ObjectId("000000000000000000000202"),
      conversation: new mongoose.Types.ObjectId(conversationOne),
      sender: new mongoose.Types.ObjectId(senderId),
      content: "Primer mensaje",
      createdAt: new Date("2026-12-19T10:02:00.000Z"),
    },
    {
      _id: new mongoose.Types.ObjectId("000000000000000000000203"),
      conversation: new mongoose.Types.ObjectId(conversationTwo),
      sender: new mongoose.Types.ObjectId(senderId),
      content: "Mensaje en segunda conversación",
      createdAt: new Date("2026-12-19T11:02:00.000Z"),
    },
    {
      _id: new mongoose.Types.ObjectId("000000000000000000000204"),
      conversation: new mongoose.Types.ObjectId(conversationThree),
      sender: new mongoose.Types.ObjectId(senderId),
      content: "Mensaje sin fecha de lectura",
      createdAt: new Date("2026-12-19T12:00:00.000Z"),
    },
  ];

  let messageFilter;

  Conversation.find = (filter) => {
    assert.deepEqual(filter, {
      participants: new mongoose.Types.ObjectId(participantId),
    });

    return createQuery(conversations);
  };

  Message.find = (filter) => {
    messageFilter = filter;
    return createQuery(messages);
  };

  t.after(() => {
    Conversation.find = originalConversationFind;
    Message.find = originalMessageFind;
  });

  const result = await getUnreadSummary(participantId);

  assert.equal(messageFilter.$or.length, 3);

  for (let i = 0; i < 3; i += 1) {
    assert.equal(
      messageFilter.$or[i].sender.$ne.toString(),
      participantId
    );
  }

  assert.deepEqual(messageFilter.$or[0].createdAt, {
    $gt: readAtOne,
  });

  assert.deepEqual(messageFilter.$or[1].createdAt, {
    $gt: readAtTwo,
  });

  assert.equal("createdAt" in messageFilter.$or[2], false);

  assert.equal(result.totalUnread, 4);

  assert.deepEqual(result.byConversation, {
    [conversationOne]: 2,
    [conversationTwo]: 1,
    [conversationThree]: 1,
  });

  assert.equal(result.unreadMessages.length, 4);

  assert.equal(
    result.unreadMessages[0].conversationId,
    conversationOne
  );

  assert.equal(
    result.unreadMessages[0].senderId,
    senderId
  );

  assert.equal(
    result.unreadMessages[0].content,
    "Segundo mensaje"
  );
});

test("unread summary rejects an invalid participant identifier", async () => {
  await assert.rejects(
    getUnreadSummary("invalid"),
    (error) => error.status === 400
  );
});

test("unread summary controller uses the authenticated participant instead of a client-supplied userId", async (t) => {
  const originalConversationFind = Conversation.find;

  const authenticatedId = "000000000000000000000010";
  const otherId = "000000000000000000000020";

  let conversationFilter;

  Conversation.find = (filter) => {
    conversationFilter = filter;
    return createQuery([]);
  };

  t.after(() => {
    Conversation.find = originalConversationFind;
  });

  const req = {
    participant: { id: authenticatedId },
    query: { userId: otherId },
    body: { userId: otherId },
  };

  const res = createResponse();

  await getUnreadSummaryController(req, res, (error) => {
    throw error;
  });

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);

  assert.deepEqual(conversationFilter, {
    participants: new mongoose.Types.ObjectId(authenticatedId),
  });

  assert.deepEqual(res.body.data, {
    totalUnread: 0,
    byConversation: {},
    unreadMessages: [],
  });
});

test("GET /unread-summary requires both rate limiters and authentication before GET /:id", () => {
  const layers = conversationRoutes.stack;

  const summaryIndex = layers.findIndex(
    (layer) => layer.route?.path === "/unread-summary"
  );

  const conversationIdIndex = layers.findIndex(
    (layer) => layer.route?.path === "/:id"
  );

  assert.ok(summaryIndex !== -1);
  assert.ok(conversationIdIndex !== -1);
  assert.ok(summaryIndex < conversationIdIndex);

  const route = layers[summaryIndex];

  assert.equal(route.route.methods.get, true);

  const handlers = route.route.stack.map(
    (layer) => layer.handle
  );

  assert.equal(handlers.length, 4);
  assert.strictEqual(handlers[0], unreadSummaryIpLimiter);
  assert.strictEqual(handlers[1], authenticateParticipant);
  assert.strictEqual(handlers[2], unreadSummaryParticipantLimiter);
  assert.strictEqual(handlers[3], getUnreadSummaryController);
});