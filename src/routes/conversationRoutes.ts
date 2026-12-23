import { Router } from "express";

import {
  createConversationController,
  listConversationsController,
  getUnreadSummaryController,
  getConversationByIdController,
  markConversationAsReadController,
} from "../controllers/conversationController.js";

import {
  listMessagesController,
  createMessageController,
} from "../controllers/messageController.js";

import { authenticateParticipant } from "../middlewares/authenticateParticipant.js";
import {
  unreadSummaryIpLimiter,
  unreadSummaryParticipantLimiter,
} from "../middlewares/rateLimiters.js";

import { validateOrigin } from "../middlewares/validateOrigin.js";
import { validateRequest } from "../middlewares/validateRequest.js";
import { validateParams } from "../middlewares/validateParams.js";

import {
  conversationIdParamsSchema,
  createConversationSchema,
} from "../validators/conversationValidator.js";

import { createMessageSchema } from "../validators/messageValidator.js";

const router = Router();

// Listar las conversaciones del participante autenticado.
router.get(
  "/",
  authenticateParticipant,
  listConversationsController
);

// Obtener el resumen de mensajes no leídos.
// Orden de protección:
// 1. Limitación por IP.
// 2. Autenticación del participante.
// 3. Limitación por participante autenticado.
// 4. Controlador.
// Debe estar antes de GET /:id.
router.get(
  "/unread-summary",
  unreadSummaryIpLimiter,
  authenticateParticipant,
  unreadSummaryParticipantLimiter,
  getUnreadSummaryController
);

// Crear una conversación o recuperar una existente.
router.post(
  "/",
  validateOrigin,
  authenticateParticipant,
  validateRequest(createConversationSchema),
  createConversationController
);

// Obtener una conversación específica.
router.get(
  "/:id",
  authenticateParticipant,
  getConversationByIdController
);

// Marcar una conversación como leída.
router.patch(
  "/:id/read",
  validateOrigin,
  authenticateParticipant,
  validateParams(conversationIdParamsSchema),
  markConversationAsReadController
);

// Listar los mensajes de una conversación.
router.get(
  "/:id/messages",
  authenticateParticipant,
  listMessagesController
);

// Crear un mensaje privado.
router.post(
  "/:id/messages",
  validateOrigin,
  authenticateParticipant,
  validateRequest(createMessageSchema),
  createMessageController
);

export default router;