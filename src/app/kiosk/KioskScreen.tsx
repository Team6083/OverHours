"use client";
import { useRouter } from "next/navigation";
import { useFormatter, useNow, useTranslations } from "next-intl";
import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IconType } from "react-icons";

import { Badge, Box, Button, Center, Flex, Heading, Stack, Text } from "@chakra-ui/react";
import { LuCircleAlert, LuLogIn, LuLogOut, LuMaximize, LuNfc, LuSmartphoneNfc, LuTimer } from "react-icons/lu";

import { kioskBindCodeActive, KioskTap, kioskTap } from "./actions";
import PinPad from "./PinPad";

const RESULT_MS = 5000;
const POLL_MS = 4000;

type Shown = Exclude<KioskTap, { result: "unbound" }>;
type Pending = { card: string; code: string; svg: string };
type Source = "nfc" | "keyboard";
/** A card from a keyboard-style reader whose user still has to enter their PIN. */
type AskPin = { raw: string; name: string; error?: string; attempt: number };

const RESULT_STYLE: Record<Shown["result"], { palette: string; icon: IconType }> = {
  clockedIn: { palette: "green", icon: LuLogIn },
  clockedOut: { palette: "blue", icon: LuLogOut },
  locked: { palette: "orange", icon: LuCircleAlert },
  tooShort: { palette: "orange", icon: LuTimer },
  pinRequired: { palette: "orange", icon: LuCircleAlert },
  noPin: { palette: "orange", icon: LuCircleAlert },
  wrongPin: { palette: "red", icon: LuCircleAlert },
  pinLocked: { palette: "red", icon: LuCircleAlert },
  invalid: { palette: "red", icon: LuCircleAlert },
  forbidden: { palette: "red", icon: LuCircleAlert },
  failed: { palette: "red", icon: LuCircleAlert },
};

let audio: AudioContext | undefined;

/**
 * One short beep for success, two low ones for anything that needs attention. Reuses one AudioContext: each new one
 * opens another audio output on Android, which can blank the screen for a moment, and Chrome caps how many may exist.
 */
function beep(ok: boolean) {
  try {
    audio ??= new AudioContext();
    const context = audio;
    if (context.state === "suspended") void context.resume();
    const tones = ok ? [880] : [330, 330];
    tones.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.value = 0.15;
      oscillator.connect(gain).connect(context.destination);
      const start = context.currentTime + index * 0.2;
      oscillator.start(start);
      oscillator.stop(start + 0.12);
    });
  } catch {
    // No audio on this device; the screen still shows the result.
  }
}

type NdefReader = {
  scan: (options?: { signal?: AbortSignal }) => Promise<void>;
  onreading: ((event: { serialNumber: string }) => void) | null;
};

const noSubscribe = () => () => { };
/** Web NFC is only in Android Chrome; false while rendering on the server. */
const useHasWebNfc = () => useSyncExternalStore(noSubscribe, () => "NDEFReader" in window, () => false);

const onFullscreenChange = (callback: () => void) => {
  document.addEventListener("fullscreenchange", callback);
  return () => document.removeEventListener("fullscreenchange", callback);
};
/** Whether the page could go full screen now (supported, and not already). */
const useCanGoFullscreen = () =>
  useSyncExternalStore(onFullscreenChange, () => document.fullscreenEnabled && !document.fullscreenElement, () => false);

/**
 * The card reader screen. A USB reader that types the UID followed by Enter works as is; on Android Chrome with NFC,
 * the "Use this device's NFC" button reads cards with Web NFC instead. Use one kind of reader: the two may report the
 * same card differently. Anyone could type a number into a keyboard-style reader, so its cards also need the user's PIN.
 */
