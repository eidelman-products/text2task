import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { CreateCalendarEventInputSchema } from "@/lib/calendar/calendar-schemas";
import { createCalendarEvent } from "@/lib/calendar/calendar-events-repository.server";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = CreateCalendarEventInputSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ code: "INVALID_REQUEST", error: "Invalid request body" }, { status: 400 });
    }

    const supabase = await createClient();

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user?.id) {
      return NextResponse.json({ code: "UNAUTHORIZED", error: "Unauthorized" }, { status: 401 });
    }

    const result = await createCalendarEvent({
      supabase,
      userId: user.id,
      input: parsed.data,
    });

    if (!result.ok) {
      return NextResponse.json({ code: result.status === 400 ? "INVALID_REQUEST" : result.status === 401 ? "UNAUTHORIZED" : result.status === 404 ? "NOT_FOUND" : "CALENDAR_REQUEST_FAILED", error: result.error }, { status: result.status });
    }

    return NextResponse.json({ success: true, item: result.data }, { status: 201 });
  } catch {
    console.error("Create calendar event route error");

    return NextResponse.json(
      { code: "INTERNAL_ERROR", error: "Failed to create the calendar event." },
      { status: 500 }
    );
  }
}
