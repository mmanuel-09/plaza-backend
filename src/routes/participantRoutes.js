import { Router } from "express";

import {
  createParticipantController,
  getMyParticipantController,
  getParticipantsController,
  createParticipantSessionController,
  renewParticipantSessionActivityController,
  recoverParticipantSessionCsrfController,
  revokeParticipantSessionController,
} from "../controllers/participantController.js";

import { authenticateParticipant } from "../middlewares/authenticateParticipant.js";
import { validateRequest } from "../middlewares/validateRequest.js";
import { validateOrigin } from "../middlewares/validateOrigin.js";

import {
  createParticipantSchema,
  createParticipantSessionSchema,
} from "../validators/participantValidator.js";

const router = Router();

router.get(
  "/me",
  authenticateParticipant,
  getMyParticipantController
);

router.get(
  "/",
  authenticateParticipant,
  getParticipantsController
);

router.post(
  "/",
  validateOrigin,
  validateRequest(createParticipantSchema),
  createParticipantController
);

router.post(
  "/sessions",
  validateOrigin,
  validateRequest(createParticipantSessionSchema),
  createParticipantSessionController
);

router.post(
  "/sessions/activity",
  validateOrigin,
  authenticateParticipant,
  renewParticipantSessionActivityController
);

router.get(
  "/sessions/csrf",
  authenticateParticipant,
  recoverParticipantSessionCsrfController
);

router.delete(
  "/sessions",
  validateOrigin,
  revokeParticipantSessionController
);

export default router;