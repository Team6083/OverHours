"use client";

import { useTranslations } from "next-intl";
import { createContext, useContext, useEffect, useState, useTransition } from "react";

import { Badge, Button, HStack, IconButton, Input, Checkbox, Stack, Text } from "@chakra-ui/react";
import { MemberCombobox, toaster, useApiErrorMessage, useAppOutdated } from "@team6083/ui";
import { LuPlus, LuTrash2, LuX } from "react-icons/lu";

import type { Named } from "@/lib/lab-duties";
import { type Assignment, type DutyPlan, rosterSchema, type ShiftDay, withinHours } from "@/lib/lab-shifts";
import { saveRoster } from "./shift-actions";

export function ShiftList({ day }: { day: ShiftDay }) {
  const t = useTranslations("LabShifts");
  return day.coverage.map(duty => <Stack key={duty.name} gap={1} fontSize="sm" minW={0}>
    <HStack>
      <Text fontWeight="semibold" truncate title={duty.name}>{duty.name}</Text>
      {duty.review && <Badge colorPalette="orange">{t("review")}</Badge>}
    </HStack>
    {duty.lines.map((line, i) => <HStack key={i} gap={2}>
      <Text fontVariantNumeric="tabular-nums" color="fg.muted" flexShrink={0}>{line.start}–{line.end}</Text>
      {line.member && <Text truncate title={line.member}>{line.member}</Text>}
      {line.kind !== "assigned" && <Badge ms="auto" colorPalette={line.kind === "handoff" ? "cyan" : "orange"}>{t(line.kind)}</Badge>}
    </HStack>)}
    {duty.continuous && !day.opens && <Text color="fg.muted" fontSize="xs">{t("untimed")}</Text>}
  </Stack>);
}

export const ShiftDraft = createContext<(dirty: boolean) => void>(() => {});

