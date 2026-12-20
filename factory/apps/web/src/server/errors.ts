export class HttpError extends Error {
  constructor(public status: number, public code: string, message = code) {
    super(message);
  }
}
export const unauthorized = (code = "UNAUTHORIZED") => new HttpError(401, code);
export const forbidden = (code = "FORBIDDEN") => new HttpError(403, code);
export const badRequest = (code = "BAD_REQUEST") => new HttpError(400, code);
export const conflict = (code = "CONFLICT") => new HttpError(409, code);
export const tooMany = (code = "RATE_LIMITED") => new HttpError(429, code);
