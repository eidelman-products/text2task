import RoutedDashboardShell from "@/app/components/dashboard/routed-dashboard-shell";
import { WorkCalendarClient } from "@/app/components/dashboard/calendar/work-calendar-client";
import { requireDashboardUser } from "@/lib/supabase/requireDashboardUser";

export default async function CalendarPage() {
  const appUser = await requireDashboardUser();

  return (
    <RoutedDashboardShell
      email={appUser.email}
      plan={appUser.plan}
      activeDestination="calendar"
      activeLabel="Calendar"
    >
      <h1 className="sr-only">Calendar</h1>
      <p className="sr-only">Plan project deadlines and scheduled client work.</p>
      <WorkCalendarClient />
    </RoutedDashboardShell>
  );
}
