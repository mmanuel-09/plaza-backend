import test from "node:test";
import assert from "node:assert/strict";

process.env.CSRF_SECRET = "test-only-csrf-secret-0123456789-abcdefgh";
process.env.FRONTEND_URL = "https://plaza-frontend.test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/plaza_test";

const [
  { Session },
  { SESSION_COOKIE_NAME },
  {
    authenticateSocketConnection,
    configureSocketAuthentication,
    disconnectSocketsForSession,
  },
  { createCsrfToken, hashSessionToken },
  {
    renewParticipantSessionActivityController,
    revokeParticipantSessionController,
  },
  { isAllowedOrigin },
] = await Promise.all([
  import("../dist/models/Session.js"),
  import("../dist/config/session.js"),
  import("../dist/sockets/socketAuthentication.js"),
  import("../dist/services/sessionService.js"),
  import("../dist/controllers/participantController.js"),
  import("../dist/middlewares/validateOrigin.js"),
]);

function createSocket(token) {
  const disconnectListeners = new Set();
  const socket = {
    handshake: {
      headers: { origin: "https://plaza-frontend.test" },
      auth: { participantId: "forged-id", username: "forged-name" },
    },
    request: { cookies: { [SESSION_COOKIE_NAME]: token } },
    data: {},
    use(middleware) {
      this.eventMiddleware = middleware;
    },
    once(event, listener) {
      if (event === "disconnect") {
        disconnectListeners.add(listener);
      }
      return this;
    },
    disconnect() {
      if (this.disconnected) {
        return this;
      }

      this.disconnected = true;
      for (const listener of disconnectListeners) {
        listener("server namespace disconnect");
      }
      this.onDisconnected?.();
      return this;
    },
  };

  return socket;
}

function makeSessionResult(expiresAt) {
  return {
    participant: {
      _id: { toString: () => "db-participant-id" },
      name: "Database Name",
      username: "database-name",
    },
    expiresAt,
  };
}

function setSessionLookup(result) {
  Session.findOne = () => ({
    populate() {
      return this;
    },
    lean() {
      return Promise.resolve(
        typeof result === "function" ? result() : result
      );
    },
  });
}

async function authenticate(socket) {
  let error;
  await authenticateSocketConnection(socket, (nextError) => {
    error = nextError;
  });
  return error;
}

async function expectDisconnect(socket, timeoutMs = 1500) {
  if (socket.disconnected) {
    return;
  }

  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Socket did not disconnect in time.")),
      timeoutMs
    );
    const originalOnDisconnected = socket.onDisconnected;

    socket.onDisconnected = () => {
      clearTimeout(timer);
      originalOnDisconnected?.();
      resolve();
    };
  });
}

