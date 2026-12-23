
import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

process.env.CSRF_SECRET = "test-only-csrf-secret-0123456789-abcdefgh";
process.env.FRONTEND_URL = "https://plaza-frontend.test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/plaza_test";

const [
  { Conversation },
  { Message },
  { deleteMessage, createMessage },
  { deleteMessageController },
  { messageIdParamsSchema },
  { default: messageRoutes },
  { default: app },
] = await Promise.all([
  import("../dist/models/conversation.js"),
  import("../dist/models/message.js"),
  import("../dist/services/messageService.js"),
  import("../dist/controllers/messageController.js"),
  import("../dist/validators/messageParamsValidator.js"),
  import("../dist/routes/messageRoutes.js"),
  import("../dist/app.js"),
]);

const PARTICIPANT_A = "000000000000000000000010";
const PARTICIPANT_B = "000000000000000000000011";
const CONVERSATION_ID = "000000000000000000000020";
const MESSAGE_ID = "000000000000000000000030";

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

function makeMessage({
  id = MESSAGE_ID,
  conversationId = CONVERSATION_ID,
  senderId = PARTICIPANT_A,
  createdAt = new Date("2026-01-01T00:00:00.000Z"),
} = {}) {
  return {
    _id: new mongoose.Types.ObjectId(id),
    conversation: new mongoose.Types.ObjectId(conversationId),
    sender: new mongoose.Types.ObjectId(senderId),
    content: "Mensaje de prueba",
    createdAt,
  };
}

function makeConversation({
  id = CONVERSATION_ID,
  participants = [PARTICIPANT_A, PARTICIPANT_B],
} = {}) {
  return {
    _id: new mongoose.Types.ObjectId(id),
    participants: participants.map(
      (participantId) => new mongoose.Types.ObjectId(participantId)
    ),
  };
}

function makeQuery(result, calls = {}) {
  return {
    sort(value) {
      calls.sort = value;
      return this;
    },
    select(value) {
      calls.select = value;
      return this;
    },
    session(value) {
      calls.session = value;
      return this;
    },
    lean() {
      return Promise.resolve(result);
    },
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    },
  };
}

function installSessionMock(t, calls = {}) {
  const originalStartSession = mongoose.startSession;

  const session = {
    async withTransaction(callback) {
      calls.transactionStarted = true;
      return callback();
    },
    async endSession() {
      calls.sessionEnded = true;
    },
  };

  mongoose.startSession = async () => {
    calls.sessionCreated = true;
    return session;
  };

  t.after(() => {
    mongoose.startSession = originalStartSession;
  });

  return session;
}

test("message ID schema accepts valid IDs and rejects invalid parameters", () => {
  assert.equal(
    messageIdParamsSchema.safeParse({ id: MESSAGE_ID }).success,
    true
  );

  assert.equal(
    messageIdParamsSchema.safeParse({ id: "invalid" }).success,
    false
  );

  assert.equal(
    messageIdParamsSchema.safeParse({
      id: MESSAGE_ID,
      extra: true,
    }).success,
    false
  );
});

test("the sender can delete their message and lastMessageAt is recalculated inside a transaction", async (t) => {
  const originals = {
    findById: Message.findById,
    findOne: Message.findOne,
    deleteOne: Message.deleteOne,
    conversationFindOne: Conversation.findOne,
    conversationUpdateOne: Conversation.updateOne,
  };

  const calls = {};
  const session = installSessionMock(t, calls);
  const message = makeMessage();
  const conversation = makeConversation();
  const previousDate = new Date("2025-12-31T23:00:00.000Z");

  Message.findById = (id) => {
    calls.messageId = id;
    return makeQuery(message);
  };

  Conversation.findOne = (filter) => {
    calls.conversationFilter = filter;
    return makeQuery(conversation);
  };

  Message.deleteOne = async (filter, options) => {
    calls.deleteFilter = filter;
    calls.deleteOptions = options;
    return { deletedCount: 1 };
  };

  Message.findOne = (filter) => {
    calls.latestFilter = filter;
    return makeQuery({ createdAt: previousDate }, calls);
  };

  Conversation.updateOne = async (filter, update, options) => {
    calls.updateFilter = filter;
    calls.update = update;
    calls.updateOptions = options;
    return { modifiedCount: 1 };
  };

  t.after(() => {
    Message.findById = originals.findById;
    Message.findOne = originals.findOne;
    Message.deleteOne = originals.deleteOne;
    Conversation.findOne = originals.conversationFindOne;
    Conversation.updateOne = originals.conversationUpdateOne;
  });

  const result = await deleteMessage(MESSAGE_ID, PARTICIPANT_A);

  assert.deepEqual(result, { id: MESSAGE_ID });
  assert.equal(calls.sessionCreated, true);
  assert.equal(calls.transactionStarted, true);
  assert.equal(calls.sessionEnded, true);

  assert.equal(calls.deleteFilter.sender.toString(), PARTICIPANT_A);
  assert.equal(calls.deleteFilter.conversation.toString(), CONVERSATION_ID);
  assert.equal(calls.deleteOptions.session, session);

  assert.equal(calls.sort.createdAt, -1);
  assert.equal(calls.sort._id, -1);
  assert.equal(calls.update.$set.lastMessageAt, previousDate);
  assert.equal(calls.updateOptions.session, session);
  assert.equal(calls.session, session);
});

