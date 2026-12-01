import { NextResponse } from "next/server";
import { readdir } from "node:fs/promises";
import path from "node:path";

export const runtime = "nodejs";

export async function GET() {
  const root = path.join(process.cwd(), "public/media");
  const files: string[] = [];
  async function walk(folder: string) {
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(full);
      else files.push(path.relative(path.join(process.cwd(), "public"), full).replaceAll(path.sep, "/"));
    }
  }
  await walk(root);
  return NextResponse.json({ ok: true, files });
}
