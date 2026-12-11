import { useEffect, useState } from "react";
import { onHoursDataChanged } from "../lib/hoursSync/events.js";
import { listBookings, putBooking, deleteBooking } from "../lib/bookingsRepo.js";

export function useBookings() {
  const [bookings, setBookings] = useState({});
  const [loading, setLoading] = useState(true);

  // Reloads when a Hours sync pulls changes in (ARCHITECTURE.md §6.2).
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      listBookings().then((rows) => {
        if (cancelled) return;
        setBookings(Object.fromEntries(rows.map((b) => [b.weekStart, b])));
        setLoading(false);
      });
    load();
    const off = onHoursDataChanged(load);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const saveBooking = (booking) => {
    setBookings((prev) => ({ ...prev, [booking.weekStart]: booking }));
    putBooking(booking);
  };

  const removeBooking = (weekStart) => {
    setBookings((prev) => {
      const next = { ...prev };
      delete next[weekStart];
      return next;
    });
    deleteBooking(weekStart);
  };

  return { bookings, loading, saveBooking, removeBooking };
}
