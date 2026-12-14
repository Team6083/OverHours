"use client";
import { useTranslations } from "next-intl";
import { IconType } from "react-icons";

import { Badge, HStack, Icon } from "@chakra-ui/react";
import { Tooltip } from "@team6083/ui";
import { LuCreditCard, LuGlobe, LuUserCog } from "react-icons/lu";

import { maskUid } from "@/lib/cards";
import { TimeLogDTO } from "@/lib/data/timelog-dto";

type Via = NonNullable<TimeLogDTO["inVia"]>;
const ICONS: Record<Via, IconType> = { Card: LuCreditCard, Web: LuGlobe, Admin: LuUserCog };

/** How a log was clocked in, and out, one badge each; the card's number is in the tooltip. Nothing on older logs. */
export default function ClockViaBadge(props: { log: Pick<TimeLogDTO, "status" | "inVia" | "inCard" | "outVia" | "outCard"> }) {
  const { status, inVia, inCard, outCard } = props.log;
  const outVia = status === "DONE" ? props.log.outVia : undefined;
  const t = useTranslations("ClockVia");

  const badge = (direction: "inBadge" | "outBadge", via?: Via, card?: string) => {
    if (!via) return null;
    const ViaIcon = ICONS[via];
    const content = <Badge variant="surface" colorPalette={via === "Card" ? "blue" : "gray"}><Icon><ViaIcon /></Icon>{t(direction, { how: t(via) })}</Badge>;
    return via === "Card" && card ? <Tooltip content={t("card", { card: maskUid(card) })}>{content}</Tooltip> : content;
  };

  if (!inVia && !outVia) return null;
  return (
    <HStack gap={1}>
      {badge("inBadge", inVia, inCard)}
      {badge("outBadge", outVia, outCard)}
    </HStack>
  );
}
