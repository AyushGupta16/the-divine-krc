import { useMemo, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import {
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  LogIn,
  LogOut,
  Loader2,
  MessageSquareText,
  Plus,
  Trash2,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";

import type {
  AddOnServiceKey,
  Booking,
  BookingListItem,
  BookingSource,
  BookingsPageData,
  BookingsSummaryKey,
  BookingStatus,
  BookingsTotals,
  GuestPreference,
  MealPlan,
  RequestedServices,
  RoomTile,
  RoomType,
} from "@/types/booking";
import { formatINR } from "@/lib/booking-math";
import { downloadCsv, toCsv } from "@/lib/csv";
import { adminIssueInvoiceFn } from "@/lib/invoices-data";
import {
  resolveRequestedServiceFn,
  setBookingPaymentStatusFn,
  updateBookingRoomFn,
  updateBookingStatusFn,
} from "@/lib/bookings-data";
import { DIRECT_SOURCES } from "@/lib/bookings";
import { filterBookingRows } from "@/lib/bookings-filter";
import {
  sortBookingRows,
  STATUS_ORDER,
  type SortableColumnKey,
  type SortDir,
} from "@/lib/bookings-sort";
import { useEntryForms } from "@/components/admin/entry-forms-context";
import { CashPaymentForm } from "@/components/admin/CashPaymentForm";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { StatCard } from "@/components/ui/stat-card";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const PREFERENCE_LABEL: Record<GuestPreference, string> = {
  high_floor: "High floor",
  low_floor: "Low floor",
  adjacent_rooms: "Adjacent / connecting rooms",
  quiet_room: "Quiet room / away from road",
  dietary: "Special dietary needs",
  smoking_room: "Smoking room",
};

/**
 * Row = signal, detail = content. The list only ever shows a dot; the
 * preferences-as-tags + note live here, opened on demand, so the already-dense
 * 20-column table doesn't grow another wide column for a field most rows
 * won't have.
 */
function RequestFlag({ request }: { request: Booking["specialRequest"] }) {
  if (!request) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="View guest requests"
          className="flex size-4.5 items-center justify-center rounded-full bg-gold/15 text-gold hover:bg-gold/25"
        >
          <MessageSquareText className="size-2.75" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 text-[12.5px]" align="start">
        {request.preferences.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {request.preferences.map((p) => (
              <span
                key={p}
                className="rounded-full bg-gold/10 px-2.5 py-1 text-[11px] font-semibold text-obsidian"
              >
                {PREFERENCE_LABEL[p]}
              </span>
            ))}
          </div>
        )}
        {request.note && (
          <p className={cn("text-warm-gray", request.preferences.length > 0 && "mt-2.5")}>
            {request.note}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

function RateOverrideFlag({ rateOverride }: { rateOverride: Booking["rateOverride"] }) {
  if (!rateOverride) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="mt-0.5 block rounded bg-gold/15 px-1.5 py-0.5 text-[10px] font-semibold text-obsidian hover:bg-gold/25"
        >
          Rate overridden
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 text-[12px]" align="end">
        <div className="font-semibold text-obsidian">Rate overridden</div>
        <div className="mt-1 text-warm-gray">
          {formatINR(rateOverride.originalRate)}/nt →{" "}
          <span className="font-semibold text-obsidian">
            {formatINR(rateOverride.finalRate)}/nt
          </span>
        </div>
        {rateOverride.by && (
          <div className="mt-1 text-[11px] text-[#7a746a]">By {rateOverride.by}</div>
        )}
        {rateOverride.reason && (
          <div className="mt-1 text-[11.5px] text-warm-gray">{rateOverride.reason}</div>
        )}
      </PopoverContent>
    </Popover>
  );
}

const SERVICE_LABEL: Record<AddOnServiceKey, string> = {
  earlyCheckIn: "Early check-in",
  lateCheckOut: "Late check-out",
  extraMattress: "Extra mattress",
};

const SERVICE_KEYS: AddOnServiceKey[] = ["earlyCheckIn", "lateCheckOut", "extraMattress"];

const STATUS_LABEL: Record<"pending" | "applied" | "declined" | "reversed", string> = {
  pending: "Pending",
  applied: "Applied",
  declined: "Declined",
  reversed: "Reversed",
};

const STATUS_COLOR: Record<"applied" | "declined" | "reversed", string> = {
  applied: "#5a8a5a",
  declined: "#a49d8d",
  reversed: "#b4553f",
};

/**
 * Slice B's requested-service control. Same popover shell as `RequestFlag`,
 * but built for a state machine rather than a static note: pending entries
 * get Apply/Decline, an applied entry gets a Remove action (zeros the charge
 * and marks it `reversed` — distinct from `declined`, which means never
 * charged — so a misclick has a way back), and any service with no entry at
 * all gets an ad-hoc "Add" for a walk-in the guest never flagged. Kept
 * compact — small padding, tight rows — since it sits inside a dense table
 * and must not cover the row it's anchored to. The trigger only turns gold
 * while something is still pending; once nothing is, it drops back to a
 * quiet neutral icon so resolved history doesn't nag the daily view.
 */
function RequestedServicesFlag({
  bookingId,
  requested,
  onChanged,
}: {
  bookingId: string;
  requested: RequestedServices | undefined;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<AddOnServiceKey | null>(null);
  const [mattressQty, setMattressQty] = useState("1");
  const hasPending = SERVICE_KEYS.some((k) => requested?.[k]?.status === "pending");

  async function resolve(service: AddOnServiceKey, action: "applied" | "declined" | "reversed") {
    setBusy(service);
    const qty = service === "extraMattress" ? Number(mattressQty) : undefined;
    const res = await resolveRequestedServiceFn({
      data: { id: bookingId, service, action, mattressQty: qty },
    });
    setBusy(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(`${SERVICE_LABEL[service]} ${action} on ${bookingId}.`);
    onChanged();
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Manage add-on services"
          className={cn(
            "flex size-4.5 items-center justify-center rounded-full",
            hasPending
              ? "bg-gold/15 text-gold hover:bg-gold/25"
              : "border border-[#d9d0bd] text-[#a49d8d] hover:text-[#7a746a]",
          )}
        >
          <Plus className="size-2.75" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-52 p-2.5 text-[11.5px]" align="start" sideOffset={2}>
        <TooltipProvider delayDuration={200}>
          <div className="flex flex-col gap-2.5">
            {SERVICE_KEYS.map((key) => {
              const entry = requested?.[key];
              return (
                // Stacked, not side-by-side: at the popover's compact w-52,
                // sharing a row with the action cluster left too little room
                // for a label like "Early check-in" and broke it mid-word.
                // The label gets its own full-width line; actions wrap below.
                <div key={key} className="flex flex-col gap-0.5">
                  <span className="whitespace-nowrap font-semibold text-obsidian">
                    {SERVICE_LABEL[key]}
                  </span>
                  {!entry || entry.status !== "applied" ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {/* declined/reversed keeps its outcome visible even while
                          it's still an "open" state an admin can act on again. */}
                      {entry && entry.status !== "pending" && (
                        <span
                          className="text-[10.5px] font-semibold"
                          style={{ color: STATUS_COLOR[entry.status] }}
                        >
                          {STATUS_LABEL[entry.status]}
                        </span>
                      )}
                      {key === "extraMattress" && !entry && (
                        <input
                          type="number"
                          min="1"
                          max="3"
                          value={mattressQty}
                          onChange={(e) => setMattressQty(e.target.value)}
                          className="w-8 rounded border border-[#eae4d6] px-1 py-px text-[10.5px]"
                          aria-label="Mattress quantity"
                        />
                      )}
                      <button
                        type="button"
                        disabled={busy === key}
                        onClick={() => void resolve(key, "applied")}
                        className="text-[10.5px] font-bold uppercase tracking-wider text-[#5a8a5a] hover:opacity-75 disabled:opacity-50"
                      >
                        {entry ? "Apply" : "Add"}
                      </button>
                      {entry && (
                        <button
                          type="button"
                          disabled={busy === key}
                          onClick={() => void resolve(key, "declined")}
                          className="text-[10.5px] font-bold uppercase tracking-wider text-[#a49d8d] hover:opacity-75 disabled:opacity-50"
                        >
                          Decline
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="text-[10.5px] font-semibold"
                        style={{ color: STATUS_COLOR[entry.status] }}
                      >
                        {STATUS_LABEL[entry.status]}
                        {key === "extraMattress" && "qty" in entry ? ` ×${entry.qty}` : ""}
                      </span>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            disabled={busy === key}
                            onClick={() => void resolve(key, "reversed")}
                            aria-label="Remove charge"
                            className="flex size-4 items-center justify-center text-[#a4463a] hover:opacity-75 disabled:opacity-50"
                          >
                            <Trash2 className="size-3" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top">Remove charge</TooltipContent>
                      </Tooltip>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </TooltipProvider>
      </PopoverContent>
    </Popover>
  );
}

// ── Display maps ──────────────────────────────────────────────────────────

/** Rupee amount, dashed when zero — mirrors the design's empty-cell treatment. */
function inr(n: number): string {
  return n === 0 ? "—" : formatINR(n);
}

/** "2026-07-13" → "13 Jul". */
function shortDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

const ROOM_TYPE_LABEL: Record<RoomType, string> = {
  deluxe: "Deluxe",
  deluxe_balcony: "Deluxe · Balcony",
};

const SOURCE_LABEL: Record<BookingSource, string> = {
  direct: "Direct",
  walk_in: "Walk-in",
  phone: "Phone",
  booking_com: "Booking.com",
  makemytrip: "MakeMyTrip",
  goibibo: "Goibibo",
  agoda: "Agoda",
  oyo: "OYO",
};

interface StatusMeta {
  label: string;
  color: string;
  bg: string;
}

const STATUS_META: Record<BookingStatus, StatusMeta> = {
  confirmed: { label: "Confirmed", color: "#5a8a5a", bg: "#e6efe6" },
  checked_in: { label: "Checked In", color: "#3a6ea5", bg: "#e4eef7" },
  checked_out: { label: "Checked Out", color: "#7c5cbf", bg: "#eee7f7" },
  pending_payment: { label: "Pending Payment", color: "#a8863f", bg: "#f5ecd7" },
  cancelled: { label: "Cancelled", color: "#b4553f", bg: "#f7e6e0" },
  no_show: { label: "No Show", color: "#3a3a3a", bg: "#ececec" },
};

// ── Summary cards ─────────────────────────────────────────────────────────
// "Unassigned rooms" is the hero — the check-in/assign screen's operational
// figure, ahead of the finance-flavoured "Total collected".

/** Cards whose figure maps to a row subset — clickable, filter-toggling.
 *  Occupied/available (room-tonight counts) and URN/room revenue/total
 *  collected (pure sums) have no such subset and stay display-only. */
const CLICKABLE_SUMMARY_KEYS = new Set<BookingsSummaryKey>([
  "unassignedRooms",
  "checkInsToday",
  "checkOutsToday",
  "cancellations",
  "pendingCollection",
  "otaReceivables",
]);

function SummaryCards({
  summary,
  activeFilters,
  onToggle,
}: {
  summary: BookingsPageData["summary"];
  activeFilters: Partial<Record<BookingsSummaryKey, boolean>>;
  onToggle: (key: BookingsSummaryKey) => void;
}) {
  const hero = summary.find((s) => s.key === "unassignedRooms");
  const standard = summary.filter((s) => s.key !== "unassignedRooms");

  function interactiveProps(key: BookingsSummaryKey) {
    if (!CLICKABLE_SUMMARY_KEYS.has(key)) return {};
    const on = activeFilters[key] ?? false;
    return {
      role: "button" as const,
      tabIndex: 0,
      "aria-pressed": on,
      onClick: () => onToggle(key),
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onToggle(key);
        }
      },
      className: cn(
        "cursor-pointer transition-shadow hover:ring-1 hover:ring-gold/50",
        on && "ring-2 ring-gold",
      ),
    };
  }

  return (
    // One block, not two stacked strips: the hero sits in its own column and
    // stretches to the height of the 5x2 grid beside it (CSS grid's default
    // align-items: stretch does this for free — no row-span needed, since the
    // hero and the standard cards live in separate grids rather than one
    // flat grid mixing a spanning item with auto-flowing siblings). Below
    // `lg` the outer grid drops to one column, so the hero stacks above the
    // standard-card grid instead of trying to preserve the side-by-side shape
    // at a width that can't fit it.
    <div className="grid grid-cols-1 gap-2 lg:grid-cols-[240px_1fr]">
      {hero && (
        <StatCard
          variant="hero"
          label={hero.label}
          value={hero.value}
          {...interactiveProps(hero.key)}
        />
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {standard.map((s) => (
          <StatCard
            key={s.key}
            variant="compact"
            label={s.label}
            value={s.value}
            {...interactiveProps(s.key)}
          />
        ))}
      </div>
    </div>
  );
}

// ── Status filter tabs ────────────────────────────────────────────────────

type TabKey = BookingStatus | "all";

function StatusTabs({
  counts,
  total,
  active,
  onSelect,
}: {
  counts: Record<BookingStatus, number>;
  total: number;
  active: TabKey;
  onSelect: (key: TabKey) => void;
}) {
  const tabs: { key: TabKey; label: string; count: number; dot?: string }[] = [
    { key: "all", label: "All", count: total },
    ...STATUS_ORDER.map((s) => ({
      key: s,
      label: STATUS_META[s].label,
      count: counts[s],
      dot: STATUS_META[s].color,
    })),
  ];

  return (
    <div className="flex flex-wrap items-center gap-1.75">
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <button
            key={t.key}
            type="button"
            onClick={() => onSelect(t.key)}
            className={cn(
              "flex items-center gap-1.75 rounded-full border px-3.25 py-1.5 text-[12px] font-semibold transition-colors",
              on
                ? "border-obsidian bg-obsidian text-ivory"
                : "border-[#eae4d6] bg-white text-warm-gray hover:border-[#d8d0bf]",
            )}
          >
            {t.dot && <span className="size-1.75 rounded-full" style={{ background: t.dot }} />}
            {t.label}
            <span className="text-[11px] font-bold opacity-75">{t.count}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * A toggle, not a status chip — dashed border + gold accent (vs. the status
 * tabs' solid obsidian) so it reads as a second, independently-stackable
 * filter dimension rather than another entry in the single-select row above.
 */
function UnassignedPill({
  on,
  count,
  onToggle,
}: {
  on: boolean;
  count: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      className={cn(
        "flex items-center gap-1.75 rounded-full border px-3.25 py-1.5 text-[12px] font-semibold transition-colors",
        on
          ? "border-solid border-gold bg-gold/15 text-obsidian"
          : "border-dashed border-[#d8d0bf] bg-white text-warm-gray hover:border-[#c5b993]",
      )}
    >
      Unassigned
      <span className="text-[11px] font-bold opacity-75">{count}</span>
    </button>
  );
}

// ── Table ─────────────────────────────────────────────────────────────────

const bandHead =
  "h-auto whitespace-nowrap px-3.5 py-2.25 text-left align-middle text-[10px] font-bold uppercase tracking-[0.14em] text-gold-soft";
const colHead =
  "h-auto whitespace-nowrap px-2 py-2.5 align-middle text-[10px] font-bold uppercase tracking-wider text-[#a49d8d]";
const cell = "whitespace-nowrap px-2 py-3 align-middle text-[12px]";
const num = "text-right tabular-nums";

/**
 * Pinned columns while the table scrolls sideways to the revenue/collection
 * bands. Left offsets (Sr: 0, Booking ID: 40px, Guest: 184px) are
 * approximated from each column's min-width rather than measured, since the
 * data is fixed-format (Sr is 1-2 digits, `KRC-YYYYMMDD-NNN` is constant
 * width) — close enough for a sticky offset, no ResizeObserver needed.
 *
 * Below `sm` only Guest stays pinned (at left: 0) — pinning all three ate the
 * full width of a phone screen and left no room for anything else. Sr and
 * Booking ID become sticky from `sm` up, at which point Guest's offset shifts
 * to make room for them.
 */
const STICKY_HEAD: Record<"sr" | "id" | "guest", string> = {
  sr: "sm:sticky sm:left-0 sm:z-20 sm:bg-[#faf7ef] min-w-10",
  id: "sm:sticky sm:left-[40px] sm:z-20 sm:bg-[#faf7ef] min-w-36",
  guest: "sticky left-0 sm:left-[184px] z-20 bg-[#faf7ef] min-w-36",
};
const STICKY_CELL: Record<"sr" | "id" | "guest", string> = {
  sr: "sm:sticky sm:left-0 sm:z-10 sm:bg-white sm:group-hover:bg-[#faf7ef] min-w-10",
  id: "sm:sticky sm:left-[40px] sm:z-10 sm:bg-white sm:group-hover:bg-[#faf7ef] min-w-36",
  guest: "sticky left-0 sm:left-[184px] z-10 bg-white group-hover:bg-[#faf7ef] min-w-36",
};

interface SortState {
  key: SortableColumnKey | null;
  dir: SortDir;
}

/** Sortable column header — same colHead styling, plus a click target and an
 *  asc/desc caret (lucide's ChevronUp/ChevronDown, matching `select.tsx`'s
 *  existing indicator pattern) shown only on the active column. */
function SortHead({
  label,
  columnKey,
  sort,
  onSort,
  align = "left",
  className,
}: {
  label: string;
  columnKey: SortableColumnKey;
  sort: SortState;
  onSort: (key: SortableColumnKey) => void;
  align?: "left" | "right";
  className?: string;
}) {
  const active = sort.key === columnKey;
  return (
    <TableHead className={cn(colHead, align === "right" && "text-right", className)}>
      <button
        type="button"
        onClick={() => onSort(columnKey)}
        className={cn(
          "inline-flex items-center gap-0.5 uppercase tracking-wider hover:text-[#7a746a]",
          align === "right" && "flex-row-reverse",
          active && "text-obsidian",
        )}
      >
        {label}
        {active &&
          (sort.dir === "asc" ? (
            <ChevronUp className="size-3" />
          ) : (
            <ChevronDown className="size-3" />
          ))}
      </button>
    </TableHead>
  );
}

function StatusSelect({
  status,
  disabled,
  onChange,
}: {
  status: BookingStatus;
  disabled: boolean;
  onChange: (status: BookingStatus) => void;
}) {
  const { label, color, bg } = STATUS_META[status];
  return (
    <select
      value={status}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as BookingStatus)}
      aria-label={`Status for booking (currently ${label})`}
      className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border-0 px-2.25 py-0.75 text-[10.5px] font-bold tracking-[0.02em] outline-none disabled:cursor-wait disabled:opacity-60"
      style={{ background: bg, color }}
    >
      {STATUS_ORDER.map((s) => (
        <option key={s} value={s}>
          {STATUS_META[s].label}
        </option>
      ))}
    </select>
  );
}

/**
 * Slice 2's room-assignment control. Options are the live floor board's
 * rooms matching this booking's type, minus anything flagged `maintenance`
 * (a hard stop the server also enforces — this just keeps the front desk
 * from picking one that's guaranteed to bounce). The booking's own current
 * room always appears even if it no longer qualifies (e.g. flagged
 * maintenance after assignment), so the picker never silently hides what's
 * actually assigned. Overlap conflicts aren't pre-filtered here — the server
 * is the one source of truth for those and reports them as a toast.
 */
function RoomSelect({
  booking,
  rooms,
  disabled,
  onChange,
}: {
  booking: Booking;
  rooms: RoomTile[];
  disabled: boolean;
  onChange: (roomNo: string | null) => void;
}) {
  const assignable = rooms.filter((r) => r.type === booking.roomType && r.status !== "maintenance");
  const options =
    booking.roomNo && !assignable.some((r) => r.no === booking.roomNo)
      ? [...assignable, ...rooms.filter((r) => r.no === booking.roomNo)]
      : assignable;

  return (
    <select
      value={booking.roomNo ?? ""}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value || null)}
      aria-label={`Room for booking ${booking.id}`}
      className="w-19 rounded border border-[#eae4d6] bg-white px-1.5 py-0.75 text-[12px] outline-none focus:border-gold disabled:cursor-wait disabled:opacity-60"
    >
      <option value="">Unassigned</option>
      {options.map((r) => (
        <option key={r.no} value={r.no}>
          {r.no}
        </option>
      ))}
    </select>
  );
}

function BookingRow({
  item,
  sr,
  rooms,
  onMarkPaidCash,
}: {
  item: BookingListItem;
  sr: number;
  rooms: RoomTile[];
  onMarkPaidCash: (bookingId: string) => void;
}) {
  const { booking: b, guestName } = item;
  const meal: MealPlan = b.mealPlan;
  const [issuing, setIssuing] = useState(false);
  const [changingStatus, setChangingStatus] = useState(false);
  const [pendingInputOpen, setPendingInputOpen] = useState(false);
  const [pendingAmount, setPendingAmount] = useState("");
  const router = useRouter();

  async function openInvoice() {
    setIssuing(true);
    const res = await adminIssueInvoiceFn({ data: { kind: "booking", id: b.id } });
    setIssuing(false);
    if (res.ok) window.open(`/invoice/${res.invoiceNo}`, "_blank", "noopener,noreferrer");
  }

  async function setStatus(status: BookingStatus) {
    setChangingStatus(true);
    const res = await updateBookingStatusFn({ data: { id: b.id, status } });
    setChangingStatus(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(`${b.id} → ${STATUS_META[status].label}.`);
    await router.invalidate();
  }

  async function assignRoom(roomNo: string | null) {
    setChangingStatus(true);
    const res = await updateBookingRoomFn({ data: { id: b.id, roomNo } });
    setChangingStatus(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(roomNo ? `${b.id} assigned to room ${roomNo}.` : `${b.id} unassigned.`);
    await router.invalidate();
  }

  // Slice 2's invariant: check-in requires a room already assigned.
  const canCheckIn = b.status === "confirmed" || b.status === "pending_payment";
  const checkInBlockedByRoom = canCheckIn && !b.roomNo;

  // Payment (pending/paid) is independent of stay stage (confirmed vs.
  // checked_in vs. checked_out): status only flips between confirmed and
  // pending_payment pre-arrival, per setBookingPaymentStatusFn. Once a guest
  // has checked in/out, settling a balance leaves the stay status alone.
  const canManagePayment = b.status !== "cancelled" && b.status !== "no_show";

  // Direct rows settle through the cash drawer (unify slice) so "paid" always
  // writes method + paidAt + status together, not just status. OTA rows keep
  // this fn: their balance is a channel receivable settling, not cash in
  // hand, so it stays out of the cash-recording path entirely.
  const isDirectRow = DIRECT_SOURCES.has(b.source);

  async function markSettled() {
    setChangingStatus(true);
    const res = await setBookingPaymentStatusFn({ data: { id: b.id, status: "confirmed" } });
    setChangingStatus(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(`${b.id} balance cleared.`);
    await router.invalidate();
  }

  async function submitPending() {
    const amount = Number(pendingAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Enter a pending amount greater than zero.");
      return;
    }
    setChangingStatus(true);
    const res = await setBookingPaymentStatusFn({
      data: { id: b.id, status: "pending_payment", pendingAmount: amount },
    });
    setChangingStatus(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(`${b.id} balance ${formatINR(amount)} pending.`);
    setPendingInputOpen(false);
    setPendingAmount("");
    await router.invalidate();
  }

  return (
    <TableRow className="group border-[#f2ede2] hover:bg-[#faf7ef]">
      <TableCell className={cn(cell, STICKY_CELL.sr, "text-[#a49d8d]")}>{sr}</TableCell>
      <TableCell className={cn(cell, STICKY_CELL.id, "text-[11.5px] font-bold")}>{b.id}</TableCell>
      <TableCell className={cn(cell, STICKY_CELL.guest, "font-semibold")}>
        <span className="flex items-center gap-1.5">
          {guestName}
          <RequestFlag request={b.specialRequest} />
          <RequestedServicesFlag
            bookingId={b.id}
            requested={b.requestedServices}
            onChanged={() => void router.invalidate()}
          />
        </span>
      </TableCell>
      <TableCell className={cell}>
        <RoomSelect booking={b} rooms={rooms} disabled={changingStatus} onChange={assignRoom} />
      </TableCell>
      <TableCell className={cn(cell, "text-warm-gray")}>{ROOM_TYPE_LABEL[b.roomType]}</TableCell>
      <TableCell className={cn(cell, "text-warm-gray")}>{shortDate(b.checkIn)}</TableCell>
      <TableCell className={cn(cell, "text-warm-gray")}>{shortDate(b.checkOut)}</TableCell>
      <TableCell className={cn(cell, "font-semibold")}>{b.urn}</TableCell>
      <TableCell className={cell}>
        <span
          className="text-[11px] font-semibold"
          style={{ color: DIRECT_SOURCES.has(b.source) ? "#5a8a5a" : "#3a6ea5" }}
        >
          {SOURCE_LABEL[b.source]}
        </span>
      </TableCell>
      <TableCell className={cn(cell, "text-warm-gray")}>{meal}</TableCell>
      <TableCell className={cn(cell, num, "font-semibold")}>
        <div>{inr(b.revenue.room)}</div>
        <RateOverrideFlag rateOverride={b.rateOverride} />
      </TableCell>
      <TableCell className={cn(cell, num, "text-[#7a746a]")}>
        {inr(b.revenue.earlyCheckIn)}
      </TableCell>
      <TableCell className={cn(cell, num, "text-[#7a746a]")}>
        {inr(b.revenue.lateCheckOut)}
      </TableCell>
      <TableCell className={cn(cell, num, "text-[#7a746a]")}>{inr(b.revenue.other)}</TableCell>
      <TableCell className={cn(cell, num, "font-display text-[13px] font-bold")}>
        {inr(b.totalBill)}
      </TableCell>
      <TableCell className={cn(cell, num, "font-semibold text-[#5a8a5a]")}>
        {inr(b.collection.paidToHotel)}
      </TableCell>
      <TableCell className={cn(cell, num, "font-semibold text-[#3a6ea5]")}>
        {inr(b.collection.otaCollection)}
      </TableCell>
      <TableCell
        className={cn(cell, num, "font-bold")}
        style={{ color: b.collection.pending > 0 ? "#b4553f" : "#c3bcae" }}
      >
        {inr(b.collection.pending)}
      </TableCell>
      <TableCell className={cell}>
        <StatusSelect status={b.status} disabled={changingStatus} onChange={setStatus} />
      </TableCell>
      <TableCell className={cell}>
        <button
          type="button"
          disabled={issuing}
          onClick={openInvoice}
          className="flex items-center gap-1.25 text-[11px] font-bold uppercase tracking-[0.06em] text-[#3a6ea5] hover:opacity-75 disabled:opacity-50"
        >
          {issuing ? <Loader2 className="size-3 animate-spin" /> : <FileText className="size-3" />}
          Invoice
        </button>
      </TableCell>
      <TableCell className={cell}>
        <div className="flex items-center gap-2.5">
          {canCheckIn &&
            (checkInBlockedByRoom ? (
              <span
                className="flex items-center gap-1.25 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#a49d8d]"
                title="Assign a room before checking in."
              >
                <LogIn className="size-3" />
                Assign room first
              </span>
            ) : (
              <button
                type="button"
                disabled={changingStatus}
                onClick={() => setStatus("checked_in")}
                className="flex items-center gap-1.25 text-[11px] font-bold uppercase tracking-[0.06em] text-[#3a6ea5] hover:opacity-75 disabled:opacity-50"
              >
                <LogIn className="size-3" />
                Check in
              </button>
            ))}
          {b.status === "checked_in" && (
            <button
              type="button"
              disabled={changingStatus}
              onClick={() => setStatus("checked_out")}
              className="flex items-center gap-1.25 text-[11px] font-bold uppercase tracking-[0.06em] text-[#7c5cbf] hover:opacity-75 disabled:opacity-50"
            >
              <LogOut className="size-3" />
              Check out
            </button>
          )}
          {canManagePayment && b.collection.pending > 0 && (
            <button
              type="button"
              disabled={changingStatus}
              onClick={() => (isDirectRow ? onMarkPaidCash(b.id) : markSettled())}
              className="flex items-center gap-1.25 text-[11px] font-bold uppercase tracking-[0.06em] text-[#5a8a5a] hover:opacity-75 disabled:opacity-50"
            >
              <Wallet className="size-3" />
              {isDirectRow ? "Mark paid" : "Mark settled"}
            </button>
          )}
          {canManagePayment &&
            b.collection.pending === 0 &&
            (pendingInputOpen ? (
              <form
                className="flex items-center gap-1.25"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitPending();
                }}
              >
                <input
                  type="number"
                  min="1"
                  step="1"
                  autoFocus
                  disabled={changingStatus}
                  value={pendingAmount}
                  onChange={(e) => setPendingAmount(e.target.value)}
                  placeholder="Balance ₹"
                  className="w-20 rounded border border-[#eae4d6] px-1.5 py-0.5 text-[11px] outline-none focus:border-gold"
                />
                <button
                  type="submit"
                  disabled={changingStatus}
                  className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#a8863f] hover:opacity-75 disabled:opacity-50"
                >
                  Save
                </button>
                <button
                  type="button"
                  disabled={changingStatus}
                  onClick={() => {
                    setPendingInputOpen(false);
                    setPendingAmount("");
                  }}
                  className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#a49d8d] hover:opacity-75"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                disabled={changingStatus}
                onClick={() => setPendingInputOpen(true)}
                className="flex items-center gap-1.25 text-[11px] font-bold uppercase tracking-[0.06em] text-[#a8863f] hover:opacity-75 disabled:opacity-50"
              >
                <Wallet className="size-3" />
                Mark pending
              </button>
            ))}
        </div>
      </TableCell>
    </TableRow>
  );
}

function TotalsRow({ totals }: { totals: BookingsTotals }) {
  return (
    <TableRow className="border-t-2 border-[#eae4d6] bg-[#faf7ef] hover:bg-[#faf7ef]">
      <TableCell
        colSpan={10}
        className="whitespace-nowrap px-2 py-3.25 text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#7a746a]"
      >
        Period totals
      </TableCell>
      <TableCell className={cn(cell, num, "font-display text-[13px] font-bold")}>
        {inr(totals.roomRev)}
      </TableCell>
      <TableCell className={cn(cell, num, "font-bold text-[#7a746a]")}>
        {inr(totals.earlyCheckIn)}
      </TableCell>
      <TableCell className={cn(cell, num, "font-bold text-[#7a746a]")}>
        {inr(totals.lateCheckOut)}
      </TableCell>
      <TableCell className={cn(cell, num, "font-bold text-[#7a746a]")}>
        {inr(totals.other)}
      </TableCell>
      <TableCell className={cn(cell, num, "font-display text-[14px] font-bold text-[#a8863f]")}>
        {inr(totals.totalBill)}
      </TableCell>
      <TableCell className={cn(cell, num, "font-bold text-[#5a8a5a]")}>
        {inr(totals.paidToHotel)}
      </TableCell>
      <TableCell className={cn(cell, num, "font-bold text-[#3a6ea5]")}>
        {inr(totals.otaCollection)}
      </TableCell>
      <TableCell className={cn(cell, num, "font-bold text-[#b4553f]")}>
        {inr(totals.pending)}
      </TableCell>
      <TableCell className={cell} />
      <TableCell className={cell} />
      <TableCell className={cell} />
    </TableRow>
  );
}

function BookingsTable({
  rows,
  totals,
  rooms,
  onMarkPaidCash,
  sort,
  onSort,
}: {
  rows: BookingListItem[];
  totals: BookingsTotals;
  rooms: RoomTile[];
  onMarkPaidCash: (bookingId: string) => void;
  sort: SortState;
  onSort: (key: SortableColumnKey) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-[#eae4d6] bg-white">
      <Table className="min-w-430 border-separate border-spacing-0">
        <TableHeader>
          {/* group band */}
          <TableRow className="border-0 bg-obsidian hover:bg-obsidian">
            <TableHead colSpan={10} className={bandHead}>
              Booking details
            </TableHead>
            <TableHead colSpan={5} className={cn(bandHead, "border-l border-[#c5a05940]")}>
              Revenue (₹)
            </TableHead>
            <TableHead colSpan={3} className={cn(bandHead, "border-l border-[#c5a05940]")}>
              Collection (₹)
            </TableHead>
            <TableHead colSpan={3} className={cn(bandHead, "border-l border-[#c5a05940]")} />
          </TableRow>
          {/* column heads */}
          <TableRow className="border-b border-[#eae4d6] bg-[#faf7ef] hover:bg-[#faf7ef]">
            <TableHead className={cn(colHead, STICKY_HEAD.sr)}>Sr</TableHead>
            <SortHead
              label="Booking ID"
              columnKey="id"
              sort={sort}
              onSort={onSort}
              className={STICKY_HEAD.id}
            />
            <SortHead
              label="Guest"
              columnKey="guestName"
              sort={sort}
              onSort={onSort}
              className={STICKY_HEAD.guest}
            />
            <SortHead label="Room" columnKey="roomNo" sort={sort} onSort={onSort} />
            <SortHead label="Type" columnKey="roomType" sort={sort} onSort={onSort} />
            <SortHead label="Check-in" columnKey="checkIn" sort={sort} onSort={onSort} />
            <SortHead label="Check-out" columnKey="checkOut" sort={sort} onSort={onSort} />
            <SortHead label="URN" columnKey="urn" sort={sort} onSort={onSort} />
            <SortHead label="Source" columnKey="source" sort={sort} onSort={onSort} />
            <SortHead label="Meal" columnKey="mealPlan" sort={sort} onSort={onSort} />
            <SortHead
              label="Room Rev"
              columnKey="roomRev"
              sort={sort}
              onSort={onSort}
              align="right"
            />
            <SortHead
              label="Early CI"
              columnKey="earlyCheckIn"
              sort={sort}
              onSort={onSort}
              align="right"
            />
            <SortHead
              label="Late CO"
              columnKey="lateCheckOut"
              sort={sort}
              onSort={onSort}
              align="right"
            />
            <SortHead label="Other" columnKey="other" sort={sort} onSort={onSort} align="right" />
            <SortHead
              label="Total Bill"
              columnKey="totalBill"
              sort={sort}
              onSort={onSort}
              align="right"
            />
            <SortHead
              label="Paid Hotel"
              columnKey="paidToHotel"
              sort={sort}
              onSort={onSort}
              align="right"
            />
            <SortHead
              label="OTA Coll"
              columnKey="otaCollection"
              sort={sort}
              onSort={onSort}
              align="right"
            />
            <SortHead
              label="Pending"
              columnKey="pending"
              sort={sort}
              onSort={onSort}
              align="right"
            />
            <SortHead label="Status" columnKey="status" sort={sort} onSort={onSort} />
            <TableHead className={colHead}>Invoice</TableHead>
            <TableHead className={colHead}>Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={20} className="px-4 py-10 text-center text-[13px] text-[#a49d8d]">
                No bookings match this filter.
              </TableCell>
            </TableRow>
          ) : (
            rows.map((item, i) => (
              <BookingRow
                key={item.booking.id}
                item={item}
                sr={i + 1}
                rooms={rooms}
                onMarkPaidCash={onMarkPaidCash}
              />
            ))
          )}
        </TableBody>
        {rows.length > 0 && (
          <TableFooter className="bg-transparent">
            <TotalsRow totals={totals} />
          </TableFooter>
        )}
      </Table>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────

export function Bookings({
  data,
  guestFilter,
  unassignedOnly = false,
}: {
  data: BookingsPageData;
  guestFilter?: string;
  /** Route-level scoped view (e.g. the dashboard's "Unassigned rooms" link)
   *  — seeds the pill's initial state; from then on the pill is a normal
   *  toggle the admin can turn back off. */
  unassignedOnly?: boolean;
}) {
  const [active, setActive] = useState<TabKey>("all");
  const { openBooking } = useEntryForms();
  const [cashDrawerBookingId, setCashDrawerBookingId] = useState<string | null>(null);
  const [sort, setSort] = useState<SortState>({ key: null, dir: "asc" });
  const [unassignedFilter, setUnassignedFilter] = useState(unassignedOnly);
  const [checkInsTodayFilter, setCheckInsTodayFilter] = useState(false);
  const [checkOutsTodayFilter, setCheckOutsTodayFilter] = useState(false);
  const [cancellationsFilter, setCancellationsFilter] = useState(false);
  const [pendingOnlyFilter, setPendingOnlyFilter] = useState(false);
  const [otaReceivablesFilter, setOtaReceivablesFilter] = useState(false);

  function handleSort(key: SortableColumnKey) {
    setSort((prev) => {
      if (prev.key !== key) return { key, dir: "asc" };
      if (prev.dir === "asc") return { key, dir: "desc" };
      return { key: null, dir: "asc" };
    });
  }

  // Toggles the boolean stat-card filter behind a given summary card. The
  // unassigned card shares the pill's own state (one filter, two triggers);
  // cards with no row-subset meaning (occupied/available/URN/revenue/
  // total-collected) aren't wired to a summary key here, so they no-op.
  function toggleCardFilter(key: BookingsSummaryKey) {
    switch (key) {
      case "unassignedRooms":
        setUnassignedFilter((v) => !v);
        return;
      case "checkInsToday":
        setCheckInsTodayFilter((v) => !v);
        return;
      case "checkOutsToday":
        setCheckOutsTodayFilter((v) => !v);
        return;
      case "cancellations":
        setCancellationsFilter((v) => !v);
        return;
      case "pendingCollection":
        setPendingOnlyFilter((v) => !v);
        return;
      case "otaReceivables":
        setOtaReceivablesFilter((v) => !v);
        return;
      default:
        return;
    }
  }

  const cardFiltersActive: Partial<Record<BookingsSummaryKey, boolean>> = {
    unassignedRooms: unassignedFilter,
    checkInsToday: checkInsTodayFilter,
    checkOutsToday: checkOutsTodayFilter,
    cancellations: cancellationsFilter,
    pendingCollection: pendingOnlyFilter,
    otaReceivables: otaReceivablesFilter,
  };

  // Status tab → unassigned pill → check-ins/check-outs today → cancellations
  // → pending → OTA receivables (each only if on) → guest search. Each stage
  // narrows the previous one, so any combination composes as AND, not OR.
  const visible = useMemo(
    () =>
      filterBookingRows(data.rows, {
        status: active,
        unassignedOnly: unassignedFilter,
        checkInsToday: checkInsTodayFilter,
        checkOutsToday: checkOutsTodayFilter,
        cancellations: cancellationsFilter,
        pendingOnly: pendingOnlyFilter,
        otaReceivables: otaReceivablesFilter,
        guestFilter,
        today: data.today,
      }),
    [
      data.rows,
      data.today,
      active,
      unassignedFilter,
      checkInsTodayFilter,
      checkOutsTodayFilter,
      cancellationsFilter,
      pendingOnlyFilter,
      otaReceivablesFilter,
      guestFilter,
    ],
  );

  const anyCardOrStatusFilterActive =
    active !== "all" ||
    unassignedFilter ||
    checkInsTodayFilter ||
    checkOutsTodayFilter ||
    cancellationsFilter ||
    pendingOnlyFilter ||
    otaReceivablesFilter;

  // Footer totals track the visible rows so they stay honest as tabs filter.
  const totals = useMemo<BookingsTotals>(() => {
    if (!anyCardOrStatusFilterActive) return data.totals;
    return visible.reduce<BookingsTotals>(
      (acc, { booking: b }) => {
        acc.roomRev += b.revenue.room;
        acc.earlyCheckIn += b.revenue.earlyCheckIn;
        acc.lateCheckOut += b.revenue.lateCheckOut;
        acc.other += b.revenue.other;
        acc.totalBill += b.totalBill;
        acc.paidToHotel += b.collection.paidToHotel;
        acc.otaCollection += b.collection.otaCollection;
        acc.pending += b.collection.pending;
        return acc;
      },
      {
        roomRev: 0,
        earlyCheckIn: 0,
        lateCheckOut: 0,
        other: 0,
        totalBill: 0,
        paidToHotel: 0,
        otaCollection: 0,
        pending: 0,
      },
    );
  }, [anyCardOrStatusFilterActive, visible, data.totals]);

  const sorted = useMemo(
    () => sortBookingRows(visible, sort.key, sort.dir),
    [visible, sort.key, sort.dir],
  );

  function exportCsv() {
    const csv = toCsv(
      sorted.map(({ booking: b, guestName: g }) => ({
        bookingId: b.id,
        guest: g,
        room: b.roomNo ?? "Unassigned",
        type: ROOM_TYPE_LABEL[b.roomType],
        checkIn: b.checkIn,
        checkOut: b.checkOut,
        urn: b.urn,
        source: SOURCE_LABEL[b.source],
        mealPlan: b.mealPlan,
        status: STATUS_META[b.status].label,
        totalBill: b.totalBill,
        paid: b.collection.paidToHotel,
        pending: b.collection.pending,
        paymentMethod: b.paymentMethod ?? "",
        razorpayOrderId: b.razorpayOrderId ?? "",
        razorpayPaymentId: b.razorpayPaymentId ?? "",
        recordedBy: b.recordedBy ?? "",
      })),
      [
        { key: "bookingId", header: "Booking ID" },
        { key: "guest", header: "Guest" },
        { key: "room", header: "Room" },
        { key: "type", header: "Type" },
        { key: "checkIn", header: "Check-in" },
        { key: "checkOut", header: "Check-out" },
        { key: "urn", header: "Nights (URN)" },
        { key: "source", header: "Source" },
        { key: "mealPlan", header: "Meal Plan" },
        { key: "status", header: "Status" },
        { key: "totalBill", header: "Total Bill" },
        { key: "paid", header: "Paid" },
        { key: "pending", header: "Pending" },
        { key: "paymentMethod", header: "Payment Method" },
        { key: "razorpayOrderId", header: "Razorpay Order ID" },
        { key: "razorpayPaymentId", header: "Razorpay Payment ID" },
        { key: "recordedBy", header: "Recorded By" },
      ],
    );
    downloadCsv(`bookings-${data.today}.csv`, csv);
  }

  const dateLine = new Date(data.today).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

  return (
    <div className="flex flex-col gap-4.5 p-4 sm:p-6.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12px] tracking-[0.01em] text-[#7a746a]">
          {dateLine} · {data.total} reservations this period
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-2 rounded-md border border-[#eae4d6] bg-white px-3 py-2 text-[12px] font-semibold text-warm-gray transition-colors hover:border-[#d8d0bf]"
          >
            <Download className="size-4" />
            Export
          </button>
          <button
            type="button"
            onClick={openBooking}
            className="inline-flex items-center gap-2 rounded-md bg-gold px-3 py-2 text-[12px] font-semibold text-obsidian transition-colors hover:bg-[#b8933f]"
          >
            <Plus className="size-4" />
            New booking
          </button>
        </div>
      </div>

      {unassignedFilter && (
        <p className="rounded-md border border-[#eae4d6] bg-[#faf7ef] px-3.5 py-2.5 text-[12px] font-semibold text-warm-gray">
          Showing only bookings without a room assigned.
        </p>
      )}

      <SummaryCards
        summary={data.summary}
        activeFilters={cardFiltersActive}
        onToggle={toggleCardFilter}
      />

      <div className="flex flex-wrap items-center gap-2.5">
        <StatusTabs
          counts={data.countsByStatus}
          total={data.total}
          active={active}
          onSelect={setActive}
        />
        <span className="hidden h-5 w-px bg-[#eae4d6] sm:block" />
        <UnassignedPill
          on={unassignedFilter}
          count={data.summary.find((s) => s.key === "unassignedRooms")?.value ?? "0"}
          onToggle={() => setUnassignedFilter((v) => !v)}
        />
      </div>

      <BookingsTable
        rows={sorted}
        totals={totals}
        rooms={data.rooms}
        onMarkPaidCash={setCashDrawerBookingId}
        sort={sort}
        onSort={handleSort}
      />

      <p className="text-[12px] text-[#7a746a]">
        Showing {visible.length} of {data.total} · scroll the table sideways for revenue &amp;
        collection →
      </p>

      <CashPaymentForm
        open={cashDrawerBookingId !== null}
        onOpenChange={(open) => {
          if (!open) setCashDrawerBookingId(null);
        }}
        preselectBookingId={cashDrawerBookingId ?? undefined}
      />
    </div>
  );
}
