"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { Alert, Button, CloseButton, Dialog, Field, HStack, Input, Portal, Stack, Text } from "@chakra-ui/react";
import { toaster, useApiErrorMessage, useAppOutdated } from "@team6083/ui";

import type { ChecklistTemplate, CheckState } from "@/lib/closing-checklist";
import type { ReportInput } from "@/lib/lab-status";
import { ClosingChecklist } from "../lab-hours/ClosingChecklist";
import { reportLab } from "../lab-hours/report-actions";

type Props = {
  template?: ChecklistTemplate;
  snapshot: Omit<ReportInput, "action">;
  next: "open" | "close" | null;
  names: string[];
  undo: "open" | "close" | null;
  reminders: { start: string | null; end: string | null } | null;
};

export default function LabControls({ template, snapshot, next, names, undo, reminders }: Props) {
  const t = useTranslations("LabStatus");
  const list = useTranslations("ClosingChecklist");
  const [answers, setAnswers] = useState<CheckState[]>([]);
  const [warned, setWarned] = useState(false);
  const [templateVersion, setTemplateVersion] = useState<number | null>(null);
  const unchecked = answers.filter(value => value === "unchecked").length;
  const router = useRouter();
  const [mode, setMode] = useState<"close" | "undo" | "reminders" | null>(null);
  const [pending, run] = useTransition();
  const [refreshing, startRefresh] = useTransition();
  const busy = useAppOutdated() || pending;
  const waiting = mode === "close" && refreshing;
  const blocked = mode === "close" && (!template || (template.block && unchecked > 0));
  const unavailable = (mode === "close" && (next !== "close" || !template || (templateVersion !== null && template.version !== templateVersion)))
    || (mode === "undo" && !undo)
    || (mode === "reminders" && !reminders);
  const errorMessage = useApiErrorMessage();

  function save(action: ReportInput["action"]) {
    run(async () => {
      try {
        const result = await reportLab({ ...snapshot, action });
        toaster.create({ type: result === "saved" ? "success" : "error", title: result === "checklistChanged" ? list("changed") : t(result) });
        if (result === "saved" || result === "changed" || result === "checklistChanged") setMode(null);
      } catch (error) {
        toaster.create({ type: "error", title: errorMessage(error) });
      }
    });
  }

  if (!next && !undo && !reminders && !mode) return null;
  return <HStack gap={1} wrap="wrap">
    {next && <Button size="xs" disabled={busy} loading={pending && !mode}
      onClick={() => {
        if (next === "open") save({ kind: "open" });
        else {
          if (!template) return;
          setAnswers(template.labels.map(() => "unchecked"));
          setWarned(false);
          setTemplateVersion(template.version);
          startRefresh(() => router.refresh());
          setMode("close");
        }
      }}>{t(next === "open" ? "reportOpen" : "reportClose")}</Button>}
    {undo && <Button size="xs" variant="ghost" disabled={busy} onClick={() => setMode("undo")}>
      {t(undo === "open" ? "undoOpen" : "undoClose")}
    </Button>}
    {reminders && <Button size="xs" variant="ghost" disabled={busy} onClick={() => setMode("reminders")}>
      {t("reminders")}
    </Button>}
    <Dialog.Root open={!!mode} onOpenChange={({ open }) => { if (!open && !pending) setMode(null); }}
      size="sm" placement="center" scrollBehavior="inside" lazyMount unmountOnExit>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header pe={12}><Dialog.Title>{mode && t(mode === "close" ? "reportClose" : mode)}</Dialog.Title></Dialog.Header>
            <Dialog.Body pb={6}>
              {unavailable ? <Stack gap={4}>
                <Alert.Root status="warning"><Alert.Indicator /><Alert.Title>{mode === "close" && template && template.version !== templateVersion ? list("changed") : t("changed")}</Alert.Title></Alert.Root>
                <Button size="sm" variant="outline" onClick={() => setMode(null)}>{t("close")}</Button>
              </Stack> : <form onSubmit={event => {
                event.preventDefault();
                if (busy || waiting || blocked) return;
                const fields = new FormData(event.currentTarget);
                if (mode === "close" && template) {
                  if (unchecked && !warned) {
                    setWarned(true);
                    return;
                  }
                  save({ kind: "close", checked: true, version: template.version, states: answers, confirmed: warned });
                }
                if (mode === "undo") save({ kind: "undo", reason: String(fields.get("reason")) });
                if (mode === "reminders") save({ kind: "reminders",
                  start: String(fields.get("start")) || null, end: String(fields.get("end")) || null });
              }}>
                <Stack gap={4}>
                  {mode === "close" && <>
                    <Text>{t("check")}</Text>
                    <Text fontSize="sm" color="fg.muted">{t("inside", { count: names.length })}</Text>
                    {!!names.length && <Text overflowWrap="anywhere">{names.join(", ")}</Text>}
                    {template && <ClosingChecklist labels={template.labels} answers={answers} disabled={busy || waiting}
                      onChange={values => { setAnswers(values); setWarned(false); }} />}
                    {!!unchecked && <Text role="status" color="orange.fg" fontSize="sm">
                      {list(blocked ? "blocked" : warned ? "warning" : "remaining", { count: unchecked })}
                    </Text>}
                  </>}
                  {mode === "undo" && <Field.Root required>
                    <Field.Label>{t("reason")}</Field.Label>
                    <Input required name="reason" maxLength={200} />
                    <Field.HelperText>{t("audit")}</Field.HelperText>
                  </Field.Root>}
                  {mode === "reminders" && reminders && <>
                    <Text fontSize="sm" color="fg.muted">{t("hint")}</Text>
                    {(["start", "end"] as const).map(key => <Field.Root key={key}>
                      <Field.Label>{t(key)}</Field.Label>
                      <Input name={key} type="time" defaultValue={reminders[key] ?? ""} />
                    </Field.Root>)}
                  </>}
                  <Button type="submit" size="sm" loading={pending || waiting} disabled={busy || waiting || blocked}>
                    {mode === "close" && warned ? list("anyway") : t(mode === "close" ? "confirmClose" : mode === "undo" ? "undo" : "save")}
                  </Button>
                </Stack>
              </form>}
            </Dialog.Body>
            <Dialog.CloseTrigger asChild><CloseButton size="sm" /></Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  </HStack>;
}
