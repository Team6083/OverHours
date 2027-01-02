"use client";
import { useTranslations } from "next-intl";
import { IconType } from "react-icons";

import { Badge, HStack, Icon, Text } from "@chakra-ui/react";
import { Tooltip } from "@team6083/ui";
import { LuCreditCard, LuGlobe, LuLogIn, LuLogOut, LuUserCog } from "react-icons/lu";

import { maskUid } from "@/lib/cards";
import { TimeLogDTO } from "@/lib/data/timelog-dto";

type Via = NonNullable<TimeLogDTO["inVia"]>;
const ICONS: Record<Via, IconType> = { Card: LuCreditCard, Web: LuGlobe, Admin: LuUserCog };

/**
 * How a log was clocked in, and out, one badge each. A card tapped on a kiosk shows the kiosk's name, with the rest in the tooltip.
 * Nothing on older logs.
 */
export default function ClockViaBadge(props: { log: Pick<TimeLogDTO, "status" | "inVia" | "inCard" | "inReader" | "outVia" | "outCard" | "outReader"> }) {
  const { status, inVia, inCard, inReader, outCard, outReader } = props.log;
  const outVia = status === "DONE" ? props.log.outVia : undefined;
  const t = useTranslations("ClockVia");

  const badge = (direction: "inBadge" | "outBadge", via?: Via, card?: string, reader?: string) => {
    if (!via) return null;
    const ViaIcon = ICONS[via];
    const DirectionIcon = direction === "inBadge" ? LuLogIn : LuLogOut;
    const how = t(direction, { how: t(via) });
    const content = (
      <Badge variant="surface" colorPalette={via === "Card" ? "blue" : "gray"}>
        <Icon><ViaIcon /></Icon>
        {reader ? <>
          <Icon role="img" aria-label={how}><DirectionIcon /></Icon>
          <Text as="span" truncate maxW="32">{reader}</Text>
        </> : how}
      </Badge>
    );
    if (via !== "Card" || !card) return content;
    return <Tooltip content={reader ? `${how} · ${reader} · ${maskUid(card)}` : t("card", { card: maskUid(card) })}>{content}</Tooltip>;
  };

  if (!inVia && !outVia) return null;
  return (
    <HStack gap={1} flexWrap="wrap">
      {badge("inBadge", inVia, inCard, inReader)}
      {badge("outBadge", outVia, outCard, outReader)}
    </HStack>
  );
}
