import mongoose from "mongoose";
import { Conversation } from "../models/conversation.js";
import { Message } from "../models/message.js";
import { Participant } from "../models/Participant.js";

function createRequestError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function requireValidId(id) {
  if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) {
    throw createRequestError(400, "El identificador no es válido.");
  }

  return new mongoose.Types.ObjectId(id);
}

// Lee lastReadAt tanto si es un Map como si es un objeto plano.
function readLastReadDate(lastReadAt, participantId) {
  const value =
    lastReadAt instanceof Map
      ? lastReadAt.get(participantId)
      : lastReadAt?.[participantId];

  if (value == null) {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);

  return Number.isNaN(date.getTime()) ? null : date;
}

function createParticipantKey(firstId, secondId) {
  return [firstId.toString(), secondId.toString()].sort().join(":");
}

function toConversationDto(conversation, lastMessage = null) {
  const participants = conversation.participants || [];

  return {
    id: conversation._id.toString(),

    participantIds: participants.map((participant) =>
      (participant._id ?? participant).toString()
    ),

    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    lastMessageAt: conversation.lastMessageAt,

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

async function findLastMessages(conversations) {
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

  const lastMessages = new Map();

  for (const message of messages) {
    const conversationId = message.conversation.toString();

    if (!lastMessages.has(conversationId)) {
      lastMessages.set(conversationId, message);
    }
  }

  return lastMessages;
}

export async function createConversation(
  authenticatedParticipantId,
  targetParticipantId
) {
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

  const participantKey = createParticipantKey(
    authenticatedId,
    targetId
  );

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
  } catch (error) {
    // Si dos solicitudes intentan crear la misma conversación,
    // recuperamos la que haya sido creada primero.
    if (error.code !== 11000) {
      throw error;
    }

    conversation = await Conversation.findOne({ participantKey });
  }

  if (!conversation) {
    throw createRequestError(
      500,
      "No se pudo crear la conversación."
    );
  }

  const lastMessages = await findLastMessages([conversation]);

  return toConversationDto(
    conversation,
    lastMessages.get(conversation._id.toString()) ?? null
  );
}

export async function listConversations(authenticatedParticipantId) {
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

export async function getConversationById(
  conversationId,
  authenticatedParticipantId
) {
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

export async function markConversationAsRead(
  conversationId,
  authenticatedParticipantId
) {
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

// Obtener el resumen de mensajes no leídos del participante autenticado.
export async function getUnreadSummary(authenticatedParticipantId) {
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

  // Construimos un filtro por conversación para consultar todos
  // los mensajes entrantes mediante una sola consulta.
  const unreadFilters = conversations.map((conversation) => {
    const filter = {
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
  });

  const messages = await Message.find({
    $or: unreadFilters,
  })
    .select("_id conversation sender content createdAt")
    .sort({ createdAt: -1, _id: -1 })
    .lean();

  const byConversation = {};

  for (const message of messages) {
    const conversationId = message.conversation.toString();

    byConversation[conversationId] =
      (byConversation[conversationId] || 0) + 1;
  }

  const unreadMessages = messages.map((message) => ({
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