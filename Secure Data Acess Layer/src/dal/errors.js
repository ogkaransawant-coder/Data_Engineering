/**
 * Structured domain errors for the Secure Data Access Layer.
 */

export class AppError extends Error {
  constructor(message, { statusCode = 500, code = 'INTERNAL_ERROR', details = null } = {}) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }

  toJSON() {
    return {
      error: this.code,
      message: this.message,
      statusCode: this.statusCode,
      ...(this.details ? { details: this.details } : {})
    };
  }
}

export class AuthorizationError extends AppError {
  constructor(message, details = {}) {
    super(message, {
      statusCode: 403,
      code: 'ABAC_ACCESS_DENIED',
      details
    });
  }
}

export class ValidationError extends AppError {
  constructor(message, details = {}) {
    super(message, {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      details
    });
  }
}

export class NotFoundError extends AppError {
  constructor(message, details = {}) {
    super(message, {
      statusCode: 404,
      code: 'NOT_FOUND',
      details
    });
  }
}