test("deleting the only remaining message sets lastMessageAt to null", async (t) => {
  const originals = {
    findById: Message.findById,
    findOne: Message.findOne,
    deleteOne: Message.deleteOne,
    conversationFindOne: Conversation.findOne,
    conversationUpdateOne: Conversation.updateOne,
  };

  installSessionMock(t);

  Message.findById = () => makeQuery(makeMessage());
  Conversation.findOne = () => makeQuery(makeConversation());
  Message.deleteOne = async () => ({ deletedCount: 1 });
  Message.findOne = () => makeQuery(null);

  Conversation.updateOne = async (filter, update) => {
    assert.equal(update.$set.lastMessageAt, null);
    return { modifiedCount: 1 };
  };

  t.after(() => {
    Message.findById = originals.findById;
    Message.findOne = originals.findOne;
    Message.deleteOne = originals.deleteOne;
    Conversation.findOne = originals.conversationFindOne;
    Conversation.updateOne = originals.conversationUpdateOne;
  });

  const result = await deleteMessage(MESSAGE_ID, PARTICIPANT_A);

  assert.deepEqual(result, { id: MESSAGE_ID });
});

test("a failed delete returns 404 and does not update the conversation", async (t) => {
  const originals = {
    findById: Message.findById,
    deleteOne: Message.deleteOne,
    conversationFindOne: Conversation.findOne,
    conversationUpdateOne: Conversation.updateOne,
  };

  installSessionMock(t);

  Message.findById = () => makeQuery(makeMessage());
  Conversation.findOne = () => makeQuery(makeConversation());
  Message.deleteOne = async () => ({ deletedCount: 0 });

  let updateCalled = false;

  Conversation.updateOne = async () => {
    updateCalled = true;
    return { modifiedCount: 1 };
  };

  t.after(() => {
    Message.findById = originals.findById;
    Message.deleteOne = originals.deleteOne;
    Conversation.findOne = originals.conversationFindOne;
    Conversation.updateOne = originals.conversationUpdateOne;
  });

  await assert.rejects(
    deleteMessage(MESSAGE_ID, PARTICIPANT_A),
    (error) => error.status === 404
  );

  assert.equal(updateCalled, false);
});

test("a participant cannot delete another participant's message", async (t) => {
  const originals = {
    findById: Message.findById,
    deleteOne: Message.deleteOne,
    conversationFindOne: Conversation.findOne,
  };

  installSessionMock(t);

  Message.findById = () =>
    makeQuery(makeMessage({ senderId: PARTICIPANT_B }));

  Conversation.findOne = () => makeQuery(makeConversation());

  let deleteCalled = false;

  Message.deleteOne = async () => {
    deleteCalled = true;
    return { deletedCount: 1 };
  };

  t.after(() => {
    Message.findById = originals.findById;
    Message.deleteOne = originals.deleteOne;
    Conversation.findOne = originals.conversationFindOne;
  });

  await assert.rejects(
    deleteMessage(MESSAGE_ID, PARTICIPANT_A),
    (error) => error.status === 403
  );

  assert.equal(deleteCalled, false);
});

test("a missing message returns 404", async (t) => {
  const originalFindById = Message.findById;

  installSessionMock(t);
  Message.findById = () => makeQuery(null);

  t.after(() => {
    Message.findById = originalFindById;
  });

  await assert.rejects(
    deleteMessage(MESSAGE_ID, PARTICIPANT_A),
    (error) => error.status === 404
  );
});

