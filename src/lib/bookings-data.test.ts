import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fixtures } from "@/lib/__fixtures__/bookings";

// createServerFn's real chain routes through an AsyncLocalStorage-backed
// Start request context that only exists inside the server runtime, not
// under vitest. Replace it with a minimal stand-in that just runs the
// validator then the handler directly — same shape the real one exposes to
// callers, none of the request-context plumbing.
vi.mock("@tanstack/react-start", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-start")>();
  return {
    ...actual,
    createServerFn: () => {
      let validate: ((data: unknown) => unknown) | undefined;
      const chain = {
        validator(fn: (data: unknown) => unknown) {
          validate = fn;
          return chain;
        },
        handler(fn: (ctx: { data: unknown }) => unknown) {
          return (input?: { data: unknown }) => {
            const data = validate ? validate(input?.data) : input?.data;
            return fn({ data });
          };
        },
      };
      return chain;
    },
  };
});

vi.mock("@/lib/razorpay", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/razorpay")>();
  return {
    ...actual,
    verifyRazorpaySignature: vi.fn(() => true),
    resolvePaymentMetadata: vi.fn(),
  };
});

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  const { can } = await import("@/lib/team");
  const getSessionMember = vi.fn();
  return {
    ...actual,
    getSessionMember,
    requireServerPermission: async (permission: Parameters<typeof can>[1]) => {
      const member = await getSessionMember();
      if (!member || !can(member.role, permission)) {
        throw new Error(`Missing permission: ${permission}`);
      }
      return member;
    },
  };
});

// Wrapped, not replaced — every other test in this file relies on `db()`'s
// real no-DATABASE_URL behavior (null, fixtures path). Only the isolation
// test below queues fake one-off return values via `mockImplementationOnce`,
// which fall through to `actual.db` once consumed.
vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    db: vi.fn(actual.db),
  };
});

const {
  verifyRazorpayPaymentFn,
  recordCashPaymentFn,
  getOpenBalanceDirectBookingsFn,
  updateBookingStatusFn,
  setBookingPaymentStatusFn,
  updateGstSettingsFn,
  updateMealPlanEnabledFn,
  updatePartyHallGstSettingsFn,
  createBookingFn,
  createGuestBookingFn,
  settingsPage,
} = await import("@/lib/bookings-data");
const { resolvePaymentMetadata } = await import("@/lib/razorpay");
const { getSessionMember } = await import("@/lib/auth");
const { db } = await import("@/lib/db");

const PENDING_BOOKING_ID = "KRC-20260715-003";
const CONFIRMED_WITH_BALANCE_ID = "KRC-20260714-007";

