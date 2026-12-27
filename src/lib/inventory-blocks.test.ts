import { describe, expect, it } from "vitest";
import {
  availableRoomsOn,
  checkAvailability,
  getAvailableRoomCount,
  getCalendarDayDetails,
  validateInventoryBlock,
} from "@/lib/bookings";
import { can } from "@/lib/team";
import { OTA_BOOKING_SOURCES, type Booking, type InventoryBlock, type RoomTile } from "@/types/booking";

const ROOMS: RoomTile[] = [
  { no: "101", floor: 1, type: "deluxe", status: "available", detail: "Ready", sizeSqm: null },
  { no: "102", floor: 1, type: "deluxe", status: "available", detail: "Ready", sizeSqm: null },
  {
    no: "201",
    floor: 2,
    type: "deluxe_balcony",
    status: "available",
    detail: "Ready",
    sizeSqm: null,
  },
];

const block = (overrides: Partial<InventoryBlock> = {}): InventoryBlock => ({
  id: "blk_1",
  roomType: "deluxe",
  startDate: "2026-12-10",
  endDate: "2026-12-12", // exclusive (nights of 10 and 11)
  roomCount: 2,
  reason: "OTA allotment",
  createdBy: "owner@example.com",
  createdAt: "2026-12-01T10:00:00.000Z",
  ...overrides,
});

const booking = (overrides: Partial<Booking> = {}): Booking =>
  ({
    id: "bk_1",
    guestId: "g_1",
    roomNo: null,
    roomType: "deluxe",
    checkIn: "2026-12-10",
    checkOut: "2026-12-11",
    urn: 1,
    source: "direct",
    mealPlan: "EP",
    status: "confirmed",
    createdAt: "2026-12-01T10:00:00.000Z",
    revenue: { room: 1000, earlyCheckIn: 0, lateCheckOut: 0, other: 0, discount: 0, taxPct: 12 },
    collection: { paidToHotel: 0, otaCollection: 0, otaCommission: 0, complimentary: 0, pending: 1120 },
    ...overrides,
  }) as Booking;

