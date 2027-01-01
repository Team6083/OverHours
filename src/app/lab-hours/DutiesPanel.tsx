"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { Alert, Button, Flex, Input, NativeSelect, Stack, Text } from "@chakra-ui/react";
import { MemberCombobox, toaster, useApiErrorMessage, useAppOutdated } from "@team6083/ui";
import { LuLink, LuSettings2 } from "react-icons/lu";

import { allowsMemberOpening, type Duties, type Duty, type DutyChange, type DutyContext, type DutyKey, dutyKeys, policies } from "@/lib/lab-duties";
import type { ShiftDay } from "@/lib/lab-shifts";
import { changeDuty } from "./duty-actions";
import { Shifts } from "./Shifts";

type Props = { compact?: boolean; day: ShiftDay & { duties: Duties }; context: DutyContext };

function Settings({ opener, current, context, open, save, cancel, busy, saving }: {
  opener: boolean; current: Duty; context: DutyContext; open: boolean; save: (next: Duty, expected: Duty) => void; cancel: () => void; busy: boolean; saving: boolean;
}) {
  const t = useTranslations("LabDuties");
  const [expected] = useState(current);
  const [policy, setPolicy] = useState(current.policy);
  const [permissions, setPermissions] = useState({
    required: false,
    exempt: true,
    [current.policy === "NOT_REQUIRED" ? "exempt" : "required"]: allowsMemberOpening(current),
  });
  const mode = policy === "NOT_REQUIRED" ? "exempt" : "required";
  const anyoneCanOpen = permissions[mode];
  const [team, setTeam] = useState(context.teams.some(item => item.id === current.teamId) ? current.teamId : null);
  const [userId, setUser] = useState(current.userId);
  const teamId = policy === "TEAM" ? team : null;
  return <Stack gap="3">
    <Stack as="label" gap={2}><Text fontSize="sm">{t("policy")}</Text>
      <NativeSelect.Root>
        <NativeSelect.Field value={policy} onChange={e => {
          const value = policies.find(item => item === e.target.value);
          if (value) setPolicy(value);
          if (value === "NOT_REQUIRED") setUser(null);
        }}>
          {policies.filter(p => opener || p !== "NOT_REQUIRED").map(value => <option key={value} value={value}>{t(value)}</option>)}
        </NativeSelect.Field><NativeSelect.Indicator />
      </NativeSelect.Root>
    </Stack>
    {policy === "TEAM" && <NativeSelect.Root>
      <NativeSelect.Field aria-label={t("choose")} value={team ?? ""} onChange={e => setTeam(e.target.value || null)}>
        <option value="">{t("choose")}</option>
        {context.teams.map(item => <option key={item.id} value={item.id}>{t("group", { team: item.name })}</option>)}
      </NativeSelect.Field><NativeSelect.Indicator />
    </NativeSelect.Root>}
    {opener && <Stack as="label" gap={2}>
      <Text fontSize="sm">{t("reportPolicy")}</Text>
      <NativeSelect.Root>
        <NativeSelect.Field value={anyoneCanOpen ? "all" : "assigned"} onChange={e => setPermissions({ ...permissions, [mode]: e.target.value === "all" })}>
          <option value="assigned">{t("assignedOnly")}</option>
          <option value="all">{t("allReporters")}</option>
        </NativeSelect.Field><NativeSelect.Indicator />
      </NativeSelect.Root>
      {!anyoneCanOpen && !userId && <Text fontSize="xs" color="fg.muted">{t("adminOnly")}</Text>}
    </Stack>}
    {open && policy !== "NOT_REQUIRED" && <MemberCombobox members={context.members} value={userId ? [userId] : []}
      placeholder={t("member")} onValueChange={e => setUser(e.value[0] ?? null)} />}
    <Flex gap="2" justify="end" wrap="wrap">
      {userId && <Button variant="ghost" size="xs" me="auto" onClick={() => setUser(null)}>{t("clear")}</Button>}
      <Button variant="ghost" size="xs" disabled={busy} onClick={cancel}>{t("cancel")}</Button>
      <Button variant="outline" size="xs" loading={saving} disabled={busy || (policy === "TEAM" && !teamId)}
        onClick={() => save({ policy, teamId, userId, ...(opener && { anyoneCanOpen }) }, expected)}>{t("save")}</Button>
    </Flex>
  </Stack>;
}

