import { NextResponse } from "next/server";
import { GameError, joinRoom, onlineIds, readPresence, withLockedRoom } from "@/lib/gameStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const body = await request.json().catch(() => ({}));
  const charId = String(body.charId || "");
  const token = typeof body.token === "string" ? body.token : null;
  if (!/^(?:\d{6}|\d{8})$/.test(code)) return NextResponse.json({ ok: false, error: "Mã phòng không hợp lệ." }, { status: 400 });
  try {
    const online = onlineIds(await readPresence(code));
    // Token rỗng: máy mới hoặc token cũ đã bị giải phóng vẫn vào lại được; joinRoom tự kiểm tra quyền.
    const result = await withLockedRoom(code, (room) => joinRoom(room, charId, token, online));
    if (!result) return NextResponse.json({ ok: false, error: "Không tìm thấy phòng." }, { status: 404 });
    return NextResponse.json({ ok: true, token: result, charId });
  } catch (error) {
    if (error instanceof GameError) return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
    console.error("Join room failed", error);
    return NextResponse.json({ ok: false, error: "Không thể vào phòng lúc này." }, { status: 503 });
  }
}
