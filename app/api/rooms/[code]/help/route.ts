import { NextResponse } from "next/server";
import { GameError, applyHelp, withLockedRoom } from "@/lib/gameStore";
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
    const count = await withLockedRoom(code, (room) => applyHelp(room, charId, helperId));
    if (count === null) return NextResponse.json({ ok: false, error: "Không tìm thấy phòng." }, { status: 404 });
    return NextResponse.json({ ok: true, count });
  } catch (error) {
    if (error instanceof GameError) return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
    console.error("Help room failed", error);
    return NextResponse.json({ ok: false, error: "Không thể ghi nhận trợ lực." }, { status: 503 });
  }
}
