"use client";
import { useTranslations } from "next-intl";
import { memo, PointerEvent, ReactNode, RefObject, useLayoutEffect, useRef, useState } from "react";

import { Box, Center, Stack, Text } from "@chakra-ui/react";

import UserAvatar from "@/components/user/UserAvatar";
import { KioskMemberDTO } from "@/lib/data/kiosk-dto";
import { angleBetween, arrange, BOX, circleAngles, dialPath, HOLE, IconShape, iconStrokes, mixStrokes, pushedOut, QR_SIZE, Spot, stopAngle, Strokes, strokesPath, SWELL, WIDE_HOLE } from "./ring-layout";

const TURN_MS = 90_000;
const SWELL_MS = 7000;
// While nothing but the slow turn is going on, the browser glides everything to where it will be GLIDE_MS from now, which stays
// smooth on a slow tablet, and gets the next goal before it arrives.
const GLIDE_MS = 1000;
const GOAL_MS = 500;
const GREET_MS = 1500;
/** How long the icon in the middle takes to turn into another one. */
export const ICON_MS = 350;
/** How large those who left are next to those who are in. */
const LEFT_SIZE = 0.78;
/** How far the ring of the top three, or of someone picked, reaches past the avatar. */
const HALO = 0.2;

/** Everyone and the `people` to draw from, as they were when the draw started, so a tap meanwhile changes nothing. */
export type Draw = { members: KioskMemberDTO[]; people: KioskMemberDTO[]; winner: number; startedAt: number };

const TURN = 2 * Math.PI;
const UP = -TURN / 4;
const GATHER_MS = 1300;
const SPIN_MS = 6200;
const WINNER_MS = 4500;
const SCATTER_MS = 1300;
const REVEAL_MS = GATHER_MS + SPIN_MS;
/** When each draw showed its winner, once that was long enough to read, so a card tapped later does not show it again. */
const revealed = new WeakMap<Draw, number>();
const SPINS = 7;
const CIRCLE_RADIUS = 250;
// The avatar is drawn at its own `2xl` size, 4rem, with its rank halo and medal, and scaled to fit.
const AVATAR_REM = 4;
const NAME_REM = 5.6;
const NAME_HEIGHT = 20;
const PROMPT_ICON = 72;
const HUB = 42;
const WINNER_HUB = 134;
const POINTER = 189;

/** How long the light on an avatar takes to fade once the pointer has passed. */
const TRAIL_MS = 60;
const LIGHT_MS = 40;
/** A bubble let go this close to the screen's top left corner pops. */
const CORNER_PX = 170;
const POP_MS = 280;
const DROPS = 10;

const isQr = (shape: IconShape) => shape === "qr" || shape === "two";
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const ease = (n: number) => (n < 0.5 ? 4 * n ** 3 : 1 - (2 - 2 * n) ** 3 / 2);

type StyleName = "transform" | "opacity" | "zIndex" | "filter";
type Parts = RefObject<Map<string, HTMLDivElement>>;

/** One avatar and its name. Its props are plain values, so a new list renders only the people who changed in it. */
const Person = memo(function Person(props: { id: string; name: string; image: string | null; present: boolean; large: boolean; rank?: number; avatars: Parts; labels: Parts }) {
  const { id, name, image, present, large, rank, avatars, labels } = props;
  const keep = (parts: Parts) => (element: HTMLDivElement | null) => {
    if (element) parts.current.set(id, element);
    else parts.current.delete(id);
  };
  return <>
    <Box ref={keep(avatars)} position="absolute" left="50%" top="50%" w={`${AVATAR_REM}rem`} willChange="transform" cursor="grab" data-person={id}
      style={{ opacity: 0.01 }}>
      <Box>
        <UserAvatar name={name} image={image} size="2xl" rank={present ? rank : undefined} />
      </Box>
      <Box position="absolute" inset="-6px" rounded="full" borderWidth="4px" borderColor="colorPalette.solid" opacity={0} />
    </Box>
    {large && (
      <Box ref={keep(labels)} position="absolute" left="50%" top="50%" maxW={`${NAME_REM}rem`} truncate fontSize="sm" lineHeight={`${NAME_HEIGHT}px`} color={present ? "fg" : "fg.subtle"}
        willChange="transform" pointerEvents="none" transition="opacity 0.25s" style={{ opacity: 0 }}>
        {name}
      </Box>
    )}
  </>;
});

