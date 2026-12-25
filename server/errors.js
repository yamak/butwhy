/** An error the browser may see. The UI translates `code`; `message` is the English fallback. */
export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The CLI no longer has the saved session: the caller retries with the history as text. */
export class MissingContextError extends Error {}