export default function KioskScreen() {
  const t = useTranslations("Kiosk");
  const router = useRouter();
  const format = useFormatter();
  const now = useNow({ updateInterval: 1000 });

  const [shown, setShown] = useState<Shown | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [linked, setLinked] = useState<string | null>(null);
  const [askPin, setAskPin] = useState<AskPin | null>(null);
  const [busy, setBusy] = useState(false);
  // The NFC reader keeps the submit from the render that started it, so it checks this instead of `busy`.
  const busyRef = useRef(false);
  const hasWebNfc = useHasWebNfc();
  const canGoFullscreen = useCanGoFullscreen();
  const [nfcOn, setNfcOn] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const resultTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const show = (next: Shown) => {
    setShown(next);
    clearTimeout(resultTimer.current);
    resultTimer.current = setTimeout(() => setShown(null), RESULT_MS);
  };

  const submit = async (raw: string, source: Source, pin: string | null = null) => {
    if (!raw.trim() || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const tap = await kioskTap(raw, source, pin);
      // This device was revoked or expired: show the pairing screen again.
      if (tap.result === "forbidden") router.refresh();

      beep(tap.result === "clockedIn" || tap.result === "clockedOut" || tap.result === "unbound" || tap.result === "pinRequired");
      if (tap.result === "pinRequired" || tap.result === "wrongPin") {
        setAskPin(current => ({
          raw,
          name: tap.name,
          error: tap.result === "wrongPin" ? t("pin.wrong") : undefined,
          attempt: (current?.attempt ?? 0) + 1,
        }));
        setShown(null);
      } else if (tap.result === "unbound") {
        setAskPin(null);
        // A new unbound card replaces the code on screen, just as the server replaced it.
        const svg = await QRCode.toString(tap.bindUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
        setPending({ card: tap.card, code: tap.code, svg });
        setLinked(null);
        setShown(null);
      } else {
        setAskPin(null);
        show(tap);
      }
    } catch {
      beep(false);
      show({ result: "failed" });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const cancelPin = useCallback(() => setAskPin(null), []);

  // Keep the hidden input focused so a keyboard-style reader always types into it.
  useEffect(() => {
    const focus = () => input.current?.focus();
    focus();
    const timer = setInterval(focus, 1000);
    return () => clearInterval(timer);
  }, []);

  // Drop the QR code once someone has linked the card with it.
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(async () => {
      if (!(await kioskBindCodeActive(pending.code))) {
        setLinked(pending.card);
        setPending(null);
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pending]);

  const submitRef = useRef(submit);
  useEffect(() => { submitRef.current = submit; });
  const nfcScan = useRef<AbortController>(undefined);

  /** Starts (or restarts) Web NFC. The first start needs a tap on the button, for the permission prompt. */
  const startNfc = useCallback(async (quiet = false) => {
    nfcScan.current?.abort();
    const controller = new AbortController();
    nfcScan.current = controller;
    try {
      const Reader = (window as unknown as { NDEFReader: new () => NdefReader }).NDEFReader;
      const reader = new Reader();
      reader.onreading = event => { void submitRef.current(event.serialNumber, "nfc"); };
      await reader.scan({ signal: controller.signal });
      setNfcOn(true);
    } catch {
      if (controller.signal.aborted) return;
      setNfcOn(false);
      if (!quiet) show({ result: "failed" });
    }
  }, []);

  // Android stops reading NFC while the page is in the background, so read again once it is back in front.
  useEffect(() => {
    if (!nfcOn) return;
    const onVisible = () => { if (document.visibilityState === "visible") void startNfc(true); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [nfcOn, startNfc]);

  useEffect(() => () => nfcScan.current?.abort(), []);

  const style = shown ? RESULT_STYLE[shown.result] : null;
  const ResultIcon = style?.icon;

  return (
    <Box position="fixed" inset={0} zIndex="overlay" bg="bg" overflow="hidden" onClick={() => input.current?.focus()}>
      <input
        ref={input}
        aria-label={t("readerInput")}
        autoComplete="off"
        inputMode="none"
        style={{ position: "absolute", opacity: 0, width: 1, height: 1 }}
        onKeyDown={event => {
          if (event.key !== "Enter") return;
          const value = event.currentTarget.value;
          event.currentTarget.value = "";
          void submit(value, "keyboard");
        }}
      />

      <Flex h="full" direction={{ base: "column", lg: "row" }}>
        {/* Always an opaque colour, so the fade never starts from transparent (which shows as a dark flash on some tablets). */}
        <Center flex="1" p={8} bg={style ? `${style.palette}.subtle` : "bg"} transition="background-color 0.2s">
          <Stack align="center" textAlign="center" gap={6} maxW="xl">
            {askPin ? (
              <PinPad
                key={askPin.attempt}
                name={askPin.name}
                error={askPin.error}
                busy={busy}
                onSubmit={pin => void submit(askPin.raw, "keyboard", pin)}
                onCard={raw => void submit(raw, "keyboard")}
                onCancel={cancelPin}
              />
            ) : shown && ResultIcon ? (<>
              <Box color={`${style!.palette}.fg`}><ResultIcon size={96} /></Box>
              {"name" in shown && <Heading size={{ base: "3xl", md: "5xl" }}>{shown.name}</Heading>}
              <Text fontSize={{ base: "xl", md: "3xl" }} fontWeight="semibold" color={`${style!.palette}.fg`}>
                {t(`results.${shown.result}`)}
              </Text>
            </>) : (<>
              <Box color="fg.muted"><LuNfc size={96} /></Box>
              <Heading size={{ base: "3xl", md: "5xl" }}>{t("prompt")}</Heading>
              <Text fontSize={{ base: "2xl", md: "4xl" }} fontVariantNumeric="tabular-nums" color="fg.muted" suppressHydrationWarning>
                {format.dateTime(now, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </Text>
              {linked && <Text fontSize="lg" color="green.fg">{t("linked", { card: linked })}</Text>}
            </>)}
          </Stack>
        </Center>

        {pending && (
          <Center
            w={{ base: "full", lg: "sm" }}
            p={6}
            borderTopWidth={{ base: "1px", lg: 0 }}
            borderLeftWidth={{ base: 0, lg: "1px" }}
            bg="bg.subtle"
          >
            <Stack align="center" textAlign="center" gap={3}>
              <Text fontWeight="semibold" fontSize="lg">{t("newCard", { card: pending.card })}</Text>
              <Box
                w={{ base: "56", lg: "64" }}
                bg="white"
                p={2}
                rounded="md"
                css={{ "& svg": { width: "100%", height: "auto", display: "block" } }}
                dangerouslySetInnerHTML={{ __html: pending.svg }}
              />
              <Text fontSize="sm" color="fg.muted">{t("scanToLink")}</Text>
            </Stack>
          </Center>
        )}
      </Flex>

      {hasWebNfc && (nfcOn ? (
        <Badge position="absolute" bottom={4} left={4} size="lg" colorPalette="green" variant="subtle">
          <LuSmartphoneNfc />{t("nfcReading")}
        </Badge>
      ) : (
        <Button position="absolute" bottom={4} left={4} size="sm" variant="outline" onClick={() => void startNfc()}>
          <LuSmartphoneNfc />{t("useDeviceNfc")}
        </Button>
      ))}
      {/* Hides the browser's bars on a tablet; Back leaves full screen. */}
      {canGoFullscreen && (
        <Button position="absolute" bottom={4} right={4} size="sm" variant="outline"
          onClick={() => void document.documentElement.requestFullscreen().catch(() => {})}>
          <LuMaximize />{t("fullscreen")}
        </Button>
      )}
    </Box>
  );
}