/**
 * Everyone who was here lately, slowly turning around `children`: those clocked in large and in colour, those who left last a little
 * smaller and grey, the others small and grey. Clocking in lights a bubble up on its way to the middle, clocking out dims it. A
 * bubble can be dragged away and drifts back, or pops in the top left corner of the screen and grows again in its place. During a `draw` its people gather into an even circle, and the
 * NFC icon becomes a dial that spins and stops at the winner. The icon also turns into the one for a card's result, a QR code or the PIN pad.
 */
export default function ClockedInRing(props: {
  members: KioskMemberDTO[];
  draw: Draw | null;
  /** Something else covers the circle. It stays as it was, and what changed meanwhile moves once it shows again. */
  hidden: boolean;
  icon: IconShape;
  /** Shows in place of the icon while that is `qr`, `two` or `pad`. */
  card?: ReactNode;
  /** Colours the icon while a result shows in the middle. */
  tone?: string;
  onDrawEnd: () => void;
  onPop: (id: string) => void;
  children: ReactNode;
}) {
  const { draw, hidden, icon: iconShape, card: cardContent, tone, onDrawEnd, onPop, children } = props;
  const t = useTranslations("Kiosk");
  const members = draw?.members ?? props.members;
  const [seating, setSeating] = useState(() => ({ members, seats: arrange(members) }));
  if (seating.members !== members) setSeating({ members, seats: arrange(members, seating.seats) });
  const { seats } = seating;

  const ring = useRef<HTMLDivElement>(null);
  const icon = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLDivElement>(null);
  const dial = useRef<SVGPathElement>(null);
  const waves = useRef<SVGPathElement>(null);
  const pivot = useRef<SVGCircleElement>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const lines = useRef<HTMLDivElement>(null);
  const wanted = useRef(iconShape);
  /** The icon as last drawn, and what it looked like when it began to turn into `shape`. */
  const look = useRef<{ shape: IconShape; at: number; kept?: boolean; from?: { strokes: Strokes; y: number }; now?: { strokes: Strokes; y: number } }>({ shape: iconShape, at: -Infinity });
  const result = useRef<HTMLDivElement>(null);
  const drops = useRef<HTMLDivElement>(null);
  const avatars = useRef(new Map<string, HTMLDivElement>());
  const labels = useRef(new Map<string, HTMLDivElement>());
  const names = useRef(new Set<string>());
  const places = useRef(new Map<string, { x: number; y: number; size: number; lit: boolean; light: number; litAt: number; poppedAt?: number }>());
  const rotation = useRef(0);
  const turnedAt = useRef(0);
  /** The bubble under each finger, where it is, and how far the finger is from its middle. */
  const grabs = useRef(new Map<number, { id: string; x: number; y: number; dx: number; dy: number }>());
  /** Let go, and still on the way back to the circle. */
  const loose = useRef(new Set<string>());
  /** How long the winner stays. A tap while they show ends it. */
  const stay = useRef({ ms: WINNER_MS, tapped: false });
  const wake = useRef(() => { });
  const redraw = useRef(() => {});

  // Before the browser paints: after being hidden, the circle still looks as it did then.
  // First, so what follows draws the right icon.
  useLayoutEffect(() => { wanted.current = iconShape; });

  useLayoutEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const keys = members.map(person => person.id);
    const present = new Set(members.filter(person => person.inTime).map(person => person.id));
    const ranked = new Set(members.filter(person => person.inTime && person.rank && person.rank <= 3).map(person => person.id));
    const spots = new Map<string, Spot>([...seats].map(([id, seat]) => [id, { ...seat, size: seat.size * (present.has(id) || !seat.large ? 1 : LEFT_SIZE) }]));
    const aside = (hole: number) => new Map([...spots].map(([id, spot]) => [id, pushedOut(spot, hole)]));
    const wide = { qr: aside(WIDE_HOLE.qr), two: aside(WIDE_HOLE.two), pad: aside(WIDE_HOLE.pad) };
    const drawn = draw?.people.map(person => person.id) ?? [];
    const drawnAt = new Map(drawn.map((id, i) => [id, i]));
    const count = Math.max(1, drawn.length);
    const angles = circleAngles(drawn.map(id => spots.get(id)!));
    const circleSize = Math.min(64, (TURN * CIRCLE_RADIUS / count) * 0.62);
    let nameWidths: Map<string, number> | undefined;
    let namesAt = 0;
    // What the icon last looked like: it is drawn again only when that changes.
    let shape = "", drawnIcon = "";
    const first = !places.current.size;
    for (const key of places.current.keys()) if (!keys.includes(key)) places.current.delete(key);

    if (draw) {
      for (const { id } of grabs.current.values()) loose.current.add(id);
      grabs.current.clear();
    }

    // A card's result covers the circle for a moment. The draw goes on by the clock, but its winner waits to be seen.
    if (!draw) stay.current = { ms: WINNER_MS, tapped: false };
    const mountedAt = performance.now();
    const revealAt = draw && (revealed.get(draw) ?? (still.matches ? mountedAt : Math.max(draw.startedAt + REVEAL_MS, mountedAt)));
    const target = draw ? angles[draw.winner] : 0;
    let from: number | null = null;
    /** The pointer's angle on screen when it starts to fold back into the icon. */
    let leaving: number | null = null;
    /** How far the pointer had come a frame ago, and how much it still lights up each person. */
    let swept: number | null = null;
    const glow = drawn.map(() => 0);
    // The more people, the shorter each stays lit, so at full speed the light always covers about six.
    const pace = Math.min(1, 16 / count);
    let last = mountedAt;
    let frame = 0;
    let timer = 0;
    let settled = false;
    let gliding: boolean | undefined;
    // A style that stays the same is not written, which costs nothing.
    const written = new Map<HTMLElement, Partial<Record<StyleName, string>>>();
    const put = (element: HTMLElement, name: StyleName, value: string) => {
      const styles = written.get(element) ?? {};
      if (styles[name] === value) return;
      written.set(element, { ...styles, [name]: value });
      element.style[name] = value;
    };

    const step = (now: number) => {
      frame = 0;
      const passed = Math.max(0, now - last), elapsed = Math.min(50, passed);
      last = now;
      const box = ring.current;
      // Hidden on a phone. The observer below wakes it once it shows.
      if (!box?.clientWidth) return;
      // Everything is read before anything is written, so the page is never laid out in the middle of a frame.
      const unit = box.clientWidth / BOX;
      nameWidths ??= new Map(keys.map(key => [key, labels.current.get(key)?.offsetWidth ?? 0]));
      const iconY = icon.current && prompt.current
        ? (prompt.current.offsetTop + icon.current.offsetTop + icon.current.offsetHeight / 2 - box.clientHeight / 2) / unit : 0;

      let circle = 0, morph = 0, open = 0, promptOpacity = 1, resultOpacity = 0, spinning = false, won = 0, shine = 0;
      let turn = 0; // The pointer's angle on the circle, so it stays true while the circle turns.
      if (draw && revealAt !== null) {
        const ms = Math.max(now - revealAt + REVEAL_MS, still.matches ? REVEAL_MS : 0);
        const spin = ms - GATHER_MS, winner = spin - SPIN_MS;
        if (stay.current.tapped && winner > 600) stay.current.ms = Math.min(stay.current.ms, winner);
        stay.current.tapped = false;
        const left = winner - stay.current.ms, back = still.matches && left >= 0 ? SCATTER_MS : left;
        if (winner > 2000 && !revealed.has(draw)) revealed.set(draw, revealAt);
        if (back >= SCATTER_MS) {
          onDrawEnd();
          return;
        }
        if (spin < 0) {
          const part = clamp(ms / GATHER_MS);
          circle = ease(clamp(part / 0.8));
          morph = ease(clamp((part - 0.25) / 0.75));
          promptOpacity = 1 - clamp(part / 0.3);
        } else {
          from ??= UP - rotation.current;
          const stop = stopAngle(from, target, SPINS);
          circle = morph = 1;
          promptOpacity = 0;
          if (winner < 0) {
            spinning = true;
            turn = from + (stop - from) * (1 - (1 - (spin / SPIN_MS) ** 1.5) ** 3.5);
          } else {
            turn = target;
            won = 1;
            shine = still.matches ? 1 : ease(clamp(winner / 450));
            open = still.matches ? 1 : ease(clamp(winner / 500));
            resultOpacity = still.matches ? 1 : clamp((winner - 250) / 300);
          }
          if (back > 0) {
            const part = back / SCATTER_MS;
            leaving ??= angleBetween(target + rotation.current, 0);
            circle = won = shine = 1 - ease(clamp((part - 0.15) / 0.85));
            morph = open = 1 - ease(clamp(part / 0.75));
            promptOpacity = clamp((part - 0.7) / 0.3);
            resultOpacity = 1 - clamp(part / 0.25);
          }
        }
      }

      if (!still.matches) rotation.current += (Math.min(2000, now - (turnedAt.current || now)) / TURN_MS) * TURN;
      turnedAt.current = now;
      if (look.current.shape !== wanted.current) look.current = { shape: wanted.current, at: now, kept: isQr(look.current.shape) && isQr(wanted.current), from: look.current.now, now: look.current.now };
      const turning = still.matches || !look.current.from ? 1 : clamp((now - look.current.at) / ICON_MS);
      if (turning < 1) settled = false;
      const glide = settled && !draw && !still.matches && !grabs.current.size && ![...places.current.values()].some(place => place.poppedAt !== undefined);
      const ahead = glide ? GLIDE_MS : 0;
      const turned = rotation.current + (ahead / TURN_MS) * TURN;
      if (gliding !== glide) {
        gliding = glide;
        for (const element of avatars.current.values()) element.style.transition = glide ? `transform ${GLIDE_MS}ms linear` : "none";
        for (const element of labels.current.values()) element.style.transition = `opacity 0.25s${glide ? `, transform ${GLIDE_MS}ms linear` : ""}`;
      }
      settled = true;
      const follow = still.matches ? 1 : 1 - 0.004 ** (elapsed / 1000);
      const drift = still.matches ? 1 : 1 - 0.08 ** (elapsed / 1000);
      const fade = still.matches ? 1 : 1 - 0.01 ** (elapsed / 1000);

      const sweep = spinning ? turn - (swept ?? turn) : 0;
      // How far the pointer gets while a light goes on, so that those ahead begin early enough.
      const lead = passed ? sweep * LIGHT_MS * pace / passed : 0;
      swept = spinning ? turn : null;
      drawn.forEach((_, i) => {
        const before = glow[i];
        glow[i] *= Math.exp(-passed / (TRAIL_MS * pace));
        if (!spinning) return;
        const behind = ((turn - angles[i]) % TURN + TURN) % TURN;
        const near = behind <= sweep ? (sweep ? Math.exp(-(behind / sweep) * passed / (TRAIL_MS * pace)) : 1) : clamp(1 - Math.min((behind - sweep) / (TURN / count), (TURN - behind) / (TURN / count + lead)));
        glow[i] = Math.max(glow[i], Math.min(before + passed / (LIGHT_MS * pace), near * near * (3 - 2 * near)));
      });

      const grabbed = [...grabs.current.values()];
      const checkNames = now - namesAt > 100 || still.matches;
      const wideShape = isQr(look.current.shape) || look.current.shape === "pad" ? look.current.shape : null;
      const seated = wideShape ? wide[wideShape] : spots;
      let moving = !!draw || !still.matches;
      const bubbles: { key: string; label?: HTMLDivElement; x: number; y: number; radius: number; width: number; named: number }[] = [];
      keys.forEach((key, n) => {
        const i = drawnAt.get(key) ?? -1;
        const element = avatars.current.get(key), label = labels.current.get(key);
        if (!element) return;
        const spot = seated.get(key)!;
        const place = places.current.get(key);
        if (!place) {
          // Painted once at full size, nearly invisible: the browser keeps that picture, and one made at size 0 stays blurred.
          places.current.set(key, { x: spot.x * 1.3, y: spot.y * 1.3, size: 0, lit: first && present.has(key), light: first && present.has(key) ? 1 : 0, litAt: -Infinity });
          moving = true;
          settled = false;
          return;
        }
        if (place.lit !== present.has(key)) {
          place.lit = !place.lit;
          place.litAt = now;
        }
        const greet = still.matches ? 1 : clamp((now - place.litAt) / GREET_MS);
        const light = place.lit ? 1 : 0;
        place.light += (light - place.light) * fade;
        if (Math.abs(light - place.light) < 0.01) place.light = light;
        if (greet < 1 || place.light !== light) {
          moving = true;
          settled = false;
        }
        const held = grabbed.find(grab => grab.id === key);
        let pop = place.poppedAt === undefined ? 0 : clamp((now - place.poppedAt) / POP_MS);
        if (pop === 1) {
          Object.assign(place, { x: spot.x, y: spot.y, size: 0, poppedAt: undefined });
          pop = 0;
        }
        if (place.poppedAt !== undefined) {
          moving = true;
          settled = false;
        } else if (held) {
          settled = false;
          const at = Math.atan2(held.y, held.x) - rotation.current, out = Math.hypot(held.x, held.y);
          place.x = out * Math.cos(at);
          place.y = out * Math.sin(at);
        } else {
          const part = loose.current.has(key) || greet < 1 ? drift : follow;
          place.x += (spot.x - place.x) * part;
          place.y += (spot.y - place.y) * part;
          const left = Math.hypot(spot.x - place.x, spot.y - place.y);
          if (left < 1) loose.current.delete(key);
          if (left + Math.abs(spot.size - place.size) > 0.2) {
            moving = true;
            settled = false;
          }
        }
        place.size += (spot.size - place.size) * follow;

        const angle = Math.atan2(place.y, place.x);
        const out = Math.max(held || loose.current.has(key) || place.poppedAt !== undefined ? 0 : HOLE + place.size / 2, Math.hypot(place.x, place.y));
        // Those who can't be drawn stay where they are and fade away.
        const gather = i < 0 ? 0 : circle;
        const distance = out + (CIRCLE_RADIUS - out) * gather;
        const at = angle + (i < 0 ? 0 : angleBetween(angles[i], angle)) * gather + turned;
        const base = place.size + (circleSize - place.size) * gather;
        let size = still.matches ? base : base * (1 + SWELL * (1 - gather) * Math.sin(((now + ahead) / SWELL_MS) * TURN + n * 2.4));
        // Someone who just came in swells up and wears a ring for a moment.
        const cheer = place.lit && greet < 1 ? Math.sin(greet * Math.PI) * (1 - gather) : 0;
        size *= 1 + 0.45 * cheer;
        let ringed = cheer, opacity = i < 0 ? 1 - circle : 1;
        // Under moving avatars names would come and go all the time, so only the winner's shows, in the middle, until they go back. A QR code or the PIN pad needs their room.
        let named = (draw && leaving === null) || wideShape ? 0 : 1;
        if (i < 0) {
          // Not in the draw.
        } else if (won && i === draw?.winner) {
          ringed = won;
          size *= 1 + 0.18 * won + 0.12 * shine;
          named *= 1 - shine;
        } else if (spinning || won) {
          ringed = glow[i];
          size *= 1 + 0.18 * glow[i];
          opacity = 1 - 0.6 * shine;
        }
        if (place.poppedAt !== undefined) {
          if (!still.matches) size *= 1 + 0.4 * pop;
          opacity *= 1 - pop;
          named = 0;
        }
        const scale = Math.max(0.01, (size * unit) / (AVATAR_REM * rem));
        const x = distance * Math.cos(at) * unit, y = distance * Math.sin(at) * unit;
        if (opacity > 0) put(element, "transform", `translate(-50%, -50%) translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${scale.toFixed(4)})`);
        put(element, "opacity", String(opacity));
        put(element, "zIndex", held || cheer || loose.current.has(key) ? "1" : "");
        put(element.firstElementChild as HTMLElement, "filter", place.light === 1 ? "none"
          : `grayscale(${(1 - place.light).toFixed(2)}) opacity(${(0.5 + 0.5 * place.light).toFixed(2)})`);
        put(element.lastElementChild as HTMLElement, "opacity", String(ringed));
        // The name goes under the ring, not across it.
        const radius = size * unit / 2 * (1 + HALO * Math.max(ranked.has(key) ? 1 : 0, ringed));
        if (label) put(label, "transform", `translate(-50%, 0) translate(${x.toFixed(2)}px, ${(y + radius).toFixed(2)}px)`);
        const width = nameWidths!.get(key)!;
        if (checkNames) bubbles.push({ key, label, x, y, radius: opacity < 0.05 ? -NAME_HEIGHT : radius, width, named: label && base >= 35 ? named * opacity : 0 });
      });

      // Names need room: only under the larger avatars, and only while no avatar or larger person's name is in the way.
      // One that is hidden needs a little more room to come back, so it does not flicker. They fade, so now and then is enough.
      const shown: { x: number; y: number; width: number }[] = [];
      for (const person of bubbles.sort((a, b) => b.radius - a.radius)) {
        namesAt = now;
        const { key, label, x, width } = person;
        const y = person.y + person.radius + NAME_HEIGHT / 2;
        const gap = names.current.has(key) ? 0 : 5;
        const free = person.named > 0
          && shown.every(o => Math.abs(o.x - x) > (o.width + width) / 2 + gap || Math.abs(o.y - y) > NAME_HEIGHT + gap)
          && bubbles.every(o => o === person || Math.hypot(
            Math.max(0, Math.abs(o.x - x) - width / 2), Math.max(0, Math.abs(o.y - y) - NAME_HEIGHT / 2)) > o.radius + gap);
        if (free) {
          names.current.add(key);
          shown.push({ x, y, width });
        } else names.current.delete(key);
        if (label) put(label, "opacity", free ? String(person.named) : "0");
      }

      const angle = leaving !== null ? leaving * morph : won || spinning ? turn + rotation.current : UP * morph;
      const part = ease(turning), { from: old } = look.current;
      const goal = iconStrokes(look.current.shape, morph, HUB, POINTER);
      const strokes = old && part < 1 ? mixStrokes(old.strokes, goal, part) : goal;
      const y = old && part < 1 ? old.y + (iconY - old.y) * part : iconY;
      look.current.now = { strokes, y };
      const path = strokesPath(strokes);
      if (drawnIcon !== path) {
        drawnIcon = path;
        waves.current?.setAttribute("d", path);
      }
      // Neither shows the lines it came from: the pad has gaps, and QR codes move away from them.
      if (waves.current) waves.current.style.opacity = look.current.kept ? "0" : wideShape ? (1 - clamp(part * 2 - 1)).toFixed(2) : "";
      // From one QR code to two and back, they move by themselves and stay in sight.
      const come = look.current.kept ? 1 : part;
      if (lines.current) put(lines.current, "opacity", come.toFixed(2));
      if (card.current) {
        // Never quite 0: the browser then has its picture ready before it shows.
        put(card.current, "opacity", Math.max(0.01, clamp(come * 2 - 1)).toFixed(2));
        put(card.current, "transform", `translateY(${((y - iconY) * unit).toFixed(1)}px) scale(${come < 0.5 ? 1 : (0.5 + 0.5 * come).toFixed(3)})`);
      }
      // The icon's arcs stretch into the pointer, its hub grows around their ends, and opens up at the end for the winner.
      const body = ease(clamp((morph - 0.45) / 0.55));
      const hub = HUB * body + (WINNER_HUB - HUB) * open;
      const tip = hub + (POINTER - hub) * body;
      // Moved as a whole, which draws nothing again: while the pointer spins its shape stays the same.
      if (art.current) put(art.current, "transform", `translateY(${(y * (1 - morph) * unit).toFixed(2)}px) rotate(${(angle * 360 / TURN).toFixed(2)}deg)`);
      if (shape !== `${morph} ${open}`) {
        shape = `${morph} ${open}`;
        dial.current?.setAttribute("d", dialPath(hub, tip));
        pivot.current?.setAttribute("r", String(11 * body * (1 - open)));
        waves.current?.setAttribute("visibility", morph === 1 ? "hidden" : "visible");
        waves.current?.style.setProperty("--dial", `${morph * 100}%`);
      }
      if (prompt.current) put(prompt.current, "opacity", String(promptOpacity));
      if (result.current) put(result.current, "opacity", String(resultOpacity));
      // With reduced motion there is nothing left to move once all are in place: rest until something changes.
      if (glide) timer = window.setTimeout(wakeUp, GOAL_MS);
      else if (moving) wakeUp();
    };
    const wakeUp = () => {
      clearTimeout(timer);
      frame ||= requestAnimationFrame(step);
    };
    wake.current = wakeUp;
    redraw.current = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      step(performance.now());
    };
    const observer = new ResizeObserver(() => wake.current());
    observer.observe(ring.current!);
    window.addEventListener("resize", wakeUp);
    return () => {
      redraw.current = () => {};
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", wakeUp);
    };
  }, [members, seats, draw, hidden, onDrawEnd]);

  // Draws what changed. The icon's place depends on the lines under it, which may have too. Before the browser paints, so new lines fade in.
  useLayoutEffect(() => redraw.current());

  // Drag a bubble away, one per finger; let go, it drifts back to the circle.
  const pointAt = (e: Pick<PointerEvent, "currentTarget" | "clientX" | "clientY">) => {
    const box = e.currentTarget.getBoundingClientRect();
    const unit = box.width / BOX;
    return { x: (e.clientX - box.left - box.width / 2) / unit, y: (e.clientY - box.top - box.height / 2) / unit };
  };
  const onPointerDown = (e: PointerEvent) => {
    if (draw) stay.current.tapped = true;
    const id = (e.target as Element).closest<HTMLElement>("[data-person]")?.dataset.person;
    if (!id || !places.current.has(id) || places.current.get(id)!.poppedAt !== undefined || draw || [...grabs.current.values()].some(grab => grab.id === id)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const finger = pointAt(e);
    // Where it is on screen: it may be gliding.
    const bubble = avatars.current.get(id)!.getBoundingClientRect();
    const { x, y } = pointAt({ currentTarget: e.currentTarget, clientX: bubble.left + bubble.width / 2, clientY: bubble.top + bubble.height / 2 });
    grabs.current.set(e.pointerId, { id, x, y, dx: x - finger.x, dy: y - finger.y });
    wake.current();
  };
  const onPointerMove = (e: PointerEvent) => {
    const grab = grabs.current.get(e.pointerId);
    if (!grab) return;
    const { x, y } = pointAt(e);
    grab.x = x + grab.dx;
    grab.y = y + grab.dy;
    wake.current();
  };
  const burst = ({ x, y }: { x: number; y: number }, unit: number) => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    Array.from(drops.current!.children).forEach((drop, i) => {
      const angle = (i / DROPS) * TURN, at = (out: number) => `translate(${(x + out * Math.cos(angle)) * unit}px, ${(y + out * Math.sin(angle)) * unit}px)`;
      drop.animate([
        { transform: `${at(30)} scale(1)`, opacity: 1, offset: 0 },
        { transform: `${at(i % 2 ? 85 : 65)} scale(0.3)`, opacity: 0, offset: 1 },
      ], { duration: 450, easing: "ease-out" });
    });
  };
  const onPointerUp = (e: PointerEvent) => {
    const grab = grabs.current.get(e.pointerId);
    if (!grab) return;
    grabs.current.delete(e.pointerId);
    const place = places.current.get(grab.id);
    if (place && e.type === "pointerup" && Math.hypot(e.clientX, e.clientY) < CORNER_PX) {
      // Where the finger let go, which the last frame may not have seen.
      const finger = pointAt(e), x = finger.x + grab.dx, y = finger.y + grab.dy;
      const at = Math.atan2(y, x) - rotation.current, out = Math.hypot(x, y);
      Object.assign(place, { x: out * Math.cos(at), y: out * Math.sin(at), poppedAt: performance.now() });
      loose.current.delete(grab.id);
      burst({ x, y }, e.currentTarget.clientWidth / BOX);
      onPop(grab.id);
    } else loose.current.add(grab.id);
    wake.current();
  };

  return (
    <Box
      ref={ring}
      position="relative"
      // Its bubbles stay under the draw menu.
      isolation="isolate"
      flexShrink={0}
      w="min(640px, 86vw, 78vh)"
      aspectRatio={1}
      containerType="inline-size"
      touchAction="none"
      // A long press would offer an image or web search, which leaves the kiosk.
      userSelect="none"
      css={{ WebkitTouchCallout: "none" }}
      onContextMenu={e => e.preventDefault()}
      onDragStart={e => e.preventDefault()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onLostPointerCapture={onPointerUp}
    >
      {members.map(person => (
        <Person key={person.id} id={person.id} name={person.name} image={person.image} present={!!person.inTime} large={!!seats.get(person.id)?.large} rank={person.rank}
          avatars={avatars} labels={labels} />
      ))}

      <Box ref={drops} position="absolute" left="50%" top="50%" pointerEvents="none" aria-hidden>
        {Array.from({ length: DROPS }, (_, i) => (
          <Box key={i} position="absolute" boxSize="10px" m="-5px" rounded="full" bg="colorPalette.solid" opacity={0} />
        ))}
      </Box>
      <Box ref={art} position="absolute" inset="19%" willChange="transform" color={tone ?? "fg.muted"} transition="color 0.2s" pointerEvents="none">
        <svg viewBox={`${-BOX * 0.31} ${-BOX * 0.31} ${BOX * 0.62} ${BOX * 0.62}`} aria-hidden>
          <Box asChild fill="colorPalette.solid"><path ref={dial} /></Box>
          <Box asChild fill="bg"><circle ref={pivot} /></Box>
          <Box asChild stroke="color-mix(in srgb, {colors.colorPalette.solid} var(--dial), currentColor)">
            <path ref={waves} fill="none" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
          </Box>
        </svg>
      </Box>
      <Center ref={prompt} willChange="opacity" pointerEvents="none" position="absolute" inset={cardContent ? "13%" : "29%"} flexDirection="column" gap="1.6cqw" textAlign="center">
        <Box ref={icon} flexShrink={0} w={iconShape === "pad" ? "37cqw" : `${(isQr(iconShape) ? QR_SIZE : PROMPT_ICON) / BOX * 100}cqw`}
          aspectRatio={iconShape === "pad" ? undefined : "1"}>
          {cardContent && <Box ref={card} pointerEvents="auto" willChange="opacity, transform" style={{ opacity: 0 }}>{cardContent}</Box>}
        </Box>
        <Stack ref={lines} willChange="opacity" align="center" gap="1.6cqw">{children}</Stack>
      </Center>
      <Center ref={result} willChange="opacity" pointerEvents="none" position="absolute" inset="31%" flexDirection="column" textAlign="center" color="colorPalette.contrast" aria-live="polite" style={{ opacity: 0 }}>
        {draw && <>
          <Text fontSize="3.4cqw" mb="1.4cqw">{t("draw.winner")}</Text>
          <UserAvatar name={draw.people[draw.winner].name} image={draw.people[draw.winner].image} size="2xl" rank={draw.people[draw.winner].rank} />
          <Text mt="1cqw" fontSize="6cqw" lineHeight="1.2" fontWeight="semibold" lineClamp={2}>{draw.people[draw.winner].name}</Text>
        </>}
      </Center>
    </Box>
  );
}
