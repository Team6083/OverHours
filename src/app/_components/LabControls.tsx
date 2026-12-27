"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { Alert, Button, CloseButton, Dialog, Field, HStack, Input, Portal, Stack, Text } from "@chakra-ui/react";
import { toaster, useApiErrorMessage, useAppOutdated } from "@team6083/ui";

import type { ReportInput } from "@/lib/lab-status";
import { reportLab } from "../lab-hours/report-actions";

type Props = {
  snapshot: Omit<ReportInput, "action">;
  next: "open" | "close" | null;
  names: string[];
  undo: "open" | "close" | null;
  reminders: { start: string | null; end: string | null } | null;
};

export default function LabControls({ snapshot, next, names, undo, reminders }: Props) {
  const t = useTranslations("LabStatus");
  const router = useRouter();
  const [mode, setMode] = useState<"close" | "undo" | "reminders" | null>(null);
  const [pending, run] = useTransition();
  const [refreshing, startRefresh] = useTransition();
  const busy = useAppOutdated() || pending;
  const waiting = mode === "close" && refreshing;
  const unavailable = (mode === "close" && next !== "close")
    || (mode === "undo" && !undo)
    || (mode === "reminders" && !reminders);
  const errorMessage = useApiErrorMessage();

  function save(action: ReportInput["action"]) {
    run(async () => {
      try {
        const result = await reportLab({ ...snapshot, action });
        toaster.create({ type: result === "saved" ? "success" : "error", title: t(result) });
        if (result === "saved" || result === "changed") setMode(null);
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
                <Alert.Root status="warning"><Alert.Indicator /><Alert.Title>{t("changed")}</Alert.Title></Alert.Root>
                <Button size="sm" variant="outline" onClick={() => setMode(null)}>{t("close")}</Button>
              </Stack> : <form onSubmit={event => {
                event.preventDefault();
                if (busy || waiting) return;
                const fields = new FormData(event.currentTarget);
                if (mode === "close") save({ kind: "close", checked: true });
                if (mode === "undo") save({ kind: "undo", reason: String(fields.get("reason")) });
                if (mode === "reminders") save({ kind: "reminders",
                  start: String(fields.get("start")) || null, end: String(fields.get("end")) || null });
              }}>
                <Stack gap={4}>
                  {mode === "close" && <>
                    <Text>{t("check")}</Text>
                    <Text fontSize="sm" color="fg.muted">{t("inside", { count: names.length })}</Text>
                    {!!names.length && <Text overflowWrap="anywhere">{names.join(", ")}</Text>}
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
                  <Button type="submit" size="sm" loading={pending || waiting} disabled={busy || waiting}>
                    {t(mode === "close" ? "confirmClose" : mode === "undo" ? "undo" : "save")}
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
