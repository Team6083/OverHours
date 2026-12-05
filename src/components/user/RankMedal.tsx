import { useTranslations } from "next-intl";
import { ComponentProps } from "react";

import { Avatar, Box } from "@chakra-ui/react";
import { LuAward, LuCrown } from "react-icons/lu";

// Gold, silver and bronze for 1st, 2nd and 3rd. The icons are thin outlines, so each color keeps at least 3:1 contrast
// with the page: darker gold and silver on a light page, a lighter bronze on a dark one.
const MEDAL_COLORS = [
  { base: "#C77C02", _dark: "#EF9F27" },
  { base: "#788491", _dark: "#C4C9CF" },
  { base: "#915136", _dark: "#C2774A" },
];

type AvatarSize = ComponentProps<typeof Avatar.Root>["size"];
type AvatarSizeToken = Extract<NonNullable<AvatarSize>, string>;

// Chakra v3 avatar sizes in px; `full` has no fixed size, so it is treated like `md`.
const AVATAR_PX: Record<AvatarSizeToken, number> = { "2xs": 24, xs: 32, sm: 36, md: 40, lg: 44, xl: 48, "2xl": 64, full: 40 };

// 40% of the avatar, but never below 11px so it stays readable on the smallest avatars.
const iconPx = (size: AvatarSizeToken) => Math.max(11, Math.round(AVATAR_PX[size] * 0.4));

/** Maps a (possibly responsive) avatar size to a responsive style value. */
function bySize(size: AvatarSize, f: (px: number) => string) {
  const one = (s: AvatarSizeToken | null | undefined) => f(iconPx(s ?? "md"));
  if (Array.isArray(size)) return size.map(one);
  if (size && typeof size === "object") {
    return Object.fromEntries(Object.entries(size).map(([k, v]) => [k, one(v as AvatarSizeToken | null | undefined)]));
  }
  return one(size as AvatarSizeToken | null | undefined);
}

/** Crown on top of a `position: relative` avatar for 1st, a medal at the bottom right for 2nd and 3rd, sized to the avatar. */
export function RankMedal(props: { rank?: number; size?: AvatarSize }) {
  const { rank = 0, size } = props;
  const t = useTranslations("RankMedal");
  const color = MEDAL_COLORS[rank - 1];
  if (!color) return null;

  const label = t("label", { rank });
  const first = rank === 1;
  const Icon = first ? LuCrown : LuAward;

  // The svg fills the box inline so a surrounding Button's icon styles can't resize it.
  return (
    <Box
      position="absolute"
      display="flex"
      boxSize={bySize(size, px => `${px}px`)}
      color={color}
      filter={{ base: "drop-shadow(0 0 1px white)", _dark: "drop-shadow(0 0 1px black)" }}
      role="img"
      aria-label={label}
      title={label}
      {...(first
        ? { top: bySize(size, px => `-${Math.round(px * 0.55)}px`), left: "20%", transform: "translateX(-70%) rotate(-12deg)" }
        : { right: bySize(size, px => `-${Math.round(px * 0.2)}px`), bottom: "-2px" })}
    >
      <Icon aria-hidden style={{ width: "100%", height: "100%" }} />
    </Box>
  );
}

// Where the ring breaks for the crown (1st) and the medal (2nd, 3rd), the same at every avatar size.
// center: degrees clockwise from 3 o'clock (270 is straight up, 45 is the bottom right); width: the gap's size in degrees.
const HALO_GAPS = [
  { center: 231, width: 55 },
  { center: 46, width: 55 },
  { center: 46, width: 55 },
];

// In units of 1% of the avatar: a 5% gap, then a 5% ring, drawn as one arc with round ends clear of the icon
const R = 57.5;
const point = (deg: number) => `${60 + R * Math.cos((deg * Math.PI) / 180)} ${60 + R * Math.sin((deg * Math.PI) / 180)}`;
const CAP = (2.5 / R) * (180 / Math.PI);

/** A thin gold, silver or bronze ring around a top-three avatar, broken where the crown or medal sits. */
export function RankHalo(props: { rank?: number; width?: number }) {
  const { rank = 0, width: strokeWidth = 5 } = props;
  const color = MEDAL_COLORS[rank - 1];
  if (!color) return null;

  const { center, width } = HALO_GAPS[rank - 1];
  const start = center - width / 2;
  const end = center + width / 2;
  return (
    <Box position="absolute" inset="-10%" color={color} pointerEvents="none" aria-hidden>
      {/* Inline size, like the medal, so a surrounding Button's icon styles can't shrink it */}
      <svg viewBox="0 0 120 120" style={{ display: "block", width: "100%", height: "100%" }}>
        <path d={`M ${point(end + CAP)} A ${R} ${R} 0 1 1 ${point(start - CAP)}`} fill="none" stroke="currentColor"
          strokeWidth={strokeWidth} strokeLinecap="round" />
      </svg>
    </Box>
  );
}
