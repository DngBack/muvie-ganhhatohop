import { NextResponse } from "next/server";
import { loadView } from "@/lib/gameStore";
import { SignJWT } from "jose";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const token = new URL(request.url).searchParams.get("token") || "";
  const result = await loadView(code, token).catch(() => null);
  if (!result) return NextResponse.json({ ok: false, error: "Phòng hoặc phiên đăng nhập không hợp lệ." }, { status: 404 });
  const jwtSecret = process.env.SUPABASE_JWT_SECRET;
  if (!jwtSecret) return NextResponse.json({ ok: false, error: "Thiếu SUPABASE_JWT_SECRET." }, { status: 503 });
  const roomJwt = await new SignJWT({ role: "authenticated", room_code: code, room_token: token })
    .setProtectedHeader({ alg: "HS256" }).setSubject(`room:${code}`).setIssuedAt().setExpirationTime("5m")
    .sign(new TextEncoder().encode(jwtSecret));
  return NextResponse.json({ ok: true, view: result.view, realtimeToken: roomJwt });
}
