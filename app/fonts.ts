import { DM_Sans, Inter } from "next/font/google";

export const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-body",
});

export const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  display: "swap",
  variable: "--font-heading",
});

/** Body class shared by the root layout and the global error screen. */
export const fontClassName = `${inter.className} ${inter.variable} ${dmSans.variable}`;