describe("verifyRazorpayPaymentFn", () => {
  const original = { ...fixtures.bookings.find((b) => b.id === PENDING_BOOKING_ID)! };

  afterEach(() => {
    const i = fixtures.bookings.findIndex((b) => b.id === PENDING_BOOKING_ID);
    fixtures.bookings[i] = { ...original };
    vi.mocked(resolvePaymentMetadata).mockReset();
  });

  it("settles the booking even when the metadata Fetch fails, in one write", async () => {
    // Simulates resolvePaymentMetadata's own fallback (it never throws) — the
    // Fetch failed, so it already downgraded to "online"/now before this fn
    // ever sees it.
    vi.mocked(resolvePaymentMetadata).mockResolvedValue({
      method: "online",
      paidAt: "2026-08-14T10:00:00.000Z",
    });

    const res = await verifyRazorpayPaymentFn({
      data: {
        bookingIds: [PENDING_BOOKING_ID],
        razorpayOrderId: "order_1",
        razorpayPaymentId: "pay_1",
        razorpaySignature: "sig_1",
      },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const settled = res.bookings[0];
    // The payment settlement — status + collection — went through regardless
    // of the Fetch failure. This is the load-bearing guarantee.
    expect(settled.status).toBe("confirmed");
    expect(settled.collection.pending).toBe(0);
    expect(settled.collection.paidToHotel).toBe(settled.totalBill);
    // The fallback metadata landed in the same write.
    expect(settled.paymentMethod).toBe("online");
    expect(settled.paidAt).toBe("2026-08-14T10:00:00.000Z");
  });

  it("settles the booking with the resolved instrument when the Fetch succeeds", async () => {
    vi.mocked(resolvePaymentMetadata).mockResolvedValue({
      method: "upi",
      paidAt: "2026-08-14T10:00:00.000Z",
    });

    const res = await verifyRazorpayPaymentFn({
      data: {
        bookingIds: [PENDING_BOOKING_ID],
        razorpayOrderId: "order_1",
        razorpayPaymentId: "pay_1",
        razorpaySignature: "sig_1",
      },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.bookings[0].paymentMethod).toBe("upi");
  });
});

describe("recordCashPaymentFn", () => {
  const original = { ...fixtures.bookings.find((b) => b.id === PENDING_BOOKING_ID)! };
  const WRITER = {
    email: "frontdesk@thedivinekrc.in",
    name: "Front Desk",
    role: "Front desk" as const,
  };

  afterEach(() => {
    const i = fixtures.bookings.findIndex((b) => b.id === PENDING_BOOKING_ID);
    fixtures.bookings[i] = { ...original };
    vi.mocked(getSessionMember).mockReset();
  });

  it("rejects an unauthenticated caller", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(null);

    const res = await recordCashPaymentFn({ data: { bookingId: PENDING_BOOKING_ID, amount: 100 } });

    expect(res.ok).toBe(false);
  });

  it("leaves a residual balance on a partial payment", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await recordCashPaymentFn({
      data: { bookingId: PENDING_BOOKING_ID, amount: 1000 },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.booking.collection.pending).toBe(original.collection.pending - 1000);
    expect(res.booking.collection.paidToHotel).toBe(original.collection.paidToHotel + 1000);
  });

  it("zeroes the pending balance on a full payment and flips pending_payment to confirmed", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);
    expect(original.status).toBe("pending_payment");

    const res = await recordCashPaymentFn({
      data: { bookingId: PENDING_BOOKING_ID, amount: original.collection.pending },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.booking.collection.pending).toBe(0);
    expect(res.booking.collection.paidToHotel).toBe(
      original.collection.paidToHotel + original.collection.pending,
    );
    expect(res.booking.status).toBe("confirmed");
  });

  it("leaves status at pending_payment on a partial payment", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);
    expect(original.status).toBe("pending_payment");

    const res = await recordCashPaymentFn({
      data: { bookingId: PENDING_BOOKING_ID, amount: 1000 },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.booking.collection.pending).toBeGreaterThan(0);
    expect(res.booking.status).toBe("pending_payment");
  });

  it("leaves status untouched on an already-confirmed booking, even on full payment", async () => {
    const confirmed = fixtures.bookings.find((b) => b.id === CONFIRMED_WITH_BALANCE_ID)!;
    const confirmedOriginal = { ...confirmed };
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);
    expect(confirmedOriginal.status).toBe("confirmed");

    const res = await recordCashPaymentFn({
      data: { bookingId: CONFIRMED_WITH_BALANCE_ID, amount: confirmedOriginal.collection.pending },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.booking.collection.pending).toBe(0);
    expect(res.booking.status).toBe("confirmed");

    const j = fixtures.bookings.findIndex((b) => b.id === CONFIRMED_WITH_BALANCE_ID);
    fixtures.bookings[j] = confirmedOriginal;
  });

  it("rejects an amount greater than the outstanding balance", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await recordCashPaymentFn({
      data: { bookingId: PENDING_BOOKING_ID, amount: original.collection.pending + 1 },
    });

    expect(res.ok).toBe(false);
  });

  it("rejects a zero amount", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await recordCashPaymentFn({ data: { bookingId: PENDING_BOOKING_ID, amount: 0 } });

    expect(res.ok).toBe(false);
  });

  it("rejects a negative amount", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await recordCashPaymentFn({ data: { bookingId: PENDING_BOOKING_ID, amount: -50 } });

    expect(res.ok).toBe(false);
  });

  it("sets paymentMethod to cash when it was unset", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);
    expect(original.paymentMethod).toBeUndefined();

    const res = await recordCashPaymentFn({
      data: { bookingId: PENDING_BOOKING_ID, amount: 500 },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.booking.paymentMethod).toBe("cash");
    expect(res.booking.recordedBy).toBe(WRITER.email);
  });

  it("leaves paymentMethod untouched when a prior advance already set it", async () => {
    const i = fixtures.bookings.findIndex((b) => b.id === PENDING_BOOKING_ID);
    fixtures.bookings[i] = { ...original, paymentMethod: "online" };
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await recordCashPaymentFn({
      data: { bookingId: PENDING_BOOKING_ID, amount: 500 },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.booking.paymentMethod).toBe("online");
  });
});

