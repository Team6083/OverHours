"use client";
import { useTranslations } from "next-intl";
import { IconType } from "react-icons";

import { Badge, HStack, Icon, Text } from "@chakra-ui/react";
import { Tooltip } from "@team6083/ui";
import { LuGlobe, LuUserCog } from "react-icons/lu";
import { TbCreditCardPay, TbCreditCardRefund } from "react-icons/tb";

import { maskUid } from "@/lib/cards";
import { TimeLogDTO } from "@/lib/data/timelog-dto";

type Via = NonNullable<TimeLogDTO["inVia"]>;
/** For clocking in and out. */
const ICONS: Record<Via, [IconType, IconType]> = {
  Card: [TbCreditCardPay, TbCreditCardRefund],
  Web: [LuGlobe, LuGlobe],
  Admin: [LuUserCog, LuUserCog],
};

/**
 * How a log was clocked in, and out, one badge each. A card tapped on a kiosk shows the kiosk's name, with the rest in the tooltip.
 * Card badges have the colours of the kiosk: green in, blue out. Nothing on older logs.
 */
export default function ClockViaBadge(props: { log: Pick<TimeLogDTO, "status" | "inVia" | "inCard" | "inReader" | "outVia" | "outCard" | "outReader"> }) {
  const { status, inVia, inCard, inReader, outCard, outReader } = props.log;
  const outVia = status === "DONE" ? props.log.outVia : undefined;
  const t = useTranslations("ClockVia");

  const badge = (direction: "inBadge" | "outBadge", via?: Via, card?: string, reader?: string) => {
    if (!via) return null;
    const ViaIcon = ICONS[via][direction === "inBadge" ? 0 : 1];
    const how = t(direction, { how: t(via) });
    const content = (
      <Badge variant="surface" colorPalette={via !== "Card" ? "gray" : direction === "inBadge" ? "green" : "blue"}>
        {reader
          ? <><Icon role="img" aria-label={how}><ViaIcon /></Icon><Text as="span" truncate maxW="32">{reader}</Text></>
          : <><Icon><ViaIcon /></Icon>{how}</>}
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
