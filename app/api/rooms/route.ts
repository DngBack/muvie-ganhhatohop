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
    const supabase = getSupabaseAdmin();
    if (!supabase) throw new Error("SUPABASE_NOT_CONFIGURED");
    const ids = content.characters.map((c) => c.id);
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = String(randomInt(10_000_000, 100_000_000));
      if (await getRoom(code)) continue;
      const now = Date.now() / 1000;
      const salt = randomBytes(8).toString("hex");
      const dmToken = randomBytes(24).toString("base64url");
      const state = {
        code, createdAt: now, updatedAt: now, pinSalt: salt,
        pinHash: createHash("sha256").update(`${salt}:${pin}`).digest("hex"), dmTokens: [dmToken],
        stage: "lobby", opened: { lobby: now }, closed: false, notes: { bestDrinker: null },
        players: {}, ledger: [], messages: Object.fromEntries(ids.map((id) => [id, []])),
        drafts: Object.fromEntries(ids.map((id) => [id, []])), feed: [],
        share: Object.fromEntries(ids.map((id) => [id, []])), games: {}, ugc: {}, feedback: {},
        badges: Object.fromEntries(ids.map((id) => [id, []])), roleOf: Object.fromEntries(content.characters.map((c) => [c.id, c.startRole])),
      };
      const { error: createError } = await supabase.rpc("mutate_game_room", { room_code: code, payload: { mode: "create", state } });
      if (createError?.code === "23505") continue;
      if (createError) throw createError;
      return NextResponse.json({ ok: true, code, dmToken });
    }
    throw new Error("ROOM_CODE_EXHAUSTED");
  } catch (error) {
    console.error("Create room failed", error);
    if (error instanceof Error && error.message === "SUPABASE_NOT_CONFIGURED") {
      return NextResponse.json({ ok: false, error: "Máy chủ chưa được cấu hình Supabase." }, { status: 503 });
    }
    const databaseError = error as { code?: string; message?: string };
    if (databaseError.code === "PGRST202" || databaseError.code === "42P01") {
      return NextResponse.json({ ok: false, error: "Cơ sở dữ liệu game chưa được khởi tạo. Quản trị viên cần chạy các migration Supabase." }, { status: 503 });
    }
    if (databaseError.code === "23514") {
      return NextResponse.json({ ok: false, error: "Cơ sở dữ liệu đang giới hạn mã phòng 6 chữ số. Cần chạy migration mã phòng 8 chữ số." }, { status: 503 });
    }
    return NextResponse.json({ ok: false, error: "Không thể tạo phòng lúc này." }, { status: 503 });
  }
}
