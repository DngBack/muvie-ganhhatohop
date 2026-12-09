import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { withLockedRoom } from "@/lib/gameStore";
import content from "@/content/game.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const body = await request.json().catch(() => ({}));
  const charId = String(body.charId || "");
  const token = typeof body.token === "string" ? body.token : null;
  if (!/^(?:\d{6}|\d{8})$/.test(code)) return NextResponse.json({ ok: false, error: "Mã phòng không hợp lệ." }, { status: 400 });
  try {
    const result = await withLockedRoom(code, (room) => {
      if (room.closed) throw new Error("Phòng này đã đóng game.");
      const character = content.characters.find((c) => c.id === charId);
      if (!character) throw new Error("Nhân vật không tồn tại.");
      const own = (Object.entries(room.players) as Array<[string, any]>).find(([, p]) => p.token === token)?.[0];
      if (own && own !== charId) throw new Error("Máy này đang vào vai khác trong phòng.");
      let player = room.players[charId];
      if (!player) {
        player = { id: charId, token: randomBytes(24).toString("base64url"), fans: character.startFans, joinedAt: Date.now() / 1000 };
        room.players[charId] = player;
        const now = Date.now() / 1000;
        room.ledger.push({ id: `l${randomBytes(4).toString("hex")}`, t: now, charId, delta: character.startFans, reason: "Fan ban ??u", batch: `b${randomBytes(4).toString("hex")}`, undone: false });
        if (room.opened.fans) {
          const post = content.posts.fans;
          room.drafts[charId] = [{ id: `d${randomBytes(4).toString("hex")}`, kind: "fans", img: post.img, caption: post.caption, extra: {}, t: now }];
          room.messages[charId].push({ id: `m${randomBytes(4).toString("hex")}`, t: now, thread: "director", kind: "text", text: "Ch?o m?ng b?n ??n v?i ?o?n phim!", data: {}, sender: null, read: false });
        }
      } else if (player.token === token) return token;
      else if (player.token) throw new Error("Nh?n v?t n?y ?ang ???c s? d?ng; h?y nh? DM gi?i ph?ng.");
      else player.token = randomBytes(24).toString("base64url");
      return player.token;
    }, token || "", { charId });
    if (!result) return NextResponse.json({ ok: false, error: "Không tìm thấy phòng." }, { status: 404 });
    return NextResponse.json({ ok: true, token: result, charId });
  } catch (error) {
    console.error("Join room failed", error);
    return NextResponse.json({ ok: false, error: "Không thể vào phòng lúc này." }, { status: 503 });
  }
}
