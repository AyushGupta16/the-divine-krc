import { describe, expect, it } from "vitest";
import { greetingFor } from "./AdminShell";

describe("greetingFor (IST / Asia/Kolkata)", () => {
  it("returns Good evening for 13:22 UTC (18:52 IST)", () => {
    expect(greetingFor(new Date("2026-12-23T13:22:00Z"))).toBe("Good evening");
  });

  it("returns Good morning for 03:30 UTC (09:00 IST)", () => {
    expect(greetingFor(new Date("2026-12-23T03:30:00Z"))).toBe("Good morning");
  });

  it("returns Good morning for 18:30 UTC (00:00 IST)", () => {
    expect(greetingFor(new Date("2026-12-23T18:30:00Z"))).toBe("Good morning");
  });

  it("returns Good afternoon for 06:30 UTC (12:00 IST)", () => {
    expect(greetingFor(new Date("2026-12-23T06:30:00Z"))).toBe("Good afternoon");
  });

  it("returns Good evening for 11:30 UTC (17:00 IST)", () => {
    expect(greetingFor(new Date("2026-12-23T11:30:00Z"))).toBe("Good evening");
  });
});
