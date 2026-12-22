"""Typed domain exceptions mapped to standard API error envelopes."""

from __future__ import annotations


class AppError(Exception):
    """Base application exception rendered into standard JSON error format."""

    status_code: int = 500
    code: str = "INTERNAL_ERROR"

    def __init__(
        self,
        message: str,
        *,
        code: str | None = None,
        status_code: int | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        if code is not None:
            self.code = code
        if status_code is not None:
            self.status_code = status_code


class ValidationAppError(AppError):
    status_code = 400
    code = "BAD_REQUEST"


class AuthenticationError(AppError):
    status_code = 401
    code = "UNAUTHORIZED"


class TokenRevokedError(AuthenticationError):
    status_code = 401
    code = "UNAUTHORIZED"


class AuthorizationError(AppError):
    status_code = 403
    code = "FORBIDDEN"


class NotFoundError(AppError):
    status_code = 404
    code = "NOT_FOUND"


class ConflictError(AppError):
    status_code = 409
    code = "CONFLICT"


class UnprocessableEntityError(AppError):
    status_code = 422
    code = "UNPROCESSABLE_ENTITY"


class DuplicateEmailError(ConflictError):
    status_code = 409
    code = "CONFLICT"

    def __init__(self, message: str = "An account with this email already exists.") -> None:
        super().__init__(message)


class ServiceUnavailableError(AppError):
    status_code = 503
    code = "SERVICE_UNAVAILABLE"
