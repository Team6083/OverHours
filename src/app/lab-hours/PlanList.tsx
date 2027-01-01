"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Button, Card, Stack, Text } from "@chakra-ui/react";

import { addDays, shortDate, weekStartOf } from "@/lib/attendance";
import type { PlanSummary } from "@/lib/lab-hours";

/** Every repeated schedule and one-day change from today on. */
export default function PlanList({ plans, today, status, open }: {
  plans: PlanSummary[]; today: string; status: (value: PlanSummary["status"]) => ReactNode; open: (plan: PlanSummary) => void;
}) {
  const t = useTranslations("LabHours");
  const format = useFormatter();
  const weekday = (day: number) =>
    format.dateTime(new Date(addDays(weekStartOf(today), day)), { timeZone: "UTC", weekday: "short" });

  return <Card.Root size="sm">
    <Card.Header><Card.Title>{t("listing")}</Card.Title></Card.Header>
    <Card.Body>
      <Stack gap={1} maxH="14rem" overflowY="auto">
        {!plans.length && <Text fontSize="sm" color="fg.muted">{t("none")}</Text>}
        {plans.map(plan => <Button key={plan.id} size="sm" variant="ghost" h="auto" py={2} px={2} gap={3}
          justifyContent="start" textAlign="start" flexShrink={0} onClick={() => open(plan)}>
          {status(plan.status)}
          <Stack gap={0} minW={0} flex={1}>
            <Text truncate>
              {[(plan.layer === "single" ? shortDate(plan.date) + " " : "") + plan.weekdays.map(weekday).join(" "),
                plan.opens && plan.opens + "–" + plan.closes, plan.note].filter(Boolean).join(" · ")}
            </Text>
            <Text truncate fontSize="xs" color="fg.muted" fontWeight="normal">
              {t(plan.layer)}{plan.layer !== "single" && " · " + (plan.end ? t("remaining", { date: shortDate(plan.end), count: plan.count! }) : t("noEnd"))}
            </Text>
          </Stack>
        </Button>)}
      </Stack>
    </Card.Body>
  </Card.Root>;
}
