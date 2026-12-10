import { NextResponse } from "next/server";
import { getRoom, onlineIds, publicPlayers, readPresence } from "@/lib/gameStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^(?:\d{6}|\d{8})$/.test(code)) return NextResponse.json({ ok: false, error: "Mã phòng không hợp lệ." }, { status: 400 });
  try {
    const [room, seen] = await Promise.all([getRoom(code), readPresence(code)]);
    if (!room) return NextResponse.json({ ok: false, error: "Không tìm thấy phòng. Kiểm tra lại mã phòng." }, { status: 404 });
    return NextResponse.json({ ok: true, code, closed: room.closed, stage: room.stage, players: publicPlayers(room, onlineIds(seen)) });
  } catch (error) {
    console.error("Get room failed", error);
    return NextResponse.json({ ok: false, error: "Không tải được phòng." }, { status: 503 });
  }
}
