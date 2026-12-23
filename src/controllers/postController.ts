import type { NextFunction, Request, Response } from "express";
import {
  createPost,
  deletePost,
  listPosts,
  updatePost,
} from "../services/postService.js";
import {
  postPaginationSchema,
  type CreatePostInput,
  type UpdatePostInput,
} from "../validators/postValidator.js";

function invalidPagination(res: Response): void {
  res.status(400).json({
    success: false,
    message: "Los parámetros de paginación no son válidos.",
  });
}

// Crea una publicación asociada al participante autenticado
export async function createPostController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = req.validatedBody as CreatePostInput;
    const post = await createPost(
      req.participant!.id,
      req.participant!.name,
      body.content
    );

    res.status(201).json({
      success: true,
      data: post,
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Lista publicaciones paginadas por cursor
export async function listPostsController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const result = postPaginationSchema.safeParse(req.query);

  if (!result.success) {
    invalidPagination(res);
    return;
  }

  try {
    const posts = await listPosts(result.data);

    res.status(200).json({
      success: true,
      data: posts,
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Edita el contenido de una publicación propia
export async function updatePostController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = req.validatedBody as UpdatePostInput;
    const post = await updatePost(
      req.params.id,
      req.participant!.id,
      body.content
    );

    res.status(200).json({
      success: true,
      data: post,
    });
  } catch (error: unknown) {
    next(error);
  }
}

// Elimina una publicación propia
export async function deletePostController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await deletePost(req.params.id, req.participant!.id);

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    next(error);
  }
}