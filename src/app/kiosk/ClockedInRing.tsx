"use client";
import { useTranslations } from "next-intl";
import { PointerEvent, ReactNode, useEffect, useMemo, useRef } from "react";

import { Box, Center, Text } from "@chakra-ui/react";

import UserAvatar from "@/components/user/UserAvatar";
import { KioskClockedInDTO } from "@/lib/data/kiosk-dto";
import { angleBetween, BOX, circleAngles, dialPath, HOLE, pattern, stopAngle, wavesPath } from "./ring-layout";

/** `people` as they were when the draw started, so someone tapping in or out meanwhile changes nothing. */
export type Draw = { people: KioskClockedInDTO[]; winner: number; startedAt: number };

const TURN = 2 * Math.PI;
const UP = -TURN / 4;
const TURN_MS = 90_000;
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
const PROMPT_ICON = 72;
const HUB = 42;
const WINNER_HUB = 134;
const POINTER = 189;

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const ease = (n: number) => (n < 0.5 ? 4 * n ** 3 : 1 - (2 - 2 * n) ** 3 / 2);

export const personKey = (person: KioskClockedInDTO) => `${person.name}-${person.inTime.toISOString()}`;

/**
 * Everyone clocked in, on a slowly turning pattern of dots around `children`. During a `draw` they gather into an even
 * circle, and the NFC icon becomes a dial that spins and stops at the winner.
 */
