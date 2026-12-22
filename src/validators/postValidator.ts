import { z } from "zod";

// Regla compartida para crear y editar publicaciones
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

// Query params de paginación por cursor (limit entre 1 y 50)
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

export interface PostCursor {
  createdAt: Date;
  id: string;
}

// Contrato mínimo para aceptar documentos Mongoose o mocks en tests
export interface PostCursorSource {
  createdAt: Date;
  _id: { toString(): string };
}

// Decodifica y valida base64url canónico, estructura exacta e ISO válido
export function decodePostCursor(cursor: unknown): PostCursor | null {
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

    // Parseo seguro antes de leer propiedades (evita any implícito)
    const payload: unknown = JSON.parse(decoded);

    if (
      typeof payload !== "object" ||
      payload === null ||
      Array.isArray(payload)
    ) {
      return null;
    }

    const record = payload as Record<string, unknown>;
    const keys = Object.keys(record).sort();

    if (
      keys.length !== 2 ||
      keys[0] !== "createdAt" ||
      keys[1] !== "id" ||
      typeof record.createdAt !== "string" ||
      typeof record.id !== "string" ||
      !/^[a-f\d]{24}$/i.test(record.id)
    ) {
      return null;
    }

    const createdAt = new Date(record.createdAt);

    if (
      Number.isNaN(createdAt.getTime()) ||
      createdAt.toISOString() !== record.createdAt
    ) {
      return null;
    }

    return { createdAt, id: record.id };
  } catch {
    return null;
  }
}

// Serializa fecha e ID para la página siguiente
export function encodePostCursor(post: PostCursorSource): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: post.createdAt.toISOString(),
      id: post._id.toString(),
    }),
    "utf8"
  ).toString("base64url");
}

export type CreatePostInput = z.infer<typeof createPostSchema>;
export type UpdatePostInput = z.infer<typeof updatePostSchema>;
export type PostPaginationQuery = z.infer<typeof postPaginationSchema>;