export type AppErrorDetails = Record<string, string | number | boolean>;

export class AppError extends Error {
  public constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number,
    public readonly details?: AppErrorDetails,
  ) {
    super(message);
    this.name = "AppError";
  }
}
