"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { Button, Field, HStack, Input, Text } from "@chakra-ui/react";

import { setKioskPinAction } from "./actions";

const PIN = /^\d{4,8}$/;

/** `stay`: don't reload the page after saving, for pages that can't be shown again (a used bind code). */
export default function PinForm(props: { hasPin: boolean; stay?: boolean }) {
  const t = useTranslations("MyCards");
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [saved, setSaved] = useState<boolean | null>(null);
  const [pending, startTransition] = useTransition();
  const valid = PIN.test(pin);

  return (
    <form onSubmit={event => {
      event.preventDefault();
      startTransition(async () => {
        const ok = await setKioskPinAction(pin).catch(() => false);
        setSaved(ok);
        if (!ok) return;
        setPin("");
        if (!props.stay) router.refresh();
      });
    }}>
      <Field.Root invalid={pin.length > 0 && !valid}>
        <Field.Label>{props.hasPin ? t("pin.change") : t("pin.set")}</Field.Label>
        <HStack w="full">
          <Input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={8}
            value={pin}
            onChange={event => { setPin(event.target.value.replace(/\D/g, "")); setSaved(null); }}
          />
          <Button type="submit" colorPalette="brand" disabled={!valid} loading={pending}>{t("pin.save")}</Button>
        </HStack>
        <Field.HelperText>{t("pin.help")}</Field.HelperText>
        <Field.ErrorText>{t("pin.invalid")}</Field.ErrorText>
      </Field.Root>
      {saved !== null && <Text mt={2} fontSize="sm" color={saved ? "green.fg" : "red.fg"}>{saved ? t("pin.saved") : t("pin.failed")}</Text>}
    </form>
  );
}