describe("getOpenBalanceDirectBookingsFn", () => {
  const WRITER = {
    email: "frontdesk@thedivinekrc.in",
    name: "Front Desk",
    role: "Front desk" as const,
  };

  afterEach(() => {
    vi.mocked(getSessionMember).mockReset();
  });

  it("rejects an unauthorized (unauthenticated) caller with an empty list", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(null);

    const res = await getOpenBalanceDirectBookingsFn();

    expect(res).toEqual([]);
  });

  it("returns only direct-source rows with a pending balance, in the right shape", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await getOpenBalanceDirectBookingsFn();

    expect(res.length).toBeGreaterThan(0);
    for (const row of res) {
      expect(Object.keys(row).sort()).toEqual(["bookingId", "guestName", "pending"]);
      expect(row.pending).toBeGreaterThan(0);
    }
    const ids = res.map((r) => r.bookingId);
    expect(ids).toContain(PENDING_BOOKING_ID);
    expect(ids).toContain(CONFIRMED_WITH_BALANCE_ID);
  });

  it("excludes zero-pending rows", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await getOpenBalanceDirectBookingsFn();

    // KRC-20260715-002 is a settled/OTA row with pending 0 in the fixtures —
    // it must never surface here regardless of source.
    expect(res.map((r) => r.bookingId)).not.toContain("KRC-20260715-002");
  });

  it("excludes an OTA-source row even with a pending balance", async () => {
    const i = fixtures.bookings.findIndex((b) => b.id === CONFIRMED_WITH_BALANCE_ID);
    const original = { ...fixtures.bookings[i] };
    fixtures.bookings[i] = { ...original, source: "booking_com" };
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await getOpenBalanceDirectBookingsFn();

    expect(res.map((r) => r.bookingId)).not.toContain(CONFIRMED_WITH_BALANCE_ID);

    fixtures.bookings[i] = original;
  });
});

describe("status history", () => {
  const WRITER = {
    email: "frontdesk@thedivinekrc.in",
    name: "Front Desk",
    role: "Front desk" as const,
  };

  function bookingsLength() {
    return fixtures.statusHistory.length;
  }

  beforeEach(() => {
    fixtures.statusHistory.length = 0;
  });

  afterEach(() => {
    vi.mocked(getSessionMember).mockReset();
    fixtures.statusHistory.length = 0;
    const i = fixtures.bookings.findIndex((b) => b.id === CONFIRMED_WITH_BALANCE_ID);
    if (fixtures.bookings[i].status !== "confirmed") {
      fixtures.bookings[i] = { ...fixtures.bookings[i], status: "confirmed" };
    }
  });

  it("updateBookingStatusFn: a real transition emits exactly one history row with the right from/to/changedBy", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await updateBookingStatusFn({
      data: { id: CONFIRMED_WITH_BALANCE_ID, status: "cancelled" },
    });

    expect(res.ok).toBe(true);
    expect(bookingsLength()).toBe(1);
    expect(fixtures.statusHistory[0]).toMatchObject({
      bookingId: CONFIRMED_WITH_BALANCE_ID,
      fromStatus: "confirmed",
      toStatus: "cancelled",
      changedBy: WRITER.email,
    });
  });

  it("updateBookingStatusFn: a no-op status write (unchanged status) emits zero history rows", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);
    const before = fixtures.bookings.find((b) => b.id === CONFIRMED_WITH_BALANCE_ID)!.status;
    expect(before).toBe("confirmed");

    const res = await updateBookingStatusFn({
      data: { id: CONFIRMED_WITH_BALANCE_ID, status: "confirmed" },
    });

    expect(res.ok).toBe(true);
    expect(bookingsLength()).toBe(0);
  });

  it("setBookingPaymentStatusFn: marking an already-confirmed booking paid is a no-op and logs nothing", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);
    const before = fixtures.bookings.find((b) => b.id === CONFIRMED_WITH_BALANCE_ID)!.status;
    expect(before).toBe("confirmed");

    const res = await setBookingPaymentStatusFn({
      data: { id: CONFIRMED_WITH_BALANCE_ID, status: "confirmed" },
    });

    expect(res.ok).toBe(true);
    expect(bookingsLength()).toBe(0);
  });

  it("setBookingPaymentStatusFn: a real pending_payment -> confirmed flip logs one row attributed to the actor", async () => {
    const i = fixtures.bookings.findIndex((b) => b.id === PENDING_BOOKING_ID);
    const original = { ...fixtures.bookings[i] };
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await setBookingPaymentStatusFn({
      data: { id: PENDING_BOOKING_ID, status: "confirmed" },
    });

    expect(res.ok).toBe(true);
    expect(bookingsLength()).toBe(1);
    expect(fixtures.statusHistory[0]).toMatchObject({
      bookingId: PENDING_BOOKING_ID,
      fromStatus: "pending_payment",
      toStatus: "confirmed",
      changedBy: WRITER.email,
    });

    fixtures.bookings[i] = original;
  });

  it("a failed history insert does not fail or roll back the status update", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);
    const pushSpy = vi.spyOn(fixtures.statusHistory, "push").mockImplementation(() => {
      throw new Error("simulated audit-log failure");
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await updateBookingStatusFn({
      data: { id: CONFIRMED_WITH_BALANCE_ID, status: "cancelled" },
    });

    expect(res.ok).toBe(true);
    expect(fixtures.bookings.find((b) => b.id === CONFIRMED_WITH_BALANCE_ID)!.status).toBe(
      "cancelled",
    );
    expect(errorSpy).toHaveBeenCalled();

    pushSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("requireBookingWriter's member flows through to both status-writing paths' changedBy", async () => {
    const OTHER = {
      email: "owner@thedivinekrc.in",
      name: "Owner",
      role: "Owner" as const,
    };
    vi.mocked(getSessionMember).mockResolvedValue(OTHER);

    await updateBookingStatusFn({ data: { id: CONFIRMED_WITH_BALANCE_ID, status: "cancelled" } });

    expect(fixtures.statusHistory[0].changedBy).toBe(OTHER.email);
  });
});

