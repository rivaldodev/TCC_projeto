export class ApplicationError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    readonly details?: { conflictIds?: string[]; retryAfter?: number },
  ) {
    super(code);
    this.name = 'ApplicationError';
  }
}
