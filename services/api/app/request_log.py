"""Keep working credentials out of the API server's own log.

Some links are the credential: a share or invitation link carries its secret in the path,
an activation or reset link in the query, and the websocket its token in the query too.
uvicorn logs whole addresses, so anyone who could read the log could open those links for
as long as they lasted.

A filter on uvicorn's loggers rather than turning its access log off, because the rest of
the line is worth having. nginx writes the same addresses to its own log and redacts them
the same way in `docker/nginx/nginx.conf`: a route that puts a secret in its path belongs
in both lists.
"""

import logging
import re

_REDACTED = "[redacted]"

#: Routes whose next path segment is a secret.
_SECRET_SEGMENT = re.compile(r"^(/api/v1/(?:share|invites|connect/requests)/)[^/?]+")


def redact_address(address: str) -> str:
    """A path and query with everything that could be a secret removed.

    The query goes whole rather than by name. An allowlist of harmless parameters would
    keep a little more, and a new parameter nobody thought about would be logged until
    somebody noticed.
    """
    path, separator, _ = address.partition("?")
    path = _SECRET_SEGMENT.sub(rf"\g<1>{_REDACTED}", path)
    return f"{path}?{_REDACTED}" if separator else path


class _RedactAddresses(logging.Filter):
    """Rewrites the address in place. Never drops a line."""

    def filter(self, record: logging.LogRecord) -> bool:
        # uvicorn passes the address as an argument of its own, and it is the only one
        # that starts with a slash.
        if isinstance(record.args, tuple):
            record.args = tuple(
                redact_address(arg) if isinstance(arg, str) and arg.startswith("/") else arg
                for arg in record.args
            )
        return True


_FILTER = _RedactAddresses()


def install() -> None:
    """Attach the filter. uvicorn configures its loggers before it imports the app.

    Both loggers: requests go to `uvicorn.access` and websocket handshakes, tokens
    included, go to `uvicorn.error`. Adding the same filter twice is a no-op.
    """
    for name in ("uvicorn.access", "uvicorn.error"):
        logging.getLogger(name).addFilter(_FILTER)
