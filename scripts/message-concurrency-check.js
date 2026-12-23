

import { randomBytes } from "node:crypto";

import { env } from "../dist/config/env.js";

import {
  connectDatabase,
  disconnectDatabase,
} from "../dist/config/database.js";

import { Participant } from "../dist/models/Participant.js";
import { Conversation } from "../dist/models/conversation.js";
import { Message } from "../dist/models/message.js";

import {
  createMessage,
  deleteMessage,
} from "../dist/services/messageService.js";

if (env.NODE_ENV === "production") {
  throw new Error(
    "Esta prueba no se puede ejecutar en producción."
  );
}

const testId = randomBytes(6).toString("hex");

// El prefijo "pt_" permite mantener los usernames
// por debajo del límite de 24 caracteres del modelo.
const testUsernamePrefix = `pt_${testId}`;

const testParticipants = [
  {
    name: "Prueba Plaza A",
    username: `${testUsernamePrefix}_a`,
    credentialHash: randomBytes(32).toString("hex"),
  },
  {
    name: "Prueba Plaza B",
    username: `${testUsernamePrefix}_b`,
    credentialHash: randomBytes(32).toString("hex"),
  },
];

// Identidades exactas generadas para esta ejecución.
const participantIdentityFilters = testParticipants.map(
  ({ username, credentialHash }) => ({
    username,
    credentialHash,
  })
);

const participantIds = [];

let conversationId = null;
let connectionAttempted = false;
let connected = false;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function verifyLastMessageAt(label) {
  const latestMessage = await Message.findOne({
    conversation: conversationId,
  })
    .sort({ createdAt: -1, _id: -1 })
    .lean();

  const conversation = await Conversation.findById(
    conversationId
  ).lean();

  assert(
    conversation,
    "La conversación de prueba no existe."
  );

  const expectedDate = latestMessage?.createdAt ?? null;
  const actualDate = conversation.lastMessageAt ?? null;

  const datesMatch =
    expectedDate === null
      ? actualDate === null
      : actualDate instanceof Date &&
        expectedDate.getTime() === actualDate.getTime();

  assert(
    datesMatch,
    `lastMessageAt inconsistente en ${label}.`
  );

  console.log(`${label}: lastMessageAt correcto.`);
}

async function run() {
  if (!env.MONGODB_URI) {
    throw new Error(
      "MONGODB_URI no está configurada."
    );
  }

  connectionAttempted = true;

  await connectDatabase();
  connected = true;

  console.log("Conectado a MongoDB Atlas.");

  // Comprobamos que los nombres generados no estén ocupados.
  const existingParticipant = await Participant.exists({
    username: {
      $in: testParticipants.map(
        (participant) => participant.username
      ),
    },
  });

  assert(
    !existingParticipant,
    "Ya existe un usuario con uno de los nombres de prueba."
  );

  const participants = await Participant.create(
    testParticipants
  );

  for (const participant of participants) {
    participantIds.push(participant._id);
  }

  const [participantA, participantB] = participants;

  const sortedIds = [participantA._id, participantB._id]
    .sort((a, b) =>
      a.toString().localeCompare(b.toString())
    );

  const participantKey = sortedIds
    .map((id) => id.toString())
    .join(":");

  const conversation = await Conversation.create({
    participants: sortedIds,
    participantKey,
  });

  conversationId = conversation._id;

  console.log(
    "Participantes y conversación temporales creados."
  );

  console.log("Iniciando prueba de concurrencia...");

  for (let iteration = 1; iteration <= 5; iteration++) {
    const initialMessage = await createMessage(
      conversationId.toString(),
      participantA._id.toString(),
      `Mensaje inicial de prueba ${iteration}`
    );

    const results = await Promise.allSettled([
      createMessage(
        conversationId.toString(),
        participantB._id.toString(),
        `Mensaje concurrente ${iteration}`
      ),

      deleteMessage(
        initialMessage.id,
        participantA._id.toString()
      ),
    ]);

    const failures = results.filter(
      (result) => result.status === "rejected"
    );

    assert(
      failures.length === 0,
      `Fallaron operaciones concurrentes en la iteración ${iteration}: ${
        failures
          .map(
            (result) =>
              result.reason?.message ?? "Error desconocido"
          )
          .join("; ")
      }`
    );

    await verifyLastMessageAt(
      `Iteración concurrente ${iteration}`
    );
  }

  console.log(
    "Cinco iteraciones concurrentes superadas."
  );

  // Eliminamos los mensajes restantes mediante el servicio real.
  const remainingMessages = await Message.find({
    conversation: conversationId,
  })
    .select("_id sender")
    .sort({ createdAt: 1, _id: 1 })
    .lean();

  assert(
    remainingMessages.length > 0,
    "No quedaron mensajes para probar la eliminación final."
  );

  console.log(
    `Iniciando eliminación final de ${remainingMessages.length} mensajes.`
  );

  for (
    let index = 0;
    index < remainingMessages.length;
    index++
  ) {
    const message = remainingMessages[index];

    await deleteMessage(
      message._id.toString(),
      message.sender.toString()
    );

    await verifyLastMessageAt(
      `Eliminación final ${index + 1}`
    );
  }

  const remainingCount = await Message.countDocuments({
    conversation: conversationId,
  });

  const finalConversation = await Conversation.findById(
    conversationId
  )
    .select("lastMessageAt")
    .lean();

  assert(
    remainingCount === 0,
    "Todavía quedan mensajes después de la eliminación final."
  );

  assert(
    finalConversation &&
      finalConversation.lastMessageAt === null,
    "lastMessageAt no volvió a null después de eliminar todos los mensajes."
  );

  console.log(
    "Comprobación final superada: lastMessageAt es null."
  );

  console.log("Prueba de integración superada.");
}

