"use client";
import { useTranslations } from "next-intl";
import { IconType } from "react-icons";

import { Badge, Icon } from "@chakra-ui/react";
import { Tooltip } from "@team6083/ui";
import { LuCreditCard, LuGlobe, LuUserCog } from "react-icons/lu";

import { maskUid } from "@/lib/cards";
import { TimeLogDTO } from "@/lib/data/timelog-dto";

const ICONS: Record<NonNullable<TimeLogDTO["inVia"]>, IconType> = { Card: LuCreditCard, Web: LuGlobe, Admin: LuUserCog };

/** How a log was clocked in (and out, when that differs), with the card in the tooltip; nothing on logs from before this was recorded. */
export default function ClockViaBadge(props: { log: Pick<TimeLogDTO, "inVia" | "inCard" | "outVia" | "outCard"> }) {
  const { inVia, inCard, outVia, outCard } = props.log;
  const t = useTranslations("ClockVia");
  if (!inVia) return null;

  const describe = (via: NonNullable<TimeLogDTO["inVia"]>, card?: string) => via === "Card" && card ? t("card", { card: maskUid(card) }) : t(via);
  const InIcon = ICONS[inVia];
  const OutIcon = outVia && outVia !== inVia ? ICONS[outVia] : null;
  const tooltip = [t("in", { how: describe(inVia, inCard) }), outVia && t("out", { how: describe(outVia, outCard) })].filter(Boolean).join("\n");

  return (
    <Tooltip content={<span style={{ whiteSpace: "pre-line" }}>{tooltip}</span>}>
      <Badge variant="surface" colorPalette="gray">
        <Icon><InIcon /></Icon>{t(inVia)}
        {OutIcon && <>→<Icon><OutIcon /></Icon>{t(outVia!)}</>}
      </Badge>
    </Tooltip>
  );
}
