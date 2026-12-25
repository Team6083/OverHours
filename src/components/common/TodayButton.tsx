"use client";

import { useTranslations } from "next-intl";

import { Button } from "@chakra-ui/react";

/** Today in the same place either way: highlighted on today, a button back to today on any other day. */
export function TodayButton(props: { isToday: boolean; onClick: () => void }) {
  const t = useTranslations("Attendance");

  // A button in both states, so it keeps its place and size; on today it is highlighted and disabled.
  return (
    <Button size="xs" variant={props.isToday ? "subtle" : "ghost"} colorPalette={props.isToday ? "brand" : undefined}
      aria-current={props.isToday ? "date" : undefined} disabled={props.isToday} onClick={props.onClick}>
      {t("today")}
    </Button>
  );
}
