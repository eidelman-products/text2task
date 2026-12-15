import "server-only";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";

const names = {
  "/check-email": "t2t-confirmation-email",
  "/login": "t2t-unconfirmed-login",
};

function valid(email: string) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// Display and resend convenience only. Never use this value to identify a user.
export function rememberConfirmationEmail(response: NextResponse, email: string, path: keyof typeof names) {
  if (!valid(email)) return;
  response.cookies.set(names[path], email, {
    path, maxAge: 300, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production",
  });
}

export async function confirmationEmail(path: keyof typeof names) {
  const value = (await cookies()).get(names[path])?.value ?? "";
  return valid(value) ? value : "";
}
