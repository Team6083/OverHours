"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { Alert, Badge, Button, HStack, IconButton, Stack, Table, Text } from "@chakra-ui/react";
import { toaster, useApiErrorMessage, useAppOutdated } from "@team6083/ui";
import { LuCheck, LuCheckCheck, LuWandSparkles, LuX } from "react-icons/lu";

import { WeekOption } from "@/components/common/WeekControls";
import type { LabDay } from "@/lib/lab-hours";
import { saveLabWeek } from "./week-actions";

const choices = [
  { value: "OPEN", palette: "green", Icon: LuCheckCheck },
  { value: "ON_REQUEST", palette: "cyan", Icon: LuCheck },
  { value: "CLOSED", palette: "red", Icon: LuX },
] as const;
type Status = typeof choices[number]["value"];
export type WeekDraft = Record<string, { expected: Pick<LabDay, "id" | "status"> | null; status: Status }>;

export default function WeekPlan({ editableFrom, days, today, selected, setSelected, label, series, draft, setDraft }: {
  editableFrom: string;
  days: { date: string; row?: LabDay }[]; today: string; selected: string;
  setSelected: (date: string) => void; label: (date: string) => string; series: () => void;
  draft: WeekDraft; setDraft: (draft: WeekDraft) => void;
}) {
  const t = useTranslations("Attendance");
  const hours = useTranslations("LabHours");
  const duty = useTranslations("LabDuties");
  const [pending, transition] = useTransition();
  const outdated = useAppOutdated();
  const message = useApiErrorMessage();
  const [error, setError] = useState("");
  const editable = days.filter(day => day.date >= editableFrom);
  const dirty = Object.keys(draft).length > 0;

  function buttons(dates: typeof days, name: string) {
    return <HStack gap={2} justify="flex-end">
      {choices.map(({ value, palette, Icon }) => {
        const active = dates.length > 0 && dates.every(({ date, row }) => (draft[date]?.status ?? row?.status) === value);
        return <WeekOption key={value} active={active} palette={palette}
          disabled={pending || !dates.length || dates[0].date < editableFrom} aria-pressed={active}
          aria-label={name + " " + hours(value)} title={hours(value)}
          onClick={() => {
            const next = { ...draft };
            for (const { date, row } of dates) {
              const expected = next[date] ? next[date].expected : row ? { id: row.id, status: row.status } : null;
              const unchanged = expected?.status === value && row?.status === value && row.id === expected.id;
              if (active || unchanged) delete next[date];
              else next[date] = { expected, status: value };
            }
            setDraft(next);
          }}>
          <Icon /><Text as="span" hideBelow="md">{hours(value)}</Text>
        </WeekOption>;
      })}
    </HStack>;
  }

  function save() {
    if (!dirty || pending || outdated) return;
    setError("");
    transition(async () => {
      try {
        const result = await saveLabWeek(editable.filter(({ date }) => draft[date]).map(({ date }) => ({
          date, ...draft[date],
        })));
        if (result === "saved" || result === "conflict") setDraft({});
        if (result === "saved") toaster.create({ type: "success", title: hours("saved") });
        else setError(hours(result));
      } catch (e) {
        setError(message(e));
      }
    });
  }

  return <Stack gap={{ base: 2, md: 4 }}>
    <Text fontSize="sm" color="fg.muted" hideBelow="md">{duty("weekHelp")}</Text>
    <Table.Root size={{ base: "sm", md: "md" }}>
      <Table.Body>
        <Table.Row>
          <Table.Cell py={{ base: 1, md: 2 }} fontWeight="semibold">
            <HStack gap={1}>{t("week.all")}
              <IconButton size="2xs" variant="ghost" aria-label={hours("create")} title={hours("create")} onClick={series}>
                <LuWandSparkles />
              </IconButton>
            </HStack>
          </Table.Cell>
          <Table.Cell textAlign="end" py={{ base: 1, md: 2 }}>{buttons(editable, t("week.all"))}</Table.Cell>
        </Table.Row>
        {days.map(day => <Table.Row key={day.date}>
          <Table.Cell py={{ base: 1, md: 2 }}>
            <HStack gap={2}>
              <Button size="sm" variant="plain" height="auto" minW={0} px={0}
                fontWeight={day.date === selected ? "semibold" : "normal"}
                color={day.date === selected ? "brand.fg" : day.date < editableFrom ? "fg.muted" : undefined}
                aria-pressed={day.date === selected} onClick={() => setSelected(day.date)}>
                {label(day.date)}
              </Button>
              {day.date === today && <Badge colorPalette="brand">{t("today")}</Badge>}
            </HStack>
          </Table.Cell>
          <Table.Cell textAlign="end" py={{ base: 1, md: 2 }}>{buttons([day], day.date)}</Table.Cell>
        </Table.Row>)}
      </Table.Body>
    </Table.Root>
    {error && <Alert.Root status="error"><Alert.Indicator /><Alert.Title>{error}</Alert.Title></Alert.Root>}
    <Button width="full" size="xs" variant={dirty ? "solid" : "surface"} colorPalette="brand"
      onClick={save} loading={pending} disabled={!dirty || outdated || !editable.length}>
      {t("week.save")}
    </Button>
  </Stack>;
}