export default function DutiesPanel({ day, context, compact }: Props) {
  const t = useTranslations("LabDuties");
  const outdated = useAppOutdated();
  const message = useApiErrorMessage();
  const [pending, transition] = useTransition();
  const [saving, setSaving] = useState<DutyKey | null>(null);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<DutyKey | null>(null);
  const [link, setLink] = useState("");
  const open = day.status === "OPEN";
  const busy = pending || outdated;
  const past = day.date < context.today;

  function submit(key: DutyKey, action: DutyChange["action"], expected: Duty = day.duties[key]) {
    if (busy) return;
    setSaving(key);
    setError("");
    transition(async () => {
      try {
        const result = await changeDuty({ id: day.id, date: day.date, key, expected, action });
        if (result === "changed" || result === "saved") setEdit(null);
        if (result === "saved") toaster.create({ type: "success", title: t("saved") });
        else setError(t(result));
      } catch (e) {
        setError(message(e));
      } finally {
        setSaving(null);
      }
    });
  }

  return <Stack gap="3" mb={compact ? 0 : 4}>
    {!compact && day.opens && <Text>{day.opens} – {day.closes}</Text>}
    {!compact && day.note && <Text overflowWrap="anywhere">{day.note}</Text>}
    {dutyKeys.map(key => {
      const duty = day.duties[key];
      const mine = duty.userId === context.viewer;
      const exempt = duty.policy === "NOT_REQUIRED";
      const canClaim = open && !exempt && !duty.userId && duty.eligible;
      return <Stack key={key} borderWidth={compact ? 0 : "1px"} rounded="md" p={compact ? 0 : 3}>
        <Flex align="center" gap="2" minH="8">
          <Text flexShrink={0} fontWeight="medium">{t(key)}</Text>
          <Text flex="1" minW="0" truncate title={duty.name ?? undefined}>{exempt ? t("NOT_REQUIRED") : duty.name ?? t(duty.userId ? "unknown" : open ? "vacant" : "unassigned")}</Text>
          {!context.admin && !past && (mine || canClaim) && <Button size="xs" variant="outline" loading={saving === key} disabled={busy}
            onClick={() => submit(key, { type: mine ? "release" : "claim" })}>{t(mine ? "release" : "claim")}</Button>}
          {context.admin && !edit && <Button variant="outline" size="xs" disabled={busy}
            onClick={() => setEdit(key)}><LuSettings2 />{t("manage")}</Button>}
        </Flex>
        {edit === key ? <Settings opener={key === "opener"} current={duty} context={context} open={open} busy={busy} saving={saving === key}
          cancel={() => setEdit(null)} save={(next, expected) => submit(key, { type: "manage", next }, expected)} /> :
          !exempt && <Text truncate fontSize="sm" color="fg.muted">{duty.policy === "TEAM"
            ? t("group", { team: duty.teamName ?? t("unknown") }) : t(duty.policy)}</Text>}
      </Stack>;
    })}
    <Shifts key={String(!!day.editor)} day={day} members={context.members} />
    {error && <Alert.Root status="error"><Alert.Indicator /><Alert.Title>{error}</Alert.Title></Alert.Root>}
    <Button variant="outline" size="xs" onClick={async () => {
      const href = new URL("/lab-hours?session=" + day.id, window.location.origin).href;
      try {
        await navigator.clipboard.writeText(href);
        toaster.create({ type: "success", title: t("copied") });
      } catch {
        setLink(href);
      }
    }}><LuLink />{t("copy")}</Button>
    {link && <Input aria-label={t("copy")} readOnly value={link} onFocus={e => e.target.select()} />}
  </Stack>;
}
