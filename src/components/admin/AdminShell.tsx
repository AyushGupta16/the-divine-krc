import { useEffect, useMemo, useState } from "react";
import { Link, Outlet, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { Menu, LogOut, ChevronDown, ChevronsLeft, UserPlus, Check, X, Search } from "lucide-react";

import krcLogo from "@/assets/krc-logo.jpg";
import { can, type TeamAccount } from "@/lib/team";
import {
  ADMIN_NAV,
  BOTTOM_NAV,
  SETTINGS_ITEM,
  titleForPath,
  type CountKey,
  type NavItem,
} from "@/components/admin/admin-nav";
import {
  logoutAccountFn,
  logoutAllFn,
  logoutFn,
  switchAccountFn,
  type SessionUser,
} from "@/lib/auth";
import type { NotificationsData } from "@/lib/notifications-data";
import { NotificationsBell } from "@/components/admin/NotificationsBell";
import { BookingEntryForm } from "@/components/admin/BookingEntryForm";
import { PartyHallEntryForm } from "@/components/admin/PartyHallEntryForm";
import { GuestEntryForm } from "@/components/admin/GuestEntryForm";
import { CashPaymentForm } from "@/components/admin/CashPaymentForm";
import { EntryFormsProvider } from "@/components/admin/entry-forms-context";
import { QuickCreatePopover } from "@/components/admin/QuickCreatePopover";
import type { QuickCreateKey } from "@/components/admin/quick-create-items";
import { useQuickCreateShortcuts } from "@/hooks/use-quick-create-shortcuts";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const COLLAPSE_KEY = "krc-admin-sidebar-collapsed";
type Counts = Partial<Record<CountKey, number>>;

function isActive(pathname: string, item: NavItem): boolean {
  const path = pathname.replace(/\/$/, "") || "/admin";
  return item.exact ? path === item.to : path === item.to || path.startsWith(item.to + "/");
}

/** The brand crest + wordmark shown at the top of the sidebar. */
function SidebarBrand({ collapsed }: { collapsed: boolean }) {
  return (
    <div className="mb-4 flex items-center gap-3 border-b border-gold/15 px-2 pb-5">
      <img
        src={krcLogo}
        alt="The Divine KRC crest"
        className="size-9 shrink-0 rounded-sm object-contain"
      />
      {!collapsed && (
        <div className="min-w-0 leading-tight">
          <div className="truncate font-display text-[12px] italic uppercase tracking-[0.22em] text-gold-soft">
            The Divine KRC
          </div>
          <div className="truncate text-[10px] uppercase tracking-[0.14em] text-[#6d675c]">
            Admin console
          </div>
        </div>
      )}
    </div>
  );
}

function NavRow({
  item,
  active,
  collapsed,
  count,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  count?: number;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      className={cn(
        "flex items-center gap-3 rounded-[5px] px-2.75 py-2.25 text-[13px] transition-colors",
        collapsed && "justify-center px-0",
        active
          ? "bg-gold/15 font-semibold text-gold"
          : "font-normal text-ivory/60 hover:bg-white/5 hover:text-ivory",
      )}
    >
      <Icon className="size-4.25 shrink-0" />
      {!collapsed && <span className="truncate">{item.label}</span>}
      {!collapsed && typeof count === "number" && count > 0 && (
        <span
          className={cn(
            "ml-auto rounded-full px-1.75 py-px text-[10.5px] font-bold",
            item.badgeTone === "muted"
              ? "border border-ivory/25 text-ivory/70"
              : "bg-gold text-obsidian",
          )}
        >
          {count}
        </span>
      )}
    </Link>
  );
}

/** Full sidebar body — brand + nav + settings + account — for rail and drawer. */
function SidebarBody({
  user,
  member,
  allAccounts = [],
  collapsed,
  counts,
  onNavigate,
}: {
  user: SessionUser | null;
  member?: TeamAccount | null;
  allAccounts?: SessionUser[];
  collapsed: boolean;
  counts: Counts;
  onNavigate?: () => void;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const filteredNav = ADMIN_NAV.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (!item.permission) return true;
      if (!member) return false;
      return can(member.role, item.permission);
    }),
  })).filter((group) => group.items.length > 0);

  const canViewSettings =
    member && (can(member.role, "settings:write") || can(member.role, "team:manage"));

  return (
    <div className="flex h-full flex-col overflow-hidden bg-obsidian px-4 py-5.5 text-ivory">
      <SidebarBrand collapsed={collapsed} />

      <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
        {filteredNav.map((group) => (
          <div key={group.label} className="flex flex-col gap-0.5">
            {!collapsed && (
              <p className="px-2.5 pb-2 pt-3 text-[10px] uppercase tracking-[0.22em] text-[#6d675c] first:pt-1">
                {group.label}
              </p>
            )}
            {group.items.map((item) => (
              <NavRow
                key={item.to}
                item={item}
                active={isActive(pathname, item)}
                collapsed={collapsed}
                count={item.countKey ? counts[item.countKey] : undefined}
                onNavigate={onNavigate}
              />
            ))}
          </div>
        ))}
      </nav>

      <div className="mt-2 flex flex-col gap-0.5">
        {canViewSettings && (
          <NavRow
            item={SETTINGS_ITEM}
            active={isActive(pathname, SETTINGS_ITEM)}
            collapsed={collapsed}
            onNavigate={onNavigate}
          />
        )}
        <SidebarAccount
          user={user}
          allAccounts={allAccounts}
          collapsed={collapsed}
          onNavigate={onNavigate}
        />
      </div>
    </div>
  );
}