test("Engine.IO cookie parser and Socket.IO auth middleware are installed", async () => {
  const engineMiddleware = [];
  const namespaceMiddleware = [];
  const io = {
    engine: {
      use(middleware) {
        engineMiddleware.push(middleware);
      },
    },
    use(middleware) {
      namespaceMiddleware.push(middleware);
    },
  };
  const token = "A".repeat(43);

  configureSocketAuthentication(io);

  assert.equal(engineMiddleware.length, 1);
  assert.equal(namespaceMiddleware[0], authenticateSocketConnection);

  const request = {
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=${token}`,
    },
  };

  await new Promise((resolve, reject) => {
    engineMiddleware[0](request, {}, (error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });

  assert.equal(request.cookies[SESSION_COOKIE_NAME], token);
});

test("Socket.IO accepts only the configured non-null origin", () => {
  assert.equal(isAllowedOrigin("https://plaza-frontend.test"), true);
  assert.equal(isAllowedOrigin("https://attacker.test"), false);
  assert.equal(isAllowedOrigin("null"), false);
  assert.equal(isAllowedOrigin(undefined), false);
});

test("Socket handshake rejects missing cookie and unauthorized origin before lookup", async (t) => {
  const originalFindOne = Session.findOne;
  let lookupCount = 0;
  Session.findOne = () => {
    lookupCount += 1;
    throw new Error("session lookup should not run");
  };

  t.after(() => {
    Session.findOne = originalFindOne;
  });

  const run = async ({ origin, cookies }) => {
    const socket = createSocket("A".repeat(43));
    socket.handshake.headers.origin = origin;
    socket.request.cookies = cookies;
    const error = await authenticate(socket);
    return { socket, error };
  };

  assert.ok((await run({
    origin: "https://plaza-frontend.test",
    cookies: {},
  })).error);
  assert.ok((await run({
    origin: "null",
    cookies: { [SESSION_COOKIE_NAME]: "A".repeat(43) },
  })).error);
  assert.equal(lookupCount, 0);
});

test("Socket handshake rejects expired sessions and attaches only DB identity", async (t) => {
  const originalFindOne = Session.findOne;
  const token = "B".repeat(43);
  let lookupFilter;
  let sessionResult = null;

  Session.findOne = (filter) => {
    lookupFilter = filter;
    return {
      populate() {
        return this;
      },
      lean() {
        return Promise.resolve(sessionResult);
      },
    };
  };

  t.after(() => {
    Session.findOne = originalFindOne;
  });

  const expiredSocket = createSocket(token);
  assert.ok(await authenticate(expiredSocket));
  assert.ok(lookupFilter.$expr);
  assert.equal(expiredSocket.data.participant, undefined);

  sessionResult = makeSessionResult(new Date(Date.now() + 60 * 60 * 1000));
  const validSocket = createSocket(token);
  assert.equal(await authenticate(validSocket), undefined);
  assert.deepEqual(validSocket.data.participant, {
    id: "db-participant-id",
    name: "Database Name",
    username: "database-name",
  });
  assert.equal(validSocket.data.sessionTokenHash, hashSessionToken(token));
  assert.equal(JSON.stringify(validSocket.data).includes(token), false);
  assert.notEqual(validSocket.data.participant.id, "forged-id");

  sessionResult = null;
  let eventError;
  await new Promise((resolve) => {
    validSocket.eventMiddleware(["future-event"], (error) => {
      eventError = error;
      resolve();
    });
  });

  assert.ok(eventError);
  assert.equal(validSocket.disconnected, true);
});

test("Socket expiry timer disconnects a session that expired in MongoDB", async (t) => {
  const originalFindOne = Session.findOne;
  const token = "C".repeat(43);
  let lookupCount = 0;
  let sessionResult = makeSessionResult(new Date(Date.now() + 80));

  Session.findOne = () => {
    lookupCount += 1;
    return {
      populate() {
        return this;
      },
      lean() {
        return Promise.resolve(lookupCount === 1 ? sessionResult : null);
      },
    };
  };

  t.after(() => {
    Session.findOne = originalFindOne;
  });

  const socket = createSocket(token);
  assert.equal(await authenticate(socket), undefined);
  sessionResult = null;

  await expectDisconnect(socket);

  assert.equal(lookupCount, 2);
  assert.equal(socket.data.sessionTokenHash, undefined);
});

test("HTTP activity renewal extends the expiry timer of an open socket", async (t) => {
  const originals = {
    findOne: Session.findOne,
    findOneAndUpdate: Session.findOneAndUpdate,
  };
  const token = "D".repeat(43);
  let lookupCount = 0;
  let sessionResult = makeSessionResult(new Date(Date.now() + 80));
  const renewedExpiresAt = new Date(Date.now() + 350);

  Session.findOne = () => {
    lookupCount += 1;
    return {
      populate() {
        return this;
      },
      lean() {
        return Promise.resolve(lookupCount === 1 ? sessionResult : null);
      },
    };
  };
  Session.findOneAndUpdate = () => ({
    lean() {
      return Promise.resolve({ expiresAt: renewedExpiresAt });
    },
  });

  t.after(() => {
    Session.findOne = originals.findOne;
    Session.findOneAndUpdate = originals.findOneAndUpdate;
  });

  const socket = createSocket(token);
  assert.equal(await authenticate(socket), undefined);
  sessionResult = null;

  const response = {
    cookie() {
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  await renewParticipantSessionActivityController(
    { cookies: { [SESSION_COOKIE_NAME]: token } },
    response,
    (error) => {
      throw error;
    }
  );

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.expiresAt, renewedExpiresAt);

  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(socket.disconnected, undefined);

  await expectDisconnect(socket);
  assert.equal(lookupCount, 2);
});

test("logout revokes and immediately disconnects open sockets for the session", async (t) => {
  const originals = {
    findOne: Session.findOne,
    deleteOne: Session.deleteOne,
  };
  const token = "E".repeat(43);
  const sessionResult = makeSessionResult(new Date(Date.now() + 60 * 60 * 1000));
  Session.findOne = () => ({
    populate() {
      return this;
    },
    lean() {
      return Promise.resolve(sessionResult);
    },
  });
  Session.deleteOne = async () => ({ deletedCount: 1 });

  t.after(() => {
    Session.findOne = originals.findOne;
    Session.deleteOne = originals.deleteOne;
  });

  const socket = createSocket(token);
  assert.equal(await authenticate(socket), undefined);
  const participantAfterDisconnect = new Promise((resolve) => {
    socket.once("disconnect", async () => {
      await new Promise((finish) => setImmediate(finish));
      resolve(socket.data.participant);
    });
  });

  const response = {
    clearCookie() {
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    end() {
      return this;
    },
  };
  await revokeParticipantSessionController(
    {
      cookies: { [SESSION_COOKIE_NAME]: token },
      get(name) {
        return name === "X-CSRF-Token" ? createCsrfToken(token) : undefined;
      },
    },
    response,
    (error) => {
      throw error;
    }
  );

  assert.equal(response.statusCode, 204);
  assert.equal(socket.disconnected, true);
  assert.equal(socket.data.sessionTokenHash, undefined);
  assert.deepEqual(await participantAfterDisconnect, {
    id: "db-participant-id",
    name: "Database Name",
    username: "database-name",
  });
  assert.equal(disconnectSocketsForSession(hashSessionToken(token)), 0);
});

test("client disconnect clears the expiry timer", async (t) => {
  const originalFindOne = Session.findOne;
  const token = "F".repeat(43);
  let lookupCount = 0;
  const sessionResult = makeSessionResult(new Date(Date.now() + 90));

  Session.findOne = () => {
    lookupCount += 1;
    return {
      populate() {
        return this;
      },
      lean() {
        return Promise.resolve(sessionResult);
      },
    };
  };

  t.after(() => {
    Session.findOne = originalFindOne;
  });

  const socket = createSocket(token);
  assert.equal(await authenticate(socket), undefined);
  socket.disconnect(true);

  await new Promise((resolve) => setTimeout(resolve, 140));
  assert.equal(socket.disconnected, true);
  assert.equal(lookupCount, 1);
});
