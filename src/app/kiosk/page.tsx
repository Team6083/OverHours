import { getTranslations } from "next-intl/server";

import { Button, EmptyState, Text, VStack } from "@chakra-ui/react";
import { LuNfc } from "react-icons/lu";

import { auth, signIn } from "@/auth";
import { blockedPersonalDevice, isDeviceExpired, isKioskRequest } from "@/lib/data/kiosk-dto";
import ExpiredDevice from "./ExpiredDevice";
import KioskPairing from "./KioskPairing";
import KioskScreen from "./KioskScreen";

/**
 * Full-screen card reader page for a tablet at the door, or the phone of someone who may tap cards. The device becomes
 * a kiosk when an admin scans the QR code it shows; a phone opened while signed in works only for that account.
 */
export default async function KioskPage() {
  const t = await getTranslations("Kiosk");
  const personal = !!(await auth())?.user.canTapCards;

  // Someone's approved phone with them signed out: ask them back rather than pairing it again.
  const kiosk = await isKioskRequest();
  const blocked = kiosk ? null : await blockedPersonalDevice();
  if (blocked) {
    return (
      <EmptyState.Root>
        <EmptyState.Content>
          <EmptyState.Indicator><LuNfc /></EmptyState.Indicator>
          <VStack textAlign="center">
            <EmptyState.Title>{t("title")}</EmptyState.Title>
            <EmptyState.Description>
              {t(blocked.signedIn ? "ownerOnly" : "ownerSignIn", { owner: blocked.owner })}
            </EmptyState.Description>
          </VStack>
          {!blocked.signedIn && (
            <Button onClick={async () => {
              "use server";
              return signIn("keycloak", { redirectTo: "/kiosk" });
            }}>{t("signIn")}</Button>
          )}
        </EmptyState.Content>
      </EmptyState.Root>
    );
  }

  if (!kiosk && await isDeviceExpired()) {
    return (
      <EmptyState.Root>
        <EmptyState.Content>
          <EmptyState.Indicator><LuNfc /></EmptyState.Indicator>
          <ExpiredDevice personal={personal} />
        </EmptyState.Content>
      </EmptyState.Root>
    );
  }

  if (!kiosk) {
    return (
      <EmptyState.Root>
        <EmptyState.Content>
          <EmptyState.Indicator><LuNfc /></EmptyState.Indicator>
          <VStack textAlign="center">
            <EmptyState.Title>{t("title")}</EmptyState.Title>
            <EmptyState.Description>{t("pairRequired")}</EmptyState.Description>
          </VStack>
          {personal && <Text fontSize="sm" color="fg.muted" maxW="sm" textAlign="center">{t("personalPair")}</Text>}
          <KioskPairing personal={personal} />
        </EmptyState.Content>
      </EmptyState.Root>
    );
  }

  return <KioskScreen />;
}
