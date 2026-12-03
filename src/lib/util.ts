import { ComponentProps, JSX, JSXElementConstructor } from "react";

/** With `hideSecondsFromMinute`, seconds are dropped (rounded down) once the duration reaches a minute. */
/** With `hoursOnly`, only the hours as a number with one decimal in `locale` ("1,100.2"); the caller adds the unit. */
export function formatDuration(
  durationSec: number,
  options: { hideSecondsFromMinute?: boolean; hoursOnly?: boolean; locale?: string } = {},
): string {
  if (options.hoursOnly) {
    return new Intl.NumberFormat(options.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(durationSec / 3600);
  }

  const total = Math.floor(durationSec);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = options.hideSecondsFromMinute && total >= 60 ? 0 : total % 60;

  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}s`);

  return parts.join(' ');
}

export function maskName(name: string): string {
  if (!name) return "";

  const length = name.length;

  if (length <= 1) {
    return "*"; // 太短就全遮
  } else if (length === 2) {
    return name[0] + "*";
  } else {
    return name[0] + "*".repeat(length - 2) + name[length - 1];
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ComponentPropsWithoutChildren<T extends keyof JSX.IntrinsicElements | JSXElementConstructor<any>>
  = Omit<ComponentProps<T>, 'children'>;