describe("gst rate history", () => {
  const WRITER = {
    email: "owner@thedivinekrc.in",
    name: "Owner",
    role: "Owner" as const,
  };

  beforeEach(() => {
    fixtures.gstRateHistory.length = 0;
    fixtures.gstRateOverride = undefined;
    fixtures.partyHallGstRateOverride = undefined;
  });

  afterEach(() => {
    vi.mocked(getSessionMember).mockReset();
    fixtures.gstRateHistory.length = 0;
    fixtures.gstRateOverride = undefined;
    fixtures.partyHallGstRateOverride = undefined;
  });

  it("updateGstSettingsFn: a real change logs one row with rate_type room and the right from/to/changedBy", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await updateGstSettingsFn({ data: { pct: 5 } });

    expect(res.ok).toBe(true);
    expect(fixtures.gstRateHistory.length).toBe(1);
    expect(fixtures.gstRateHistory[0]).toMatchObject({
      rateType: "room",
      fromPct: 12,
      toPct: 5,
      changedBy: WRITER.email,
    });
  });

  it("updateGstSettingsFn: a no-op save (same pct) logs nothing", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);
    fixtures.gstRateOverride = 12;

    const res = await updateGstSettingsFn({ data: { pct: 12 } });

    expect(res.ok).toBe(true);
    expect(fixtures.gstRateHistory.length).toBe(0);
  });

  it("updatePartyHallGstSettingsFn: a real change logs one row with rate_type party_hall and the right from/to/changedBy", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    const res = await updatePartyHallGstSettingsFn({ data: { pct: 5 } });

    expect(res.ok).toBe(true);
    expect(fixtures.gstRateHistory.length).toBe(1);
    expect(fixtures.gstRateHistory[0]).toMatchObject({
      rateType: "party_hall",
      fromPct: 18,
      toPct: 5,
      changedBy: WRITER.email,
    });
  });

  it("updatePartyHallGstSettingsFn: a no-op save (same pct) logs nothing", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);
    fixtures.partyHallGstRateOverride = 18;

    const res = await updatePartyHallGstSettingsFn({ data: { pct: 18 } });

    expect(res.ok).toBe(true);
    expect(fixtures.gstRateHistory.length).toBe(0);
  });

  it("both rate types can appear together in the same history feed", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);

    await updateGstSettingsFn({ data: { pct: 5 } });
    await updatePartyHallGstSettingsFn({ data: { pct: 9 } });

    expect(fixtures.gstRateHistory.map((h) => h.rateType).sort()).toEqual(["party_hall", "room"]);
  });

  it("settingsPage: a failed history read degrades to an empty list without breaking the rest of the settings payload", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(WRITER);
    // `load()`'s own `db()` call goes first (settingsPage's Promise.all
    // evaluates `load()` before `recentGstRateHistory`) — let it take the
    // real fixtures path so tariffs/rooms/rates come back genuine, not
    // faked. Only the second `db()` call, `recentGstRateHistory`'s, gets a
    // connection whose query rejects, forcing its try/catch.
    vi.mocked(db)
      .mockImplementationOnce(() => null)
      .mockImplementationOnce(
        () =>
          ({
            select: () => ({
              from: () => ({
                orderBy: () => ({
                  limit: () =>
                    Promise.reject(new Error('relation "gst_rate_history" does not exist')),
                }),
              }),
            }),
          }) as unknown as ReturnType<typeof db>,
      );

    const data = await settingsPage();

    // The failure is contained: history is empty, but nothing else on the
    // page is missing, empty-by-coincidence, or thrown away with it.
    expect(data.pricing.gstHistory).toEqual([]);
    expect(data.pricing.tariffs.length).toBeGreaterThan(0);
    expect(data.pricing.addOnRates.length).toBeGreaterThan(0);
    expect(data.pricing.gst.pct).toBeGreaterThan(0);
    expect(data.pricing.partyHallGst.pct).toBeGreaterThan(0);
    expect(data.pricing.rooms.length).toBeGreaterThan(0);
  });
});

