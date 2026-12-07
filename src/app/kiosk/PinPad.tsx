"use client";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button, Heading, HStack, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { LuDelete } from "react-icons/lu";

const MAX_DIGITS = 8;
const IDLE_MS = 30_000;

/**
 * An on-screen number pad for the kiosk PIN, so the tablet's own keyboard never opens. A USB keyboard types into it
 * too (digits, Backspace, Enter, Escape); more digits than a PIN has before Enter are a card from a keyboard-style
 * reader, passed to `onCard`. Cancels itself when left alone. Give it a new `key` for each try so the digits start empty.
 */
export default function PinPad(props: {
  name: string;
  error?: string;
  busy?: boolean;
  onSubmit: (pin: string) => void;
  onCard: (raw: string) => void;
  onCancel: () => void;
}) {
  const { name, error, busy, onSubmit, onCard, onCancel } = props;
  const t = useTranslations("Kiosk.pin");
  const [pin, setPin] = useState("");
  const typed = useRef("");

  // Capture phase, before the hidden card input, so typed digits go to the PIN instead of the card number.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (busy) return;

      if (/^\d$/.test(event.key)) {
        typed.current += event.key;
        setPin(current => (current.length < MAX_DIGITS ? current + event.key : current));
      } else if (event.key === "Backspace") {
        typed.current = typed.current.slice(0, -1);
        setPin(current => current.slice(0, -1));
      } else if (event.key === "Enter") {
        const raw = typed.current;
        typed.current = "";
        if (raw.length > MAX_DIGITS) onCard(raw);
        else if (pin.length >= 4) onSubmit(pin);
      } else if (event.key === "Escape") {
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, pin, onSubmit, onCard, onCancel]);

  useEffect(() => {
    const timer = setTimeout(onCancel, IDLE_MS);
    return () => clearTimeout(timer);
  }, [pin, error, onCancel]);

  const press = (digit: string) => setPin(current => (current.length < MAX_DIGITS ? current + digit : current));
  const key = { size: "2xl", variant: "outline", h: 16, fontSize: "2xl", disabled: busy } as const;

  return (
    <Stack align="center" textAlign="center" gap={5} w="full" maxW="xs" onClick={event => event.stopPropagation()}>
      <Heading size={{ base: "2xl", md: "4xl" }}>{name}</Heading>
      <Text fontSize="lg" color={error ? "red.fg" : "fg.muted"}>{error ?? t("prompt")}</Text>
      <Text fontSize="4xl" letterSpacing="0.4em" minH={12} aria-live="polite">{"•".repeat(pin.length)}</Text>

      <SimpleGrid columns={3} gap={3} w="full">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(digit => (
          <Button key={digit} {...key} onClick={() => press(digit)}>{digit}</Button>
        ))}
        <Button {...key} aria-label={t("delete")} onClick={() => setPin(current => current.slice(0, -1))}><LuDelete /></Button>
        <Button {...key} onClick={() => press("0")}>0</Button>
        <Button {...key} colorPalette="brand" variant="solid" disabled={busy || pin.length < 4} onClick={() => onSubmit(pin)}>
          {t("ok")}
        </Button>
      </SimpleGrid>

      <HStack>
        <Button variant="ghost" onClick={onCancel}>{t("cancel")}</Button>
      </HStack>
    </Stack>
  );
}
