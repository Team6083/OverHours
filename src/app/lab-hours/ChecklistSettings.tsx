"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { Button, CloseButton, Dialog, Field, Portal, RadioGroup, Stack, Textarea } from "@chakra-ui/react";
import { toaster, useApiErrorMessage, useAppOutdated } from "@team6083/ui";
import { LuListChecks } from "react-icons/lu";

import { type ChecklistTemplate, maxItems, maxLabel, templateSchema } from "@/lib/closing-checklist";
import { saveChecklist } from "./checklist-actions";

export default function ChecklistSettings({ template }: { template: ChecklistTemplate }) {
  const t = useTranslations("ClosingChecklist");
  const [open, setOpen] = useState(false);
  const [pending, run] = useTransition();
  const busy = useAppOutdated() || pending;
  const message = useApiErrorMessage();

  return <Dialog.Root open={open} onOpenChange={e => { if (!pending) setOpen(e.open); }}
    placement="center" size="sm" lazyMount unmountOnExit scrollBehavior="inside">
    <Dialog.Trigger asChild>
      <Button size="sm" variant="outline" disabled={busy}><LuListChecks />{t("settings")}</Button>
    </Dialog.Trigger>
    <Portal>
      <Dialog.Backdrop />
      <Dialog.Positioner>
        <Dialog.Content>
          <Dialog.Header pe={12}><Dialog.Title>{t("settings")}</Dialog.Title></Dialog.Header>
          <Dialog.Body pb={6}>
            <form onSubmit={event => {
              event.preventDefault();
              if (busy) return;
              const fields = new FormData(event.currentTarget);
              const labels = String(fields.get("labels")).split(/\r?\n/).map(label => label.trim()).filter(Boolean);
              const input = { version: template.version, labels, block: fields.get("policy") === "block" };
              if (!templateSchema.safeParse(input).success) {
                toaster.create({ type: "error", title: t("invalid") });
                return;
              }
              run(async () => {
                try {
                  const result = await saveChecklist(input);
                  toaster.create({ type: result === "saved" ? "success" : "error", title: t(result) });
                  if (result !== "invalid") setOpen(false);
                } catch (error) {
                  toaster.create({ type: "error", title: message(error) });
                }
              });
            }}>
              <Stack gap={5}>
                <Field.Root>
                  <Field.Label>{t("items")}</Field.Label>
                  <Textarea name="labels" rows={6} defaultValue={template.labels.join("\n")} required disabled={pending} />
                  <Field.HelperText>{t("hint", { maxItems, maxLabel })}</Field.HelperText>
                </Field.Root>
                <RadioGroup.Root name="policy" defaultValue={template.block ? "block" : "warn"} disabled={pending}
                  aria-label={t("policy")} size="sm" colorPalette="brand">
                  <Stack gap={3}>
                    <strong>{t("policy")}</strong>
                    {(["warn", "block"] as const).map(value => <RadioGroup.Item value={value} key={value}>
                      <RadioGroup.ItemHiddenInput />
                      <RadioGroup.ItemIndicator />
                      <RadioGroup.ItemText>{t(value)}</RadioGroup.ItemText>
                    </RadioGroup.Item>)}
                  </Stack>
                </RadioGroup.Root>
                <Button type="submit" size="sm" loading={pending} disabled={busy}>{t("save")}</Button>
              </Stack>
            </form>
          </Dialog.Body>
          <Dialog.CloseTrigger asChild><CloseButton size="sm" /></Dialog.CloseTrigger>
        </Dialog.Content>
      </Dialog.Positioner>
    </Portal>
  </Dialog.Root>;
}
