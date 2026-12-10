import { NextResponse } from "next/server";
import { applyAction, makeView, onlineIds, readPresence, requireRoomToken, withLockedRoom } from "@/lib/gameStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const body = await request.json().catch(() => ({}));
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || String(body.token || "");
  const name = String(body.name || "");
  const args = body.args || {};
  try {
    const seen = readPresence(code);
    const result = await withLockedRoom(code, async (state) => {
      const auth = await requireRoomToken(state, token);
      if (!auth) throw new Error("Phiên đăng nhập không hợp lệ.");
      applyAction(state, auth.kind, auth.charId, name, args);
      return makeView(state, auth.kind, auth.charId, onlineIds(await seen));
    }, token, { action: name, args });
    if (!result) return NextResponse.json({ ok: false, error: "Không tìm thấy phòng." }, { status: 404 });
    return NextResponse.json({ type: "ack", id: body.id, ok: true, view: result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Thao tác thất bại.";
    return NextResponse.json({ type: "ack", id: body.id, ok: false, error: message }, { status: 409 });
  }
}
