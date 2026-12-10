import { NextResponse } from "next/server";
import { createRoom } from "@/lib/gameStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const pin = String(body.pin || "").trim();
  if (!/^\d{4,8}$/.test(pin)) return NextResponse.json({ ok: false, error: "Mã PIN DM phải gồm 4–8 chữ số." }, { status: 400 });
  try {
    const { code, dmToken } = await createRoom(pin);
    return NextResponse.json({ ok: true, code, dmToken });
  } catch (error) {
    console.error("Create room failed", error);
    const databaseError = error as { code?: string; message?: string };
    if (databaseError.message?.startsWith("Supabase chưa được cấu hình")) {
      return NextResponse.json({ ok: false, error: "Máy chủ chưa được cấu hình Supabase." }, { status: 503 });
    }
    if (databaseError.code === "PGRST202" || databaseError.code === "42P01") {
      return NextResponse.json({ ok: false, error: "Cơ sở dữ liệu game chưa được khởi tạo. Quản trị viên cần chạy các migration Supabase." }, { status: 503 });
    }
    if (databaseError.code === "23514") {
      return NextResponse.json({ ok: false, error: "Cơ sở dữ liệu đang giới hạn mã phòng 6 chữ số. Cần chạy migration mã phòng 8 chữ số." }, { status: 503 });
    }
    return NextResponse.json({ ok: false, error: "Không thể tạo phòng lúc này." }, { status: 503 });
  }
}
