import { NextResponse } from "next/server";
import { applyAction, makeView, requireRoomToken, withLockedRoom } from "@/lib/gameStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const body = await request.json().catch(() => ({}));
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") || String(body.token || "");
  const name = String(body.name || "");
  const args = body.args || {};
  try {
    const result = await withLockedRoom(code, async (state) => {
      const auth = await requireRoomToken(state, token);
      if (!auth) throw new Error("Phiên đăng nhập không hợp lệ.");
      if (auth.kind === "player" && state.closed && name !== "feedback") throw new Error("Phòng đã đóng game.");
      if (auth.kind === "dm" && name === "release") {
        if (!state.players[args.charId]) throw new Error("Người chơi chưa vào phòng.");
        state.players[args.charId].token = null;
      } else applyAction(state, auth.kind, auth.charId, name, args);
      return { auth, view: makeView(state, auth.kind, auth.charId) };
    }, token, { action: name, args });
    if (!result) return NextResponse.json({ ok: false, error: "Không tìm thấy phòng." }, { status: 404 });
    return NextResponse.json({ type: "ack", id: body.id, ok: true, view: result.view });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Thao tác thất bại.";
    return NextResponse.json({ type: "ack", id: body.id, ok: false, error: message }, { status: 409 });
  }
}
