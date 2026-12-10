import type { FastifyInstance } from "fastify";

import { AppError, type AppErrorDetails } from "./app-error.js";

interface ErrorResponse {
  error: {
    code: string;
    details?: AppErrorDetails;
    message: string;
  };
}

function errorResponse(code: string, message: string, details?: AppErrorDetails): ErrorResponse {
  return { error: { code, ...(details ? { details } : {}), message } };
}

function isValidationError(error: unknown): error is { validation: unknown } {
  return typeof error === "object" && error !== null && "validation" in error;
}

export function registerErrorHandling(server: FastifyInstance): void {
  server.setNotFoundHandler((_request, reply) => {
    return reply.status(404).send(errorResponse("NOT_FOUND", "Route not found"));
  });

  server.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      request.log.info({ code: error.code, err: error }, "Request rejected");
      return reply
        .status(error.statusCode)
        .send(errorResponse(error.code, error.message, error.details));
    }

    if (isValidationError(error)) {
      request.log.info({ err: error }, "Request validation failed");
      return reply.status(400).send(errorResponse("VALIDATION_ERROR", "Request validation failed"));
    }

    request.log.error({ err: error }, "Unhandled API error");
    return reply
      .status(500)
      .send(errorResponse("INTERNAL_SERVER_ERROR", "Unexpected server error"));
  });
}
