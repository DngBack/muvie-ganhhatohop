import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const supabase = getSupabaseAdmin();
  if (!supabase) return NextResponse.json({ ok: false, storage: "unconfigured", error: "Supabase server env vars are missing." }, { status: 503 });
  const { error } = await supabase.from("game_rooms").select("code").limit(1);
  if (error) return NextResponse.json({ ok: false, storage: "supabase", error: error.message }, { status: 503 });
  return NextResponse.json({ ok: true, storage: "supabase" });
}
