export class ApplicationError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    readonly details?: { conflictIds: string[] },
  ) {
    super(code);
    this.name = 'ApplicationError';
  }
}
