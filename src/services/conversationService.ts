import mongoose, { type Types } from "mongoose";
import { Conversation } from "../models/conversation.js";
import { Message } from "../models/message.js";
import { Participant } from "../models/Participant.js";

interface HttpError extends Error {
  status: number;
}

interface MongoDuplicateKeyError {
  code?: number;
}

type IdOrPopulated =
  | Types.ObjectId
  | string
  | { _id: Types.ObjectId | string };

interface LastMessageSource {
  _id: Types.ObjectId | string;
  conversation: Types.ObjectId | string;
  sender: Types.ObjectId | string;
  content: string;
  createdAt: Date;
}

type LastMessageMap = Map<string, LastMessageSource>;

interface ConversationSource {
  _id: Types.ObjectId;
  participants?: IdOrPopulated[];
  createdAt: Date;
  updatedAt: Date;
  lastMessageAt?: Date | null;
}

interface UnreadMessageFilter {
  conversation: Types.ObjectId;
  sender: { $ne: Types.ObjectId };
  createdAt?: { $gt: Date };
}

export interface LastMessageDto {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  createdAt: Date;
}

export interface ConversationDto {
  id: string;
  participantIds: string[];
  createdAt: Date;
  updatedAt: Date;
  lastMessageAt: Date | null;
  lastMessage: LastMessageDto | null;
}

export interface UnreadSummaryDto {
  totalUnread: number;
  byConversation: Record<string, number>;
  unreadMessages: LastMessageDto[];
}

// Crea un error con código HTTP para que errorHandler lo traduzca
function createRequestError(status: number, message: string): HttpError {
  const error = new Error(message) as HttpError;
  error.status = status;
  return error;
}

// Type guard para detectar colisiones de índice unique (código 11000)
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

// Valida formato de ObjectId (24 hex) y lo convierte a instancia Mongoose
function requireValidId(id: unknown): Types.ObjectId {
  if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) {
    throw createRequestError(400, "El identificador no es válido.");
  }

  return new mongoose.Types.ObjectId(id);
}

// Extrae el ID como string tanto de un ObjectId directo como populado
function extractId(value: IdOrPopulated): string {
  if (typeof value === "object" && value !== null && "_id" in value) {
    return value._id.toString();
  }

  return value.toString();
}

// Lee lastReadAt tanto si viene como Map o como objeto plano (.lean())
function readLastReadDate(
  lastReadAt: Map<string, Date> | Record<string, unknown> | null | undefined,
  participantId: string
): Date | null {
  const value =
    lastReadAt instanceof Map
      ? lastReadAt.get(participantId)
      : lastReadAt?.[participantId];

  if (
    value == null ||
    (!(value instanceof Date) &&
      typeof value !== "string" &&
      typeof value !== "number")
  ) {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);

  return Number.isNaN(date.getTime()) ? null : date;
}

// Clave determinística ordenada: garantiza una sola conversación por par
function createParticipantKey(
  firstId: Types.ObjectId,
  secondId: Types.ObjectId
): string {
  return [firstId.toString(), secondId.toString()].sort().join(":");
}

// Normaliza el documento de conversación al contrato JSON de salida
function toConversationDto(
  conversation: ConversationSource,
  lastMessage: LastMessageSource | null = null
): ConversationDto {
  const participants = conversation.participants ?? [];

  return {
    id: conversation._id.toString(),
    participantIds: participants.map(extractId),
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    lastMessageAt: conversation.lastMessageAt ?? null,
    lastMessage: lastMessage
      ? {
          id: lastMessage._id.toString(),
          conversationId: lastMessage.conversation.toString(),
          senderId: lastMessage.sender.toString(),
          content: lastMessage.content,
          createdAt: lastMessage.createdAt,
        }
      : null,
  };
}

// Obtiene el último mensaje de cada conversación en una sola consulta
async function findLastMessages(
  conversations: Array<{ _id: Types.ObjectId }>
): Promise<LastMessageMap> {
  if (conversations.length === 0) {
    return new Map();
  }

  const conversationIds = conversations.map(
    (conversation) => conversation._id
  );

  const messages = await Message.find({
    conversation: { $in: conversationIds },
  })
    .sort({ createdAt: -1, _id: -1 })
    .lean();

  const lastMessages: LastMessageMap = new Map();

  for (const message of messages) {
    const conversationId = message.conversation.toString();

    if (!lastMessages.has(conversationId)) {
      lastMessages.set(conversationId, message);
    }
  }

  return lastMessages;
}

