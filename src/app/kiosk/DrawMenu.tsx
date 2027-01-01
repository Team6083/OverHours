"use client";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { Box, Button, HStack, IconButton, Stack, Text } from "@chakra-ui/react";
import { LuChevronDown, LuChevronRight } from "react-icons/lu";

import { DrawTeamDTO, KioskMemberDTO } from "@/lib/data/kiosk-dto";
import { teamDisplayName } from "@/lib/team-names";
import { buildTeamTree, TeamTreeNode } from "@/lib/team-tree";

type Group = DrawTeamDTO & { people: KioskMemberDTO[] };

/**
 * Who to draw from: everyone, or a team, with its sub-teams under it. Not a Chakra menu: that would take the
 * keyboard, and a card reader types into the kiosk's hidden input.
 */
export default function DrawMenu(props: { people: KioskMemberDTO[]; onSelect: (people: KioskMemberDTO[]) => void }) {
  const { people, onSelect } = props;
  const t = useTranslations("Kiosk.draw");
  const locale = useLocale();
  const [folded, setFolded] = useState<string[]>([]);

  const groups = new Map<string, Group>();
  for (const person of people) {
    for (const team of person.drawTeams ?? []) {
      const group = groups.get(team.id) ?? { ...team, people: [] };
      group.people.push(person);
      groups.set(team.id, group);
    }
  }

  const sorted = Array.from(groups.values())
    .sort((a, b) => teamDisplayName(a, locale).localeCompare(teamDisplayName(b, locale), locale));

  const row = (name: string, from: KioskMemberDTO[]) => (
    <Button flex="1" variant="ghost" justifyContent="space-between" gap={6} disabled={from.length < 2} onClick={() => onSelect(from)}>
      {name}<Text as="span" color="fg.muted" fontVariantNumeric="tabular-nums">{from.length}</Text>
    </Button>
  );
  const branch = (group: TeamTreeNode<Group>) => {
    const name = teamDisplayName(group, locale);
    const expanded = !folded.includes(group.id);
    return (
      <Box key={group.id}>
        <HStack gap={0}>
          {row(name, group.people)}
          {group.children.length > 0 ? (
            <IconButton variant="ghost" aria-label={t("subTeams", { team: name })} aria-expanded={expanded}
              onClick={() => setFolded(ids => expanded ? [...ids, group.id] : ids.filter(id => id !== group.id))}>
              {expanded ? <LuChevronDown /> : <LuChevronRight />}
            </IconButton>
          ) : <Box w="10" flexShrink={0} />}
        </HStack>
        {expanded && <Stack gap={0} ms={4} ps={1} borderStartWidth="1px">{group.children.map(branch)}</Stack>}
      </Box>
    );
  };

  return (
    <Stack position="absolute" bottom="calc(100% + 0.5rem)" right={0} w="max-content" minW="56" maxH="70vh" overflowY="auto"
      p={2} gap={0} bg="bg.panel" borderWidth="1px" rounded="l3" shadow="lg">
      <Text px={4} py={1} fontSize="sm" color="fg.muted">{t("who")}</Text>
      <HStack gap={0}>{row(t("everyone"), people)}<Box w="10" flexShrink={0} /></HStack>
      {buildTeamTree(sorted).map(branch)}
    </Stack>
  );
}
