import type { Metadata } from "next";
import "./globals.css";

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
        {children}
      </body>
    </html>
  );
}
