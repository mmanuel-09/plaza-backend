import type { IncomingMessage } from "node:http";
import cookieParser from "cookie-parser";
import type { ExtendedError, Server, Socket } from "socket.io";
import { SESSION_COOKIE_NAME } from "../config/session.js";
import {
  findSessionByToken,
  findSessionByTokenHash,
  hashSessionToken,
  type SessionParticipant,
} from "../services/sessionService.js";
import { isAllowedOrigin } from "../middlewares/validateOrigin.js";

type SocketRequestWithCookies = IncomingMessage & {
  cookies?: Record<string, unknown>;
};

interface ParticipantIdentity {
  id: string;
  name: string;
  username: string;
}

interface SocketRecord {
  socket: Socket;
  sessionHash: string;
  timer: NodeJS.Timeout | null;
  generation: number;
}

const socketRecordsBySessionHash = new Map<string, Set<SocketRecord>>();
const socketRecords = new WeakMap<Socket, SocketRecord>();
const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

// Normaliza la identidad pública del participante desde la sesión
function getParticipantIdentity(
  participant: SessionParticipant
): ParticipantIdentity {
  return {
    id: participant._id.toString(),
    name: participant.name,
    username: participant.username,
  };
}

// Lee la cookie de sesión desde el request HTTP del handshake
function getSessionCookie(socket: Socket): unknown {
  return (socket.request as SocketRequestWithCookies).cookies?.[
    SESSION_COOKIE_NAME
  ];
}

// Limpia referencias y temporizador al desconectar o revocar el socket
function removeSocketRecord(record: SocketRecord): void {
  if (socketRecords.get(record.socket) !== record) {
    return;
  }

  socketRecords.delete(record.socket);
  if (record.timer) {
    clearTimeout(record.timer);
    record.timer = null;
  }

  const sessionRecords = socketRecordsBySessionHash.get(record.sessionHash);
  sessionRecords?.delete(record);

  if (sessionRecords?.size === 0) {
    socketRecordsBySessionHash.delete(record.sessionHash);
  }

  delete record.socket.data.sessionTokenHash;
}

// Desregistra el socket y corta la conexión activa
function disconnectSocketRecord(record: SocketRecord): void {
  if (socketRecords.get(record.socket) !== record) {
    return;
  }

  removeSocketRecord(record);
  record.socket.disconnect(true);
}

// Desconecta el socket tracked si existe o directamente si no
function disconnectTrackedSocket(socket: Socket): void {
  const record = socketRecords.get(socket);

  if (record) {
    disconnectSocketRecord(record);
  } else {
    socket.disconnect(true);
  }
}

// Programa la expiración evitando desbordar el máximo de setTimeout
function scheduleSocketExpiry(
  record: SocketRecord,
  expiresAt: Date | string | number
): void {
  const expiresAtMs = new Date(expiresAt).getTime();

  if (!Number.isFinite(expiresAtMs)) {
    disconnectSocketRecord(record);
    return;
  }

  if (record.timer) {
    clearTimeout(record.timer);
  }

  const generation = ++record.generation;
  const delay = Math.min(
    Math.max(expiresAtMs - Date.now(), 0),
    MAX_TIMER_DELAY_MS
  );

  record.timer = setTimeout(async () => {
    if (
      socketRecords.get(record.socket) !== record ||
      record.generation !== generation
    ) {
      return;
    }

    try {
      const currentSession = await findSessionByTokenHash(
        record.sessionHash
      );

      if (
        socketRecords.get(record.socket) !== record ||
        record.generation !== generation
      ) {
        return;
      }

      if (!currentSession) {
        disconnectSocketRecord(record);
        return;
      }

      scheduleSocketExpiry(record, currentSession.expiresAt);
    } catch {
      disconnectSocketRecord(record);
    }
  }, delay);

  record.timer.unref?.();
}

