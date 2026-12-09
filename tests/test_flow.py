"""Mô phỏng trọn một buổi chơi qua HTTP + WebSocket thật.

Chạy:  python -m tests.test_flow
(tự khởi động server tạm trên cổng ngẫu nhiên, dữ liệu ghi vào thư mục tạm)
"""
from __future__ import annotations

import asyncio
import os
import sys
import tempfile

from aiohttp import ClientSession, web

CHARS = ["truong", "baobao", "vanminh", "antoan", "khuongvi", "hieuhieu"]


class Client:
    def __init__(self, session, base, kind, code, token):
        self.s, self.base, self.kind, self.code, self.token = session, base, kind, code, token
        self.view = None
        self.seq = 0
        self.acks = {}

    async def connect(self):
        self.ws = await self.s.ws_connect(f"{self.base.replace('http', 'ws')}/ws?as={self.kind}&code={self.code}&token={self.token}")
        self.task = asyncio.create_task(self._reader())
        await self.wait(lambda v: v is not None)

    async def _reader(self):
        async for msg in self.ws:
            m = msg.json()
            if m["type"] == "state":
                self.view = m["view"]
            elif m["type"] == "ack":
                self.acks[m["id"]] = m
            elif m["type"] in ("fatal", "kicked"):
                self.view = {"_dead": m}

    async def wait(self, pred, t=3.0):
        for _ in range(int(t / 0.02)):
            if pred(self.view):
                return
            await asyncio.sleep(0.02)
        raise AssertionError("Hết thời gian chờ trạng thái")

    async def act(self, _name, **args):
        self.seq += 1
        sid = self.seq
        await self.ws.send_json({"type": "act", "id": sid, "name": _name, "args": args})
        for _ in range(150):
            if sid in self.acks:
                a = self.acks.pop(sid)
                await asyncio.sleep(0.05)
                return a
            await asyncio.sleep(0.02)
        raise AssertionError("không có ack cho " + _name)

    async def ok(self, _name, **args):
        a = await self.act(_name, **args)
        assert a["ok"], f"{_name} lỗi: {a.get('error')}"
        return a


def fans(v, cid):
    return next(p["fans"] for p in v["players"] if p["id"] == cid)


