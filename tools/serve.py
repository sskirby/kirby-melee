#!/usr/bin/env python3
"""Serve the game from this checkout on the first free port.

Every git worktree can run its own copy side by side: the first one gets
port 8000, the next 8001, and so on. Pass a port (or set PORT) to pin one.

    python3 tools/serve.py          # first free port from 8000
    python3 tools/serve.py 8005     # exactly this port

Responses are sent with caching off, so a plain reload always shows the
files currently on disk.
"""

import functools
import http.server
import os
import socketserver
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIRST_PORT = 8000
PORTS_TO_TRY = 100


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format, *args):
        pass  # keep output to the one ready line


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    # Off, so a port another worktree is using counts as taken.
    allow_reuse_address = False


def branch_name():
    try:
        out = subprocess.run(
            ["git", "rev-parse", "--abbrev-ref", "HEAD"],
            cwd=ROOT, capture_output=True, text=True, check=True,
        )
        return out.stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def open_server(handler):
    pinned = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("PORT")
    if pinned:
        try:
            return Server(("127.0.0.1", int(pinned)), handler)
        except OSError as err:
            sys.exit(f"Can't use port {pinned}: {err.strerror}. Leave the port out to take the first free one.")
    for port in range(FIRST_PORT, FIRST_PORT + PORTS_TO_TRY):
        try:
            return Server(("127.0.0.1", port), handler)
        except OSError:
            continue
    sys.exit(f"No free port between {FIRST_PORT} and {FIRST_PORT + PORTS_TO_TRY - 1}")


def main():
    handler = functools.partial(NoCacheHandler, directory=ROOT)
    server = open_server(handler)
    port = server.server_address[1]
    print(f"Kirby Melee ({branch_name()}) at http://localhost:{port}/", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