// Registra el socket bajo el hash de sesión y activa su limpieza automática
function trackSocket(
  socket: Socket,
  sessionHash: string,
  expiresAt: Date | string | number
): void {
  const record: SocketRecord = {
    socket,
    sessionHash,
    timer: null,
    generation: 0,
  };
  const sessionRecords =
    socketRecordsBySessionHash.get(sessionHash) ?? new Set<SocketRecord>();

  sessionRecords.add(record);
  socketRecordsBySessionHash.set(sessionHash, sessionRecords);
  socketRecords.set(socket, record);
  socket.data.sessionTokenHash = sessionHash;
  socket.once("disconnect", () => removeSocketRecord(record));
  scheduleSocketExpiry(record, expiresAt);
}

// Garantiza que el hash sea un SHA-256 hexadecimal válido
function validateSessionHash(
  sessionHash: unknown
): asserts sessionHash is string {
  if (
    typeof sessionHash !== "string" ||
    !/^[a-f0-9]{64}$/i.test(sessionHash)
  ) {
    throw new TypeError("Se requiere un hash de sesión válido.");
  }
}

// Extiende el vencimiento en todos los sockets de una misma sesión
export function updateSocketSessionExpiry(
  sessionHash: string,
  expiresAt: Date | string | number
): number {
  validateSessionHash(sessionHash);

  const sessionRecords = socketRecordsBySessionHash.get(sessionHash);

  if (!sessionRecords) {
    return 0;
  }

  for (const record of sessionRecords) {
    scheduleSocketExpiry(record, expiresAt);
  }

  return sessionRecords.size;
}

// Cierra inmediatamente todos los sockets asociados a una sesión revocada
export function disconnectSocketsForSession(sessionHash: string): number {
  validateSessionHash(sessionHash);

  const sessionRecords = socketRecordsBySessionHash.get(sessionHash);

  if (!sessionRecords) {
    return 0;
  }

  const records = [...sessionRecords];

  for (const record of records) {
    disconnectSocketRecord(record);
  }

  return records.length;
}

// Registra parseo de cookies y autenticación de Socket.IO
export function configureSocketAuthentication(io: Server): void {
  io.engine.use(cookieParser());
  io.use(authenticateSocketConnection);
}

// Autentica el handshake y revalida la sesión en cada evento entrante
export async function authenticateSocketConnection(
  socket: Socket,
  next: (err?: ExtendedError) => void
): Promise<void> {
  if (!isAllowedOrigin(socket.handshake.headers.origin)) {
    next(new Error("Origen no permitido."));
    return;
  }

  const sessionToken = getSessionCookie(socket);

  if (
    typeof sessionToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(sessionToken)
  ) {
    next(new Error("Sesión ausente o inválida."));
    return;
  }

  try {
    const session = await findSessionByToken(sessionToken);

    if (!session?.participant) {
      next(new Error("Sesión ausente, inválida o vencida."));
      return;
    }

    const sessionHash = hashSessionToken(sessionToken);
    socket.data.participant = getParticipantIdentity(session.participant);
    trackSocket(socket, sessionHash, session.expiresAt);

    socket.use(async (_packet, nextEvent) => {
      try {
        const currentToken = getSessionCookie(socket);

        if (typeof currentToken !== "string") {
          disconnectTrackedSocket(socket);
          nextEvent(new Error("Sesión ausente, inválida o vencida."));
          return;
        }

        const currentSession = await findSessionByToken(currentToken);

        if (!currentSession?.participant) {
          disconnectTrackedSocket(socket);
          nextEvent(new Error("Sesión ausente, inválida o vencida."));
          return;
        }

        socket.data.participant = getParticipantIdentity(
          currentSession.participant
        );
        updateSocketSessionExpiry(sessionHash, currentSession.expiresAt);
        nextEvent();
      } catch {
        disconnectTrackedSocket(socket);
        nextEvent(new Error("No se pudo validar la sesión."));
      }
    });

    next();
  } catch {
    next(new Error("No se pudo validar la sesión."));
  }
}