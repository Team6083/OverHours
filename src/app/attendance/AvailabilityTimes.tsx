"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { Button, CloseButton, Dialog, HStack, Input, Portal, Stack, Table, Text } from "@chakra-ui/react";
import { LuClock } from "react-icons/lu";

import { availabilityTime, type AvailabilityTime, coverage, type Plan } from "@/lib/availability-times";
import type { BoardDay } from "@/lib/data/attendance-dto";
import { teamDisplayName } from "@/lib/team-names";

function useTimeLabel(value?: AvailabilityTime) {
  const t = useTranslations("Attendance.times");
  if (!value) return "";
  const { arrival, departure } = value;
  if (arrival && departure) return arrival + "–" + departure;
  if (arrival) return t("start", { time: arrival });
  if (departure) return t("end", { time: departure });
  return t("unknown");
}

export function TimeLabel({ value }: { value: AvailabilityTime }) {
  return useTimeLabel(value);
}

export function TimeEditor({ label, value, onChange }: {
  label: string;
  value?: AvailabilityTime;
  onChange: (value: AvailabilityTime) => void;
}) {
  const t = useTranslations("Attendance.times");
  const [draft, setDraft] = useState<AvailabilityTime | null>(null);
  const time = useTimeLabel(value);
  const valid = !draft || availabilityTime.safeParse(draft).success;
  return <Dialog.Root lazyMount unmountOnExit open={draft !== null} size="xs" placement="center"
    onOpenChange={({ open }) => setDraft(open ? value ?? {} : null)}>
    <Dialog.Trigger asChild>
      <Button size="2xs" variant="ghost" gap={1} color={value ? "brand.fg" : "fg.muted"}
        aria-label={[label, t("edit"), time].filter(Boolean).join(" ")} title={t("edit")}>
        <LuClock />{time}
      </Button>
    </Dialog.Trigger>
    <Portal>
      <Dialog.Backdrop />
      <Dialog.Positioner>
        <Dialog.Content>
          <Dialog.Header><Dialog.Title>{label} · {t("edit")}</Dialog.Title></Dialog.Header>
          <Dialog.Body>
            <Stack gap={3}>
              <HStack gap={3}>
                {(["arrival", "departure"] as const).map(field => (
                  <Stack as="label" key={field} flex="1" minW={0} gap={1} fontSize="sm">
                    {t(field)}
                    <Input type="time" size="sm" value={draft?.[field] ?? ""}
                      onChange={e => setDraft({ ...draft, [field]: e.target.value || undefined })} />
                  </Stack>
                ))}
              </HStack>
              <Text fontSize="sm" color={valid ? "fg.muted" : "fg.error"} aria-live="polite">
                {valid ? t("hint") : t("invalid")}
              </Text>
            </Stack>
          </Dialog.Body>
          <Dialog.Footer>
            <Button size="sm" variant="ghost" onClick={() => setDraft({})}>{t("clear")}</Button>
            <Button size="sm" colorPalette="brand" disabled={!valid} onClick={() => {
              if (valid && draft) { onChange(draft); setDraft(null); }
            }}>{t("apply")}</Button>
          </Dialog.Footer>
          <Dialog.CloseTrigger asChild><CloseButton size="sm" /></Dialog.CloseTrigger>
        </Dialog.Content>
      </Dialog.Positioner>
    </Portal>
  </Dialog.Root>;
}

export function TeamCoverage({ day }: { day: BoardDay }) {
  const t = useTranslations("Attendance.times");
  const statusLabel = useTranslations("Attendance.status");
  const locale = useLocale();
  const groups = new Map<string, { name: string; plans: Plan[] }>();
  for (const status of ["WILL_COME", "AVAILABLE"] as const) {
    for (const user of day[status]) {
      const teams = user.teams?.length ? user.teams : [{ id: "", name: t("none") }];
      for (const team of teams) {
        if (!groups.has(team.id)) groups.set(team.id, { name: teamDisplayName(team, locale), plans: [] });
        groups.get(team.id)!.plans.push({ arrival: user.arrival, departure: user.departure, confirmed: status === "WILL_COME" });
      }
    }
  }
  if (!groups.size) return null;
  return <details>
    <summary style={{ cursor: "pointer", fontSize: "0.875rem" }}>{t("coverage")}</summary>
    <Stack gap={4} mt={3}>
      {[...groups].map(([id, { name, plans }]) => {
        const { intervals, unknown } = coverage(plans);
        const rows = intervals.map(r => ({ ...r, label: r.start + "–" + r.end }));
        return <Table.Root key={id} size="sm" aria-label={name}>
          <Table.Header>
            <Table.Row>
              <Table.ColumnHeader title={t("period")}>{name}</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">{statusLabel("WILL_COME")}</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">{statusLabel("AVAILABLE")}</Table.ColumnHeader>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {[...rows, ...(unknown.confirmed + unknown.available ? [{ ...unknown, label: t("unknown") }] : [])].map(row =>
              <Table.Row key={row.label}>
                <Table.Cell>{row.label}</Table.Cell>
                <Table.Cell textAlign="end" color="green.fg">{row.confirmed}</Table.Cell>
                <Table.Cell textAlign="end" color="cyan.fg">{row.available}</Table.Cell>
              </Table.Row>)}
          </Table.Body>
        </Table.Root>;
      })}
    </Stack>
  </details>;
}
