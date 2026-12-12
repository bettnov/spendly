// Errors thrown by controllers and services, turned into JSON in one place (errorHandler).

export class ValidationError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'ValidationError';
    this.code = code;
    this.status = status;
  }
}

export class NotFound extends Error {
  constructor(message = 'Not found.') {
    super(message);
    this.name = 'NotFound';
    this.code = 'NOT_FOUND';
    this.status = 404;
  }
}

// Express error middleware (4 arguments are required for Express to treat it as one).
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err instanceof ValidationError || err instanceof NotFound) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  // Errors from the body parser
  if (err && err.type === 'entity.too.large') {
    return res
      .status(413)
      .json({ error: 'The file is too large (max 20 MB).', code: 'FILE_TOO_LARGE' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid request.', code: 'BAD_REQUEST' });
  }
  // Other client errors: from the body parser (unsupported charset or encoding, corrupt
  // compressed body, aborted request; some have no `type`, but all are marked `expose`),
  // and a URIError from Express for an address that cannot be decoded (/api/categories/%ZZ).
  if (
    err &&
    (err.type || err.expose === true || err instanceof URIError) &&
    Number.isInteger(err.status) &&
    err.status >= 400 &&
    err.status < 500
  ) {
    return res.status(err.status).json({ error: 'Invalid request.', code: 'BAD_REQUEST' });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.', code: 'INTERNAL' });
}
