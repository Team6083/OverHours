"use client";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Box, Button, Heading, HStack, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { LuDelete } from "react-icons/lu";

const MAX_DIGITS = 8;
const IDLE_MS = 30_000;
/** Keys closer together than this come from a reader, not a person. */
const READER_KEY_MS = 30;

/**
 * An on-screen number pad for the kiosk PIN, so the tablet's own keyboard never opens. A USB keyboard types into it
 * too (digits, Backspace, Enter, Escape); a card from a keyboard-style reader (more digits than a PIN has, a letter,
 * or keys faster than a person types) is passed to `onCard` instead. Cancels itself when left alone. Give it a new
 * `key` for each try so the digits start empty.
 */
export default function PinPad(props: {
  name: string;
  error?: string;
  busy?: boolean;
  /** Sized to fit in the middle of the circle. */
  inCircle?: boolean;
  onSubmit: (pin: string) => void;
  onCard: (raw: string) => void;
  onCancel: () => void;
}) {
  const { name, error, busy, inCircle, onSubmit, onCard, onCancel } = props;
  const t = useTranslations("Kiosk.pin");
  const [pin, setPin] = useState("");
  const typed = useRef("");
  const fastKeys = useRef(0);
  const lastKey = useRef(0);

  // Capture phase, before the hidden card input, so typed digits go to the PIN instead of the card number.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();

      if (/^[\da-z]$/i.test(event.key)) {
        if (typed.current && event.timeStamp - lastKey.current < READER_KEY_MS) fastKeys.current++;
        lastKey.current = event.timeStamp;
        typed.current += event.key;
        if (/\d/.test(event.key) && !busy) setPin(current => (current.length < MAX_DIGITS ? current + event.key : current));
      } else if (event.key === "Backspace" && !busy) {
        typed.current = typed.current.slice(0, -1);
        setPin(current => current.slice(0, -1));
      } else if (event.key === "Enter") {
        const raw = typed.current;
        const fromReader = raw.length > MAX_DIGITS || /\D/.test(raw) || fastKeys.current >= 3;
        typed.current = "";
        fastKeys.current = 0;
        // While a PIN is being checked only a card still counts; the kiosk tells it to wait.
        if (fromReader) onCard(raw);
        else if (pin.length >= 4 && !busy) onSubmit(pin);
      } else if (event.key === "Escape" && !busy) {
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [busy, pin, onSubmit, onCard, onCancel]);

  useEffect(() => {
    if (busy) return;
    const timer = setTimeout(onCancel, IDLE_MS);
    return () => clearTimeout(timer);
  }, [busy, pin, error, onCancel]);

  const press = (digit: string) => setPin(current => (current.length < MAX_DIGITS ? current + digit : current));
  const ready = pin.length >= 4;
  // Rounder than Chakra's default, which looks sharp on keys this big; the same radius as the kiosk's QR codes.
  const key = { size: "2xl", variant: "outline", rounded: "xl", disabled: busy, ...(inCircle ? { h: "8.4cqw", minW: 0, px: 0, fontSize: "3.6cqw" } : { h: 16, fontSize: "2xl" }) } as const;

  return (
    <Stack align="center" textAlign="center" gap={inCircle ? "1.5cqw" : 6} w="full" maxW={inCircle ? undefined : "sm"} onClick={event => event.stopPropagation()}>
      <Heading {...(inCircle ? { fontSize: "4.4cqw", lineHeight: "1.2", lineClamp: 1 } : { size: { base: "2xl", md: "4xl" } })}>{name}</Heading>
      <Text {...(inCircle ? { fontSize: "max(2.6cqw, 0.75rem)", lineHeight: "1.2" } : { fontSize: "lg" })} color={error ? "red.fg" : "fg.muted"}>{error ?? t("prompt")}</Text>
      {/* Separate dots with a gap: letter spacing would also add space after the last one and push the row off centre. */}
      <HStack gap={inCircle ? "1.4cqw" : 3} minH={inCircle ? "2.4cqw" : 12} justify="center" aria-live="polite" aria-label={"•".repeat(pin.length)}>
        {Array.from(pin, (_, index) => <Box key={index} boxSize={inCircle ? "2cqw" : 4} rounded="full" bg="fg" />)}
      </HStack>

      <SimpleGrid columns={3} gap={inCircle ? "1.2cqw" : 4} w="full">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map(digit => (
          <Button key={digit} {...key} onClick={() => press(digit)}>{digit}</Button>
        ))}
        <Button {...key} aria-label={t("delete")} onClick={() => setPin(current => current.slice(0, -1))}><LuDelete /></Button>
        <Button {...key} onClick={() => press("0")}>0</Button>
        {/* Looks like the other keys until a PIN is long enough, then becomes the pad's one solid button. */}
        <Button {...key} {...(ready ? { colorPalette: "brand", variant: "solid" } : {})}
          onClick={() => { if (!ready) return; typed.current = ""; fastKeys.current = 0; onSubmit(pin); }}>
          {t("ok")}
        </Button>
      </SimpleGrid>

      <Button variant="outline" size="lg" rounded="xl" w="full" {...(inCircle && { h: "6.4cqw", fontSize: "2.8cqw" })} disabled={busy} onClick={onCancel}>{t("cancel")}</Button>
    </Stack>
  );
}