// Busca o crea la conversación entre dos participantes (idempotente)
export async function createConversation(
  authenticatedParticipantId: unknown,
  targetParticipantId: unknown
): Promise<ConversationDto> {
  const authenticatedId = requireValidId(authenticatedParticipantId);
  const targetId = requireValidId(targetParticipantId);

  if (authenticatedId.equals(targetId)) {
    throw createRequestError(
      400,
      "No podés iniciar una conversación con vos mismo."
    );
  }

  const targetExists = await Participant.exists({
    _id: targetId,
  });

  if (!targetExists) {
    throw createRequestError(404, "El participante no existe.");
  }

  const participantIds = [authenticatedId, targetId].sort((a, b) =>
    a.toString().localeCompare(b.toString())
  );

  const participantKey = createParticipantKey(authenticatedId, targetId);

  let conversation;

  try {
    conversation = await Conversation.findOneAndUpdate(
      { participantKey },
      {
        $setOnInsert: {
          participants: participantIds,
          participantKey,
        },
      },
      {
        new: true,
        upsert: true,
        setDefaultsOnInsert: true,
      }
    );
  } catch (error: unknown) {
    // Si dos requests crean la misma conversación a la vez, recupera la existente
    if (!isDuplicateKeyError(error)) {
      throw error;
    }

    conversation = await Conversation.findOne({ participantKey });
  }

  if (!conversation) {
    throw createRequestError(500, "No se pudo crear la conversación.");
  }

  const lastMessages = await findLastMessages([conversation]);

  return toConversationDto(
    conversation,
    lastMessages.get(conversation._id.toString()) ?? null
  );
}

// Lista conversaciones del participante ordenadas por actividad reciente
export async function listConversations(
  authenticatedParticipantId: unknown
): Promise<ConversationDto[]> {
  const participantId = requireValidId(authenticatedParticipantId);

  const conversations = await Conversation.find({
    participants: participantId,
  })
    .sort({
      lastMessageAt: -1,
      updatedAt: -1,
      _id: -1,
    })
    .lean();

  const lastMessages = await findLastMessages(conversations);

  return conversations.map((conversation) =>
    toConversationDto(
      conversation,
      lastMessages.get(conversation._id.toString()) ?? null
    )
  );
}

// Obtiene una conversación específica verificando pertenencia del usuario
export async function getConversationById(
  conversationId: unknown,
  authenticatedParticipantId: unknown
): Promise<ConversationDto> {
  const conversationObjectId = requireValidId(conversationId);
  const participantId = requireValidId(authenticatedParticipantId);

  const conversation = await Conversation.findOne({
    _id: conversationObjectId,
    participants: participantId,
  }).lean();

  if (!conversation) {
    throw createRequestError(
      404,
      "La conversación no existe o no tenés acceso a ella."
    );
  }

  const lastMessages = await findLastMessages([conversation]);

  return toConversationDto(
    conversation,
    lastMessages.get(conversation._id.toString()) ?? null
  );
}

// Registra la fecha de lectura sin alterar updatedAt de la conversación
export async function markConversationAsRead(
  conversationId: unknown,
  authenticatedParticipantId: unknown
): Promise<{ conversationId: string; lastReadAt: Date }> {
  const conversationObjectId = requireValidId(conversationId);
  const participantObjectId = requireValidId(authenticatedParticipantId);
  const lastReadAt = new Date();

  const result = await Conversation.updateOne(
    {
      _id: conversationObjectId,
      participants: participantObjectId,
    },
    {
      $set: {
        [`lastReadAt.${participantObjectId.toString()}`]: lastReadAt,
      },
    },
    { timestamps: false }
  );

  if (result.matchedCount === 0) {
    throw createRequestError(
      404,
      "La conversación no existe o no tenés acceso a ella."
    );
  }

  return {
    conversationId: conversationObjectId.toString(),
    lastReadAt,
  };
}

// Resume mensajes entrantes no leídos del participante en una sola consulta
export async function getUnreadSummary(
  authenticatedParticipantId: unknown
): Promise<UnreadSummaryDto> {
  const participantId = requireValidId(authenticatedParticipantId);
  const participantIdString = participantId.toString();

  const conversations = await Conversation.find({
    participants: participantId,
  })
    .select("_id lastReadAt")
    .lean();

  if (conversations.length === 0) {
    return {
      totalUnread: 0,
      byConversation: {},
      unreadMessages: [],
    };
  }

  const unreadFilters: UnreadMessageFilter[] = conversations.map(
    (conversation) => {
      const filter: UnreadMessageFilter = {
        conversation: conversation._id,
        sender: { $ne: participantId },
      };

      const lastReadAt = readLastReadDate(
        conversation.lastReadAt,
        participantIdString
      );

      if (lastReadAt) {
        filter.createdAt = { $gt: lastReadAt };
      }

      return filter;
    }
  );

  const messages = await Message.find({
    $or: unreadFilters,
  })
    .select("_id conversation sender content createdAt")
    .sort({ createdAt: -1, _id: -1 })
    .lean();

  const byConversation: Record<string, number> = {};

  for (const message of messages) {
    const conversationId = message.conversation.toString();

    byConversation[conversationId] =
      (byConversation[conversationId] || 0) + 1;
  }

  const unreadMessages: LastMessageDto[] = messages.map((message) => ({
    id: message._id.toString(),
    conversationId: message.conversation.toString(),
    senderId: message.sender.toString(),
    content: message.content,
    createdAt: message.createdAt,
  }));

  return {
    totalUnread: unreadMessages.length,
    byConversation,
    unreadMessages,
  };
}