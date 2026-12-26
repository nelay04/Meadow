"""The API server's own log must not contain working credentials.

Share, invitation, activation and reset links carry their secret in the address, and so
does the websocket's token. uvicorn logs whole addresses by default, which turned every
reader of the log into a holder of those links.

These go through uvicorn's real logger names and message formats, because the thing being
pinned is that the filter is attached to the loggers uvicorn actually writes to.
"""

import logging
from collections.abc import Iterator

import pytest
from starlette.testclient import TestClient

SECRET = "sEcReT-value_0123456789abcdef"

ACCESS_FORMAT = '%s - "%s %s HTTP/%s" %d'
SOCKET_FORMAT = '%s - "WebSocket %s" [accepted]'


class _Capture(logging.Handler):
    def __init__(self) -> None:
        super().__init__(logging.INFO)
        self.lines: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.lines.append(record.getMessage())


@pytest.fixture
def captured(client: TestClient) -> Iterator[_Capture]:
    """What uvicorn's loggers emit once the app has been imported."""
    handler = _Capture()
    loggers = [logging.getLogger("uvicorn.access"), logging.getLogger("uvicorn.error")]
    levels = [logger.level for logger in loggers]
    for logger in loggers:
        logger.addHandler(handler)
        logger.setLevel(logging.INFO)
    yield handler
    for logger, level in zip(loggers, levels, strict=True):
        logger.removeHandler(handler)
        logger.setLevel(level)


@pytest.mark.parametrize(
    ("address", "logged"),
    [
        (f"/api/v1/share/{SECRET}", "/api/v1/share/[redacted]"),
        (f"/api/v1/share/{SECRET}/ws-token", "/api/v1/share/[redacted]/ws-token"),
        (f"/api/v1/share/{SECRET}/password/verify", "/api/v1/share/[redacted]/password/verify"),
        (f"/api/v1/invites/{SECRET}", "/api/v1/invites/[redacted]"),
        (f"/api/v1/invites/{SECRET}/accept", "/api/v1/invites/[redacted]/accept"),
        (f"/api/v1/connect/requests/{SECRET}", "/api/v1/connect/requests/[redacted]"),
        (f"/api/v1/auth/activate?token={SECRET}", "/api/v1/auth/activate?[redacted]"),
        (f"/api/v1/auth/password/reset?token={SECRET}", "/api/v1/auth/password/reset?[redacted]"),
        (
            f"/api/v1/auth/google/callback?code={SECRET}&state=x",
            "/api/v1/auth/google/callback?[redacted]",
        ),
        (f"/api/v1/share/{SECRET}?x={SECRET}", "/api/v1/share/[redacted]?[redacted]"),
        # Nothing secret in these, so they stay as useful as they were.
        ("/api/v1/boards", "/api/v1/boards"),
        (
            "/api/v1/boards/3f2b8c1e-0000-4000-8000-000000000001/share",
            "/api/v1/boards/3f2b8c1e-0000-4000-8000-000000000001/share",
        ),
        ("/healthz", "/healthz"),
    ],
)
def test_a_request_is_logged_without_its_secret(
    captured: _Capture, address: str, logged: str
) -> None:
    logging.getLogger("uvicorn.access").info(
        ACCESS_FORMAT, "203.0.113.7:5000", "GET", address, "1.1", 200
    )
    assert captured.lines == [f'203.0.113.7:5000 - "GET {logged} HTTP/1.1" 200']


def test_a_websocket_is_logged_without_its_token(captured: _Capture) -> None:
    """uvicorn writes these to its error logger, not the access one."""
    logging.getLogger("uvicorn.error").info(
        SOCKET_FORMAT, "203.0.113.7:5000", f"/ws/board/abc?token={SECRET}"
    )
    assert captured.lines == ['203.0.113.7:5000 - "WebSocket /ws/board/abc?[redacted]" [accepted]']


def test_other_messages_pass_through(captured: _Capture) -> None:
    logging.getLogger("uvicorn.error").info("Started server process [%d]", 7)
    logging.getLogger("uvicorn.error").info("Application startup complete.")
    assert captured.lines == ["Started server process [7]", "Application startup complete."]