describe("availableRoomsOn & checkAvailability with inventoryBlocks", () => {
  it("reduces availability during the block and treats endDate (checkout) as exclusive", () => {
    const state = { rooms: ROOMS, bookings: [], inventoryBlocks: [block()] };
    expect(availableRoomsOn(state, "2026-12-09", "deluxe")).toBe(2);
    expect(availableRoomsOn(state, "2026-12-10", "deluxe")).toBe(0);
    expect(availableRoomsOn(state, "2026-12-11", "deluxe")).toBe(0);
    // checkout day is exclusive — rooms are free again
    expect(availableRoomsOn(state, "2026-12-12", "deluxe")).toBe(2);
  });

  it("does not reduce availability of another room type", () => {
    const state = { rooms: ROOMS, bookings: [], inventoryBlocks: [block({ roomType: "deluxe", roomCount: 2 })] };
    expect(availableRoomsOn(state, "2026-12-10", "deluxe")).toBe(0);
    expect(availableRoomsOn(state, "2026-12-10", "deluxe_balcony")).toBe(1);
    expect(
      checkAvailability(state, {
        checkIn: "2026-12-10",
        checkOut: "2026-12-12",
        rooms: 1,
        roomType: "deluxe_balcony",
      }),
    ).toBe(true);
  });

  it("rejects guest / non-OTA bookings when fully blocked", () => {
    const state = { rooms: ROOMS, bookings: [], inventoryBlocks: [block({ roomType: "deluxe", roomCount: 2 })] };
    // Non-OTA sources (guest direct, phone, walk_in) are enforced
    for (const source of ["direct", "phone", "walk_in"] as const) {
      expect(OTA_BOOKING_SOURCES.has(source)).toBe(false);
      expect(
        checkAvailability(state, {
          checkIn: "2026-12-10",
          checkOut: "2026-12-11",
          rooms: 1,
          roomType: "deluxe",
        }),
      ).toBe(false);
    }
  });

  it("exempts OTA sources from the availability gate", () => {
    for (const source of ["booking_com", "makemytrip", "goibibo", "agoda", "oyo"] as const) {
      expect(OTA_BOOKING_SOURCES.has(source)).toBe(true);
    }
  });

  it("rejects a 3-room request when only 2 rooms are free", () => {
    const rooms: RoomTile[] = [
      { no: "101", floor: 1, type: "deluxe", status: "available", detail: "Ready", sizeSqm: null },
      { no: "102", floor: 1, type: "deluxe", status: "available", detail: "Ready", sizeSqm: null },
      { no: "103", floor: 1, type: "deluxe", status: "available", detail: "Ready", sizeSqm: null },
    ];
    const state = {
      rooms,
      bookings: [],
      inventoryBlocks: [block({ roomType: "deluxe", roomCount: 1 })],
    };
    expect(availableRoomsOn(state, "2026-12-10", "deluxe")).toBe(2);
    expect(
      checkAvailability(state, {
        checkIn: "2026-12-10",
        checkOut: "2026-12-11",
        rooms: 2,
        roomType: "deluxe",
      }),
    ).toBe(true);
    expect(
      checkAvailability(state, {
        checkIn: "2026-12-10",
        checkOut: "2026-12-11",
        rooms: 3,
        roomType: "deluxe",
      }),
    ).toBe(false);
  });

  it("reflects blocks in getAvailableRoomCount and getCalendarDayDetails", async () => {
    const data = {
      rooms: ROOMS,
      bookings: [],
      guests: [],
      partyHall: [],
      inventoryBlocks: [block({ roomType: "deluxe", roomCount: 2 })],
    };
    expect(await getAvailableRoomCount(data, "2026-12-10")).toBe(1);
    const details = getCalendarDayDetails(data, "2026-12-10");
    expect(details.occupied).toBe(2);
    expect(details.total).toBe(3);
  });
});

describe("validateInventoryBlock", () => {
  it("rejects when endDate <= startDate", () => {
    const res = validateInventoryBlock(
      { rooms: ROOMS, bookings: [], inventoryBlocks: [] },
      { roomType: "deluxe", startDate: "2026-12-10", endDate: "2026-12-10", roomCount: 1 },
    );
    expect(res.ok).toBe(false);
  });

  it("rejects when roomCount is not an integer >= 1", () => {
    expect(
      validateInventoryBlock(
        { rooms: ROOMS, bookings: [], inventoryBlocks: [] },
        { roomType: "deluxe", startDate: "2026-12-10", endDate: "2026-12-11", roomCount: 0 },
      ).ok,
    ).toBe(false);
    expect(
      validateInventoryBlock(
        { rooms: ROOMS, bookings: [], inventoryBlocks: [] },
        { roomType: "deluxe", startDate: "2026-12-10", endDate: "2026-12-11", roomCount: 1.5 },
      ).ok,
    ).toBe(false);
  });

  it("rejects when roomCount exceeds free rooms on any night in the range", () => {
    const state = {
      rooms: ROOMS,
      bookings: [booking({ checkIn: "2026-12-10", checkOut: "2026-12-11", roomType: "deluxe" })],
      inventoryBlocks: [],
    };
    const res = validateInventoryBlock(state, {
      roomType: "deluxe",
      startDate: "2026-12-10",
      endDate: "2026-12-12",
      roomCount: 2, // only 1 free on 2026-12-10
    });
    expect(res.ok).toBe(false);
  });
});

describe("inventory:block permission", () => {
  it("allows Owner, Manager, Superadmin, and Front desk; rejects Accounts", () => {
    expect(can("Owner", "inventory:block")).toBe(true);
    expect(can("Manager", "inventory:block")).toBe(true);
    expect(can("Superadmin", "inventory:block")).toBe(true);
    expect(can("Front desk", "inventory:block")).toBe(true);
    expect(can("Accounts", "inventory:block")).toBe(false);
  });
});
