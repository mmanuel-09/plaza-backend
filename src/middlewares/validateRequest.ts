import type { RequestHandler } from "express";
import type { z } from "zod";

// Valida req.body con Zod y expone el resultado en req.validatedBody
export function validateRequest<T>(schema: z.ZodType<T>): RequestHandler {
  return (req, res, next): void => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      res.status(400).json({
        success: false,
        message: "Los datos enviados no son válidos.",
        errors: result.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      });
      return;
    }

    req.validatedBody = result.data;
    next();
  };
}