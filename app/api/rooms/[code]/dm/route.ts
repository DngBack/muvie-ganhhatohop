import { NextResponse } from "next/server";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { withLockedRoom } from "@/lib/gameStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const { pin } = await request.json().catch(() => ({}));
  try {
    const dmToken = randomBytes(24).toString("base64url");
    const joined = await withLockedRoom(code, (room) => {
      const supplied = createHash("sha256").update(`${room.pinSalt}:${String(pin || "").trim()}`).digest();
      const expected = Buffer.from(room.pinHash, "hex");
      if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new Error("INVALID_PIN");
      room.dmTokens = [...(room.dmTokens || []), dmToken].slice(-10);
      return true;
    });
    if (!joined) return NextResponse.json({ ok: false, error: "Không tìm thấy phòng." }, { status: 404 });
    return NextResponse.json({ ok: true, code, dmToken });
  } catch (error) {
    if (error instanceof Error && error.message === "INVALID_PIN") return NextResponse.json({ ok: false, error: "Sai mã PIN của DM." }, { status: 403 });
    console.error("DM login failed", error);
    return NextResponse.json({ ok: false, error: "Không thể vào phòng lúc này." }, { status: 503 });
  }
}
