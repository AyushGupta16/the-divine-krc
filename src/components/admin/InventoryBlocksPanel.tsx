import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import {
  createInventoryBlockFn,
  deleteInventoryBlockFn,
  listInventoryBlocksFn,
} from "@/lib/bookings-data";
import { can, type Role } from "@/lib/team";
import type { InventoryBlock, RoomType } from "@/types/booking";

const ROOM_TYPE_LABEL: Record<RoomType, string> = {
  deluxe: "Deluxe",
  deluxe_balcony: "Deluxe · Balcony",
};

export function InventoryBlocksPanel({
  role,
  onChanged,
}: {
  role: Role;
  onChanged?: () => void;
}) {
  const canManage = can(role, "inventory:block");
  const [blocks, setBlocks] = useState<InventoryBlock[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [roomType, setRoomType] = useState<RoomType>("deluxe");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [roomCount, setRoomCount] = useState(1);
  const [reason, setReason] = useState("");

  async function refresh() {
    setLoading(true);
    try {
      const rows = await listInventoryBlocksFn();
      setBlocks(rows);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await createInventoryBlockFn({
        data: {
          roomType,
          startDate,
          endDate,
          roomCount: Number(roomCount),
          reason: reason.trim() || undefined,
        },
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setStartDate("");
      setEndDate("");
      setRoomCount(1);
      setReason("");
      await refresh();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create inventory block.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    setError(null);
    try {
      const res = await deleteInventoryBlockFn({ data: { id } });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      await refresh();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete inventory block.");
    }
  }

  return (
    <section className="rounded-lg border border-[#eae4d6] bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-[15px] font-semibold text-obsidian">
            Inventory blocks
          </h2>
          <p className="text-[11.5px] text-[#7a746a]">
            Reduce sellable room count over check-in to checkout (exclusive).
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-3 rounded-md border border-[#e7c5be] bg-[#fbf1ef] px-3 py-2 text-[12px] text-[#9b3d2b]"
        >
          {error}
        </div>
      )}

      {canManage && (
        <form onSubmit={handleAdd} className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-6">
          <select
            aria-label="Room type"
            value={roomType}
            onChange={(e) => setRoomType(e.target.value as RoomType)}
            className="rounded-md border border-[#e2dac8] px-2.5 py-1.5 text-[12.5px]"
          >
            <option value="deluxe">Deluxe</option>
            <option value="deluxe_balcony">Deluxe · Balcony</option>
          </select>
          <input
            aria-label="Start date"
            type="date"
            required
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="rounded-md border border-[#e2dac8] px-2.5 py-1.5 text-[12.5px]"
          />
          <input
            aria-label="End date (checkout exclusive)"
            type="date"
            required
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="rounded-md border border-[#e2dac8] px-2.5 py-1.5 text-[12.5px]"
          />
          <input
            aria-label="Rooms"
            type="number"
            min={1}
            step={1}
            required
            value={roomCount}
            onChange={(e) => setRoomCount(Number(e.target.value))}
            className="rounded-md border border-[#e2dac8] px-2.5 py-1.5 text-[12.5px]"
          />
          <input
            aria-label="Reason"
            type="text"
            placeholder="Reason (e.g. OTA hold)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="rounded-md border border-[#e2dac8] px-2.5 py-1.5 text-[12.5px]"
          />
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-obsidian px-3 py-1.5 text-[12px] font-semibold text-white transition-opacity disabled:opacity-50"
          >
            {submitting ? "Adding…" : "Add block"}
          </button>
        </form>
      )}

      {loading ? (
        <p className="text-[12px] text-[#8a8578]">Loading blocks…</p>
      ) : blocks.length === 0 ? (
        <p className="text-[12px] text-[#8a8578]">No active or upcoming inventory blocks.</p>
      ) : (
        <div className="divide-y divide-[#f2ede2] text-[12.5px]">
          {blocks.map((blk) => (
            <div key={blk.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <span className="font-semibold text-obsidian">
                  {ROOM_TYPE_LABEL[blk.roomType]} · {blk.roomCount}{" "}
                  {blk.roomCount === 1 ? "room" : "rooms"}
                </span>
                <span className="ml-2 text-[#7a746a]">
                  {blk.startDate} → {blk.endDate} (checkout excl.)
                </span>
                {blk.reason && <span className="ml-2 text-[#8a8578]">· {blk.reason}</span>}
              </div>
              {canManage && (
                <button
                  type="button"
                  aria-label={`Delete block ${blk.id}`}
                  onClick={() => handleDelete(blk.id)}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11.5px] font-medium text-[#9b3d2b] hover:bg-[#fbf1ef]"
                >
                  <Trash2 className="size-3.5" />
                  Delete
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
