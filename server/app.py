"""Server HTTP + WebSocket cho app dẫn game 《Gánh hát ô hợp》.

Chạy:  python -m server.app  (mặc định cổng 8080)
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import random
import time
from pathlib import Path

from aiohttp import WSMsgType, web

from .engine import DIRECTOR, Content, GameError, Room
from .supabase_store import SupabaseRoomStore

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
DATA = Path(os.environ.get("GHOH_DATA", ROOT / "data" / "rooms"))
CONTENT = Content(ROOT / "content" / "game.json")
ROOM_TTL = 3 * 24 * 3600  # phòng cũ hơn 3 ngày sẽ bị dọn

log = logging.getLogger("ghoh")


class Hub:
    def __init__(self):
        self.rooms: dict[str, Room] = {}
        self.conns: dict[str, set] = {}   # code -> {(ws, kind, charId)}
        self.store = SupabaseRoomStore.from_env()
        if self.store:
            self._load_supabase()
        else:
            self._load()

    def _attach_store(self, room: Room):
        if self.store:
            room._persist_hook = self.store.save

    def _load_supabase(self):
        try:
            for d in self.store.load_all(ROOM_TTL):
                room = Room(CONTENT, d, DATA)
                self._attach_store(room)
                self.rooms[d["code"]] = room
            log.info("Loaded %d rooms from Supabase", len(self.rooms))
        except Exception as e:  # noqa: BLE001
            log.exception("Supabase room load failed: %s", e)
            raise RuntimeError("Could not load rooms from Supabase; refusing to start with empty state") from e

    def _load(self):
        DATA.mkdir(parents=True, exist_ok=True)
        for p in DATA.glob("*.json"):
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                if time.time() - d.get("updatedAt", 0) > ROOM_TTL:
                    p.unlink()
                    continue
                room = Room(CONTENT, d, DATA)
                self._attach_store(room)
                self.rooms[d["code"]] = room
            except Exception as e:  # noqa: BLE001
                log.warning("Không đọc được %s: %s", p, e)
        log.info("Đã nạp %d phòng", len(self.rooms))

    def new_code(self) -> str:
        while True:
            c = str(random.randint(10_000_000, 99_999_999))
            if c not in self.rooms:
                return c

    def get(self, code: str) -> Room:
        r = self.rooms.get((code or "").strip())
        if not r:
            raise GameError("Không tìm thấy phòng. Kiểm tra lại mã phòng.")
        return r

    def add(self, room: Room):
        self._attach_store(room)
        self.rooms[room.code] = room

    def online(self, code: str) -> set[str]:
        return {cid for (_, kind, cid) in self.conns.get(code, set()) if kind == "player"}

    async def broadcast(self, code: str):
        room = self.rooms.get(code)
        if not room:
            return
        online = self.online(code)
        dm_view = None
        for (ws, kind, cid) in list(self.conns.get(code, set())):
            try:
                if kind == "dm":
                    dm_view = dm_view or room.view_dm(online)
                    await ws.send_json({"type": "state", "view": dm_view})
                else:
                    await ws.send_json({"type": "state", "view": room.view_player(cid, online)})
            except Exception:  # noqa: BLE001
                pass

    async def kick(self, code: str, cid: str):
        for item in list(self.conns.get(code, set())):
            ws, kind, c = item
            if kind == "player" and c == cid:
                try:
                    await ws.send_json({"type": "kicked"})
                    await ws.close()
                except Exception:  # noqa: BLE001
                    pass
                self.conns[code].discard(item)


hub: Hub


def jerr(msg: str, status: int = 400):
    return web.json_response({"ok": False, "error": msg}, status=status)


async def body(request) -> dict:
    try:
        return await request.json()
    except Exception:  # noqa: BLE001
        return {}


# ---------------------------------------------------------------- HTTP API
async def api_create(request):
    b = await body(request)
    pin = str(b.get("pin", "")).strip()
    if not (pin.isdigit() and 4 <= len(pin) <= 8):
        return jerr("Mã PIN của DM phải gồm 4–8 chữ số.")
    code = hub.new_code()
    room = Room.create(CONTENT, code, pin, DATA)
    hub.add(room)
    return web.json_response({"ok": True, "code": code, "dmToken": room.new_dm_token()})


async def api_dm_login(request):
    b = await body(request)
    try:
        room = hub.get(request.match_info["code"])
    except GameError as e:
        return jerr(str(e), 404)
    if not room.check_pin(str(b.get("pin", "")).strip()):
        return jerr("Sai mã PIN của DM.", 403)
    return web.json_response({"ok": True, "code": room.code, "dmToken": room.new_dm_token()})


async def api_room(request):
    try:
        room = hub.get(request.match_info["code"])
    except GameError as e:
        return jerr(str(e), 404)
    online = hub.online(room.code)
    return web.json_response({"ok": True, "code": room.code, "closed": room.d["closed"],
                              "stage": room.d["stage"], "players": room._players_public(online)})


async def api_state(request):
    """Load persisted room state on demand for a process that started before it was created."""
    code = request.match_info["code"]
    try:
        room = hub.get(code)
    except GameError:
        if not hub.store:
            return jerr("Không tìm thấy phòng. Kiểm tra lại mã phòng.", 404)
        try:
            state = hub.store.get(code)
            if not state:
                return jerr("Không tìm thấy phòng. Kiểm tra lại mã phòng.", 404)
            room = Room(CONTENT, state, DATA)
            hub.add(room)
        except Exception as e:  # noqa: BLE001
            log.exception("Supabase room lookup failed: %s", e)
            return jerr("Không tải được phòng từ cơ sở dữ liệu.", 503)
    online = hub.online(room.code)
    return web.json_response({"ok": True, "view": room.view_dm(online)})


async def api_join(request):
    b = await body(request)
    try:
        room = hub.get(request.match_info["code"])
        token = room.join(str(b.get("charId", "")), b.get("token"), hub.online(room.code))
    except GameError as e:
        return jerr(str(e), 409)
    await hub.broadcast(room.code)
    return web.json_response({"ok": True, "token": token, "charId": room.player_by_token(token)})


async def api_help(request):
    b = await body(request)
    try:
        room = hub.get(request.match_info["code"])
        n = room.share_help(str(b.get("charId", "")), str(b.get("helper", ""))[:64])
    except GameError as e:
        return jerr(str(e), 409)
    await hub.broadcast(room.code)
    return web.json_response({"ok": True, "count": n})


async def api_media(request):
    """Danh sách file media đang có — để app DM báo thiếu file."""
    found = []
    for sub in ("media",):
        base = PUBLIC / sub
        if base.exists():
            for p in base.rglob("*"):
                if p.is_file():
                    found.append(str(p.relative_to(PUBLIC)).replace(os.sep, "/"))
    return web.json_response({"ok": True, "files": found})


# ---------------------------------------------------------------- WebSocket
DM_ACTIONS = {
    "open_stage": lambda r, a: r.act_open_stage(a["stage"]),
    "fan_adjust": lambda r, a: r.act_fan_adjust(a["charId"], int(a["delta"]), a.get("reason", "")),
    "fan_set": lambda r, a: r.act_fan_set(a["charId"], int(a["value"]), a.get("reason", "")),
    "zombie": lambda r, a: r.act_zombie(),
    "best_drinker": lambda r, a: r.act_best_drinker(a.get("charId")),
    "reward_best_drinker": lambda r, a: r.act_reward_best_drinker(),
    "undo": lambda r, a: r.act_undo(),
    "g2_count": lambda r, a: r.act_g2_count(a["charId"], int(a["d"])),
    "g2_settle": lambda r, a: r.act_g2_settle(),
    "g3_group": lambda r, a: r.act_g3_group(a["charId"], a.get("group")),
    "g3_form": lambda r, a: r.act_g3_form(),
    "g3_count": lambda r, a: r.act_g3_count(str(a["group"]), int(a["d"])),
    "g3_settle": lambda r, a: r.act_g3_settle(),
    "g4_set": lambda r, a: r.act_g4_set(a["charId"], a["play"], a.get("role")),
    "g4_settle": lambda r, a: r.act_g4_settle(),
    "swap_force": lambda r, a: r.act_swap_force(a.get("role")),
    "g5_assign": lambda r, a: r.act_claim_ad(a["charId"], a["code"]),
    "g5_unassign": lambda r, a: r.act_unclaim_ad(a["charId"], a["code"]),
    "g5_confirm": lambda r, a: r.act_g5_confirm(),
    "g5_settle": lambda r, a: r.act_g5_settle(),
    "awards_set": lambda r, a: r.act_awards_set(a["field"], a.get("value")),
    "awards_settle": lambda r, a: r.act_awards_settle(),
    "like": lambda r, a: r.act_like(DIRECTOR, a["postId"]),
    "close": lambda r, a: r.act_close(),
}

PLAYER_ACTIONS = {
    "publish": lambda r, c, a: r.act_publish(c, a["draftId"]),
    "like": lambda r, c, a: r.act_like(c, a["postId"]),
    "read": lambda r, c, a: r.act_read(c, a["thread"]),
    "swap_pick": lambda r, c, a: r.act_swap_pick(c, a["role"]),
    "claim_ad": lambda r, c, a: r.act_claim_ad(c, a["code"]),
    "ugc": lambda r, c, a: r.act_ugc(c, a.get("name", ""), a.get("slogan", ""), a.get("photo", 0)),
    "feedback": lambda r, c, a: r.act_feedback(c, a.get("stars", 5), a.get("text", "")),
}


async def ws_handler(request):
    ws = web.WebSocketResponse(heartbeat=20)
    await ws.prepare(request)
    q = request.query
    kind = q.get("as")
    try:
        room = hub.get(q.get("code", ""))
    except GameError as e:
        await ws.send_json({"type": "fatal", "error": str(e)})
        await ws.close()
        return ws
    code = room.code
    cid = None
    if kind == "dm":
        if not room.is_dm(q.get("token")):
            await ws.send_json({"type": "fatal", "error": "Phiên DM đã hết hạn. Hãy đăng nhập lại bằng mã PIN."})
            await ws.close()
            return ws
    elif kind == "player":
        cid = room.player_by_token(q.get("token"))
        if not cid:
            await ws.send_json({"type": "fatal", "error": "relogin"})
            await ws.close()
            return ws
    else:
        await ws.close()
        return ws

    me = (ws, kind, cid)
    hub.conns.setdefault(code, set()).add(me)
    await hub.broadcast(code)
    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            try:
                m = json.loads(msg.data)
            except ValueError:
                continue
            if m.get("type") == "ping":
                await ws.send_json({"type": "pong"})
                continue
            if m.get("type") != "act":
                continue
            name, args, rid = m.get("name"), m.get("args") or {}, m.get("id")
            # token có thể đã bị DM giải phóng
            if kind == "player" and room.player_by_token(q.get("token")) != cid:
                await ws.send_json({"type": "kicked"})
                break
            try:
                if kind == "dm":
                    if name == "release":
                        room.release(args["charId"])
                        await hub.kick(code, args["charId"])
                    elif name in DM_ACTIONS:
                        DM_ACTIONS[name](room, args)
                    else:
                        raise GameError("Thao tác không hợp lệ.")
                else:
                    if room.d["closed"] and name != "feedback":
                        raise GameError("Phòng đã đóng game.")
                    if name not in PLAYER_ACTIONS:
                        raise GameError("Thao tác không hợp lệ.")
                    PLAYER_ACTIONS[name](room, cid, args)
                await ws.send_json({"type": "ack", "id": rid, "ok": True})
            except GameError as e:
                await ws.send_json({"type": "ack", "id": rid, "ok": False, "error": str(e)})
            except (KeyError, ValueError, TypeError) as e:
                await ws.send_json({"type": "ack", "id": rid, "ok": False, "error": f"Dữ liệu không hợp lệ ({e})."})
            await hub.broadcast(code)
    finally:
        hub.conns.get(code, set()).discard(me)
        await hub.broadcast(code)
    return ws


async def ticker(app):
    async def loop():
        while True:
            await asyncio.sleep(1)
            for code, room in list(hub.rooms.items()):
                try:
                    if room.tick():
                        await hub.broadcast(code)
                except Exception as e:  # noqa: BLE001
                    log.exception("tick %s: %s", code, e)
    task = asyncio.create_task(loop())
    yield
    task.cancel()


# ---------------------------------------------------------------- static
def page(name):
    async def h(request):
        return web.FileResponse(PUBLIC / name, headers={"Cache-Control": "no-cache"})
    return h


async def content_json(request):
    return web.json_response(CONTENT.raw)


@web.middleware
async def no_cache_js(request, handler):
    resp = await handler(request)
    if request.path.endswith((".js", ".css", ".html")):
        resp.headers["Cache-Control"] = "no-cache"
    return resp


def make_app() -> web.Application:
    global hub
    hub = Hub()
    app = web.Application(middlewares=[no_cache_js])
    app.router.add_get("/", page("index.html"))
    app.router.add_get("/dm", page("dm.html"))
    app.router.add_get("/play", page("play.html"))
    app.router.add_get("/h", page("help.html"))
    app.router.add_get("/print", page("print.html"))
    app.router.add_get("/content.json", content_json)
    app.router.add_post("/api/rooms", api_create)
    app.router.add_post("/api/rooms/{code}/dm", api_dm_login)
    app.router.add_get("/api/rooms/{code}", api_room)
    app.router.add_get("/api/rooms/{code}/state", api_state)
    app.router.add_post("/api/rooms/{code}/join", api_join)
    app.router.add_post("/api/rooms/{code}/help", api_help)
    app.router.add_get("/api/media", api_media)
    app.router.add_get("/ws", ws_handler)
    app.router.add_static("/", PUBLIC, show_index=False)
    app.cleanup_ctx.append(ticker)
    return app


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    port = int(os.environ.get("PORT", "8080"))
    web.run_app(make_app(), host=os.environ.get("HOST", "0.0.0.0"), port=port)


if __name__ == "__main__":
    main()