async function cleanupTestData() {
  console.log(
    "Iniciando limpieza de datos temporales..."
  );

  // Identificamos los participantes mediante sus credenciales
  // y usernames aleatorios y exactos de esta ejecución.
  const matchingParticipants = await Participant.find({
    $or: participantIdentityFilters,
  })
    .select("_id")
    .lean();

  const idsByString = new Map();

  for (const participant of matchingParticipants) {
    idsByString.set(
      participant._id.toString(),
      participant._id
    );
  }

  // Conservamos también los IDs devueltos por la creación.
  for (const id of participantIds) {
    idsByString.set(id.toString(), id);
  }

  const cleanupParticipantIds = [
    ...idsByString.values(),
  ];

  assert(
    cleanupParticipantIds.length <= 2,
    "Se encontraron más de dos participantes de prueba. Se cancela la limpieza."
  );

  if (cleanupParticipantIds.length === 2) {
    const sortedIds = [
      ...cleanupParticipantIds,
    ].sort((a, b) =>
      a.toString().localeCompare(b.toString())
    );

    const expectedParticipantKey = sortedIds
      .map((id) => id.toString())
      .join(":");

    const temporaryConversation =
      await Conversation.findOne({
        participantKey: expectedParticipantKey,
        participants: {
          $all: sortedIds,
          $size: 2,
        },
      })
        .select("_id")
        .lean();

    if (temporaryConversation) {
      await Message.deleteMany({
        conversation: temporaryConversation._id,
      });

      const conversationDeletion =
        await Conversation.deleteOne({
          _id: temporaryConversation._id,
          participantKey: expectedParticipantKey,
          participants: {
            $all: sortedIds,
            $size: 2,
          },
        });

      assert(
        conversationDeletion.deletedCount === 1,
        "No se pudo eliminar la conversación temporal."
      );

      console.log("Conversación temporal eliminada.");
    }
  }

  // No eliminamos participantes que todavía tengan
  // conversaciones asociadas.
  if (cleanupParticipantIds.length > 0) {
    const remainingConversation =
      await Conversation.exists({
        participants: {
          $in: cleanupParticipantIds,
        },
      });

    assert(
      !remainingConversation,
      "Quedó una conversación asociada a los participantes temporales. Se conservan los participantes."
    );
  }

  // Eliminamos exclusivamente los IDs o las identidades
  // exactas creadas por esta ejecución.
  const participantDeletionFilters = [
    ...participantIdentityFilters,
  ];

  if (participantIds.length > 0) {
    participantDeletionFilters.push({
      _id: {
        $in: participantIds,
      },
    });
  }

  const participantDeletion =
    await Participant.deleteMany({
      $or: participantDeletionFilters,
    });

  console.log(
    `${participantDeletion.deletedCount} participantes temporales eliminados.`
  );

  console.log(
    "Limpieza de datos temporales completada."
  );
}

try {
  await run();
} catch (error) {
  console.error(
    "Error en la prueba:",
    error.message
  );

  process.exitCode = 1;
} finally {
  try {
    if (connected) {
      await cleanupTestData();
    }
  } catch (cleanupError) {
    console.error(
      "Error durante la limpieza:",
      cleanupError.message
    );

    process.exitCode = 1;
  } finally {
    if (connectionAttempted) {
      try {
        await disconnectDatabase();
        console.log("Conexión cerrada.");
      } catch (disconnectError) {
        console.error(
          "Error al cerrar MongoDB:",
          disconnectError.message
        );

        process.exitCode = 1;
      }
    }
  }
}

