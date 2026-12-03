import "server-only";

import { NextResponse } from "next/server";

export function publicApiError(status: number, code: string, error: string) {
  return NextResponse.json({ code, error }, { status });
}