test("a participant without access to the conversation cannot delete its message", async (t) => {
  const originals = {
    findById: Message.findById,
    conversationFindOne: Conversation.findOne,
    deleteOne: Message.deleteOne,
  };

  installSessionMock(t);

  Message.findById = () => makeQuery(makeMessage());
  Conversation.findOne = () => makeQuery(null);

  let deleteCalled = false;

  Message.deleteOne = async () => {
    deleteCalled = true;
    return { deletedCount: 1 };
  };

  t.after(() => {
    Message.findById = originals.findById;
    Conversation.findOne = originals.conversationFindOne;
    Message.deleteOne = originals.deleteOne;
  });

  await assert.rejects(
    deleteMessage(MESSAGE_ID, "000000000000000000000099"),
    (error) => error.status === 404
  );

  assert.equal(deleteCalled, false);
});

test("invalid message and participant IDs return 400", async () => {
  await assert.rejects(
    deleteMessage("invalid", PARTICIPANT_A),
    (error) => error.status === 400
  );

  await assert.rejects(
    deleteMessage(MESSAGE_ID, "invalid"),
    (error) => error.status === 400
  );
});

test("createMessage saves the message and updates lastMessageAt in one transaction", async (t) => {
  const originals = {
    conversationFindOne: Conversation.findOne,
    conversationUpdateOne: Conversation.updateOne,
    messageSave: Message.prototype.save,
  };

  const calls = {};
  const session = installSessionMock(t, calls);
  const conversation = makeConversation();
  const createdAt = new Date("2026-01-02T12:00:00.000Z");

  Conversation.findOne = (filter) => {
    calls.conversationFilter = filter;
    return makeQuery(conversation);
  };

  Message.prototype.save = async function (options) {
    calls.savedMessage = this;
    calls.saveOptions = options;
    this._id = new mongoose.Types.ObjectId(MESSAGE_ID);
    this.createdAt = createdAt;
    return this;
  };

  Conversation.updateOne = async (filter, update, options) => {
    calls.updateFilter = filter;
    calls.update = update;
    calls.updateOptions = options;
    return { modifiedCount: 1 };
  };

  t.after(() => {
    Conversation.findOne = originals.conversationFindOne;
    Conversation.updateOne = originals.conversationUpdateOne;
    Message.prototype.save = originals.messageSave;
  });

  const result = await createMessage(
    CONVERSATION_ID,
    PARTICIPANT_A,
    "  Hola Plaza  "
  );

  assert.equal(calls.sessionCreated, true);
  assert.equal(calls.transactionStarted, true);
  assert.equal(calls.sessionEnded, true);
  assert.equal(calls.saveOptions.session, session);
  assert.equal(calls.updateOptions.session, session);
  assert.equal(calls.savedMessage.content, "Hola Plaza");
  assert.equal(calls.update.$max.lastMessageAt, createdAt);

  assert.deepEqual(result, {
    id: MESSAGE_ID,
    conversationId: CONVERSATION_ID,
    senderId: PARTICIPANT_A,
    content: "Hola Plaza",
    createdAt,
  });
});

test("the delete controller uses the authenticated participant and validated ID", async (t) => {
  const originals = {
    findById: Message.findById,
    findOne: Message.findOne,
    deleteOne: Message.deleteOne,
    conversationFindOne: Conversation.findOne,
    conversationUpdateOne: Conversation.updateOne,
  };

  installSessionMock(t);

  Message.findById = () => makeQuery(makeMessage());
  Conversation.findOne = () => makeQuery(makeConversation());
  Message.deleteOne = async () => ({ deletedCount: 1 });
  Message.findOne = () => makeQuery(null);
  Conversation.updateOne = async () => ({ modifiedCount: 1 });

  t.after(() => {
    Message.findById = originals.findById;
    Message.findOne = originals.findOne;
    Message.deleteOne = originals.deleteOne;
    Conversation.findOne = originals.conversationFindOne;
    Conversation.updateOne = originals.conversationUpdateOne;
  });

  const res = createResponse();

  await deleteMessageController(
    {
      validatedParams: { id: MESSAGE_ID },
      participant: { id: PARTICIPANT_A },
    },
    res,
    (error) => {
      throw error;
    }
  );

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, {
    success: true,
    data: { id: MESSAGE_ID },
  });
});

test("message delete route is mounted and validates Origin, authentication, and ID", () => {
  assert.ok(
    app.router.stack.some(
      (layer) => layer.name === "router" && layer.rawPath === "/api/messages"
    )
  );

  const route = messageRoutes.stack.find(
    (layer) => layer.route?.path === "/:id"
  );

  assert.ok(route);
  assert.equal(route.route.methods.delete, true);

  const handlers = route.route.stack.map((layer) => layer.handle.name);

  assert.deepEqual(handlers, [
    "validateOrigin",
    "authenticateParticipant",
    "",
    "deleteMessageController",
  ]);
});
