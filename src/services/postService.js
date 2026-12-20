import mongoose from "mongoose";
import { Post } from "../models/Post.js";
import {
  decodePostCursor,
  encodePostCursor,
} from "../validators/postValidator.js";

const DEFAULT_PAGE_SIZE = 20;

function createRequestError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function requireValidId(id) {
  if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id)) {
    throw createRequestError(400, "El identificador de la publicación no es válido.");
  }

  return new mongoose.Types.ObjectId(id);
}

function toPostDto(post, authenticatedAuthorName) {
  const author = post.author;
  const authorId = author?._id ?? author;

  return {
    id: post._id.toString(),
    authorId: authorId ? authorId.toString() : null,
    authorName: authenticatedAuthorName ?? author?.name ?? "Usuario eliminado",
    content: post.content,
    createdAt: post.createdAt,
    updatedAt: post.hasBeenEdited ? post.updatedAt : null,
  };
}

async function findPostForParticipant(postId, participantId) {
  const objectId = requireValidId(postId);
  const post = await Post.findById(objectId)
    .select("+hasBeenEdited")
    .populate({ path: "author", select: "_id name" });

  if (!post) {
    throw createRequestError(404, "Publicación inexistente.");
  }

  if (!post.author || post.author._id.toString() !== participantId) {
    throw createRequestError(403, "No tenés permiso para modificar esta publicación.");
  }

  return { post, objectId };
}

export async function createPost(participantId, participantName, content) {
  const post = await new Post({
    author: participantId,
    content,
  }).save();

  return toPostDto(post, participantName);
}

export async function listPosts({ limit = DEFAULT_PAGE_SIZE, cursor } = {}) {
  let filter = {};

  if (cursor) {
    const decodedCursor = decodePostCursor(cursor);
    if (!decodedCursor) {
      throw createRequestError(400, "Los parámetros de paginación no son válidos.");
    }

    filter = {
      $or: [
        { createdAt: { $lt: decodedCursor.createdAt } },
        {
          createdAt: decodedCursor.createdAt,
          _id: { $lt: new mongoose.Types.ObjectId(decodedCursor.id) },
        },
      ],
    };
  }

  const posts = await Post.find(filter)
    .select("+hasBeenEdited")
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .populate({ path: "author", select: "_id name" })
    .lean();

  const hasMore = posts.length > limit;
  const page = hasMore ? posts.slice(0, limit) : posts;

  return {
    posts: page.map((post) => toPostDto(post)),
    nextCursor: hasMore ? encodePostCursor(page[page.length - 1]) : null,
  };
}

export async function updatePost(postId, participantId, content) {
  const { post } = await findPostForParticipant(postId, participantId);

  post.content = content;
  post.hasBeenEdited = true;
  await post.save();

  return toPostDto(post);
}

export async function deletePost(postId, participantId) {
  const { post, objectId } = await findPostForParticipant(postId, participantId);
  const result = await Post.deleteOne({
    _id: objectId,
    author: participantId,
  });

  if (result.deletedCount !== 1) {
    throw createRequestError(404, "Publicación inexistente.");
  }

  return { id: post._id.toString() };
}