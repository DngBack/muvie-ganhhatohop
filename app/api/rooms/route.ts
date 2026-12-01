import { NextResponse } from "next/server";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { getRoom } from "@/lib/gameStore";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import content from "@/content/game.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const pin = String(body.pin || "").trim();
  if (!/^\d{4,8}$/.test(pin)) return NextResponse.json({ ok: false, error: "Mã PIN DM phải gồm 4–8 chữ số." }, { status: 400 });
  try {
    let code = "";
    for (let i = 0; i < 20; i++) {
      code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      if (!(await getRoom(code))) break;
      code = "";
    }
    if (!code) throw new Error("Không tạo được mã phòng.");
    const now = Date.now() / 1000;
    const salt = randomBytes(8).toString("hex");
    const dmToken = randomBytes(24).toString("base64url");
    const ids = content.characters.map((c) => c.id);
    const state = {
      code, createdAt: now, updatedAt: now, pinSalt: salt,
      pinHash: createHash("sha256").update(`${salt}:${pin}`).digest("hex"), dmTokens: [dmToken],
      stage: "lobby", opened: { lobby: now }, closed: false, notes: { bestDrinker: null },
      players: {}, ledger: [], messages: Object.fromEntries(ids.map((id) => [id, []])),
      drafts: Object.fromEntries(ids.map((id) => [id, []])), feed: [],
      share: Object.fromEntries(ids.map((id) => [id, []])), games: {}, ugc: {}, feedback: {},
      badges: Object.fromEntries(ids.map((id) => [id, []])), roleOf: Object.fromEntries(content.characters.map((c) => [c.id, c.startRole])),
    };
    const { error: createError } = await getSupabaseAdmin()!.rpc("mutate_game_room", { room_code: code, payload: { mode: "create", state } });
    if (createError) throw createError;
    return NextResponse.json({ ok: true, code, dmToken });
  } catch (error) {
    console.error("Create room failed", error);
    return NextResponse.json({ ok: false, error: "Không thể tạo phòng lúc này." }, { status: 503 });
  }
}
