import type { Metadata } from "next";
import type { ReactNode } from "react";

import "@fontsource/biz-udpgothic/400.css";
import "@fontsource/biz-udpgothic/700.css";
import "@fontsource/biz-udgothic/latin-700.css";

import "./globals.css";

export const metadata: Metadata = {
  title: "Kinmu-OS",
  description: "セルフホスト型の勤怠管理ソフト",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
