"use client";
import { ReactNode } from "react";

import { Box, Center, Text } from "@chakra-ui/react";

import UserAvatar from "@/components/user/UserAvatar";
import { KioskClockedInDTO } from "@/lib/data/kiosk-dto";

const TURN = "spin 90s linear infinite";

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

  return (
    <Box position="relative" flexShrink={0} w="min(640px, 86vw, 84vh)" aspectRatio={1}>
      <Box position="absolute" inset={0} animation={TURN} _motionReduce={{ animation: "none" }}>
        {people.map((person, i) => {
          const angle = (2 * Math.PI * i) / count;
          return (
            <Box
              key={`${person.name}-${person.inTime.toISOString()}`}
              position="absolute"
              left={`${50 + radius * Math.sin(angle)}%`}
              top={`${50 - radius * Math.cos(angle)}%`}
              w={`${size}%`}
              transform="translate(-50%, -50%)"
              containerType="inline-size"
            >
              <Box animation={TURN} animationDirection="reverse" _motionReduce={{ animation: "none" }}>
                <Box aspectRatio={1} css={{ "& > div, & .chakra-avatar__root": { width: "100%", height: "100%" }, "& .chakra-avatar__root": { fontSize: "40cqi" } }}>
                  <UserAvatar name={person.name} image={person.image} size="md" halo={false} />
                </Box>
                {/* Past this many, names would run into each other; the avatars' initials remain. */}
                {count <= 16 && <Text position="absolute" left="50%" transform="translateX(-50%)" whiteSpace="nowrap" fontSize="max(10px, 20cqi)" mt={1}>
                  {person.name}
                </Text>}
              </Box>
            </Box>
          );
        })}
      </Box>
      <Center position="absolute" inset={0} flexDirection="column" gap={4} textAlign="center">{children}</Center>
    </Box>
  );
}