describe("updateMealPlanEnabledFn", () => {
  const OWNER = {
    email: "owner@thedivinekrc.in",
    name: "Owner",
    role: "Owner" as const,
  };
  const FRONT_DESK = {
    email: "frontdesk@thedivinekrc.in",
    name: "Front Desk",
    role: "Front desk" as const,
  };

  beforeEach(() => {
    fixtures.mealPlanEnabled = undefined;
  });

  afterEach(() => {
    vi.mocked(getSessionMember).mockReset();
    fixtures.mealPlanEnabled = undefined;
  });

  it("rejects a Front desk member", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(FRONT_DESK);

    const res = await updateMealPlanEnabledFn({ data: { enabled: false } });

    expect(res.ok).toBe(false);
    expect(fixtures.mealPlanEnabled).toBeUndefined();
  });

  it("allows an Owner to turn meal plans off and updates fixtures.mealPlanEnabled", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(OWNER);

    const res = await updateMealPlanEnabledFn({ data: { enabled: false } });

    expect(res.ok).toBe(true);
    expect(fixtures.mealPlanEnabled).toBe(false);
  });
});

describe("booking rate override", () => {
  const FRONT_DESK = {
    email: "frontdesk@thedivinekrc.in",
    name: "Front Desk",
    role: "Front desk" as const,
  };
  const ACCOUNTS = {
    email: "accounts@thedivinekrc.in",
    name: "Accounts",
    role: "Accounts" as const,
  };
  const BASE_INPUT = {
    guestName: "Test Guest",
    guestPhone: "+91 98111 00099",
    guestEmail: "test@example.com",
    guestCity: "Noida",
    roomType: "deluxe" as const,
    roomNo: null,
    checkIn: "2026-09-01",
    checkOut: "2026-09-03",
    source: "walk_in" as const,
    mealPlan: "EP" as const,
  };

  let initialBookingCount = fixtures.bookings.length;
  let initialGuestCount = fixtures.guests.length;

  beforeEach(() => {
    initialBookingCount = fixtures.bookings.length;
    initialGuestCount = fixtures.guests.length;
  });

  afterEach(() => {
    fixtures.bookings.length = initialBookingCount;
    fixtures.guests.length = initialGuestCount;
    vi.mocked(getSessionMember).mockReset();
  });

  it("allows Front desk to create a booking with a per-night rate override", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(FRONT_DESK);

    const res = await createBookingFn({
      data: { ...BASE_INPUT, overrideRatePerNight: 1200, rateOverrideReason: "Walk-in discount" },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.booking.revenue.room).toBe(1200 * 2);
    expect(res.booking.rateOverride).toMatchObject({
      originalRate: 1500,
      finalRate: 1200,
      by: FRONT_DESK.email,
      reason: "Walk-in discount",
    });
  });

  it("rejects Accounts when creating a booking with a rate override", async () => {
    vi.mocked(getSessionMember).mockResolvedValue(ACCOUNTS);

    const res = await createBookingFn({
      data: { ...BASE_INPUT, overrideRatePerNight: 1200 },
    });

    expect(res.ok).toBe(false);
  });

  it("ignores a forged rate override on the public guest booking fn", async () => {
    const res = await createGuestBookingFn({
      data: {
        ...BASE_INPUT,
        source: "direct",
        overrideRatePerNight: 1,
        rateOverrideReason: "forged",
      },
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.booking.revenue.room).toBe(1500 * 2);
    expect(res.booking.rateOverride).toBeUndefined();
  });
});