export default function ClockedInRing(props: {
  people: KioskClockedInDTO[];
  draw: Draw | null;
  onDrawEnd: () => void;
  children: ReactNode;
}) {
  const { draw, onDrawEnd, children } = props;
  const t = useTranslations("Kiosk");
  const people = draw?.people ?? props.people;
  const count = people.length;
  const { spots, dots, angles } = useMemo(() => {
    const { people: spots, dots } = pattern(count);
    return { spots, dots, angles: circleAngles(spots) };
  }, [count]);

  const ring = useRef<HTMLDivElement>(null);
  const icon = useRef<HTMLDivElement>(null);
  const dial = useRef<SVGPathElement>(null);
  const waves = useRef<SVGPathElement>(null);
  const pivot = useRef<SVGCircleElement>(null);
  const filler = useRef<SVGGElement>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const avatars = useRef(new Map<string, HTMLDivElement>());
  const places = useRef(new Map<string, { x: number; y: number; size: number }>());
  const rotation = useRef(0);
  const grab = useRef<{ id: number; angle: number } | null>(null);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const keys = people.map(personKey);
    const circleSize = Math.min(76, (TURN * CIRCLE_RADIUS / count) * 0.62);
    for (const key of places.current.keys()) if (!keys.includes(key)) places.current.delete(key);

    // A card's result covers the circle for a moment. The draw goes on by the clock, but its winner waits to be seen.
    const mountedAt = performance.now();
    const revealAt = draw && (revealed.get(draw) ?? (still.matches ? mountedAt : Math.max(draw.startedAt + REVEAL_MS, mountedAt)));
    const target = draw ? angles[draw.winner] : 0;
    let from: number | null = null;
    let last = mountedAt;
    let frame = 0;
    let timer = 0;

    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      const elapsed = Math.min(50, now - last);
      last = now;
      const box = ring.current;
      if (!box?.clientWidth) {
        // Hidden on a phone: only look now and then whether it shows.
        cancelAnimationFrame(frame);
        timer = window.setTimeout(() => { frame = requestAnimationFrame(step); }, 500);
        return;
      }
      const unit = box.clientWidth / BOX;

      let circle = 0, morph = 0, open = 0, promptOpacity = 1, resultOpacity = 0, spinning = false, won = 0;
      let turn = 0; // The pointer's angle on the circle, so it stays true while the circle turns or is dragged.
      if (draw && revealAt !== null) {
        const ms = Math.max(now - revealAt + REVEAL_MS, still.matches ? REVEAL_MS : 0);
        const spin = ms - GATHER_MS, winner = spin - SPIN_MS, back = still.matches && winner > WINNER_MS ? SCATTER_MS : winner - WINNER_MS;
        if (winner > 2000 && !revealed.has(draw)) revealed.set(draw, revealAt);
        if (back >= SCATTER_MS) {
          onDrawEnd();
          cancelAnimationFrame(frame);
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
            open = still.matches ? 1 : ease(clamp(winner / 500));
            resultOpacity = still.matches ? 1 : clamp((winner - 250) / 300);
          }
          if (back > 0) {
            const part = back / SCATTER_MS;
            circle = won = 1 - ease(clamp((part - 0.15) / 0.85));
            morph = open = 1 - ease(clamp(part / 0.75));
            promptOpacity = clamp((part - 0.7) / 0.3);
            resultOpacity = 1 - clamp(part / 0.25);
          }
        }
      }

      if (!still.matches && !grab.current && !won) rotation.current += (elapsed / TURN_MS) * TURN;
      const follow = still.matches ? 1 : 1 - 0.004 ** (elapsed / 1000);

      keys.forEach((key, i) => {
        const element = avatars.current.get(key);
        if (!element) return;
        const spot = spots[i];
        const place = places.current.get(key) ?? { x: spot.x * 1.3, y: spot.y * 1.3, size: 0 };
        place.x += (spot.x - place.x) * follow;
        place.y += (spot.y - place.y) * follow;
        place.size += (spot.size - place.size) * follow;
        places.current.set(key, place);

        const angle = Math.atan2(place.y, place.x);
        const out = Math.max(HOLE + place.size / 2, Math.hypot(place.x, place.y));
        const distance = out + (CIRCLE_RADIUS - out) * circle;
        const at = angle + angleBetween(angles[i], angle) * circle + rotation.current;
        let size = place.size + (circleSize - place.size) * circle;
        let ringed = 0, opacity = 1, named = 1;
        if (spinning) {
          const near = clamp(1 - Math.abs(angleBetween(turn, angles[i])) / ((TURN / count) * 0.75));
          size *= 1 + 0.18 * near;
          ringed = near > 0.45 ? 1 : 0;
        } else if (won) {
          if (i === draw?.winner) {
            ringed = won;
            size *= 1 + 0.3 * won;
            named = 1 - won; // It is in the middle.
          } else opacity = 1 - 0.6 * won;
        }
        const scale = Math.max(0.01, (size * unit) / (AVATAR_REM * rem));
        element.style.transform = `translate(-50%, -50%) translate(${(distance * Math.cos(at) * unit).toFixed(2)}px, ${(distance * Math.sin(at) * unit).toFixed(2)}px) scale(${scale.toFixed(4)})`;
        element.style.opacity = String(opacity);
        element.style.setProperty("--scale", scale.toFixed(4));
        element.style.setProperty("--ringed", String(ringed));
        // Names need room: only under the larger avatars.
        element.style.setProperty("--name", String(clamp((size - 40) / 4) * named));
      });

      if (icon.current && prompt.current) {
        const y = (prompt.current.offsetTop + icon.current.offsetTop + icon.current.offsetHeight / 2 - box.clientHeight / 2) / unit;
        const angle = won === 1 || spinning ? turn + rotation.current
          : (draw && from !== null ? angleBetween(target + rotation.current, 0) : UP) * morph;
        const place = `translate(0 ${(y * (1 - morph)).toFixed(2)}) rotate(${(angle * 360 / TURN).toFixed(2)})`;
        // The icon's arcs stretch into the pointer, its hub grows around their ends, and opens up at the end for the winner.
        const body = ease(clamp((morph - 0.45) / 0.55));
        const hub = HUB * body + (WINNER_HUB - HUB) * open;
        const tip = hub + (POINTER - hub) * body;
        dial.current?.setAttribute("transform", place);
        dial.current?.setAttribute("d", dialPath(hub, tip));
        pivot.current?.setAttribute("transform", place);
        pivot.current?.setAttribute("r", String(11 * body * (1 - open)));
        waves.current?.setAttribute("transform", place);
        waves.current?.setAttribute("d", wavesPath(morph, HUB, POINTER));
        waves.current?.setAttribute("visibility", morph === 1 ? "hidden" : "visible");
        waves.current?.style.setProperty("--dial", `${morph * 100}%`);
      }
      filler.current?.setAttribute("transform", `rotate(${(rotation.current * 360 / TURN).toFixed(3)}) scale(${(1 - 0.3 * circle).toFixed(3)})`);
      filler.current?.setAttribute("opacity", String(1 - circle));
      if (prompt.current) prompt.current.style.opacity = String(promptOpacity);
      if (result.current) result.current.style.opacity = String(resultOpacity);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [people, count, spots, angles, draw, onDrawEnd]);

  // Drag the circle to turn it by hand, one finger at a time.
  const angleOf = (e: PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.atan2(e.clientY - box.top - box.height / 2, e.clientX - box.left - box.width / 2);
  };
  const onPointerDown = (e: PointerEvent) => {
    if (grab.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { id: e.pointerId, angle: angleOf(e) };
  };
  const onPointerMove = (e: PointerEvent) => {
    if (grab.current?.id !== e.pointerId) return;
    const angle = angleOf(e);
    rotation.current += angleBetween(angle, grab.current.angle);
    grab.current.angle = angle;
  };
  const onPointerUp = (e: PointerEvent) => {
    if (grab.current?.id === e.pointerId) grab.current = null;
  };

  return (
    <Box
      ref={ring}
      position="relative"
      flexShrink={0}
      w="min(640px, 86vw, 78vh)"
      aspectRatio={1}
      containerType="inline-size"
      touchAction="none"
      cursor="grab"
      // A long press would offer an image or web search, which leaves the kiosk.
      userSelect="none"
      css={{ WebkitTouchCallout: "none" }}
      onContextMenu={e => e.preventDefault()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onLostPointerCapture={onPointerUp}
    >
      {people.map(person => {
        const key = personKey(person);
        return (
          <Box
            key={key}
            ref={(element: HTMLDivElement | null) => {
              if (element) avatars.current.set(key, element);
              else avatars.current.delete(key);
            }}
            position="absolute"
            left="50%"
            top="50%"
            w={`${AVATAR_REM}rem`}
            style={{ transform: "scale(0)" }}
          >
            <UserAvatar name={person.name} image={person.image} size="2xl" rank={person.rank} />
            <Box position="absolute" inset="-6px" rounded="full" borderWidth="4px" borderColor="colorPalette.solid" opacity="var(--ringed)" />
            <Text
              position="absolute"
              left="50%"
              top="100%"
              transform="translateX(-50%) scale(calc(1 / var(--scale)))"
              transformOrigin="top"
              maxW="calc(var(--scale) * 5.6rem)"
              truncate
              fontSize="sm"
              opacity="var(--name)"
            >
              {person.name}
            </Text>
          </Box>
        );
      })}

      <Box asChild position="absolute" inset={0} color="fg.muted" pointerEvents="none">
        <svg viewBox={`${-BOX / 2} ${-BOX / 2} ${BOX} ${BOX}`} aria-hidden>
          <Box asChild fill="border.emphasized">
            <g ref={filler}>{dots.map(dot => <circle key={`${dot.x} ${dot.y}`} cx={dot.x} cy={dot.y} r={dot.size / 2} />)}</g>
          </Box>
          <Box asChild fill="colorPalette.solid"><path ref={dial} /></Box>
          <Box asChild fill="bg"><circle ref={pivot} /></Box>
          <Box asChild stroke="color-mix(in srgb, {colors.colorPalette.solid} var(--dial), currentColor)">
            <path ref={waves} fill="none" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
          </Box>
        </svg>
      </Box>
      <Center ref={prompt} position="absolute" inset="29%" flexDirection="column" gap="1.6cqw" textAlign="center">
        <Box ref={icon} boxSize={`${PROMPT_ICON / BOX * 100}cqw`} flexShrink={0} />
        {children}
      </Center>
      <Center ref={result} position="absolute" inset="31%" flexDirection="column" textAlign="center" color="colorPalette.contrast" aria-live="polite" style={{ opacity: 0 }}>
        {draw && <>
          <Text fontSize="3.4cqw" mb="1.4cqw">{t("draw.winner")}</Text>
          <UserAvatar name={draw.people[draw.winner].name} image={draw.people[draw.winner].image} size="2xl" rank={draw.people[draw.winner].rank} />
          <Text mt="1cqw" fontSize="6cqw" lineHeight="1.2" fontWeight="semibold" lineClamp={2}>{draw.people[draw.winner].name}</Text>
        </>}
      </Center>
    </Box>
  );
}
