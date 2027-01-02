"use client";
import { useRouter } from "next/navigation";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { startTransition, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IconType } from "react-icons";

import { Badge, Box, Button, Center, Flex, Heading, HStack, Spinner, Stack, Text, useBreakpointValue } from "@chakra-ui/react";
import { LuCircleAlert, LuDices, LuLogIn, LuLogOut, LuMaximize, LuNfc, LuSmartphoneNfc, LuTimer } from "react-icons/lu";

import { KioskMemberDTO } from "@/lib/data/kiosk-dto";
import { kioskBindCodeActive, kioskMembers, KioskTap, kioskTap } from "./actions";
import ClockedInRing, { Draw, ICON_MS } from "./ClockedInRing";
import DrawMenu from "./DrawMenu";
import KioskQr from "./KioskQr";
import ManualCode, { typeAt } from "./ManualCode";
import NewCards from "./NewCards";
import PinPad from "./PinPad";
import { IconShape, pickWinner } from "./ring-layout";
import { useHasWebNfc } from "./useHasWebNfc";

const RESULT_MS = 5000;
/** For clocking in and out, which has nothing to do next: 2 seconds with the icon turning back. */
const SHORT_RESULT_MS = 2000 - ICON_MS;
const NO_PIN_MS = 15000;
const POLL_MS = 4000;
const MEMBERS_POLL_MS = 30_000;
const WAIT_MS = 2000;

type Shown = Exclude<KioskTap, { result: "unbound" }> | { result: "noWebNfc" };
type Pending = { card: string; code: string; url: string; until: number };
const MAX_PENDING = 3;
type Source = "nfc" | "keyboard";
/** A card from a keyboard-style reader whose user still has to enter their PIN. */
type AskPin = { raw: string; name: string; error?: string; attempt: number };

const RESULT_STYLE: Record<Shown["result"], { palette: string; icon: IconType; shape: IconShape }> = {
  clockedIn: { palette: "green", icon: LuLogIn, shape: "in" },
  clockedOut: { palette: "blue", icon: LuLogOut, shape: "out" },
  locked: { palette: "orange", icon: LuCircleAlert, shape: "alert" },
  tooShort: { palette: "orange", icon: LuTimer, shape: "timer" },
  pinRequired: { palette: "orange", icon: LuCircleAlert, shape: "alert" },
  noPin: { palette: "orange", icon: LuCircleAlert, shape: "qr" },
  wrongPin: { palette: "red", icon: LuCircleAlert, shape: "alert" },
  pinLocked: { palette: "red", icon: LuCircleAlert, shape: "alert" },
  invalid: { palette: "red", icon: LuCircleAlert, shape: "alert" },
  forbidden: { palette: "red", icon: LuCircleAlert, shape: "alert" },
  failed: { palette: "red", icon: LuCircleAlert, shape: "alert" },
  noWebNfc: { palette: "orange", icon: LuSmartphoneNfc, shape: "alert" },
};

/** Each screen comes in on its own. In the circle the icon turns into the next one instead. */
const APPEAR = { animationName: "scale-in, fade-in", animationDuration: "0.35s", _motionReduce: { animation: "none" } };

let audio: AudioContext | undefined;

/** Each result its own tune, so someone not looking at the screen can tell them apart. Anything else: two low beeps. */
const TONES: Partial<Record<KioskTap["result"] | "wait", number[]>> = {
  clockedIn: [660, 990],
  clockedOut: [990, 660],
  unbound: [660, 880, 1100],
  pinRequired: [880],
  wait: [220],
};

/**
 * Plays the result's tune. Reuses one AudioContext: each new one opens another audio output on Android, which can
 * blank the screen for a moment, and Chrome caps how many may exist.
 */
