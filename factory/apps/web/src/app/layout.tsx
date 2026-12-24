import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Yuval Control",
  description: process.env.NEXT_PUBLIC_YC_LOCAL_MODE === "1" ? "מערכת ניהול המפעל" : "מערכת ניהול המפעל — סביבת הדגמה עם נתונים סינתטיים",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="he" dir="rtl">
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
