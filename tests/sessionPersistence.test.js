import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

process.env.CSRF_SECRET = "test-only-csrf-secret-0123456789-abcdefgh";
process.env.FRONTEND_URL = "https://plaza-frontend.test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/plaza_test";

const [
  { Participant },
  { Session },
  { createParticipant },
  { renewSessionActivity },
  { renewParticipantSessionActivityController },
  { SESSION_COOKIE_NAME },
] = await Promise.all([
  import("../dist/models/Participant.js"),
  import("../dist/models/Session.js"),
  import("../dist/services/participantService.js"),
  import("../dist/services/sessionService.js"),
  import("../dist/controllers/participantController.js"),
  import("../dist/config/session.js"),
]);

test("registration binds participant and session writes to one transaction", async (t) => {
  const originals = {
    startSession: mongoose.startSession,
    participantSave: Participant.prototype.save,
    sessionSave: Session.prototype.save,
  };
  const writes = [];
  let failSessionWrite = false;
  let transactionAborted = false;
  let endSessionCalls = 0;
  const mongoSession = {
    async withTransaction(callback) {
      try {
        await callback();
      } catch (error) {
        transactionAborted = true;
        throw error;
      }
    },
    async endSession() {
      endSessionCalls += 1;
    },
  };

  mongoose.startSession = async () => mongoSession;
  Participant.prototype.save = async function (options) {
    writes.push({ model: "participant", session: options.session, doc: this });
    return this;
  };
  Session.prototype.save = async function (options) {
    writes.push({ model: "session", session: options.session, doc: this });
    if (failSessionWrite) {
      throw new Error("injected session write failure");
    }
    return this;
  };

  t.after(() => {
    mongoose.startSession = originals.startSession;
    Participant.prototype.save = originals.participantSave;
    Session.prototype.save = originals.sessionSave;
  });

  const created = await createParticipant({
    name: "Test Participant",
    username: "test-participant",
  });

  assert.deepEqual(
    writes.map((write) => write.model),
    ["participant", "session"]
  );
  assert.equal(writes[0].session, mongoSession);
  assert.equal(writes[1].session, mongoSession);
  assert.equal(Object.hasOwn(writes[1].doc.toObject(), "csrfTokenHash"), false);
  assert.equal(created.session.sessionToken.length, 43);
  assert.equal(endSessionCalls, 1);

  writes.length = 0;
  failSessionWrite = true;

  await assert.rejects(
    createParticipant({
      name: "Another Participant",
      username: "another-participant",
    }),
    /injected session write failure/
  );

  assert.equal(transactionAborted, true);
  assert.deepEqual(
    writes.map((write) => write.model),
    ["participant", "session"]
  );
  assert.ok(writes.every((write) => write.session === mongoSession));
  assert.equal(endSessionCalls, 2);
});

test("activity renewal uses server time and a monotonic update pipeline", async (t) => {
  const originalFindOneAndUpdate = Session.findOneAndUpdate;
  const calls = [];

  Session.findOneAndUpdate = (filter, update, options) => {
    calls.push({ filter, update, options });
    return {
      lean() {
        return Promise.resolve({ expiresAt: new Date() });
      },
    };
  };

  t.after(() => {
    Session.findOneAndUpdate = originalFindOneAndUpdate;
  });

  const token = "F".repeat(43);
  const [first, second] = await Promise.all([
    renewSessionActivity(token),
    renewSessionActivity(token),
  ]);

  assert.equal(calls.length, 2);
  assert.ok(first.expiresAt instanceof Date);
  assert.ok(second.expiresAt instanceof Date);

  for (const { filter, update, options } of calls) {
    assert.equal(filter.tokenHash.length, 64);
    assert.equal(filter.$expr.$and[0].$gt[1], "$$NOW");
    assert.equal(update[0].$set.lastActivityAt.$max[1], "$$NOW");
    assert.equal(update[1].$set.expiresAt.$add[1], 60 * 60 * 1000);
    assert.equal(options.returnDocument, "after");
    assert.equal(options.updatePipeline, true);
  }

  Session.findOneAndUpdate = originalFindOneAndUpdate;
  const realQuery = Session.findOneAndUpdate(
    calls[0].filter,
    calls[0].update,
    { returnDocument: "after", timestamps: false, updatePipeline: true }
  ).lean();

  assert.equal(realQuery.getOptions().returnDocument, "after");
  assert.equal(
    realQuery.getUpdate()[0].$set.lastActivityAt.$max[1],
    "$$NOW"
  );
});

test("activity endpoint refreshes the cookie and rejects an expired session", async (t) => {
  const originalFindOneAndUpdate = Session.findOneAndUpdate;
  const token = "J".repeat(43);
  const expiresAt = new Date("2026-12-16T19:00:00.000Z");
  let updatedSession = { expiresAt };

  Session.findOneAndUpdate = () => ({
    lean() {
      return Promise.resolve(updatedSession);
    },
  });

  t.after(() => {
    Session.findOneAndUpdate = originalFindOneAndUpdate;
  });

  const createResponse = () => ({
    cookies: [],
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    cookie(...args) {
      this.cookies.push(args);
      return this;
    },
  });
  const req = { cookies: { [SESSION_COOKIE_NAME]: token } };
  const success = createResponse();

  await renewParticipantSessionActivityController(
    req,
    success,
    (error) => {
      throw error;
    }
  );

  assert.equal(success.statusCode, 200);
  assert.equal(success.cookies[0][1], token);
  assert.equal(success.cookies[0][2].expires, expiresAt);
  assert.equal(success.body.data.expiresAt, expiresAt);

  updatedSession = null;
  const expired = createResponse();

  await renewParticipantSessionActivityController(
    req,
    expired,
    (error) => {
      throw error;
    }
  );

  assert.equal(expired.statusCode, 401);
  assert.equal(expired.cookies.length, 0);
});
