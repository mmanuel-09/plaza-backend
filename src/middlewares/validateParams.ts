import type { RequestHandler } from "express";
import type { z } from "zod";

// Valida req.params con Zod y expone el resultado en req.validatedParams
export function validateParams<T>(schema: z.ZodType<T>): RequestHandler {
  return (req, res, next): void => {
    const result = schema.safeParse(req.params);

    if (!result.success) {
      res.status(400).json({
        success: false,
        message: "Los parámetros enviados no son válidos.",
        errors: result.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      });
      return;
    }

    req.validatedParams = result.data;
    next();
  };
}