function initialsOf(user: SessionUser | null): string {
  if (!user) return "?";
  const source = user.name?.trim() || user.email;
  const parts = source.split(/\s+/).filter(Boolean);
  const letters = parts.length >= 2 ? parts[0][0] + parts[1][0] : source.slice(0, 2);
  return letters.toUpperCase();
}

/**
 * Account chip pinned to the sidebar footer. Opens an upward menu listing the
 * signed-in account, plus "Add account" (sign in as someone else) and
 * "Sign out". Collapses to just the avatar when the rail is collapsed.
 */
function SidebarAccount({
  user,
  allAccounts = [],
  collapsed,
  onNavigate,
}: {
  user: SessionUser | null;
  allAccounts?: SessionUser[];
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function handleSwitch(email: string) {
    setBusy(true);
    const res = await switchAccountFn({ data: { email } });
    if (res.ok) {
      await router.invalidate();
      onNavigate?.();
    }
    setBusy(false);
  }

  async function handleSignOutCurrent() {
    setBusy(true);
    await logoutAccountFn({ data: { email: user?.email } });
    await router.invalidate();
    onNavigate?.();
  }

  async function handleSignOutAll() {
    setBusy(true);
    await logoutAllFn();
    await router.invalidate();
    onNavigate?.();
    navigate({ to: "/admin/login" });
  }

  function addAccount() {
    onNavigate?.();
    navigate({ to: "/admin/login" });
  }

  const accountList = allAccounts.length > 0 ? allAccounts : user ? [user] : [];

  return (
    <div className="mt-1">
      <DropdownMenu>
        <DropdownMenuTrigger
          title={collapsed ? (user?.name ?? "Account") : undefined}
          className={cn(
            "flex w-full items-center gap-2.5 rounded-md bg-white/5 py-2.5 text-left outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-gold",
            collapsed ? "justify-center px-0" : "px-2.5",
          )}
          aria-label="Account menu"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-gold text-[12px] font-bold text-obsidian">
            {initialsOf(user)}
          </span>
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-[12.5px] font-semibold text-ivory">
                  {user?.name ?? "Admin"}
                </span>
                <span className="block truncate text-[10.5px] text-[#8a8479]">
                  {user?.email ?? ""}
                </span>
              </span>
              <ChevronDown className="size-4 shrink-0 text-[#8a8479]" />
            </>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={8} className="min-w-56">
          <DropdownMenuLabel className="text-[10px] uppercase tracking-[0.16em] text-warm-gray">
            Accounts
          </DropdownMenuLabel>

          {accountList.map((acc) => {
            const isActiveAccount = acc.email === user?.email;
            return (
              <DropdownMenuItem
                key={acc.email}
                className="cursor-pointer gap-2.5"
                disabled={busy}
                onSelect={(e) => {
                  e.preventDefault();
                  if (!isActiveAccount) {
                    void handleSwitch(acc.email);
                  }
                }}
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-gold text-[11px] font-bold text-obsidian">
                  {initialsOf(acc)}
                </span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[12px] font-semibold text-obsidian">
                    {acc.name}
                  </span>
                  <span className="block truncate text-[10px] text-warm-gray">{acc.email}</span>
                </span>
                {isActiveAccount && <Check className="size-4 shrink-0 text-gold" />}
              </DropdownMenuItem>
            );
          })}

          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="cursor-pointer"
            onSelect={(e) => {
              e.preventDefault();
              addAccount();
            }}
          >
            <UserPlus className="size-4" />
            Add account
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={busy}
            onSelect={(e) => {
              e.preventDefault();
              void handleSignOutCurrent();
            }}
            className="cursor-pointer text-destructive focus:text-destructive"
          >
            <LogOut className="size-4" />
            {busy ? "Signing out…" : "Sign out current account"}
          </DropdownMenuItem>
          {accountList.length > 1 && (
            <DropdownMenuItem
              disabled={busy}
              onSelect={(e) => {
                e.preventDefault();
                void handleSignOutAll();
              }}
              className="cursor-pointer text-destructive focus:text-destructive"
            >
              <LogOut className="size-4" />
              {busy ? "Signing out…" : "Sign out of all accounts"}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

const IST_HOUR_FORMAT = new Intl.DateTimeFormat("en-IN", {
  hour: "numeric",
  hour12: false,
  timeZone: "Asia/Kolkata",
});

export function greetingFor(date: Date): string {
  const h = Number(IST_HOUR_FORMAT.format(date)) % 24;
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

/** Header title block — a personalised greeting on the dashboard, else the page title. */
function HeaderTitle({ isDashboard, user }: { isDashboard: boolean; user: SessionUser | null }) {
  const pageTitle = useRouterState({
    select: (s) => titleForPath(s.location.pathname),
  });

  if (!isDashboard) {
    return (
      <h1 className="truncate font-display text-lg font-semibold text-obsidian sm:text-xl">
        {pageTitle}
      </h1>
    );
  }

  const now = new Date();
  const firstName = user?.name?.trim().split(/\s+/)[0] ?? "there";
  const dateLine = now.toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
  return (
    <div className="min-w-0">
      <div className="truncate font-display text-lg font-semibold leading-tight text-obsidian sm:text-xl">
        {greetingFor(now)}, {firstName}
      </div>
      <div className="hidden truncate text-[11px] tracking-[0.01em] text-[#7a746a] sm:block">
        {dateLine} · 14 rooms · 1 party hall
      </div>
    </div>
  );
}

/**
 * Global header actions — notifications, search, and the "+" chooser
 * (`QuickCreatePopover`, spec #19). A menu rather than a single button that
 * goes straight to one form: the header is mounted above every admin route,
 * so "+" means "choose what to create" regardless of which page you're on —
 * a button whose destination depended on the current route would behave
 * differently depending on where you happened to be, which is worse than
 * one extra click.
 */
function HeaderActions({
  notifications,
  onSearch,
  popoverOpen,
  onPopoverOpenChange,
  onActivate,
}: {
  notifications: NotificationsData;
  onSearch: () => void;
  popoverOpen: boolean;
  onPopoverOpenChange: (open: boolean) => void;
  onActivate: (key: QuickCreateKey) => void;
}) {
  return (
    <div className="ml-auto flex items-center gap-2">
      <NotificationsBell notifications={notifications} />
      <button
        type="button"
        onClick={onSearch}
        aria-label="Search bookings, guests"
        title="Search bookings, guests"
        className="flex size-10 items-center justify-center rounded-[5px] border border-[#eae4d6] bg-white text-warm-gray transition-colors hover:bg-black/[0.03]"
      >
        <Search className="size-4.25" />
      </button>
      <QuickCreatePopover
        open={popoverOpen}
        onOpenChange={onPopoverOpenChange}
        onActivate={onActivate}
      />
    </div>
  );
}

/** Keyword shortcuts, not raw nav labels — what a front-desk staffer would actually type. */
const SEARCH_SHORTCUTS: { label: string; to: string }[] = [
  { label: "Today's check-ins", to: "/admin/bookings" },
  { label: "Today's check-outs", to: "/admin/bookings" },
  { label: "Pending payments", to: "/admin/payments" },
  { label: "Guest directory", to: "/admin/guests" },
  { label: "Vacant rooms", to: "/admin/rooms" },
  { label: "Occupied rooms", to: "/admin/rooms" },
  { label: "Party hall", to: "/admin/party-hall" },
  { label: "This month's revenue", to: "/admin/reports" },
  { label: "New booking", to: "/admin/bookings" },
  { label: "Upcoming reservations", to: "/admin/calendar" },
  { label: "Team & access", to: "/admin/settings/invite" },
];

/** Search popover opened from the header's search icon — covers the content area only, not the sidebar. */
function SearchOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-y-0 right-0 left-0 z-60 md:left-(--rail-w)">
      <div
        className="absolute inset-0 bg-obsidian/40 backdrop-blur-md"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative flex h-16 items-center gap-3 border-b border-[#eae4d6] bg-white px-4 sm:px-6">
        <Search className="size-4.5 shrink-0 text-warm-gray" />
        <input
          autoFocus
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search bookings, guests, rooms…"
          className="min-w-0 flex-1 bg-transparent text-[15px] text-obsidian outline-none placeholder:text-warm-gray/60"
        />
        <button
          type="button"
          onClick={onClose}
          aria-label="Close search"
          className="flex size-9 shrink-0 items-center justify-center rounded-md text-obsidian hover:bg-black/5"
        >
          <X className="size-5" />
        </button>
      </div>
      <div className="relative mx-4 mt-4 rounded-lg border border-[#eae4d6] bg-white p-5 shadow-2xl sm:mx-6">
        <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.2em] text-[#a49d8d]">
          Quick access
        </p>
        <div className="flex flex-wrap gap-2">
          {SEARCH_SHORTCUTS.map((item) => (
            <Link
              key={item.label}
              to={item.to}
              onClick={onClose}
              className="inline-flex items-center rounded-full border border-[#eae4d6] bg-white px-3.5 py-2 text-[12px] font-semibold text-warm-gray transition-colors hover:border-gold/50 hover:text-obsidian"
            >
              {item.label}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Fixed bottom navigation for mobile — primary destinations + a "More" FAB. */
function BottomNav({ onMore }: { onMore: () => void }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 flex h-15.5 items-stretch border-t border-gold/20 bg-obsidian px-0.5 md:hidden">
      {BOTTOM_NAV.map((item) => {
        const active = isActive(pathname, item);
        const Icon = item.icon;
        return (
          <Link
            key={item.to}
            to={item.to}
            className={cn(
              "relative flex flex-1 flex-col items-center justify-center gap-0.75 transition-colors",
              active ? "text-gold" : "text-ivory/60",
            )}
          >
            {active && (
              <span className="absolute top-0 left-1/2 h-0.75 w-7.5 -translate-x-1/2 rounded-b bg-gold" />
            )}
            <Icon className="size-5" />
            <span className="text-[9.5px]">{item.label}</span>
          </Link>
        );
      })}
      <button
        type="button"
        onClick={onMore}
        className="flex flex-1 flex-col items-center justify-center gap-0.75 text-ivory/60"
      >
        <Menu className="size-5" />
        <span className="text-[9.5px]">More</span>
      </button>
    </nav>
  );
}

/**
 * Admin console chrome: collapsible obsidian sidebar (rail on desktop, off-canvas
 * drawer + bottom-nav/FAB on mobile) and a sticky header carrying the collapse
 * toggle and page title. Renders the active route through `<Outlet />`.
 */
export function AdminShell({
  user,
  member,
  allAccounts = [],
  counts = {},
  notifications = { groups: [], unread: 0 },
}: {
  user: SessionUser | null;
  member?: TeamAccount | null;
  allAccounts?: SessionUser[];
  counts?: Counts;
  notifications?: NotificationsData;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [newBookingOpen, setNewBookingOpen] = useState(false);
  const [newEventOpen, setNewEventOpen] = useState(false);
  const [newGuestOpen, setNewGuestOpen] = useState(false);
  const [newPaymentOpen, setNewPaymentOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const isDashboard = useRouterState({
    select: (s) => (s.location.pathname.replace(/\/$/, "") || "/admin") === "/admin",
  });

  function onQuickCreateActivate(key: QuickCreateKey) {
    if (key === "booking") setNewBookingOpen(true);
    else if (key === "event") setNewEventOpen(true);
    else if (key === "payment") setNewPaymentOpen(true);
    else setNewGuestOpen(true);
  }

  // Stable identity for `EntryFormsProvider` — pages read this via
  // `useEntryForms()` instead of mounting their own copy of these Sheets.
  const entryForms = useMemo(
    () => ({
      openBooking: () => setNewBookingOpen(true),
      openEvent: () => setNewEventOpen(true),
      openGuest: () => setNewGuestOpen(true),
    }),
    [],
  );

  // Global B/E/G/N shortcuts (spec #19 §4) — suppressed while a Sheet is
  // already open, but not by the popover itself: letter keys still act as
  // global shortcuts while the popover is open (§4's "do not consume").
  useQuickCreateShortcuts({
    suppressed: newBookingOpen || newEventOpen || newGuestOpen || newPaymentOpen,
    onBooking: () => setNewBookingOpen(true),
    onEvent: () => setNewEventOpen(true),
    onGuest: () => setNewGuestOpen(true),
    onPayment: () => setNewPaymentOpen(true),
    onOpenPopover: () => setQuickCreateOpen(true),
  });

  // Restore + persist the collapsed preference (client-only to avoid SSR flash).
  useEffect(() => {
    if (localStorage.getItem(COLLAPSE_KEY) === "1") setCollapsed(true);
  }, []);
  useEffect(() => {
    localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
  }, [collapsed]);

  const railWidth = collapsed ? "70px" : "236px";

  return (
    <div
      className="min-h-screen bg-ivory font-sans text-obsidian"
      style={{ ["--rail-w" as string]: railWidth }}
    >
      {/* Desktop rail */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[var(--rail-w)] transition-[width] duration-200 md:block">
        <SidebarBody
          user={user}
          member={member}
          allAccounts={allAccounts}
          collapsed={collapsed}
          counts={counts}
        />
      </aside>

      {/* Mobile off-canvas drawer */}
      <div
        className={cn(
          "fixed inset-0 z-50 bg-obsidian/50 transition-opacity md:hidden",
          drawerOpen ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={() => setDrawerOpen(false)}
        aria-hidden={!drawerOpen}
      />
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-66 shadow-2xl transition-transform duration-[260ms] md:hidden",
          drawerOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Close navigation"
          className="absolute right-3 top-4 z-10 flex size-8 items-center justify-center rounded-md text-ivory/70 hover:bg-white/10"
        >
          <X className="size-5" />
        </button>
        <SidebarBody
          user={user}
          member={member}
          allAccounts={allAccounts}
          collapsed={false}
          counts={counts}
          onNavigate={() => setDrawerOpen(false)}
        />
      </aside>

      <div className="flex min-h-screen flex-col pb-15.5 transition-[padding] duration-200 md:pb-0 md:pl-[var(--rail-w)]">
        {/* Header */}
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-[#eae4d6] bg-ivory/90 px-4 backdrop-blur sm:px-6">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden size-9 items-center justify-center rounded-md text-obsidian transition-colors hover:bg-black/5 md:flex"
          >
            <ChevronsLeft
              className={cn("size-5 transition-transform", collapsed && "rotate-180")}
            />
          </button>

          <HeaderTitle isDashboard={isDashboard} user={user} />
          <HeaderActions
            notifications={notifications}
            onSearch={() => setSearchOpen(true)}
            popoverOpen={quickCreateOpen}
            onPopoverOpenChange={setQuickCreateOpen}
            onActivate={onQuickCreateActivate}
          />
        </header>

        {/* Page content */}
        <main className="flex-1">
          <EntryFormsProvider value={entryForms}>
            <Outlet />
          </EntryFormsProvider>
        </main>
      </div>

      <SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} />

      {/*
       * The ONLY mount of each create-mode Sheet — not duplicated inside
       * Bookings/PartyHall/Guests. Those pages' own toolbar buttons reach
       * these same three via `useEntryForms()` (`EntryFormsProvider` above),
       * since a prop can't cross `<Outlet/>`. `GuestEntryForm`'s edit-mode
       * instance is a separate, legitimate mount — it's Guests.tsx's own
       * per-row concern, not this chooser's. Each form's own
       * `router.invalidate()` on success is unscoped, same convention every
       * other write in this codebase already follows, so it's safe to fire
       * from whichever route happens to be active.
       *
       * `CashPaymentForm` is the one exception: this mount backs only the
       * popover's "Record payment" entry. Bookings' row-scoped "Mark paid"
       * and Payments' toolbar button each still mount their own instance
       * (row-preselect and page-toolbar are each that page's own concern,
       * same reasoning as `GuestEntryForm`'s edit mount above) — safe to have
       * three independent instances since the form is self-loading with no
       * shared state to keep in sync between them.
       */}
      <BookingEntryForm open={newBookingOpen} onOpenChange={setNewBookingOpen} />
      <PartyHallEntryForm open={newEventOpen} onOpenChange={setNewEventOpen} />
      <GuestEntryForm mode="create" open={newGuestOpen} onOpenChange={setNewGuestOpen} />
      <CashPaymentForm open={newPaymentOpen} onOpenChange={setNewPaymentOpen} />

      <BottomNav onMore={() => setDrawerOpen(true)} />
    </div>
  );
}
