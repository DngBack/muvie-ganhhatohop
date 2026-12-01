import { legacyPage } from "@/lib/legacyPage";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const html = await readFile(path.join(process.cwd(), "public/legacy/play.html"), "utf8");
  return legacyPage(html, true);
}
