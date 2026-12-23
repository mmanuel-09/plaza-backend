
import { Router } from "express";

import {
  deleteMessageController,
} from "../controllers/messageController.js";

import { authenticateParticipant } from "../middlewares/authenticateParticipant.js";
import { validateOrigin } from "../middlewares/validateOrigin.js";
import { validateParams } from "../middlewares/validateParams.js";

import {
  messageIdParamsSchema,
} from "../validators/messageParamsValidator.js";

const router = Router();

// Eliminar un mensaje propio.
router.delete(
  "/:id",
  validateOrigin,
  authenticateParticipant,
  validateParams(messageIdParamsSchema),
  deleteMessageController
);

export default router;