async def main():
    tmp = tempfile.mkdtemp()
    os.environ["GHOH_DATA"] = tmp
    sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))
    from server import app as appmod
    appmod.DATA = __import__("pathlib").Path(tmp)
    application = appmod.make_app()
    runner = web.AppRunner(application)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = site._server.sockets[0].getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    async with ClientSession() as s:
        r = await (await s.post(base + "/api/rooms", json={"pin": "1234"})).json()
        code, dmtok = r["code"], r["dmToken"]
        assert code.isdigit() and len(code) == 8, f"Mã phòng không có 8 chữ số: {code}"
        print("Phòng", code)
        bad = await (await s.post(f"{base}/api/rooms/{code}/dm", json={"pin": "9999"})).json()
        assert not bad["ok"]
        relog = await (await s.post(f"{base}/api/rooms/{code}/dm", json={"pin": "1234"})).json()
        assert relog["ok"]
        dm = Client(s, base, "dm", code, dmtok)
        await dm.connect()

        players = {}
        for cid in CHARS:
            j = await (await s.post(f"{base}/api/rooms/{code}/join", json={"charId": cid})).json()
            assert j["ok"], j
            c = Client(s, base, "player", code, j["token"])
            await c.connect()
            players[cid] = c
        await asyncio.sleep(0.2)
        v = players["truong"].view
        assert v["social"] is False and v["feed"] == [], "sảnh chờ không được lộ mạng xã hội"
        assert fans(dm.view, "truong") == 10033

        # vai đang online thì máy khác không chiếm được
        steal = await (await s.post(f"{base}/api/rooms/{code}/join", json={"charId": "truong"})).json()
        assert not steal["ok"]

        # rớt mạng rồi vào lại bằng token cũ
        await players["baobao"].ws.close()
        await asyncio.sleep(0.2)
        again = await (await s.post(f"{base}/api/rooms/{code}/join", json={"charId": "baobao", "token": players["baobao"].token})).json()
        assert again["ok"] and again["token"] == players["baobao"].token
        players["baobao"] = Client(s, base, "player", code, again["token"])
        await players["baobao"].connect()

        # Màn 1: chọn người mời rượu xuất sắc
        await dm.ok("best_drinker", charId="khuongvi")

        # Màn 2: công bố fan
        await dm.ok("open_stage", stage="fans")
        p = players["truong"]
        await p.wait(lambda v: v["social"] and v["drafts"])
        await p.ok("publish", draftId=p.view["drafts"][0]["id"])
        await dm.ok("zombie")
        await dm.ok("reward_best_drinker")
        assert fans(dm.view, "truong") == 33 and fans(dm.view, "khuongvi") == 189
        # like: Bao Bao like bài Thường Trường
        post = next(x for x in players["baobao"].view["feed"] if x["author"] == "truong")
        await players["baobao"].ok("like", postId=post["id"])
        assert fans(dm.view, "truong") == 43
        assert not (await p.act("like", postId=post["id"]))["ok"]  # không tự like
        # trợ lực
        h = await (await s.post(f"{base}/api/rooms/{code}/help", json={"charId": "antoan", "helper": "x1"})).json()
        assert h["ok"]
        h2 = await (await s.post(f"{base}/api/rooms/{code}/help", json={"charId": "antoan", "helper": "x1"})).json()
        assert not h2["ok"]

        # Trò 2
        await dm.ok("open_stage", stage="g2")
        for _ in range(3):
            await dm.ok("g2_count", charId="vanminh", d=1)
        before = fans(dm.view, "vanminh")
        await dm.ok("g2_settle")
        assert fans(dm.view, "vanminh") == before + 150
        assert not (await dm.act("g2_settle"))["ok"]

        # Lời đồn
        await dm.ok("open_stage", stage="rumors")
        assign = dm.view["games"]["rumors"]["assign"]
        allr = [r for x in assign.values() for r in x]
        assert len(allr) == 12 and len(set(allr)) == 12
        rum = [m for m in players["hieuhieu"].view["messages"] if m["thread"].startswith("rumor:")]
        assert len(rum) == 2

        # Trò 3
        await dm.ok("open_stage", stage="g3")
        for i, cid in enumerate(CHARS):
            await dm.ok("g3_group", charId=cid, group=i // 2 + 1)
        await dm.ok("g3_form")
        vids = [m for m in players["antoan"].view["messages"] if m["kind"] == "video"]
        assert len(vids) == 1
        await dm.ok("g3_count", group="2", d=1)
        b = fans(dm.view, "antoan")
        await dm.ok("g3_settle")
        assert fans(dm.view, "antoan") == b + 150 and fans(dm.view, "vanminh") == before + 150 + 150

        # Trò 4
        await dm.ok("open_stage", stage="g4")
        await dm.ok("g4_set", charId="truong", play="meke", role="hoanghau")
        assert not (await dm.act("g4_set", charId="baobao", play="meke", role="hoanghau"))["ok"]
        await dm.ok("g4_set", charId="truong", play="caycay", role="cay")
        b = fans(dm.view, "truong")
        await dm.ok("g4_settle")
        assert fans(dm.view, "truong") == b + 250

        # Đổi vai 1
        await dm.ok("open_stage", stage="swap1")
        g = dm.view["games"]["swap1"]
        order = g["order"]
        f = [fans(dm.view, c) for c in order]
        assert f == sorted(f), "người ít fan nhất chọn trước"
        wrong = order[1]
        assert not (await players[wrong].act("swap_pick", role="huyenlenh"))["ok"]
        await players[order[0]].ok("swap_pick", role="huyenlenh")
        assert not (await players[order[1]].act("swap_pick", role="huyenlenh"))["ok"]
        await dm.ok("swap_force", role=None)  # DM chọn ngẫu nhiên cho người thứ 2
        for cid in order[2:]:
            free = [r for r in ["suguia", "bokhoai", "trangsu", "ongchu", "anmay", "huyenlenh"] if r not in dm.view["games"]["swap1"]["picks"].values()]
            await players[cid].ok("swap_pick", role=free[0])
        assert dm.view["games"]["swap1"]["done"]
        roles = {p["id"]: p["role"] for p in dm.view["players"]}
        assert sorted(roles.values()) == sorted(["huyenlenh", "suguia", "bokhoai", "trangsu", "ongchu", "anmay"])
        assert any(d["kind"] == "swap" for d in players[order[0]].view["drafts"])

        # Trò 5 quảng cáo
        await dm.ok("open_stage", stage="g5")
        codes = [f"QC{i:02d}" for i in range(1, 13)]
        for i, cid in enumerate(CHARS):
            await players[cid].ok("claim_ad", code=codes[2 * i])
            await players[cid].ok("claim_ad", code=str(2 * i + 2))  # gõ số cũng được
        assert not (await players["truong"].act("claim_ad", code="QC05"))["ok"]
        await dm.ok("g5_confirm")
        slots = dm.view["games"]["g5"]["slots"]
        assert len(slots) == 12 and slots["1"]["code"] == "QC01"
        assert players["truong"].view["games"]["g5"]["slots"]
        await dm.ok("g5_settle")
        assert any(d["kind"] == "ad" for d in players["truong"].view["drafts"])

        # Đổi vai 2 — để hết giờ cho người đầu tiên (rút ngắn thời gian)
        appmod.CONTENT.cfg["swapSeconds"] = 1
        await dm.ok("open_stage", stage="swap2")
        await dm.wait(lambda v: v["games"]["swap2"]["idx"] >= 1, t=4)
        while not dm.view["games"]["swap2"]["done"]:
            await dm.ok("swap_force")
        appmod.CONTENT.cfg["swapSeconds"] = 60

        # Doanh thu QC
        before = {c: fans(dm.view, c) for c in CHARS}
        await dm.ok("open_stage", stage="adrev")
        for c in CHARS:
            d = fans(dm.view, c) - before[c]
            assert 5000 <= d <= 6000, d

        # Trao giải
        await dm.ok("open_stage", stage="awards")
        aw = dm.view["games"]["awards"]
        fem = max(["baobao", "khuongvi", "hieuhieu"], key=lambda c: fans(dm.view, c))
        assert aw["female"] == fem and aw["actor"] == "vanminh"
        await dm.ok("awards_set", field="abstract", value=["hieuhieu", "baobao", "truong"])
        assert len(dm.view["games"]["awards"]["abstract"]) == 2
        await dm.ok("awards_settle")
        badges = {p["id"]: p["badges"] for p in dm.view["players"]}
        assert all(badges[c] for c in CHARS)
        print("Danh hiệu:", badges)

        # undo
        b = fans(dm.view, "antoan")
        await dm.ok("fan_adjust", charId="antoan", delta=200, reason="Thêm cảnh hay")
        await dm.ok("undo")
        assert fans(dm.view, "antoan") == b

        # Vĩ thanh + đóng game
        await dm.ok("open_stage", stage="ending")
        await players["truong"].ok("ugc", name="Lão Thường", slogan="Bố thiên hạ", photo=1)
        await dm.ok("close")
        await players["truong"].wait(lambda v: v["closed"])
        await players["truong"].ok("feedback", stars=5, text="Vui quá!")
        assert not (await players["truong"].act("like", postId=post["id"]))["ok"]

        # DM giải phóng vai → máy cũ bị đá, máy mới vào được
        await dm.ok("release", charId="antoan")
        await players["antoan"].wait(lambda v: v and v.get("_dead"))

        # khởi động lại server: dữ liệu còn nguyên
        await runner.cleanup()
        application2 = appmod.make_app()
        assert appmod.hub.rooms[code].d["closed"] is True
        print("Phòng sau khởi động lại:", {c: appmod.hub.rooms[code].fans(c) for c in CHARS})
        print("TẤT CẢ BÀI KIỂM TRA ĐỀU QUA ✔")
        del application2


if __name__ == "__main__":
    asyncio.run(main())
