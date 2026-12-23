import test from "node:test";
import assert from "node:assert/strict";

process.env.CSRF_SECRET = "test-only-csrf-secret-0123456789-abcdefgh";
process.env.FRONTEND_URL = "https://plaza-frontend.test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/plaza_test";

const [
  { createCsrfToken, verifyCsrfToken },
  { recoverParticipantSessionCsrfController },
  { validateOrigin },
  { errorHandler },
  { Session },
  { authenticateParticipant },
  { default: participantRoutes },
] = await Promise.all([
  import("../dist/services/sessionService.js"),
  import("../dist/controllers/participantController.js"),
  import("../dist/middlewares/validateOrigin.js"),
  import("../dist/middlewares/errorHandler.js"),
  import("../dist/models/Session.js"),
  import("../dist/middlewares/authenticateParticipant.js"),
  import("../dist/routes/participantRoutes.js"),
]);

function createResponse() {
  return {
    statusCode: null,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("CSRF token is stable per session and differs between sessions", () => {
  const firstSession = "A".repeat(43);
  const secondSession = "B".repeat(43);
  const token = createCsrfToken(firstSession);

  assert.equal(token, createCsrfToken(firstSession));
  assert.notEqual(token, createCsrfToken(secondSession));
  assert.equal(verifyCsrfToken(token, firstSession), true);
  assert.equal(verifyCsrfToken("C".repeat(43), firstSession), false);
  assert.equal(verifyCsrfToken(token, secondSession), false);
});

test("CSRF recovery is repeatable, does not write, and is not cacheable", async (t) => {
  const sessionToken = "D".repeat(43);
  const originalFindOneAndUpdate = Session.findOneAndUpdate;
  let writeCount = 0;

  Session.findOneAndUpdate = () => {
    writeCount += 1;
    throw new Error("CSRF recovery must not write");
  };

  t.after(() => {
    Session.findOneAndUpdate = originalFindOneAndUpdate;
  });

  const recover = async () => {
    const res = createResponse();
    await recoverParticipantSessionCsrfController(
      { cookies: { plaza_session: sessionToken } },
      res,
      (error) => {
        throw error;
      }
    );
    return res;
  };

  const [first, second] = await Promise.all([recover(), recover()]);

  assert.equal(first.statusCode, 200);
  assert.equal(first.body.data.csrfToken, second.body.data.csrfToken);
  assert.equal(first.headers["Cache-Control"], "no-store");
  assert.equal(JSON.stringify(first.body).includes(sessionToken), false);
  assert.equal(writeCount, 0);
});

test("Origin validation accepts only the configured origin", () => {
  const validate = (origin) => {
    const res = createResponse();
    let proceeded = false;

    validateOrigin(
      { get: () => origin },
      res,
      () => {
        proceeded = true;
      }
    );

    return { res, proceeded };
  };

  assert.equal(validate("https://plaza-frontend.test").proceeded, true);

  for (const origin of ["null", "https://attacker.test", undefined]) {
    const result = validate(origin);
    assert.equal(result.proceeded, false);
    assert.equal(result.res.statusCode, 403);
  }
});

test("cookie-authenticated mutations require the valid CSRF token", async (t) => {
  const originalFindOne = Session.findOne;
  const sessionToken = "G".repeat(43);
  const csrfToken = createCsrfToken(sessionToken);

  Session.findOne = () => ({
    populate() {
      return this;
    },
    lean() {
      return Promise.resolve({
        participant: {
          _id: { toString: () => "participant-id" },
          name: "Participant",
          username: "participant",
        },
      });
    },
  });

  t.after(() => {
    Session.findOne = originalFindOne;
  });

  const run = async (suppliedCsrf) => {
    const res = createResponse();
    let proceeded = false;

    await authenticateParticipant(
      {
        method: "POST",
        cookies: { plaza_session: sessionToken },
        get: (name) => name === "X-CSRF-Token" ? suppliedCsrf : undefined,
      },
      res,
      (error) => {
        if (error) {
          throw error;
        }
        proceeded = true;
      }
    );

    return { res, proceeded };
  };

  assert.equal((await run(csrfToken)).proceeded, true);
  const rejected = await run("H".repeat(43));
  assert.equal(rejected.proceeded, false);
  assert.equal(rejected.res.statusCode, 403);
});

test("cookie-mutating participant routes run strict Origin validation", () => {
  const routes = participantRoutes.stack
    .filter((layer) => layer.route)
    .map((layer) => ({
      path: layer.route.path,
      methods: layer.route.methods,
      handlers: layer.route.stack.map((item) => item.handle.name),
    }));

  for (const route of routes.filter((item) =>
    (item.path === "/" && item.methods.post) ||
    (item.path === "/sessions" && (item.methods.post || item.methods.delete)) ||
    item.path === "/sessions/activity"
  )) {
    assert.equal(route.handlers[0], "validateOrigin");
  }
});

test("Mongo availability errors return 503 without leaking details", () => {
  const originalConsoleError = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args);

  try {
    for (const error of [
      Object.assign(new Error("private connection detail"), {
        name: "MongooseServerSelectionError",
      }),
      Object.assign(new Error("network failure"), {
        name: "MongoNetworkError",
      }),
    ]) {
      const res = createResponse();
      errorHandler(error, {}, res, (nextError) => {
        throw nextError;
      });

      assert.equal(res.statusCode, 503);
      assert.equal(
        res.body.message,
        "Servicio de base de datos no disponible."
      );
    }

    const duplicateError = Object.assign(new Error("duplicate key"), {
      name: "MongoServerError",
      code: 11000,
    });
    const unexpected = createResponse();

    errorHandler(duplicateError, {}, unexpected, (nextError) => {
      throw nextError;
    });

    assert.equal(unexpected.statusCode, 500);
    assert.equal(unexpected.body.message, "Error interno del servidor.");
    assert.equal(JSON.stringify(logs).includes("private connection detail"), false);
  } finally {
    console.error = originalConsoleError;
  }
});