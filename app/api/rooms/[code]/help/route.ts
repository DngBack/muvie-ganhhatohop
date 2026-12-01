import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { withLockedRoom } from "@/lib/gameStore";
import content from "@/content/game.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const { charId, helper } = await request.json().catch(() => ({}));
  const helperId = String(helper || "").trim().slice(0, 64);
  if (!helperId || !content.characters.some((character) => character.id === charId)) {
    return NextResponse.json({ ok: false, error: "Link trợ lực không hợp lệ." }, { status: 400 });
  }
  try {
    const count = await withLockedRoom(code, (room) => {
      if (!room.players[charId]) throw new Error("PLAYER_NOT_JOINED");
      if (!room.opened.fans) throw new Error("FANS_NOT_OPEN");
      const list: string[] = room.share[charId] || [];
      if (list.includes(helperId)) throw new Error("HELPER_ALREADY_USED");
      if (list.length >= content.config.shareMax) throw new Error("HELP_LIMIT_REACHED");
      list.push(helperId);
      room.share[charId] = list;
      const delta = content.config.shareBonus;
      room.players[charId].fans += delta;
      const now = Date.now() / 1000;
      room.ledger.push({ id: `l${randomBytes(4).toString("hex")}`, t: now, charId, delta, reason: `Bạn bè trợ lực (lần ${list.length})`, batch: `b${randomBytes(4).toString("hex")}`, undone: false });
      room.messages[charId].push({ id: `m${randomBytes(4).toString("hex")}`, t: now, thread: "fanbot", kind: "fan", text: `Bạn bè trợ lực: +${delta} fan. Tổng hiện tại: ${room.players[charId].fans} fan.`, data: { delta }, sender: null, read: false });
      return list.length;
    });
    if (count === null) return NextResponse.json({ ok: false, error: "Không tìm thấy phòng." }, { status: 404 });
    return NextResponse.json({ ok: true, count });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const messages: Record<string, string> = {
      PLAYER_NOT_JOINED: "Người chơi chưa vào phòng.",
      FANS_NOT_OPEN: "Đoàn phim chưa mở tài khoản.",
      HELPER_ALREADY_USED: "Bạn đã trợ lực cho người này rồi.",
      HELP_LIMIT_REACHED: "Người này đã nhận đủ lượt trợ lực rồi.",
    };
    if (messages[code]) return NextResponse.json({ ok: false, error: messages[code] }, { status: 409 });
    console.error("Help room failed", error);
    return NextResponse.json({ ok: false, error: "Không thể ghi nhận trợ lực." }, { status: 503 });
  }
}
