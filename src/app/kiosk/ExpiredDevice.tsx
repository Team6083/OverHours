"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button, EmptyState, VStack } from "@chakra-ui/react";

import { kioskPairingState } from "./actions";
import KioskPairing from "./KioskPairing";

const POLL_MS = 3000;

/**
 * A device whose approval ran out. It waits for an admin to renew it, rather than pairing afresh, which would give it a
 * new secret and make the renewal useless; pairing afresh is a button away.
 */
export default function ExpiredDevice(props: { personal: boolean }) {
  const t = useTranslations("Kiosk");
  const router = useRouter();
  const [pairAgain, setPairAgain] = useState(false);

  useEffect(() => {
    if (pairAgain) return;
    const timer = setInterval(async () => {
      if (await kioskPairingState().catch(() => null) === "approved") router.refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [pairAgain, router]);

  if (pairAgain) return <KioskPairing personal={props.personal} />;
  return (
    <VStack textAlign="center" gap={4}>
      <EmptyState.Title>{t("title")}</EmptyState.Title>
      <EmptyState.Description>{t("expiredDevice")}</EmptyState.Description>
      <Button variant="outline" size="sm" onClick={() => setPairAgain(true)}>{t("pairAgain")}</Button>
    </VStack>
  );
}
