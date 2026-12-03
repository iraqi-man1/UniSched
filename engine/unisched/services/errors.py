from __future__ import annotations


class ServiceError(Exception):
    """An expected error that becomes a clean JSON-RPC error reply.

    `code` is a stable string the UI translates; `message` is a fallback.
    """

    def __init__(self, code: str, message: str = "", data: dict | None = None):
        super().__init__(message or code)
        self.code = code
        self.message = message or code
        self.data = data or {}
