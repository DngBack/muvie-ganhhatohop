import { NextResponse } from "next/server";
import { getRoom } from "@/lib/gameStore";
import content from "@/content/game.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^(?:\d{6}|\d{8})$/.test(code)) return NextResponse.json({ ok: false, error: "Mã phòng không hợp lệ." }, { status: 400 });
  try {
    const room = await getRoom(code);
    if (!room) return NextResponse.json({ ok: false, error: "Không tìm thấy phòng. Kiểm tra lại mã phòng." }, { status: 404 });
    const players = content.characters.map((ch) => {
      const p = room.players[ch.id];
      return { id: ch.id, joined: !!p, claimed: !!p?.token, online: false, fans: p?.fans ?? null, role: room.roleOf[ch.id], badges: room.badges[ch.id] || [] };
    });
    return NextResponse.json({ ok: true, code, closed: room.closed, stage: room.stage, players });
  } catch (error) {
    console.error("Get room failed", error);
    return NextResponse.json({ ok: false, error: "Không tải được phòng." }, { status: 503 });
  }
}
