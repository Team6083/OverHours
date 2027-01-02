import { z } from "zod";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const availabilityTime = z.object({
  arrival: time.optional(),
  departure: time.optional(),
}).refine(({ arrival, departure }) => !arrival || !departure || arrival < departure);

export type AvailabilityTime = z.infer<typeof availabilityTime>;
export type WeekTimes = Record<string, AvailabilityTime>;
export type Plan = AvailabilityTime & { confirmed: boolean };

// Split at actual changes, without treating an unknown endpoint as midnight.
export function coverage(plans: Plan[]) {
  const boundaries = new Set<string>();
  const unknown = { confirmed: 0, available: 0 };
  const ranges = plans.flatMap(({ arrival, departure, confirmed }) => {
    if (!arrival || !departure) {
      if (confirmed) unknown.confirmed++;
      else unknown.available++;
      return [];
    }
    boundaries.add(arrival);
    boundaries.add(departure);
    return [{ arrival, departure, confirmed }];
  });
  const times = [...boundaries].sort();
  const intervals = times.slice(0, -1).flatMap((start, index) => {
    const active = ranges.filter(r => r.arrival <= start && start < r.departure);
    const confirmed = active.filter(r => r.confirmed).length;
    return active.length ? [{ start, end: times[index + 1], confirmed, available: active.length - confirmed }] : [];
  });
  return { intervals, unknown };
}