function beep(result?: KioskTap["result"] | "wait") {
  try {
    audio ??= new AudioContext();
    const context = audio;
    if (context.state === "suspended") void context.resume();
    const tones = (result && TONES[result]) ?? [330, 330];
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

type Chosen = { id: string; at: number };

const newDraw = (members: KioskMemberDTO[], people: KioskMemberDTO[], chosen: Chosen | null): Draw => ({
  members,
  people,
  winner: pickWinner(people, chosen, performance.now()),
  startedAt: performance.now(),
});

type NdefReader = {
  scan: (options?: { signal?: AbortSignal }) => Promise<void>;
  onreading: ((event: { serialNumber: string }) => void) | null;
};

const onFullscreenChange = (callback: () => void) => {
  document.addEventListener("fullscreenchange", callback);
  return () => document.removeEventListener("fullscreenchange", callback);
};
/** Whether the page could go full screen now (supported, and not already). */
const useCanGoFullscreen = () =>
  useSyncExternalStore(onFullscreenChange, () => document.fullscreenEnabled && !document.fullscreenElement, () => false);

/** On its own, so the whole screen does not render again every second. */
function Clock() {
  const format = useFormatter();
  const now = useNow({ updateInterval: 1000 });
  return <span suppressHydrationWarning>{format.dateTime(now, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>;
}

/**
 * The card reader screen. A USB reader that types the UID followed by Enter works as is; on Android Chrome with NFC,
 * the "Use this device's NFC" button reads cards with Web NFC instead. Use one kind of reader: the two may report the
 * same card differently. Anyone could type a number into a keyboard-style reader, so its cards also need the user's PIN.
 */
export default function KioskScreen() {
  const t = useTranslations("Kiosk");
  const router = useRouter();
  const format = useFormatter();

  const [shown, setShown] = useState<Shown | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [linked, setLinked] = useState<string | null>(null);
  const [askPin, setAskPin] = useState<AskPin | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(false);
  const [members, setMembers] = useState<KioskMemberDTO[]>([]);
  const [draw, setDraw] = useState<Draw | null>(null);
  /** Whose bubble was popped in the corner: a prank, they win the next draw if they are in it and it starts within a minute. Only the last one popped counts. */
  const chosen = useRef<Chosen | null>(null);
  const [choosing, setChoosing] = useState(false);
  const loadMembers = useRef(() => { });
  // The NFC reader keeps the submit from the render that started it, so it checks this instead of `busy`.
  const busyRef = useRef(false);
  const reading = useRef<string | null>(null);
  const waitTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hasWebNfc = useHasWebNfc();
  // The circle needs a tablet's room. A phone shows everything instead of the prompt.
  const wide = useBreakpointValue({ base: false, md: true });
  const canGoFullscreen = useCanGoFullscreen();
  const [nfcOn, setNfcOn] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const resultTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const nfcScan = useRef<AbortController>(undefined);

  // What a tap changes on screen goes in transitions: the circle keeps moving while a slow tablet prepares it.
  const show = (next: Shown, ms = RESULT_MS) => {
    startTransition(() => {
      setAskPin(null);
      setShown(next);
    });
    clearTimeout(resultTimer.current);
    resultTimer.current = setTimeout(() => startTransition(() => setShown(null)), ms);
  };

  const submit = async (raw: string, source: Source, pin: string | null = null) => {
    if (!raw.trim()) return;
    if (busyRef.current) {
      // Another card while one is being read is turned away, with a sound and a hint, so its owner taps again once the
      // result shows. The same card again is the reader seeing it twice.
      if (raw === reading.current) return;
      beep("wait");
      setWait(true);
      clearTimeout(waitTimer.current);
      waitTimer.current = setTimeout(() => setWait(false), WAIT_MS);
      return;
    }
    busyRef.current = true;
    reading.current = raw;
    clearTimeout(waitTimer.current);
    setWait(false);
    setChoosing(false);
    // Clear the last member's result, so the new one never reads as theirs while the server answers.
    clearTimeout(resultTimer.current);
    setShown(null);
    setBusy(true);
    const started = Date.now();
    try {
      const tap = await kioskTap(raw, source, pin);
      // This device was revoked or expired: show the pairing screen again.
      if (tap.result === "forbidden") router.refresh();

      if (tap.result === "clockedIn" || tap.result === "clockedOut" || tap.result === "locked" || tap.result === "tooShort") loadMembers.current();
      beep(tap.result);
      startTransition(() => {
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
          // Newest first; the same card tapped again keeps one entry, with the code the server gave it, and its place while it shows.
          const next = { card: tap.card, code: tap.code, url: tap.bindUrl, until: started + tap.msLeft };
          setPending(list => list.slice(0, 2).some(p => p.card === tap.card) ? list.map(p => p.card === tap.card ? next : p)
            : [next, ...list.filter(p => p.card !== tap.card)].slice(0, MAX_PENDING));
          setLinked(null);
          setShown(null);
        } else if (tap.result === "noPin") {
          show(tap, NO_PIN_MS);
        } else {
          show(tap, tap.result === "clockedIn" || tap.result === "clockedOut" ? SHORT_RESULT_MS : RESULT_MS);
        }
      });
    } catch {
      beep();
      show({ result: "failed" });
    } finally {
      busyRef.current = false;
      reading.current = null;
      startTransition(() => setBusy(false));
    }
  };

  const cancelPin = useCallback(() => startTransition(() => setAskPin(null)), []);

  const clockedIn = members.filter(person => person.inTime);
  const drawable = clockedIn.filter(person => person.drawTeams);
  const hasCircle = !!wide && (members.length > 0 || !!draw);
  const tapped = shown?.result === "clockedIn" || shown?.result === "clockedOut" ? shown : null;
  // A result, the PIN pad or new cards' QR codes show in the middle of the circle where there is one, everything else instead of it.
  const roomInCircle = hasCircle && !draw;
  const inCircle = roomInCircle && !!shown && !askPin;
  const pinInCircle = roomInCircle && !!askPin;
  // The newest two, the older one on the left.
  const newCards = roomInCircle && !shown && !askPin ? pending.slice(0, 2).reverse() : [];
  const covered = !roomInCircle && (!!askPin || !!shown || pending.length > 0);
  // The draw runs on the circle, so it is offered only while the circle shows.
  const canDraw = drawable.length > 1 && !draw && !shown && !covered && !askPin && !pending.length;
  if (choosing && !canDraw) setChoosing(false);
  // Made too narrow for the circle, there is nothing left to end the draw.
  if (draw && !wide) setDraw(null);

  const startDraw = (people: KioskMemberDTO[]) => {
    setChoosing(false);
    setDraw(newDraw(members, people, chosen.current));
    chosen.current = null;
  };
  const endDraw = useCallback(() => setDraw(null), []);

  // Who is in or was lately, for the idle screen; also refreshed right after each tap that changes it. A failed load keeps the last
  // list, and an answer older than one already shown is dropped.
  useEffect(() => {
    let latest = 0;
    loadMembers.current = () => {
      const request = ++latest;
      kioskMembers().then(list => { if (list && request === latest) startTransition(() => setMembers(list)); }).catch(() => { });
    };
    loadMembers.current();
    const timer = setInterval(() => loadMembers.current(), MEMBERS_POLL_MS);
    return () => {
      latest++;
      clearInterval(timer);
    };
  }, []);

  // The page under the full-screen kiosk would still scroll and show a scrollbar at the side, and a swipe on a tablet
  // would pull the whole screen down to refresh.
  useEffect(() => {
    const root = document.documentElement.style;
    const before = [root.overflow, root.overscrollBehavior];
    root.overflow = "hidden";
    root.overscrollBehavior = "none";
    return () => { [root.overflow, root.overscrollBehavior] = before; };
  }, []);

  // Keep the hidden input focused so a keyboard-style reader always types into it.
  useEffect(() => {
    const focus = () => input.current?.focus();
    focus();
    const timer = setInterval(focus, 1000);
    return () => clearInterval(timer);
  }, []);

  // Drop a QR code once someone has linked the card with it, or once it has expired.
  useEffect(() => {
    if (!pending.length) return;
    const timer = setInterval(async () => {
      const gone = await Promise.all(pending.map(async p =>
        Date.now() > p.until ? "expired" : (await kioskBindCodeActive(p.code)) ? null : "linked"));
      if (!gone.some(Boolean)) return;
      const linkedNow = pending.find((_, i) => gone[i] === "linked");
      if (linkedNow) setLinked(linkedNow.card);
      setPending(list => list.filter(p => !pending.some((q, i) => gone[i] && q.code === p.code)));
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pending]);

  useEffect(() => {
    if (!linked) return;
    const timer = setTimeout(() => setLinked(null), RESULT_MS);
    return () => clearTimeout(timer);
  }, [linked]);

  const submitRef = useRef(submit);
  useEffect(() => { submitRef.current = submit; });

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

  // Once NFC is allowed on this tablet, read cards without waiting for the button.
  useEffect(() => {
    if (!hasWebNfc) return;
    navigator.permissions?.query({ name: "nfc" as PermissionName })
      .then(status => { if (status.state === "granted") void startNfc(true); })
      .catch(() => { });
  }, [hasWebNfc, startNfc]);

  const present = clockedIn.length > 0 && t("clockedInNow", { count: clockedIn.length });
  const style = shown ? RESULT_STYLE[shown.result] : null;
  const ResultIcon = style?.icon;
  const tappedAt = tapped?.at && format.dateTime(tapped.at, { hour: "2-digit", minute: "2-digit" });
  const stayed = tapped?.result === "clockedOut" && tapped.seconds !== undefined && t("stayed", {
    hours: Math.floor(tapped.seconds / 3600),
    minutes: Math.floor(tapped.seconds % 3600 / 60),
  });

  const pinPad = askPin && (
    <PinPad
      key={askPin.attempt}
      name={askPin.name}
      error={askPin.error}
      busy={busy}
      inCircle={roomInCircle}
      onSubmit={pin => void submit(askPin.raw, "keyboard", pin)}
      onCard={raw => void submit(raw, "keyboard")}
      onCancel={cancelPin}
    />
  );

  return (
    <Box position="fixed" inset={0} zIndex="overlay" bg="bg" overflow="hidden"
      onClick={() => { input.current?.focus(); setChoosing(false); }}>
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
        <Center alignItems="safe center" flex="1" minH={0} overflowY="auto" p={{ base: 4, md: 8 }} bg="bg">
          <Stack align="center" textAlign="center" gap={6} maxW="xl">
            {askPin && !roomInCircle ? (
              <Box {...APPEAR}>{pinPad}</Box>
            ) : shown && ResultIcon && !inCircle ? (<Stack key={shown.result} align="center" gap={6} {...APPEAR}>
              <Box color={`${style!.palette}.fg`}><ResultIcon size={96} /></Box>
              {"name" in shown && <Heading size={{ base: "3xl", md: "5xl" }}>{shown.name}</Heading>}
              <Text fontSize={{ base: "xl", md: "3xl" }} fontWeight="semibold" color={`${style!.palette}.fg`}>
                {t(`results.${shown.result}`)}
              </Text>
              {tapped?.at && (
                <Text fontSize={{ base: "lg", md: "2xl" }} color="fg.muted">{tappedAt}{stayed && <>{" · "}{stayed}</>}</Text>
              )}
              {shown.result === "noPin" && <KioskQr value={`${window.location.origin}/cards`} w="56" />}
            </Stack>) : (!hasCircle || covered) && (
              <Stack key="prompt" align="center" gap={6} {...APPEAR}>
                <Box color="fg.muted"><LuNfc size={members.length ? 72 : 96} /></Box>
                <Heading size={{ base: "3xl", md: members.length ? "4xl" : "5xl" }}>{t("prompt")}</Heading>
                <Text fontSize={{ base: "2xl", md: "4xl" }} fontVariantNumeric="tabular-nums" color="fg.muted"><Clock /></Text>
                {present && <Text fontWeight="semibold" color="fg.muted">{present}</Text>}
                {linked && <Text fontSize="lg" color="green.fg">{t("linked", { card: linked })}</Text>}
              </Stack>
            )}
            {hasCircle && (
              <Box display={covered ? "none" : "block"}>
                <ClockedInRing members={members} draw={draw} hidden={covered}
                  icon={pinInCircle ? "pad" : inCircle ? style!.shape : newCards.length ? newCards.length > 1 ? "two" : "qr" : "nfc"}
                  card={pinInCircle ? pinPad : inCircle && shown.result === "noPin" ? <KioskQr value={`${window.location.origin}/cards`} w="full" /> : newCards.length > 0 && <NewCards cards={newCards} />}
                  tone={inCircle ? `${style!.palette}.fg` : undefined} onDrawEnd={endDraw} onPop={id => { chosen.current = { id, at: performance.now() }; }}>
                  {pinInCircle ? null : inCircle ? <>
                    {"name" in shown && <Heading fontSize={style!.shape === "qr" ? "4.4cqw" : "7cqw"} lineHeight="1.2" lineClamp={2}>{shown.name}</Heading>}
                    <Text fontSize={tapped ? "4.4cqw" : "max(3cqw, 0.875rem)"} lineHeight="1.3" fontWeight="semibold" color={`${style!.palette}.fg`} maxW="42cqw">
                      {t(`results.${shown.result}`)}
                    </Text>
                    {tapped && <Text fontSize="max(2.6cqw, 0.75rem)" color="fg.muted">{tappedAt}{stayed && <><br />{stayed}</>}</Text>}
                  </> : newCards.length ? (
                    // Room for the code above. The card's number over the QR code takes the same away below, or all would sit too high.
                    <Stack gap={0} align="center" pt="1.25rem" mb="-11.5cqw" maxW="54cqw" fontSize="xs" color="fg.muted">
                      {linked ? <Text fontWeight="semibold" color="green.fg">{t("linked", { card: linked })}</Text>
                        : <Text>{pending.length > 2 ? t("moreWaiting", { count: pending.length - 2 }) : t("scanToLink")}</Text>}
                      <Text maxW="46cqw" wordBreak="keep-all">{t("typeCode", { page: typeAt(newCards[0].url) })}</Text>
                    </Stack>
                  ) : <>
                    <Heading fontSize="6cqw" lineHeight="1.2">{t("prompt")}</Heading>
                    <Text fontSize="5cqw" lineHeight="1.2" fontVariantNumeric="tabular-nums" color="fg.muted"><Clock /></Text>
                    {present && <Text fontSize="max(2.6cqw, 0.75rem)" fontWeight="semibold" color="fg.muted">{present}</Text>}
                    {linked && <Text fontSize="max(2.6cqw, 0.75rem)" color="green.fg">{t("linked", { card: linked })}</Text>}
                  </>}
                </ClockedInRing>
              </Box>
            )}
            {/* Always takes its room, so the screen doesn't jump when it shows. */}
            <HStack fontSize={{ base: "lg", md: "2xl" }} visibility={wait || (busy && !askPin) ? "visible" : "hidden"}>
              {wait
                ? <Text fontWeight="semibold" color="orange.fg">{t("wait")}</Text>
                : <>{busy && <Spinner size="sm" color="fg.muted" />}<Text color="fg.muted">{t("reading")}</Text></>}
            </HStack>
          </Stack>
        </Center>

        {pending.length > 0 && covered && (
          <Stack
            w={{ base: "full", lg: "sm" }}
            maxH={{ base: "60%", lg: "full" }}
            flexShrink={0}
            p={4}
            pb={16}
            gap={4}
            justify="safe center"
            overflowY="auto"
            borderTopWidth={{ base: "1px", lg: 0 }}
            borderLeftWidth={{ base: 0, lg: "1px" }}
            bg="bg.subtle"
            animationName="fade-in"
            animationDuration="0.35s"
          >
            {pending.map(p => (
              <Stack key={p.code} align="center" textAlign="center" gap={2} {...APPEAR}>
                <Text fontWeight="semibold" fontSize="lg">{t("newCard", { card: p.card })}</Text>
                <KioskQr value={p.url} w={{ base: "56", lg: "64" }} />
                <Text fontSize="sm" color="fg.muted">{t("scanToLink")}</Text>
                <ManualCode code={p.code} url={p.url} />
              </Stack>
            ))}
          </Stack>
        )}
      </Flex>

      {nfcOn ? (
        <Badge position="absolute" bottom={4} left={4} size="lg" colorPalette="green" variant="subtle">
          <LuSmartphoneNfc />{t("nfcReading")}
        </Badge>
      ) : (
        <Button position="absolute" bottom={4} left={4} size="sm" variant="outline"
          onClick={() => { if (hasWebNfc) return void startNfc(); show({ result: "noWebNfc" }); }}>
          <LuSmartphoneNfc />{t("useDeviceNfc")}
        </Button>
      )}
      <HStack position="absolute" bottom={4} right={4}>
        {canDraw && (
          <Box display={{ base: "none", md: "block" }} position="relative"
            onClick={event => { event.stopPropagation(); input.current?.focus(); }}>
            {choosing && <DrawMenu people={drawable} onSelect={startDraw} />}
            <Button size="sm" variant="outline" aria-expanded={choosing}
              onClick={() => drawable.some(person => person.drawTeams?.length) ? setChoosing(open => !open) : startDraw(drawable)}>
              <LuDices />{t("draw.start")}
            </Button>
          </Box>
        )}
        {/* Hides the browser's bars on a tablet; Back leaves full screen. */}
        {canGoFullscreen && (
          <Button size="sm" variant="outline" onClick={() => void document.documentElement.requestFullscreen().catch(() => {})}>
            <LuMaximize />{t("fullscreen")}
          </Button>
        )}
      </HStack>
    </Box>
  );
}
