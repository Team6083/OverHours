import { ComponentProps } from "react";

import { Avatar, Box } from "@chakra-ui/react";
import { MemberAvatar } from "@team6083/ui";

import { RankHalo, RankMedal } from "./RankMedal";

/** Every user avatar in the app: the team's MemberAvatar (one palette per name, initials as the fallback) with a crown for 1st place and a medal for 2nd and 3rd, inside a ring of the same colour. */
export default function UserAvatar(props: {
  name: string;
  image?: string | null;
  size: ComponentProps<typeof Avatar.Root>["size"];
  rank?: number;
  /** Off where avatars overlap, since the ring would cover its neighbours. */
  halo?: boolean;
  /** The ring's thickness, in % of the avatar. */
  haloWidth?: number;
}) {
  const { name, image, size, rank, halo = true, haloWidth } = props;

  return (
    <Box position="relative" flexShrink={0}>
      <MemberAvatar name={name} image={image} size={size} />
      {halo && <RankHalo rank={rank} width={haloWidth} />}
      <RankMedal rank={rank} size={size} />
    </Box>
  );
}
