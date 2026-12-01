import type { Metadata } from "next";
import "../public/css/theme.css";

export const metadata: Metadata = {
  title: "Gánh hát ô hợp",
  description: "Ứng dụng dẫn game Gánh hát ô hợp",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="vi"><body>{children}</body></html>;
}
