"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button, Dialog, Portal, Text } from "@chakra-ui/react";

/** `ask` runs the action at once, or after "Discard changes" when there are unsaved changes. Render `dialog` once. */
export function useUnsavedDialog() {
  const t = useTranslations("Attendance.week");
  const [leave, setLeave] = useState<(() => void) | null>(null);

  const ask = (unsaved: boolean, action: () => void) => {
    if (unsaved) setLeave(() => action);
    else action();
  };
  const dialog = <Dialog.Root role="alertdialog" size="xs" placement="center"
    open={leave !== null} onOpenChange={details => { if (!details.open) setLeave(null); }}>
    <Portal>
      <Dialog.Backdrop />
      <Dialog.Positioner>
        <Dialog.Content>
          <Dialog.Header><Dialog.Title>{t("unsavedTitle")}</Dialog.Title></Dialog.Header>
          <Dialog.Body><Text fontSize="sm">{t("unsavedBody")}</Text></Dialog.Body>
          <Dialog.Footer>
            <Dialog.ActionTrigger asChild>
              <Button size="sm" variant="outline">{t("keepEditing")}</Button>
            </Dialog.ActionTrigger>
            <Button size="sm" colorPalette="red" onClick={() => { setLeave(null); leave?.(); }}>{t("discard")}</Button>
          </Dialog.Footer>
        </Dialog.Content>
      </Dialog.Positioner>
    </Portal>
  </Dialog.Root>;

  return { ask, dialog };
}
