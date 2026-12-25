"""Passes the pairing details between the laptop and the phone, and nothing else.

One room per laptop, named by a random key only its QR code holds. A room keeps
the laptop's latest offer and the phone's answer to it, in memory, for as long
as the laptop is waiting. The video itself never comes through here.

  PUT /signal/<room>/offer        the laptop: {"id", "sdp"}
  GET /signal/<room>/answer?id=   the laptop, once a second; also says "still here"
  GET /signal/<room>/offer        the phone, once a second
  PUT /signal/<room>/answer       the phone: {"id", "sdp", "phone"}
  GET /signal/<room>/ice          either: the TURN server to fall back on (coturn, same pod)
  PUT /signal/<room>/note         either: how connecting went, for the log
"""

import base64
import hashlib
import hmac
import json
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

MAX_BODY = 64 * 1024
MAX_ROOMS = 200
HERE_S = 8  # a laptop not heard from for this long is not waiting any more
KEEP_S = 60
TURN_URL = os.environ.get("TURN_URL", "")
TURN_SECRET = os.environ.get("TURN_SECRET", "")
TURN_S = 12 * 3600

ROUTE = re.compile(r"^/signal/([A-Za-z0-9_-]{22})/(offer|answer|ice|note)$")
rooms: dict[str, dict] = {}
lock = threading.Lock()


def ice():
    """Credentials that expire, as coturn's use-auth-secret checks them."""
    if not (TURN_URL and TURN_SECRET):
        return []
    user = f"{int(time.time()) + TURN_S}:treblewise"
    mac = hmac.new(TURN_SECRET.encode(), user.encode(), hashlib.sha1).digest()
    return [{"urls": TURN_URL, "username": user, "credential": base64.b64encode(mac).decode()}]


def say(name, *what):
    text = " ".join(str(part) for part in what)
    print(time.strftime("%H:%M:%S"), name[:4], "".join(c if c.isprintable() else " " for c in text)[:2000], flush=True)


def addresses(sdp):
    found = re.findall(r"a=candidate:\S+ 1 (\S+) \d+ (\S+) \d+ typ (\w+)", sdp)
    return ", ".join(sorted({f"{kind}/{proto.lower()} {'(hidden).local' if ip.endswith('.local') else ip}" for proto, ip, kind in found})) or "none"


class Relay(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 30

    def log_message(self, *_):
        pass

    def reply(self, status, body=None):
        data = b"" if body is None else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        if data:
            self.send_header("Content-Type", "application/json")
        if status != 204:
            self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        url = urlsplit(self.path)
        route = ROUTE.match(url.path)
        if not route:
            return self.reply(404)
        name, what = route.groups()
        if what == "ice":
            return self.reply(200, ice())
        if what == "note":
            return self.reply(404)
        now = time.monotonic()
        with lock:
            room = rooms.get(name)
            if what == "offer":
                waiting = room and room["answer"] is None and now - room["seen"] < HERE_S
                status, body = (200, {"id": room["id"], "sdp": room["sdp"]}) if waiting else (204, None)
            elif not room or room["id"] != parse_qs(url.query).get("id", [""])[0]:
                status, body = 404, None
            else:
                room["seen"] = now
                status, body = (200, {"sdp": room["answer"], "phone": room["phone"]}) if room["answer"] else (204, None)
        self.reply(status, body)

    def do_PUT(self):
        route = ROUTE.match(urlsplit(self.path).path)
        length = self.headers.get("Content-Length", "")
        if not route or not length.isdigit() or int(length) > MAX_BODY:
            self.close_connection = True  # the body was not read
            return self.reply(413 if route else 404)
        try:
            body = json.loads(self.rfile.read(int(length)))
            if route.group(2) == "note":
                say(route.group(1), "note:", str(body["text"]), "|", self.headers.get("User-Agent", "")[:160])
                return self.reply(204)
            ident, sdp, phone = body["id"], body["sdp"], str(body.get("phone", "phone"))[:64]
            if not (isinstance(ident, str) and 0 < len(ident) <= 64 and isinstance(sdp, str) and sdp.startswith("v=0")):
                raise ValueError
        except (ValueError, KeyError, TypeError):
            return self.reply(400)
        name, what = route.groups()
        if what == "ice":
            return self.reply(404)
        now = time.monotonic()
        with lock:
            for old in [key for key, room in rooms.items() if now - room["seen"] > KEEP_S]:
                del rooms[old]
            room = rooms.get(name)
            if what == "offer":
                if not room and len(rooms) >= MAX_ROOMS:
                    status = 503
                else:
                    rooms[name] = {"id": ident, "sdp": sdp, "answer": None, "seen": now}
                    status = 204
            elif not room or room["id"] != ident or room["answer"] is not None:
                status = 409
            else:
                room["answer"] = sdp
                room["phone"] = phone
                status = 204
        say(name, what, status, "build:", str(body.get("build", "old"))[:20], *(["phone:", phone[:4]] if what == "answer" else []), "addresses:", addresses(sdp))
        self.reply(status)


if __name__ == "__main__":
    ThreadingHTTPServer((os.environ.get("LISTEN", "127.0.0.1"), 8081), Relay).serve_forever()
