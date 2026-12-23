import { Router } from "express";
import {
  createPostController,
  deletePostController,
  listPostsController,
  updatePostController,
} from "../controllers/postController.js";
import { authenticateParticipant } from "../middlewares/authenticateParticipant.js";
import { validateOrigin } from "../middlewares/validateOrigin.js";
import { validateRequest } from "../middlewares/validateRequest.js";
import {
  createPostSchema,
  updatePostSchema,
} from "../validators/postValidator.js";

const router = Router();

router.get("/", authenticateParticipant, listPostsController);

router.post(
  "/",
  validateOrigin,
  authenticateParticipant,
  validateRequest(createPostSchema),
  createPostController
);

router.patch(
  "/:id",
  validateOrigin,
  authenticateParticipant,
  validateRequest(updatePostSchema),
  updatePostController
);

router.delete(
  "/:id",
  validateOrigin,
  authenticateParticipant,
  deletePostController
);

export default router;
