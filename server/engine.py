"""Lõi luật game 《Gánh hát ô hợp》: trạng thái phòng, các giai đoạn, fan, tin nhắn, bài đăng.

Mọi thay đổi đi qua Room.act_* và đều được lưu xuống đĩa (JSON) để server khởi động lại
hoặc người chơi rớt mạng vẫn khôi phục được.
"""
from __future__ import annotations

import hashlib
import json
import os
import random
import secrets
import time
from pathlib import Path


class GameError(Exception):
    """Lỗi nghiệp vụ — thông điệp hiển thị thẳng cho người dùng."""


def now() -> float:
    return time.time()


def new_id(prefix: str = "") -> str:
    return prefix + secrets.token_hex(4)


def hash_pin(pin: str, salt: str) -> str:
    return hashlib.sha256((salt + ":" + pin).encode()).hexdigest()


class Content:
    def __init__(self, path: Path):
        self.raw = json.loads(path.read_text(encoding="utf-8"))
        c = self.raw
        self.cfg = c["config"]
        self.chars = {x["id"]: x for x in c["characters"]}
        self.char_ids = [x["id"] for x in c["characters"]]
        self.roles = {x["id"]: x for x in c["roles"]}
        self.role_ids = [x["id"] for x in c["roles"]]
        self.stage_ids = [x["id"] for x in c["stages"]]
        self.stages = {x["id"]: x for x in c["stages"]}
        self.rumors = {x["id"]: x for x in c["rumors"]}
        self.ads = {x["code"]: x for x in c["ads"]}
        self.plays = {x["id"]: x for x in c["plays"]}
        self.start_role = {x["id"]: x["startRole"] for x in c["characters"]}


DIRECTOR = "director"
FANBOT = "fanbot"


