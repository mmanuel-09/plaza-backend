import {
  createPost,
  deletePost,
  listPosts,
  updatePost,
} from "../services/postService.js";
import { postPaginationSchema } from "../validators/postValidator.js";

function invalidPagination(res) {
  return res.status(400).json({
    success: false,
    message: "Los parámetros de paginación no son válidos.",
  });
}

export async function createPostController(req, res, next) {
  try {
    const post = await createPost(
      req.participant.id,
      req.participant.name,
      req.validatedBody.content
    );

    return res.status(201).json({
      success: true,
      data: post,
    });
  } catch (error) {
    next(error);
  }
}

export async function listPostsController(req, res, next) {
  const result = postPaginationSchema.safeParse(req.query);

  if (!result.success) {
    return invalidPagination(res);
  }

  try {
    const posts = await listPosts(result.data);

    return res.status(200).json({
      success: true,
      data: posts,
    });
  } catch (error) {
    next(error);
  }
}

export async function updatePostController(req, res, next) {
  try {
    const post = await updatePost(
      req.params.id,
      req.participant.id,
      req.validatedBody.content
    );

    return res.status(200).json({
      success: true,
      data: post,
    });
  } catch (error) {
    next(error);
  }
}

export async function deletePostController(req, res, next) {
  try {
    const result = await deletePost(req.params.id, req.participant.id);

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}
