import { readFile } from "node:fs/promises";
import path from "node:path";

export async function GET() {
  let html = await readFile(path.join(process.cwd(), "public/legacy/play.html"), "utf8");
  html = html.replace(/href="(css|img)\//g, 'href="/$1/').replace(/src="(js|img)\//g, 'src="/$1/');
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const key = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  html = html.replace("</head>", `<meta name="supabase-url" content="${url}"><meta name="supabase-anon-key" content="${key}"></head>`);
  html = html.replace("</body>", '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script></body>');
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
}
