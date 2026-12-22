import {
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import mongoose, { type Types } from "mongoose";
import { Participant } from "../models/Participant.js";
import {
  createSession,
  type CreatedSession,
} from "./sessionService.js";

interface HttpError extends Error {
  status: number;
}

interface MongoDuplicateKeyError {
  code?: number;
  keyPattern?: Record<string, unknown>;
}

export interface CreateParticipantParams {
  name: string;
  username: string;
}

export interface ParticipantDto {
  id: string;
  name: string;
  username: string;
  createdAt: Date;
}

export interface CreateParticipantResult {
  participant: ParticipantDto;
  credential: string;
  session: CreatedSession;
}

export interface SafeParticipantRecord {
  _id: Types.ObjectId;
  name: string;
  username: string;
  createdAt: Date;
}

export interface VerifyParticipantLoginResult {
  found: boolean;
  participant: SafeParticipantRecord | null;
}

function createRequestError(status: number, message: string): HttpError {
  const error = new Error(message) as HttpError;
  error.status = status;
  return error;
}

// Type guard para detectar errores de clave duplicada de MongoDB
function isDuplicateKeyError(
  error: unknown
): error is MongoDuplicateKeyError {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as MongoDuplicateKeyError).code === 11000
  );
}

function hashCredential(credential: string): string {
  return createHash("sha256")
    .update(credential)
    .digest("hex");
}

// Registra participante y crea su sesión inicial dentro de una transacción
export async function createParticipant({
  name,
  username,
}: CreateParticipantParams): Promise<CreateParticipantResult> {
  const normalizedUsername = username.trim().toLowerCase();

  // La credencial tiene 256 bits de aleatoriedad
  const credential = randomBytes(32).toString("base64url");
  const credentialHash = hashCredential(credential);
  const mongoSession = await mongoose.startSession();
  let result: CreateParticipantResult | undefined;

  try {
    await mongoSession.withTransaction(async () => {
      const participant = await new Participant({
        name: name.trim(),
        username: normalizedUsername,
        credentialHash,
      }).save({ session: mongoSession });

      const session = await createSession(participant._id, mongoSession);

      result = {
        participant: {
          id: participant._id.toString(),
          name: participant.name,
          username: participant.username,
          createdAt: participant.createdAt,
        },
        credential,
        session,
      };
    });

    if (!result) {
      throw new Error("No se pudo completar el registro del participante.");
    }

    return result;
  } catch (error: unknown) {
    // El índice unique de MongoDB resuelve registros simultáneos del mismo apodo
    if (isDuplicateKeyError(error) && error.keyPattern?.username) {
      throw createRequestError(409, "Este apodo ya está registrado.");
    }

    throw error;
  } finally {
    await mongoSession.endSession();
  }
}

// Valida apodo y credencial privada en tiempo constante sin exponer el hash
export async function verifyParticipantLogin(
  username: string,
  credential: string
): Promise<VerifyParticipantLoginResult> {
  const participant = await Participant.findOne({ username })
    .select("_id name username createdAt +credentialHash")
    .lean();

  if (!participant) {
    return { found: false, participant: null };
  }

  const suppliedHash = Buffer.from(hashCredential(credential), "hex");
  const storedHash = Buffer.from(participant.credentialHash, "hex");
  const credentialIsValid =
    storedHash.length === suppliedHash.length &&
    timingSafeEqual(suppliedHash, storedHash);

  if (!credentialIsValid) {
    return { found: true, participant: null };
  }

  const { credentialHash: _ignored, ...safeParticipant } = participant;
  return { found: true, participant: safeParticipant };
}

export async function listOtherParticipants(
  excludedParticipantId: Types.ObjectId | string
): Promise<ParticipantDto[]> {
  const participants = await Participant.find({
    _id: { $ne: excludedParticipantId },
  })
    .select("_id name username createdAt")
    .sort({ createdAt: -1, _id: -1 })
    .lean();

  return participants.map(({ _id, name, username, createdAt }) => ({
    id: _id.toString(),
    name,
    username,
    createdAt,
  }));
}