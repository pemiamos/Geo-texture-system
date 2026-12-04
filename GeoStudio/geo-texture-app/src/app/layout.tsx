import type { Metadata } from "next";
import "./globals.css";
import ClientPatternDefs from "@/components/ClientPatternDefs";
import PatternDefs from "@/components/PatternDefs";

export const metadata: Metadata = {
  title: "GeoStudio · 三维地质制图",
  description: "Geological Texture Visualization System",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        {process.env.NEXT_PUBLIC_GEOSTUDIO_STATIC === "1" ? <ClientPatternDefs /> : <PatternDefs />}
        {children}
      </body>
    </html>
  );
}
