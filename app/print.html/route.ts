import { readFile } from "node:fs/promises";
import path from "node:path";

export async function GET() {
  let html = await readFile(path.join(process.cwd(), "public/legacy/print.html"), "utf8");
  html = html.replace(/href="(css|img)\//g, 'href="/$1/').replace(/src="(js|img)\//g, 'src="/$1/');
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
}