class Room:
    def __init__(self, content: Content, data: dict, store_dir: Path):
        self.C = content
        self.d = data
        self.store_dir = store_dir
        self._persist_hook = None
        self._persist_error = None

    # ------------------------------------------------------------------ tạo / lưu
    @classmethod
    def create(cls, content: Content, code: str, pin: str, store_dir: Path) -> "Room":
        salt = secrets.token_hex(8)
        data = {
            "code": code,
            "createdAt": now(),
            "updatedAt": now(),
            "pinSalt": salt,
            "pinHash": hash_pin(pin, salt),
            "dmTokens": [],
            "stage": "lobby",
            "opened": {"lobby": now()},
            "closed": False,
            "notes": {"bestDrinker": None},
            "players": {},          # charId -> {id, token, fans, role, joinedAt}
            "ledger": [],           # {id, t, charId, delta, reason, batch, undone}
            "messages": {cid: [] for cid in content.char_ids},
            "drafts": {cid: [] for cid in content.char_ids},
            "feed": [],
            "share": {cid: [] for cid in content.char_ids},  # helperIds
            "games": {},
            "ugc": {},
            "feedback": {},
            "badges": {cid: [] for cid in content.char_ids},
            "roleOf": dict(content.start_role),  # vai hiện tại theo từng người
        }
        r = cls(content, data, store_dir)
        r.save()
        return r

    def save(self):
        self.d["updatedAt"] = now()
        if self._persist_hook:
            try:
                self._persist_hook(self.d)
                self._persist_error = None
                return
            except Exception as exc:
                self._persist_error = str(exc)
                raise
        self.store_dir.mkdir(parents=True, exist_ok=True)
        p = self.store_dir / f"{self.code}.json"
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.d, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, p)

    @property
    def code(self) -> str:
        return self.d["code"]

    # ------------------------------------------------------------------ xác thực
    def check_pin(self, pin: str) -> bool:
        return hash_pin(str(pin), self.d["pinSalt"]) == self.d["pinHash"]

    def new_dm_token(self) -> str:
        t = secrets.token_urlsafe(18)
        self.d["dmTokens"] = (self.d["dmTokens"] + [t])[-10:]
        self.save()
        return t

    def is_dm(self, token: str | None) -> bool:
        return bool(token) and token in self.d["dmTokens"]

    def player_by_token(self, token: str | None) -> str | None:
        if not token:
            return None
        for cid, p in self.d["players"].items():
            if p.get("token") == token:
                return cid
        return None

    def join(self, char_id: str, token: str | None, online_ids: set[str]) -> str:
        """Người chơi nhận một nhân vật. Trả về token mới (hoặc token cũ nếu hợp lệ)."""
        if self.d["closed"]:
            raise GameError("Phòng này đã đóng game.")
        if char_id not in self.C.chars:
            raise GameError("Nhân vật không tồn tại.")
        # đang giữ một nhân vật khác bằng token này?
        own = self.player_by_token(token)
        if own and own != char_id:
            raise GameError("Máy này đang vào vai khác trong phòng. Hãy thoát vai cũ trước.")
        p = self.d["players"].get(char_id)
        if p is None:
            p = {
                "id": char_id,
                "token": secrets.token_urlsafe(18),
                "fans": 0,
                "joinedAt": now(),
            }
            self.d["players"][char_id] = p
            self._add_fans([(char_id, self.C.chars[char_id]["startFans"])], "Fan ban đầu", notify=False)
            if self.stage_index() >= self.stage_index("fans"):
                self._welcome(char_id)
            self.save()
            return p["token"]
        if p.get("token") and p["token"] == token:
            return token
        if p.get("token") and char_id in online_ids:
            raise GameError("Nhân vật này đang có người dùng. Nếu đó là máy cũ của bạn, hãy nhờ DM bấm “Giải phóng” trong tab Phòng.")
        # vào lại trên máy mới: cấp token mới, giữ nguyên dữ liệu
        p["token"] = secrets.token_urlsafe(18)
        self.save()
        return p["token"]

    def release(self, char_id: str):
        p = self.d["players"].get(char_id)
        if p:
            p["token"] = None
            self.save()

    # ------------------------------------------------------------------ tiện ích
    def stage_index(self, sid: str | None = None) -> int:
        return self.C.stage_ids.index(sid or self.d["stage"])

    def opened(self, sid: str) -> bool:
        return sid in self.d["opened"]

    def joined_ids(self) -> list[str]:
        return [c for c in self.C.char_ids if c in self.d["players"]]

    def fans(self, cid: str) -> int:
        p = self.d["players"].get(cid)
        return p["fans"] if p else 0

    def char_name(self, cid: str) -> str:
        return self.C.chars[cid]["name"]

    def role_name(self, rid: str) -> str:
        return self.C.roles[rid]["name"]

    def msg(self, cid: str, thread: str, kind: str, text: str = "", data: dict | None = None, sender: str | None = None):
        self.d["messages"][cid].append({
            "id": new_id("m"), "t": now(), "thread": thread, "kind": kind,
            "text": text, "data": data or {}, "sender": sender, "read": False,
        })

    def draft(self, cid: str, kind: str, img: str | None, caption: str, extra: dict | None = None):
        # mỗi loại chỉ một bản nháp chờ
        self.d["drafts"][cid] = [x for x in self.d["drafts"][cid] if x["kind"] != kind]
        self.d["drafts"][cid].append({"id": new_id("d"), "kind": kind, "img": img, "caption": caption, "extra": extra or {}, "t": now()})

    def _add_fans(self, changes: list[tuple[str, int]], reason: str, notify: bool = True, batch: str | None = None):
        batch = batch or new_id("b")
        for cid, delta in changes:
            if cid not in self.d["players"] or not delta:
                continue
            delta = int(delta)
            self.d["players"][cid]["fans"] += delta
            self.d["ledger"].append({"id": new_id("l"), "t": now(), "charId": cid, "delta": delta, "reason": reason, "batch": batch, "undone": False})
            if notify:
                sign = "+" if delta > 0 else ""
                self.msg(cid, FANBOT, "fan", f"{reason}: {sign}{delta:,} fan. Tổng hiện tại: {self.fans(cid):,} fan.".replace(",", "."), {"delta": delta})
        return batch

    def _welcome(self, cid: str):
        post = self.C.raw["posts"]["fans"]
        self.draft(cid, "fans", post["img"], post["caption"])
        self.msg(cid, DIRECTOR, "text", "Chào mừng bạn đến với đoàn phim 《Gánh hát ô hợp》! Tài khoản của bạn sẽ cập nhật theo tiến trình bộ phim. Nhớ like cho đạo diễn nhé!")
        self.msg(cid, FANBOT, "text", f"Tài khoản đã kích hoạt. Số fan hiện tại: {self.fans(cid):,} fan.".replace(",", "."))

    # ------------------------------------------------------------------ giai đoạn
    def act_open_stage(self, sid: str):
        if sid not in self.C.stages:
            raise GameError("Giai đoạn không tồn tại.")
        if self.d["closed"]:
            raise GameError("Phòng đã đóng.")
        if self.opened(sid):
            self.d["stage"] = sid   # chỉ chuyển màn hình
            self.save()
            return
        self.d["opened"][sid] = now()
        self.d["stage"] = sid
        getattr(self, f"_open_{sid}", lambda: None)()
        self.save()

    def _open_fans(self):
        self.d["feed"].append({
            "id": new_id("p"), "t": now(), "author": DIRECTOR, "img": "img/poster.jpg",
            "caption": "#GánhHátÔHợp #KhaiMáy Bộ phim dài đầu tay của tôi chính thức khai máy! Các diễn viên ơi, cố lên — hẹn nhau ở Cannes!",
            "likes": [], "kind": "director",
        })
        for cid in self.joined_ids():
            self._welcome(cid)

    def _open_g2(self):
        self.d["games"]["g2"] = {"counts": {c: 0 for c in self.C.char_ids}, "settled": False}

    def _open_rumors(self):
        ids = list(self.C.rumors.keys())
        chars = list(self.C.char_ids)
        assign: dict[str, list[str]] = {}
        for _ in range(200):
            pool = ids[:]
            random.shuffle(pool)
            assign = {}
            ok = True
            for cid in chars:
                pick = [r for r in pool if self.C.rumors[r]["about"] != cid][:2]
                if len(pick) < 2:
                    ok = False
                    break
                assign[cid] = pick
                pool = [r for r in pool if r not in pick]
            if ok:
                break
        self.d["games"]["rumors"] = {"assign": assign}
        for cid, rs in assign.items():
            for rid in rs:
                r = self.C.rumors[rid]
                self.msg(cid, "rumor:" + rid, "text", r["text"], sender=r["from"])

    def _open_g3(self):
        self.d["games"]["g3"] = {"groups": {c: None for c in self.C.char_ids}, "formed": False,
                                 "counts": {"1": 0, "2": 0, "3": 0}, "settled": False, "clips": {}}

    def _open_g4(self):
        self.d["games"]["g4"] = {"assign": {c: {} for c in self.C.char_ids}, "settled": False}
        for cid in self.C.char_ids:
            self.msg(cid, DIRECTOR, "text", "Fan bình chọn ba đoạn kịch cực hay! Dưới đây là video hướng dẫn — bạn chỉ cần xem kỹ 2 vở mình tham gia. Vị trí đứng, di chuyển trong video gốc đều phải học kỹ! Được phép THÊM CẢNH!")
            for pl in self.C.raw["plays"]:
                self.msg(cid, DIRECTOR, "video", pl["name"], {"src": pl["video"], "title": pl["name"]})

    def _open_swap1(self):
        self._start_swap(1)

    def _open_swap2(self):
        self._start_swap(2)

    def _open_g5(self):
        self.d["games"]["g5"] = {"ads": {c: [] for c in self.C.char_ids}, "order": [], "slots": {}, "confirmed": False, "settled": False}
        for cid in self.C.char_ids:
            self.msg(cid, DIRECTOR, "text", "Kim Chủ Bố Bố muốn đầu tư! Mỗi người rút 2 thẻ quảng cáo rồi quét mã QR trên thẻ (hoặc nhập mã thẻ ở nút “Nhập mã quảng cáo”). Mỗi quảng cáo chỉ có MỘT cơ hội chèn — khi đọc quảng cáo nhớ nhìn vào ống kính!")
            self.msg(cid, DIRECTOR, "script", "Kịch bản Màn 4 — các vị trí [1]–[12] là chỗ chèn quảng cáo.", {"script": "act4"})

    def _open_adrev(self):
        lo, hi = self.C.cfg["adRevenueMin"], self.C.cfg["adRevenueMax"]
        changes = [(cid, random.randint(lo // 10, hi // 10) * 10) for cid in self.joined_ids()]
        self.d["games"]["adrev"] = {"amounts": dict(changes)}
        self._add_fans(changes, "Doanh thu quảng cáo — Kim chủ đẩy lượt xem")
        for cid in self.joined_ids():
            self.msg(cid, DIRECTOR, "text", "Lượt đẩy từ nhà quảng cáo đã về đủ! Xem số fan cuối cùng của bạn nhé!")

    def _open_awards(self):
        self.d["games"]["awards"] = {"female": None, "male": None, "actor": "vanminh", "abstract": [], "settled": False}
        self._default_awards()

    def _open_ending(self):
        for cid in self.joined_ids():
            self.msg(cid, DIRECTOR, "text", "Hành trình này tuy đã kết thúc, nhưng câu chuyện thuộc về các bạn vẫn còn tiếp tục! Vào Trang chủ để tạo trang “nhân vật chính” của riêng bạn nhé.")

    # ------------------------------------------------------------------ fan (DM)
    def act_fan_adjust(self, cid: str, delta: int, reason: str = ""):
        if cid not in self.d["players"]:
            raise GameError("Người chơi này chưa vào phòng.")
        self._add_fans([(cid, int(delta))], reason.strip() or "Đạo diễn điều chỉnh")
        self.save()

    def act_fan_set(self, cid: str, value: int, reason: str = ""):
        if cid not in self.d["players"]:
            raise GameError("Người chơi này chưa vào phòng.")
        delta = int(value) - self.fans(cid)
        self._add_fans([(cid, delta)], reason.strip() or "Đạo diễn điều chỉnh")
        self.save()

    def act_zombie(self):
        cid = next((c for c, r in self.d["roleOf"].items() if r == "huyenlenh"), "truong")
        self._add_fans([(cid, -self.C.cfg["zombieFans"])], "Xóa fan ảo (zombie fan)")
        self.save()

    def act_best_drinker(self, cid: str | None):
        self.d["notes"]["bestDrinker"] = cid
        self.save()

    def act_reward_best_drinker(self):
        cid = self.d["notes"].get("bestDrinker")
        if not cid:
            raise GameError("Chưa chọn người mời rượu xuất sắc (ở Màn 1).")
        self._add_fans([(cid, 50)], "Fan ủng hộ màn mời rượu")
        self.save()

    def act_undo(self):
        live = [x for x in self.d["ledger"] if not x["undone"] and x["reason"] != "Fan ban đầu" and not x["reason"].startswith("Hoàn tác")]
        if not live:
            raise GameError("Không còn thao tác nào để hoàn tác.")
        batch = live[-1]["batch"]
        items = [x for x in self.d["ledger"] if x["batch"] == batch and not x["undone"]]
        for x in items:
            x["undone"] = True
        self._add_fans([(x["charId"], -x["delta"]) for x in items], "Hoàn tác: " + items[0]["reason"])
        self.save()

    # ------------------------------------------------------------------ Trò 2
    def act_g2_count(self, cid: str, d: int):
        g = self._game("g2")
        g["counts"][cid] = max(0, g["counts"].get(cid, 0) + int(d))
        self.save()

    def act_g2_settle(self):
        g = self._game("g2")
        if g["settled"]:
            raise GameError("Trò chơi 2 đã phát fan rồi.")
        per = self.C.cfg["g2PerCorrect"]
        self._add_fans([(c, n * per) for c, n in g["counts"].items()], "Trò chơi 2: Đố cảnh lộ lỗi")
        g["settled"] = True
        self.save()

    # ------------------------------------------------------------------ Trò 3
    def act_g3_group(self, cid: str, group: int | None):
        g = self._game("g3")
        if g["formed"]:
            raise GameError("Đã lập nhóm rồi.")
        g["groups"][cid] = str(group) if group else None
        self.save()

    def act_g3_form(self):
        g = self._game("g3")
        if g["formed"]:
            raise GameError("Đã lập nhóm rồi.")
        counts: dict[str, list[str]] = {"1": [], "2": [], "3": []}
        for cid in self.C.char_ids:
            gr = g["groups"].get(cid)
            if gr not in counts:
                raise GameError(f"Chưa chọn nhóm cho {self.char_name(cid)}.")
            counts[gr].append(cid)
        bad = [k for k, v in counts.items() if len(v) != 2]
        if bad:
            raise GameError("Mỗi nhóm phải có đúng 2 người (nhóm " + ", ".join(bad) + " chưa đúng).")
        mimes = self.C.raw["mimes"]
        for gr, members in counts.items():
            for k, cid in enumerate(members):
                clip = mimes[(int(gr) - 1) * 2 + k]
                g["clips"][cid] = clip["n"]
                mate = members[1 - k]
                self.msg(cid, DIRECTOR, "text",
                         f"Bạn ở NHÓM {gr} cùng {self.char_name(mate)}. Không thoại mà vẫn truyền đạt được cảm xúc — đó là yêu cầu rất cao với diễn viên! Đây là đoạn phim ta chọn cho bạn, hãy xem cùng bạn diễn (mỗi người một đoạn khác nhau). Đừng thảo luận công khai nhé!")
                self.msg(cid, DIRECTOR, "video", f"Đoạn {clip['n']}", {"src": clip["video"], "title": f"Kịch câm — đoạn {clip['n']}", "secret": f"{clip['film']} — {clip['scene']}"})
        g["formed"] = True
        self.save()

    def act_g3_count(self, group: str, d: int):
        g = self._game("g3")
        g["counts"][str(group)] = max(0, g["counts"].get(str(group), 0) + int(d))
        self.save()

    def act_g3_settle(self):
        g = self._game("g3")
        if not g["formed"]:
            raise GameError("Chưa lập nhóm.")
        if g["settled"]:
            raise GameError("Trò chơi 3 đã phát fan rồi.")
        per = self.C.cfg["g3PerCorrect"]
        changes = [(cid, g["counts"][gr] * per) for cid, gr in g["groups"].items() if gr]
        self._add_fans(changes, "Trò chơi 3: Kịch câm")
        g["settled"] = True
        self.save()

    # ------------------------------------------------------------------ Trò 4
    def act_g4_set(self, cid: str, play: str, role: str | None):
        g = self._game("g4")
        if g["settled"]:
            raise GameError("Trò chơi 4 đã kết toán.")
        if play not in self.C.plays:
            raise GameError("Vở diễn không tồn tại.")
        if role:
            valid = {r["id"] for r in self.C.plays[play]["roles"]}
            if role not in valid:
                raise GameError("Vai không thuộc vở này.")
            for other, m in g["assign"].items():
                if other != cid and m.get(play) == role:
                    raise GameError(f"Vai này đã giao cho {self.char_name(other)}.")
            g["assign"][cid][play] = role
        else:
            g["assign"][cid].pop(play, None)
        self.save()

    def act_g4_settle(self):
        g = self._game("g4")
        if g["settled"]:
            raise GameError("Trò chơi 4 đã kết toán.")
        changes = []
        for cid, m in g["assign"].items():
            total = 0
            for play, rid in m.items():
                total += next(r["fans"] for r in self.C.plays[play]["roles"] if r["id"] == rid)
            changes.append((cid, total))
        self._add_fans(changes, "Trò chơi 4: Diễn kịch bản theo vai")
        g["settled"] = True
        self.save()

    # ------------------------------------------------------------------ Đổi vai
    def _start_swap(self, rnd: int):
        order = sorted(self.C.char_ids, key=lambda c: (self.fans(c), self.C.char_ids.index(c)))
        self.d["games"][f"swap{rnd}"] = {"round": rnd, "order": order, "idx": 0, "picks": {}, "done": False,
                                         "deadline": now() + self.C.cfg["swapSeconds"]}
        bonus = self.C.raw["castBonus"]
        for cid in self.C.char_ids:
            pos = order.index(cid) + 1
            self.msg(cid, DIRECTOR, "cast",
                     f"Mọi người diễn ngày càng tốt! Ta cho phép đổi “nhân vật” lần {rnd}. Người ít fan nhất chọn trước — bạn chọn thứ {pos}. Mỗi người có {self.C.cfg['swapSeconds']} giây, hết giờ hệ thống sẽ chọn ngẫu nhiên.",
                     {"round": rnd, "bonus": bonus})
        self._skip_absent(rnd)

    def _swap(self, rnd: int) -> dict:
        g = self.d["games"].get(f"swap{rnd}")
        if not g:
            raise GameError("Chưa mở đổi vai.")
        return g

    def current_swap(self) -> dict | None:
        for rnd in (2, 1):
            g = self.d["games"].get(f"swap{rnd}")
            if g and not g["done"]:
                return g
        return None

    def _skip_absent(self, rnd: int):
        """Nhân vật chưa có người vào thì tự chọn ngẫu nhiên ngay."""
        g = self._swap(rnd)
        while not g["done"] and g["order"][g["idx"]] not in self.d["players"]:
            self._pick(rnd, g["order"][g["idx"]], None, auto=True)

    def _pick(self, rnd: int, cid: str, role: str | None, auto: bool = False):
        g = self._swap(rnd)
        taken = set(g["picks"].values())
        free = [r for r in self.C.role_ids if r not in taken]
        if role is None:
            role = random.choice(free)
        if role not in free:
            raise GameError("Vai này đã có người chọn.")
        g["picks"][cid] = role
        g["idx"] += 1
        bonus = self.C.raw["castBonus"].get(role, 0)
        self._add_fans([(cid, bonus)], f"Đổi vai lần {rnd}: fan của {self.role_name(role)} theo dõi bạn" + (" (chọn ngẫu nhiên)" if auto else ""))
        if g["idx"] >= len(g["order"]):
            g["done"] = True
            g["deadline"] = None
            for c, r in g["picks"].items():
                self.d["roleOf"][c] = r
                if c in self.d["players"]:
                    cap = self.C.raw["posts"]["swap"]["caption"].replace("{role}", self.role_name(r))
                    self.draft(c, "swap", f"img/roles/{r}.jpg", cap, {"role": r})
                    if rnd == 2:
                        self.msg(c, DIRECTOR, "text", f"Vai cuối của bạn: {self.role_name(r)}. Hãy đến gặp đạo diễn nhận kịch bản cuối và đạo cụ bí mật. Đọc kỹ tiểu sử nhân vật, đạo cụ giấu kỹ, đừng để người khác thấy!")
        else:
            g["deadline"] = now() + self.C.cfg["swapSeconds"]
            self._skip_absent(rnd)

    def act_swap_pick(self, cid: str, role: str):
        g = self.current_swap()
        if not g:
            raise GameError("Hiện không có lượt đổi vai.")
        if g["order"][g["idx"]] != cid:
            raise GameError("Chưa tới lượt bạn chọn.")
        self._pick(g["round"], cid, role)
        self.save()

    def act_swap_force(self, role: str | None = None):
        g = self.current_swap()
        if not g:
            raise GameError("Hiện không có lượt đổi vai.")
        self._pick(g["round"], g["order"][g["idx"]], role or None, auto=not role)
        self.save()

    def tick(self) -> bool:
        """Gọi mỗi giây: hết giờ chọn vai thì chọn ngẫu nhiên. Trả về True nếu có thay đổi."""
        g = self.current_swap()
        if g and g.get("deadline") and now() >= g["deadline"]:
            self._pick(g["round"], g["order"][g["idx"]], None, auto=True)
            self.save()
            return True
        return False

    # ------------------------------------------------------------------ Trò 5 quảng cáo
    def act_claim_ad(self, cid: str, code: str):
        g = self._game("g5")
        code = (code or "").strip().upper().replace(" ", "")
        if code.isdigit():
            code = f"QC{int(code):02d}"
        if code not in self.C.ads:
            raise GameError("Mã quảng cáo không đúng.")
        if g["confirmed"]:
            raise GameError("Đạo diễn đã chốt quảng cáo rồi.")
        for other, lst in g["ads"].items():
            if code in lst:
                if other == cid:
                    return
                raise GameError(f"Quảng cáo này thuộc về {self.char_name(other)}.")
        if len(g["ads"][cid]) >= 2:
            raise GameError("Mỗi người chỉ được 2 quảng cáo.")
        g["ads"][cid].append(code)
        g["order"].append(code)
        ad = self.C.ads[code]
        self.msg(cid, DIRECTOR, "ad", f"{ad['brand']} — {ad['slogan']}", {"code": code})
        self.save()

    def act_unclaim_ad(self, cid: str, code: str):
        g = self._game("g5")
        if g["confirmed"]:
            raise GameError("Đã chốt quảng cáo.")
        if code in g["ads"].get(cid, []):
            g["ads"][cid].remove(code)
            g["order"] = [c for c in g["order"] if c != code]
        self.save()

    def act_g5_confirm(self):
        g = self._game("g5")
        if g["confirmed"]:
            raise GameError("Đã chốt quảng cáo rồi.")
        if not g["order"]:
            raise GameError("Chưa có ai quét quảng cáo.")
        owner = {code: cid for cid, lst in g["ads"].items() for code in lst}
        g["slots"] = {str(i + 1): {"code": code, "charId": owner[code]} for i, code in enumerate(g["order"][:12])}
        g["confirmed"] = True
        for cid in self.C.char_ids:
            mine = [s for s, v in g["slots"].items() if v["charId"] == cid]
            txt = ("Quảng cáo của bạn nằm ở vị trí " + ", ".join(f"[{s}]" for s in mine) + ". Đến đúng vị trí thì nhìn ống kính và đọc thật lố nhé!") if mine else "Kịch bản đã được chèn quảng cáo."
            self.msg(cid, DIRECTOR, "script", txt, {"script": "act4full"})
        self.save()

    def act_g5_settle(self):
        g = self._game("g5")
        if not g["confirmed"]:
            raise GameError("Hãy bấm Xác nhận chèn trước.")
        if g["settled"]:
            raise GameError("Đã kết toán rồi.")
        g["settled"] = True
        for cid, lst in g["ads"].items():
            if cid in self.d["players"] and lst:
                brands = " & ".join(self.C.ads[c]["brand"] for c in lst)
                cap = self.C.raw["posts"]["ad"]["caption"].replace("{brands}", brands)
                self.draft(cid, "ad", None, cap, {"ads": lst})
        self.save()

    # ------------------------------------------------------------------ Trao giải
    def _default_awards(self):
        g = self.d["games"]["awards"]
        def top(gender):
            cs = [c for c in self.joined_ids() if self.C.chars[c]["gender"] == gender]
            return max(cs, key=lambda c: self.fans(c)) if cs else None
        g["female"] = top("nữ")
        g["male"] = top("nam")

    def act_awards_set(self, field: str, value):
        g = self._game("awards")
        if g["settled"]:
            raise GameError("Đã kết toán giải thưởng.")
        if field == "abstract":
            vals = [v for v in (value or []) if v in self.C.chars][:2]
            g["abstract"] = vals
        elif field in ("female", "male", "actor"):
            g[field] = value if value in self.C.chars else None
        else:
            raise GameError("Giải không hợp lệ.")
        self.save()

    def award_titles(self, cid: str) -> list[str]:
        g = self.d["games"].get("awards")
        if not g:
            return []
        T = self.C.raw["awardsText"]
        out = [T[k]["title"] for k in ("female", "male", "actor") if g.get(k) == cid]
        if cid in g.get("abstract", []):
            out.append(T["abstract"]["title"])
        if not out:
            out.append(T["redcarpet"]["title"])
        return out

    def act_awards_settle(self):
        g = self._game("awards")
        if g["settled"]:
            raise GameError("Đã kết toán.")
        g["settled"] = True
        for cid in self.joined_ids():
            titles = self.award_titles(cid)
            self.d["badges"][cid] = titles
            cap = self.C.raw["posts"]["award"]["caption"].replace("{title}", " · ".join(titles))
            self.draft(cid, "award", f"img/roles/{self.d['roleOf'][cid]}.jpg", cap, {"titles": titles})
            self.msg(cid, DIRECTOR, "text", "Danh hiệu của bạn: " + " · ".join(titles) + ". Bấm Đăng bài để ghi lại khoảnh khắc đóng máy nhé!")
        self.save()

    # ------------------------------------------------------------------ người chơi
    def act_publish(self, cid: str, draft_id: str):
        lst = self.d["drafts"][cid]
        dr = next((x for x in lst if x["id"] == draft_id), None)
        if not dr:
            raise GameError("Bài nháp không còn.")
        self.d["drafts"][cid] = [x for x in lst if x["id"] != draft_id]
        self.d["feed"].append({"id": new_id("p"), "t": now(), "author": cid, "img": dr["img"],
                               "caption": dr["caption"], "likes": [], "kind": dr["kind"], "extra": dr["extra"],
                               "role": self.d["roleOf"][cid]})
        self.save()

    def act_like(self, who: str, post_id: str):
        post = next((p for p in self.d["feed"] if p["id"] == post_id), None)
        if not post:
            raise GameError("Bài đăng không tồn tại.")
        if post["author"] == who:
            raise GameError("Không tự like bài của mình được nha!")
        per = self.C.cfg["fanPerLike"]
        if who in post["likes"]:
            post["likes"].remove(who)
            if post["author"] in self.d["players"]:
                self._add_fans([(post["author"], -per)], "Bị bỏ like", notify=False)
        else:
            post["likes"].append(who)
            if post["author"] in self.d["players"]:
                name = "Đạo diễn" if who == DIRECTOR else self.char_name(who)
                self._add_fans([(post["author"], per)], f"{name} đã like bài của bạn")
        self.save()

    def act_read(self, cid: str, thread: str):
        for m in self.d["messages"][cid]:
            if m["thread"] == thread:
                m["read"] = True
        self.save()

    def act_ugc(self, cid: str, name: str, slogan: str, photo: int):
        self.d["ugc"][cid] = {"name": (name or "")[:40], "slogan": (slogan or "")[:80], "photo": int(photo or 0)}
        self.save()

    def act_feedback(self, cid: str, stars: int, text: str):
        self.d["feedback"][cid] = {"stars": max(1, min(5, int(stars or 5))), "text": (text or "")[:500], "t": now()}
        self.save()

    def share_help(self, cid: str, helper: str) -> int:
        if cid not in self.d["players"]:
            raise GameError("Người chơi chưa vào phòng.")
        if not self.opened("fans"):
            raise GameError("Đoàn phim chưa mở tài khoản.")
        lst = self.d["share"][cid]
        if helper in lst:
            raise GameError("Bạn đã trợ lực cho người này rồi. Cảm ơn nhé!")
        if len(lst) >= self.C.cfg["shareMax"]:
            raise GameError("Người này đã nhận đủ lượt trợ lực rồi.")
        lst.append(helper)
        self._add_fans([(cid, self.C.cfg["shareBonus"])], f"Bạn bè trợ lực (lần {len(lst)})")
        self.save()
        return len(lst)

    def act_close(self):
        self.d["closed"] = True
        self.d["closedAt"] = now()
        for cid in self.joined_ids():
            self.msg(cid, DIRECTOR, "text", "Trải nghiệm kịch bản đã kết thúc. Cảm ơn bạn đã cùng đoàn phim 《Gánh hát ô hợp》! Hãy để lại đánh giá cho buổi hôm nay nhé.")
        self.save()

    # ------------------------------------------------------------------ helpers
    def _game(self, key: str) -> dict:
        g = self.d["games"].get(key)
        if g is None:
            raise GameError("Giai đoạn này chưa được mở.")
        return g

    # ------------------------------------------------------------------ views
    def _players_public(self, online: set[str]) -> list[dict]:
        out = []
        for cid in self.C.char_ids:
            p = self.d["players"].get(cid)
            out.append({
                "id": cid,
                "joined": p is not None,
                "claimed": bool(p and p.get("token")),
                "online": cid in online,
                "fans": p["fans"] if p else None,
                "role": self.d["roleOf"][cid],
                "badges": self.d["badges"].get(cid, []),
            })
        return out

    def _base(self, online: set[str]) -> dict:
        return {
            "code": self.code,
            "stage": self.d["stage"],
            "opened": list(self.d["opened"].keys()),
            "closed": self.d["closed"],
            "serverNow": now(),
            "players": self._players_public(online),
        }

    def view_dm(self, online: set[str]) -> dict:
        v = self._base(online)
        v.update({
            "role": "dm",
            "notes": self.d["notes"],
            "ledger": self.d["ledger"][-200:],
            "feed": self.d["feed"],
            "games": self.d["games"],
            "drafts": {c: len(x) for c, x in self.d["drafts"].items()},
            "share": {c: len(x) for c, x in self.d["share"].items()},
            "feedback": self.d["feedback"],
            "ugc": self.d["ugc"],
        })
        return v

    def view_player(self, cid: str, online: set[str]) -> dict:
        v = self._base(online)
        social = self.opened("fans")
        games = self.d["games"]
        pub: dict = {}
        if "g3" in games:
            g3 = games["g3"]
            pub["g3"] = {"group": g3["groups"].get(cid), "formed": g3["formed"],
                         "mates": [c for c, gr in g3["groups"].items() if gr and gr == g3["groups"].get(cid) and c != cid]}
        if "g4" in games:
            pub["g4"] = {"mine": games["g4"]["assign"].get(cid, {})}
        for rnd in (1, 2):
            if f"swap{rnd}" in games:
                pub[f"swap{rnd}"] = games[f"swap{rnd}"]
        if "g5" in games:
            g5 = games["g5"]
            pub["g5"] = {"mine": g5["ads"].get(cid, []), "confirmed": g5["confirmed"], "settled": g5["settled"],
                         "slots": g5["slots"] if g5["confirmed"] else {}}
        if "awards" in games and games["awards"]["settled"]:
            pub["awards"] = games["awards"]
        v.update({
            "role": "player",
            "me": cid,
            "social": social,
            "feed": self.d["feed"] if social else [],
            "messages": self.d["messages"][cid] if social else [],
            "drafts": self.d["drafts"][cid] if social else [],
            "games": pub,
            "share": len(self.d["share"][cid]),
            "ugc": self.d["ugc"].get(cid),
            "feedback": self.d["feedback"].get(cid),
        })
        return v
