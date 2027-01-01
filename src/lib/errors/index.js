import { kindOf } from './kindOf.js';
/**
 * Custom Error Classes
 *
 * Provides consistent error handling with proper HTTP status codes
 * for organization-scoped operations.
 *
 * Error Semantics:
 * - 401 Unauthorized: No organization selected or invalid authentication
 * - 403 Forbidden: User authenticated but lacks permission for action
 * - 404 Not Found: Resource doesn't exist OR user doesn't have access (hides existence)
 * - 400 Bad Request: Invalid input or validation failure
 * - 500 Internal Server Error: Unexpected server error
 * - 503 Service Unavailable: Something that decides about the person couldn't be read. Neither a yes nor a no
 */

/**
 * Base Application Error
 * All custom errors extend this class
 */
export class AppError extends Error {
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details = null) {
    super(message);
    this.name = 'AppError'; // each kind below writes its own name: a production build shortens class names
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true; // Distinguishes operational errors from programming errors

    Error.captureStackTrace(this, this.constructor);
  }

  toJSON() {
    return {
      error: this.message,
      code: this.code,
      statusCode: this.statusCode,
      ...(this.details && { details: this.details })
    };
  }
}

/**
 * 401 Unauthorized
 * User is not authenticated or session is invalid
 */
export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized', details = null) {
    super(message, 401, 'UNAUTHORIZED', details);
    this.name = 'UnauthorizedError'; // written out: a production build shortens class names
  }
}

/**
 * 403 Forbidden
 * User is authenticated but lacks permission for the requested action
 */
export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden', details = null) {
    super(message, 403, 'FORBIDDEN', details);
    this.name = 'ForbiddenError'; // written out: a production build shortens class names
  }
}

/**
 * 404 Not Found
 * Resource doesn't exist OR user doesn't have access to it
 * Used to hide existence of resources outside user's organization
 */
export class NotFoundError extends AppError {
  constructor(message = 'Resource not found', details = null) {
    super(message, 404, 'NOT_FOUND', details);
    this.name = 'NotFoundError'; // written out: a production build shortens class names
  }
}

/**
 * 400 Bad Request
 * Invalid input, validation failure, or malformed request
 */
export class ValidationError extends AppError {
  constructor(message = 'Validation failed', details = null) {
    super(message, 400, 'VALIDATION_ERROR', details);
    this.name = 'ValidationError'; // written out: a production build shortens class names
  }
}

/**
 * 409 Conflict
 * Resource already exists or state conflict
 */
export class ConflictError extends AppError {
  constructor(message = 'Resource conflict', details = null) {
    super(message, 409, 'CONFLICT', details);
    this.name = 'ConflictError'; // written out: a production build shortens class names
  }
}

/**
 * For the `catch` of a write: what it makes is there already, because somebody made it at the same moment.
 * Every other failure stays what it is.
 * @param {string} says - The answer, in words a person may read
 */
export const madeMeanwhile = (says) => (error) => {
  if (error?.code === 'P2002') throw new ConflictError(says);
  throw error;
};

/**
 * 500 Internal Server Error
 * Unexpected server error
 */
export class InternalServerError extends AppError {
  constructor(message = 'Internal server error', details = null) {
    super(message, 500, 'INTERNAL_ERROR', details);
    this.name = 'InternalServerError'; // written out: a production build shortens class names
  }
}

/**
 * 503 Service Unavailable
 * What the answer depends on couldn't be read, so it says neither yes nor no: trying again can help
 */
export class ServiceUnavailableError extends AppError {
  constructor(message = 'Service temporarily unavailable, try again', details = null) {
    super(message, 503, 'SERVICE_UNAVAILABLE', details);
    this.name = 'ServiceUnavailableError'; // written out: a production build shortens class names
  }
}

/**
 * Organization-Specific Errors
 */

/**
 * No organization selected in session
 * User must select an organization before accessing resources
 */
export class NoOrganizationError extends UnauthorizedError {
  constructor(message = 'No organization selected') {
    super(message, { requiresOrgSelection: true });
    this.name = 'NoOrganizationError'; // written out: a production build shortens class names
    this.code = 'NO_ORGANIZATION_SELECTED';
  }
}

/**
 * User is not a member of the requested organization
 */
export class OrganizationAccessDeniedError extends ForbiddenError {
  constructor(message = 'Access denied to organization') {
    super(message);
    this.name = 'OrganizationAccessDeniedError'; // written out: a production build shortens class names
    this.code = 'ORGANIZATION_ACCESS_DENIED';
  }
}

/**
 * Resource belongs to a different organization
 * Returns 404 to hide existence
 */
