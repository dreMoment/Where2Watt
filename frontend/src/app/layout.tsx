import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/components/AuthContext";
import { UiFeedbackProvider } from "@/components/ui/UiFeedbackProvider";

export const metadata: Metadata = {
  metadataBase: new URL("https://where2watt.cc"),
  title: "Where2Watt",
  description:
    "Find roads for cycling intervals: a map of flat stretches and climbs without traffic lights, filtered by your power and interval length.",
  icons: {
    icon: "/logo_square.svg",
    shortcut: "/logo_square.svg",
    apple: "/logo_square.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">
        <UiFeedbackProvider>
          <AuthProvider>
            {children}
          </AuthProvider>
        </UiFeedbackProvider>
      </body>
    </html>
  );
}
