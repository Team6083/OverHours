"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Center, Spinner, Stack, Text } from "@chakra-ui/react";

import { kioskPairingState, kioskStartPairing } from "./actions";
import KioskQr from "./KioskQr";
import ManualCode from "./ManualCode";
import { useHasWebNfc } from "./useHasWebNfc";

const POLL_MS = 3000;

/**
 * The QR code a device shows until an admin scans it and lets it be a kiosk. A new one replaces it when it expires.
 * `personal`: someone signed in is making their own phone a reader, which needs Web NFC.
 */
export default function KioskPairing(props: { personal?: boolean }) {
  const t = useTranslations("Kiosk");
  const hasWebNfc = useHasWebNfc();
  if (props.personal && !hasWebNfc) return <Text color="orange.fg" maxW="sm" textAlign="center">{t("noNfc")}</Text>;
  return <PairingCode />;
}

function PairingCode() {
  const t = useTranslations("Kiosk");
  const router = useRouter();
  const [shown, setShown] = useState<{ code: string; url: string } | null>(null);
  const [round, setRound] = useState(0);
  // One pairing per round, even when an effect runs twice: each start replaces the device's cookie.
  const pairing = useRef<{ round: number; started: ReturnType<typeof kioskStartPairing> } | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    if (pairing.current?.round !== round) pairing.current = { round, started: kioskStartPairing() };
    const started = pairing.current.started;

    (async () => {
      const { code, url } = await started;
      if (stopped) return;
      setShown({ code, url });
      timer = setInterval(async () => {
        const state = await kioskPairingState().catch(() => "waiting" as const);
        if (state === "approved") router.refresh();
        if (state === "expired") setRound(current => current + 1);
      }, POLL_MS);
    })().catch(() => setTimeout(() => setRound(current => current + 1), POLL_MS));

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [round, router]);

  return (
    <Stack align="center" gap={3}>
      {shown ? <KioskQr value={shown.url} w="56" /> : <Center w="56" h="56" bg="white" rounded="md"><Spinner color="black" /></Center>}
      {shown && <ManualCode code={shown.code} url={shown.url} />}
      <Text fontSize="sm" color="fg.muted" maxW="xs">{t("pairHint")}</Text>
    </Stack>
  );
}