function ShiftEditor({ day, members, close }: { day: ShiftDay; members: Named[]; close: () => void }) {
  const t = useTranslations("LabShifts");
  const message = useApiErrorMessage();
  const outdated = useAppOutdated();
  const [pending, transition] = useTransition();
  const [snapshot] = useState(day.editor!);
  const fresh = (): DutyPlan => ({
    name: "", continuous: false,
    shifts: [{ start: day.opens ?? "", end: day.closes ?? "", userId: null }],
  });
  const [duties, setDuties] = useState(() => snapshot.duties.length ? snapshot.duties : [fresh()]);
  const [initial] = useState(duties);
  const mark = useContext(ShiftDraft);
  const dirty = JSON.stringify(initial) !== JSON.stringify(duties);
  const attendance = useTranslations("Attendance.week");
  useEffect(() => {
    if (!dirty) return;
    mark(true);
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => { mark(false); window.removeEventListener("beforeunload", warn); };
  }, [dirty, mark]);
  const [error, setError] = useState("");
  const changed = snapshot.revision !== day.editor?.revision;

  function update(index: number, patch: Partial<DutyPlan>) {
    setError("");
    setDuties(duties.map((d, i) => i === index ? { ...d, ...patch } : d));
  }

  function save() {
    const input = { id: day.id, revision: snapshot.revision, duties };
    if (!rosterSchema.safeParse(input).success) return setError(t("invalid"));
    if (!withinHours(day, duties)) return setError(t("outside"));
    transition(async () => {
      try {
        const result = await saveRoster(input);
        if (result !== "saved") return setError(t(result));
        toaster.success({ title: t("saved") });
        close();
      } catch (e) { setError(message(e)); }
    });
  }

  return <Stack gap={3} fontSize="sm">
    {day.coverage.some(d => d.review) && <Text color="orange.fg">{t("reviewHelp")}</Text>}
    <fieldset disabled={pending || changed}>
      <Stack gap={3}>
        {duties.map((d, i) => {
          const patchShift = (index: number, patch: Partial<Assignment>) =>
            update(i, { shifts: d.shifts.map((s, j) => j === index ? { ...s, ...patch } : s) });
          const last = d.shifts[d.shifts.length - 1];
          return <Stack key={i} gap={2} borderWidth="1px" rounded="md" p={3}>
            <HStack>
              <Input size="sm" maxLength={60} aria-label={t("name")} placeholder={t("example")}
                value={d.name} onChange={e => update(i, { name: e.target.value })} />
              <IconButton size="xs" variant="ghost" aria-label={t("removeDuty")}
                onClick={() => { setError(""); setDuties(duties.filter((_, index) => index !== i)); }}><LuTrash2 /></IconButton>
            </HStack>
            <Checkbox.Root size="sm" checked={d.continuous} onCheckedChange={e => update(i, { continuous: e.checked === true })}>
                <Checkbox.HiddenInput />
                <Checkbox.Control />
                <Checkbox.Label>{t("continuous")}</Checkbox.Label>
              </Checkbox.Root>
            {d.continuous && !day.opens && <Text color="fg.muted" fontSize="xs">{t("untimed")}</Text>}
            {d.shifts.map((s, j) => <Stack key={j} gap={1} borderTopWidth="1px" pt={2}>
              <HStack gap={2}>
                {(["start", "end"] as const).map(key => <Stack key={key} flex={1} minW={0} gap={1} as="label">
                  <Text as="span" fontSize="xs" color="fg.muted">{t(key)}</Text>
                  <Input type="time" size="sm" px={1} minW={0} value={s[key]} onChange={e => patchShift(j, { [key]: e.target.value })} />
                </Stack>)}
              </HStack>
              <HStack>
                <Stack flex={1} minW={0} gap={1}>
                  <MemberCombobox members={members} value={s.userId ? [s.userId] : []}
                    placeholder={t("vacant")} onValueChange={e => patchShift(j, { userId: e.value[0] ?? null })} />
                  {s.userId && !members.some(m => m.id === s.userId) && <Text color="orange.fg">{t("missing")}</Text>}
                </Stack>
                {s.userId && <IconButton size="xs" variant="ghost" aria-label={t("vacant")}
                  onClick={() => patchShift(j, { userId: null })}><LuX /></IconButton>}
                {d.shifts.length > 1 && <IconButton variant="ghost" size="xs" aria-label={t("removeShift")}
                  onClick={() => update(i, { shifts: d.shifts.filter((_, index) => index !== j) })}><LuX /></IconButton>}
              </HStack>
            </Stack>)}
            <Button variant="ghost" size="xs" disabled={d.shifts.length >= 48}
              onClick={() => update(i, { shifts: [...d.shifts, { start: last.end, end: day.closes ?? "", userId: null }] })}>
              <LuPlus />{t("addShift")}
            </Button>
          </Stack>;
        })}
        {duties.length === 0 && <Text>{t("empty")}</Text>}
        <Button variant="outline" size="xs" disabled={duties.length >= 20}
          onClick={() => { setError(""); setDuties([...duties, fresh()]); }}><LuPlus />{t("addDuty")}</Button>
        {(duties.length >= 20 || duties.some(d => d.shifts.length >= 48)) && <Text>{t("limit")}</Text>}
      </Stack>
    </fieldset>
    {(changed || error) && <Text role="alert" color="fg.error">{changed ? t("changed") : error}</Text>}
    <HStack justify="end">
      <Button size="xs" variant="ghost" onClick={() => { if (!dirty || window.confirm(attendance("unsavedBody"))) close(); }} disabled={pending}>{t("cancel")}</Button>
      <Button size="xs" colorPalette="brand" loading={pending} disabled={changed || outdated} onClick={save}>{t("save")}</Button>
    </HStack>
  </Stack>;
}

export function Shifts({ day, members }: { day: ShiftDay; members: Named[] }) {
  const t = useTranslations("LabShifts");
  const [editing, setEditing] = useState(false);
  if (!day.editor && !day.coverage.length) return null;
  return <Stack gap={3} borderTopWidth="1px" pt={3}>
    <HStack justify="space-between">
      <Text fontWeight="medium">{t("title")}</Text>
      {day.editor && !editing && <Button size="xs" variant="outline" onClick={() => setEditing(true)}>{t("manage")}</Button>}
    </HStack>
    {day.editor && editing ? <ShiftEditor day={day} members={members} close={() => setEditing(false)} /> : <ShiftList day={day} />}
  </Stack>;
}
