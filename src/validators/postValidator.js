import { z } from "zod";

const contentSchema = z
  .string()
  .trim()
  .min(1, "El contenido no puede estar vacío.")
  .max(500, "El contenido no puede superar los 500 caracteres.");

export const createPostSchema = z
  .object({
    content: contentSchema,
  })
  .strict();

export const updatePostSchema = z
  .object({
    content: contentSchema,
  })
  .strict();

export const postPaginationSchema = z
  .object({
    limit: z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(Number)
      .pipe(z.number().int().min(1).max(50))
      .optional(),
    cursor: z
      .string()
      .min(1)
      .refine((value) => decodePostCursor(value) !== null)
      .optional(),
  })
  .strict();

export function decodePostCursor(cursor) {
  try {
    if (
      typeof cursor !== "string" ||
      !/^[A-Za-z0-9_-]+$/.test(cursor)
    ) {
      return null;
    }

    const decoded = Buffer.from(cursor, "base64url").toString("utf8");

    if (Buffer.from(decoded, "utf8").toString("base64url") !== cursor) {
      return null;
    }

    const payload = JSON.parse(decoded);
    const keys = Object.keys(payload).sort();

    if (
      keys.length !== 2 ||
      keys[0] !== "createdAt" ||
      keys[1] !== "id" ||
      typeof payload.createdAt !== "string" ||
      typeof payload.id !== "string" ||
      !/^[a-f\d]{24}$/i.test(payload.id)
    ) {
      return null;
    }

    const createdAt = new Date(payload.createdAt);

    if (
      Number.isNaN(createdAt.getTime()) ||
      createdAt.toISOString() !== payload.createdAt
    ) {
      return null;
    }

    return { createdAt, id: payload.id };
  } catch {
    return null;
  }
}

export function encodePostCursor(post) {
  return Buffer.from(
    JSON.stringify({
      createdAt: post.createdAt.toISOString(),
      id: post._id.toString(),
    }),
    "utf8"
  ).toString("base64url");
}
