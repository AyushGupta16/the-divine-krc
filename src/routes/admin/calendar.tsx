import { createFileRoute, useRouter } from "@tanstack/react-router";
import { calendarPage } from "@/lib/bookings-data";
import { normalizeCalendarSearch } from "@/lib/bookings";
import { Calendar } from "@/components/admin/Calendar";
import { InventoryBlocksPanel } from "@/components/admin/InventoryBlocksPanel";

export const Route = createFileRoute("/admin/calendar")({
  validateSearch: (search: Record<string, unknown>) => normalizeCalendarSearch(search),
  loaderDeps: ({ search }) => ({ year: search.year, month: search.month }),
  staleTime: 30_000,
  loader: async ({ deps }) => ({
    calendar: await calendarPage({ data: { year: deps.year, month: deps.month } }),
  }),
  component: AdminCalendar,
});

function AdminCalendar() {
  const { calendar } = Route.useLoaderData();
  const { year, month } = Route.useSearch();
  const { member } = Route.useRouteContext();
  const router = useRouter();
  return (
    <div className="flex flex-col gap-5">
      <Calendar data={calendar} year={year} month={month} />
      {member && (
        <div className="px-4 pb-6 sm:px-6.5">
          <InventoryBlocksPanel role={member.role} onChanged={() => void router.invalidate()} />
        </div>
      )}
    </div>
  );
}
