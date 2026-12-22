import mongoose, { type Types } from "mongoose";
import { Post } from "../models/Post.js";
import {
  decodePostCursor,
  encodePostCursor,
} from "../validators/postValidator.js";

const DEFAULT_PAGE_SIZE = 20;

interface HttpError extends Error {
  status: number;
}

interface PopulatedAuthor {
  _id: Types.ObjectId | string;
  name?: string | null;
}

type PostAuthorRef =
  | Types.ObjectId
  | string
  | PopulatedAuthor
  | null
  | undefined;

interface PostSource {
  _id: Types.ObjectId | string;
  author?: PostAuthorRef;
  content: string;
  createdAt: Date;
  updatedAt: Date;
  hasBeenEdited?: boolean;
}

export interface PostDto {
  id: string;
  authorId: string | null;
  authorName: string;
  content: string;
  createdAt: Date;
  updatedAt: Date | null;
}

export interface ListPostsParams {
  limit?: number;
  cursor?: string;
}

export interface ListPostsResult {
  posts: PostDto[];
  nextCursor: string | null;
}

function createRequestError(status: number, message: string): HttpError {
  const error = new Error(message) as HttpError;
  error.status = status;
  return error;
}

function requireValidId(id: unknown): Types.ObjectId {
  if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) {
    throw createRequestError(
      400,
      "El identificador de la publicación no es válido."
    );
  }

  return new mongoose.Types.ObjectId(id);
}

// Distingue autor populado de un ObjectId/string sin popular
function isPopulatedAuthor(author: PostAuthorRef): author is PopulatedAuthor {
  return (
    typeof author === "object" &&
    author !== null &&
    ("_id" in author || "name" in author)
  );
}

function toPostDto(
  post: PostSource,
  authenticatedAuthorName?: string
): PostDto {
  const author = post.author;
  const populatedAuthor = isPopulatedAuthor(author) ? author : null;
  const authorId = populatedAuthor ? populatedAuthor._id : author;

  return {
    id: post._id.toString(),
    authorId: authorId ? authorId.toString() : null,
    authorName:
      authenticatedAuthorName ??
      populatedAuthor?.name ??
      "Usuario eliminado",
    content: post.content,
    createdAt: post.createdAt,
    updatedAt: post.hasBeenEdited ? post.updatedAt : null,
  };
}

// Verifica existencia y autoría antes de editar o eliminar
async function findPostForParticipant(
  postId: unknown,
  participantId: string
) {
  const objectId = requireValidId(postId);
  const post = await Post.findById(objectId)
    .select("+hasBeenEdited")
    .populate<{ author: PopulatedAuthor | null }>({
      path: "author",
      select: "_id name",
    });

  if (!post) {
    throw createRequestError(404, "Publicación inexistente.");
  }

  if (!post.author || post.author._id.toString() !== participantId) {
    throw createRequestError(
      403,
      "No tenés permiso para modificar esta publicación."
    );
  }

  return { post, objectId };
}

export async function createPost(
  participantId: Types.ObjectId | string,
  participantName: string,
  content: string
): Promise<PostDto> {
  const post = await new Post({
    author: participantId,
    content,
  }).save();

  return toPostDto(post, participantName);
}

// Pagina por cursor (limit + 1 para saber si hay página siguiente)
export async function listPosts({
  limit = DEFAULT_PAGE_SIZE,
  cursor,
}: ListPostsParams = {}): Promise<ListPostsResult> {
  const decodedCursor = cursor ? decodePostCursor(cursor) : null;

  if (cursor && !decodedCursor) {
    throw createRequestError(
      400,
      "Los parámetros de paginación no son válidos."
    );
  }

  const filter = decodedCursor
    ? {
        $or: [
          { createdAt: { $lt: decodedCursor.createdAt } },
          {
            createdAt: decodedCursor.createdAt,
            _id: { $lt: new mongoose.Types.ObjectId(decodedCursor.id) },
          },
        ],
      }
    : {};

  const posts = await Post.find(filter)
    .select("+hasBeenEdited")
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .populate<{ author: PopulatedAuthor | null }>({
      path: "author",
      select: "_id name",
    })
    .lean();

  const hasMore = posts.length > limit;
  const page = hasMore ? posts.slice(0, limit) : posts;

  return {
    posts: page.map((post) => toPostDto(post)),
    nextCursor: hasMore ? encodePostCursor(page[page.length - 1]) : null,
  };
}

export async function updatePost(
  postId: unknown,
  participantId: string,
  content: string
): Promise<PostDto> {
  const { post } = await findPostForParticipant(postId, participantId);

  post.content = content;
  post.hasBeenEdited = true;
  await post.save();

  return toPostDto(post);
}

export async function deletePost(
  postId: unknown,
  participantId: string
): Promise<{ id: string }> {
  const { post, objectId } = await findPostForParticipant(
    postId,
    participantId
  );
  const result = await Post.deleteOne({
    _id: objectId,
    author: participantId,
  });

  if (result.deletedCount !== 1) {
    throw createRequestError(404, "Publicación inexistente.");
  }

  return { id: post._id.toString() };
}