export class ResourceNotInOrganizationError extends NotFoundError {
  constructor(resourceType = 'Resource', message = null) {
    super(message || `${resourceType} not found`);
    this.name = 'ResourceNotInOrganizationError'; // written out: a production build shortens class names
    this.code = 'RESOURCE_NOT_IN_ORGANIZATION';
  }
}

/**
 * Sub-organization validation failed
 */
export class InvalidSubOrganizationError extends ValidationError {
  constructor(message = 'Invalid sub-organization') {
    super(message);
    this.name = 'InvalidSubOrganizationError'; // written out: a production build shortens class names
    this.code = 'INVALID_SUB_ORGANIZATION';
  }
}

/**
 * Admin-only action attempted by non-admin user
 */
export class AdminRequiredError extends ForbiddenError {
  constructor(message = 'Administrator privileges required') {
    super(message);
    this.name = 'AdminRequiredError'; // written out: a production build shortens class names
    this.code = 'ADMIN_REQUIRED';
  }
}

/**
 * User account is inactive/deactivated
 */
export class AccountInactiveError extends UnauthorizedError {
  constructor(message = 'Your account has been deactivated') {
    super(message);
    this.name = 'AccountInactiveError'; // written out: a production build shortens class names
    this.code = 'ACCOUNT_INACTIVE';
  }
}

/**
 * The organization somebody works in is switched off
 */
export class OrganizationInactiveError extends UnauthorizedError {
  constructor(message = 'Your organization has been deactivated') {
    super(message);
    this.name = 'OrganizationInactiveError'; // written out: a production build shortens class names
    this.code = 'ORGANIZATION_INACTIVE';
  }
}

/**
 * How a failure is logged. This file is also loaded in the browser, so it
 * holds no server code: the route wrapper (createHandler) registers the
 * server's logger, which logs only the facts of an error (errorLog.js).
 * Until then, only the kind of error is logged, never its message.
 */
let logFailure = (label, error) => {
  const kind = kindOf(error, typeof error);
  console.error(label, { kind });
};

export function setFailureLogger(logger) {
  if (typeof logger === 'function') logFailure = logger;
}

/**
 * Error Handler Middleware
 * Converts errors to consistent API responses
 */
export function errorHandler(error, req, res) {
  // Handle custom AppError instances
  if (error instanceof AppError) {
    return res.status(error.statusCode).json(error.toJSON());
  }

  // Handle Prisma errors
  if (error?.code === 'P2025') {
    // Record not found
    return res.status(404).json({
      error: 'Resource not found',
      code: 'NOT_FOUND'
    });
  }

  if (typeof error?.code === 'string' && error.code.startsWith('P')) {
    // Other Prisma errors: names and codes only, never the values in the message
    logFailure('Database error', error, req);
    return res.status(500).json({
      error: 'Database error',
      code: 'DATABASE_ERROR'
    });
  }

  // Handle unexpected errors
  logFailure('Unexpected error', error, req);
  return res.status(500).json({
    error: 'Internal server error',
    code: 'INTERNAL_ERROR'
  });
}

/**
 * Async Error Handler Wrapper
 * Wraps async API route handlers to catch errors
 *
 * Usage:
 * export default asyncHandler(async (req, res) => {
 *   // Your route logic
 * });
 */
export function asyncHandler(handler) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      errorHandler(error, req, res);
    }
  };
}

/**
 * Assert Utilities
 * Throw errors if conditions aren't met
 */

export function assertOrganizationSelected(organizationId) {
  if (!organizationId) {
    throw new NoOrganizationError();
  }
}

export function assertAdmin(role) {
  const isAdminRole = role === 'admin' || role === 'Admin' || role === 'owner';
  if (!isAdminRole) {
    throw new AdminRequiredError();
  }
}

export function assertResourceExists(resource, resourceType = 'Resource') {
  if (!resource) {
    throw new NotFoundError(`${resourceType} not found`);
  }
}

export function assertResourceInOrganization(resource, subOrganizationIds, resourceType = 'Resource') {
  if (!resource || !subOrganizationIds.includes(resource.sub_organizationId)) {
    throw new ResourceNotInOrganizationError(resourceType);
  }
}

export function assertValidInput(condition, message = 'Invalid input') {
  if (!condition) {
    throw new ValidationError(message);
  }
}

/**
 * Export all error classes and utilities
 */
export default {
  AppError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  ConflictError,
  InternalServerError,
  ServiceUnavailableError,
  NoOrganizationError,
  OrganizationAccessDeniedError,
  ResourceNotInOrganizationError,
  InvalidSubOrganizationError,
  AdminRequiredError,
  AccountInactiveError,
  OrganizationInactiveError,
  errorHandler,
  setFailureLogger,
  asyncHandler,
  assertOrganizationSelected,
  assertAdmin,
  assertResourceExists,
  assertResourceInOrganization,
  assertValidInput
};
