"use client";
import { PointerEvent, ReactNode, useLayoutEffect, useRef, useState } from "react";

import { Box, Center, Text } from "@chakra-ui/react";

import UserAvatar from "@/components/user/UserAvatar";
import { KioskClockedInDTO } from "@/lib/data/kiosk-dto";

const TURN_MS = 90_000;
const TURN = `spin ${TURN_MS}ms linear infinite`;
// The avatar is drawn at its own `2xl` size, 4rem, with its rank halo and medal, and scaled to fit.
const AVATAR_REM = 4;

/**
 * Everyone clocked in, on a slowly turning circle around `children`. The circle keeps its size; more people make the
 * avatars smaller, and names stay upright as it turns.
 */
export default function ClockedInRing(props: { people: KioskClockedInDTO[]; children: ReactNode }) {
  const { people, children } = props;
  const count = people.length;
  // Each avatar's width in % of the circle: about half its share of the edge, at most 12%.
  const size = Math.min(12, (Math.PI * 100 / count) * 0.5);
  const radius = 50 - size * 0.75;
  const ring = useRef<HTMLDivElement>(null);
  const [measure, setMeasure] = useState({ ringPx: 0, avatarPx: 64 });
  const scale = (measure.ringPx * size) / 100 / measure.avatarPx;

  useLayoutEffect(() => {
    const element = ring.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setMeasure({
      ringPx: entry.contentRect.width,
      avatarPx: AVATAR_REM * parseFloat(getComputedStyle(document.documentElement).fontSize),
    }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Someone who arrives while the circle is turning must start their counter-turn at the circle's angle, or they'd
  // stay tilted. Wait until the turn has started: before that its start time is null, which would stop the counter-turns.
  useLayoutEffect(() => {
    const element = ring.current;
    const [turn] = element?.getAnimations() ?? [];
    if (!turn) return;
    let current = true;
    void turn.ready.then(() => {
      if (!current) return;
      element!.getAnimations({ subtree: true }).forEach(animation => {
        if (animation === turn) return;
        // While someone holds the circle it is paused, with no start time.
        if (turn.startTime === null) {
          animation.pause();
          animation.currentTime = turn.currentTime;
        } else animation.startTime = turn.startTime;
      });
    });
    return () => { current = false; };
  }, [people]);

  // Drag the circle to turn it by hand: every turn (the circle's and the names' counter-turns) moves together.
  const grab = useRef<{ id: number; angle: number } | null>(null);
  const angleOf = (e: PointerEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.atan2(e.clientY - box.top - box.height / 2, e.clientX - box.left - box.width / 2);
  };
  const turns = () => (ring.current?.getAnimations({ subtree: true }) ?? [])
    .filter(turn => turn instanceof CSSAnimation && turn.animationName === "spin");
  // One finger at a time.
  const onPointerDown = (e: PointerEvent) => {
    if (grab.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    grab.current = { id: e.pointerId, angle: angleOf(e) };
    turns().forEach(turn => turn.pause());
  };
  const onPointerMove = (e: PointerEvent) => {
    if (grab.current?.id !== e.pointerId) return;
    const angle = angleOf(e);
    const step = Math.atan2(Math.sin(angle - grab.current.angle), Math.cos(angle - grab.current.angle));
    grab.current.angle = angle;
    turns().forEach(turn => {
      const ms = Number(turn.currentTime ?? 0) + (step / (2 * Math.PI)) * TURN_MS;
      turn.currentTime = ((ms % TURN_MS) + TURN_MS) % TURN_MS;
    });
  };
  const onPointerUp = (e: PointerEvent) => {
    if (grab.current?.id !== e.pointerId) return;
    grab.current = null;
    turns().forEach(turn => turn.play());
  };

  return (
    <Box
      position="relative"
      flexShrink={0}
      w="min(640px, 86vw, 84vh)"
      aspectRatio={1}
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
      <Box ref={ring} position="absolute" inset={0} animation={TURN} _motionReduce={{ animation: "none" }}>
        {people.map((person, i) => {
          const angle = (2 * Math.PI * i) / count;
          return (
            <Box
              key={`${person.name}-${person.inTime.toISOString()}`}
              position="absolute"
              left={`${50 + radius * Math.sin(angle)}%`}
              top={`${50 - radius * Math.cos(angle)}%`}
              w={`${size}%`}
              aspectRatio={1}
              transform="translate(-50%, -50%)"
            >
              <Box animation={TURN} animationDirection="reverse" _motionReduce={{ animation: "none" }} w="full" h="full">
                <Box
                  position="absolute"
                  left="50%"
                  top="50%"
                  w={`${AVATAR_REM}rem`}
                  transform={`translate(-50%, -50%) scale(${scale})`}
                >
                  <UserAvatar name={person.name} image={person.image} size="2xl" rank={person.rank} />
                  {/* Past this many, names would run into each other; the avatars' initials remain. */}
                  {count <= 16 && (
                    <Text position="absolute" left="50%" transform="translateX(-50%)" whiteSpace="nowrap" fontSize="sm" mt={1}>
                      {person.name}
                    </Text>
                  )}
                </Box>
              </Box>
            </Box>
          );
        })}
      </Box>
      <Center position="absolute" inset={`${size * 1.6}%`} flexDirection="column" gap={4} textAlign="center">{children}</Center>
    </Box>
  );
}
