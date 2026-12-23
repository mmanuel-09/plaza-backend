import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

process.env.NODE_ENV = "test";
process.env.CSRF_SECRET = "test-only-csrf-secret-0123456789-abcdefgh";
process.env.FRONTEND_URL = "https://plaza-frontend.test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/plaza_test";

const {
  createApiLimiter,
  createUnreadSummaryIpLimiter,
  createUnreadSummaryParticipantLimiter,
} = await import("../dist/middlewares/rateLimiters.js");

// Inicia un servidor HTTP temporal para cada prueba.
async function startTestServer(app, t) {
  const server = app.listen(0, "127.0.0.1");

  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  t.after(async () => {
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  });

  const address = server.address();

  return `http://127.0.0.1:${address.port}`;
}

// Realiza una solicitud y devuelve su código HTTP.
async function requestStatus(url, headers = {}) {
  const response = await fetch(url, { headers });

  // Consumimos el cuerpo para finalizar la respuesta.
  await response.text();

  return response.status;
}

test("global limiter excludes only GET unread-summary requests", async (t) => {
  const app = express();

  const apiLimiter = createApiLimiter({
    windowMs: 60000,
    limit: 2,
  });

  app.use("/api", apiLimiter);

  app.get("/api/conversations/unread-summary", (req, res) => {
    res.status(200).json({ success: true });
  });

  app.get("/api/posts", (req, res) => {
    res.status(200).json({ success: true });
  });

  const baseUrl = await startTestServer(app, t);

  // Las consultas de notificaciones no consumen el límite global.
  assert.equal(
    await requestStatus(
      `${baseUrl}/api/conversations/unread-summary`
    ),
    200
  );

  assert.equal(
    await requestStatus(
      `${baseUrl}/api/conversations/unread-summary?source=test`
    ),
    200
  );

  assert.equal(
    await requestStatus(
      `${baseUrl}/api/conversations/unread-summary/`
    ),
    200
  );

  // Las demás rutas siguen protegidas por el límite general.
  assert.equal(
    await requestStatus(`${baseUrl}/api/posts`),
    200
  );

  assert.equal(
    await requestStatus(`${baseUrl}/api/posts`),
    200
  );

  assert.equal(
    await requestStatus(`${baseUrl}/api/posts`),
    429
  );
});

test("IP limiter counts failed notification requests but ignores successful ones", async (t) => {
  const app = express();

  const ipLimiter = createUnreadSummaryIpLimiter({
    windowMs: 60000,
    limit: 2,
  });

  app.get("/summary", ipLimiter, (req, res) => {
    if (req.query.fail === "true") {
      return res.status(401).json({
        success: false,
      });
    }

    return res.status(200).json({
      success: true,
    });
  });

  const baseUrl = await startTestServer(app, t);

  // Las respuestas exitosas no consumen el límite.
  for (let i = 0; i < 4; i += 1) {
    assert.equal(
      await requestStatus(`${baseUrl}/summary`),
      200
    );
  }

  // Las respuestas fallidas sí consumen el límite.
  assert.equal(
    await requestStatus(`${baseUrl}/summary?fail=true`),
    401
  );

  assert.equal(
    await requestStatus(`${baseUrl}/summary?fail=true`),
    401
  );

  // La tercera solicitud fallida recibe 429.
  assert.equal(
    await requestStatus(`${baseUrl}/summary?fail=true`),
    429
  );
});

test("participant limiter maintains independent limits for each authenticated participant", async (t) => {
  const app = express();

  const participantLimiter =
    createUnreadSummaryParticipantLimiter({
      windowMs: 60000,
      limit: 2,
    });

  // Simula el middleware de autenticación.
  // En Plaza real, req.participant se obtiene de la sesión.
  app.use((req, res, next) => {
    const participantId = req.get("X-Test-Participant");

    if (!participantId) {
      return res.status(401).json({
        success: false,
      });
    }

    req.participant = {
      id: participantId,
    };

    next();
  });

  app.get("/summary", participantLimiter, (req, res) => {
    res.status(200).json({
      success: true,
      participantId: req.participant.id,
    });
  });

  const baseUrl = await startTestServer(app, t);

  const participantOne = {
    "X-Test-Participant": "participant-one",
  };

  const participantTwo = {
    "X-Test-Participant": "participant-two",
  };

  // Primer participante: dos solicitudes permitidas.
  assert.equal(
    await requestStatus(`${baseUrl}/summary`, participantOne),
    200
  );

  assert.equal(
    await requestStatus(`${baseUrl}/summary`, participantOne),
    200
  );

  // Tercera solicitud del primer participante: bloqueada.
  assert.equal(
    await requestStatus(`${baseUrl}/summary`, participantOne),
    429
  );

  // Segundo participante conserva su propio límite.
  assert.equal(
    await requestStatus(`${baseUrl}/summary`, participantTwo),
    200
  );

  assert.equal(
    await requestStatus(`${baseUrl}/summary`, participantTwo),
    200
  );

  assert.equal(
    await requestStatus(`${baseUrl}/summary`, participantTwo),
    429
  );
});