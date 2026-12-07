import { getTranslations } from "next-intl/server";

import { Button, EmptyState, Text, VStack } from "@chakra-ui/react";
import { LuNfc } from "react-icons/lu";

import { auth, signIn } from "@/auth";
import { isKioskRequest } from "@/lib/data/kiosk-dto";
import KioskPairing from "./KioskPairing";
import KioskScreen from "./KioskScreen";

/**
 * Full-screen card reader page for a tablet at the door. The device becomes a kiosk when an admin scans the QR code it
 * shows, or when someone signs in on it with an account that may tap cards.
 */
export default async function KioskPage() {
  const session = await auth();
  const t = await getTranslations("Kiosk");

  if (!(await isKioskRequest())) {
    return (
      <EmptyState.Root>
        <EmptyState.Content>
          <EmptyState.Indicator><LuNfc /></EmptyState.Indicator>
          <VStack textAlign="center">
            <EmptyState.Title>{t("title")}</EmptyState.Title>
            <EmptyState.Description>{t("pairRequired")}</EmptyState.Description>
          </VStack>
          <KioskPairing />
          {session ? <Text fontSize="sm" color="fg.muted">{t("notAllowed")}</Text> : (
            <VStack gap={1}>
              <Text fontSize="sm" color="fg.muted">{t("signInRequired")}</Text>
              <Button size="sm" variant="outline" onClick={async () => {
                "use server";
                return signIn("keycloak", { redirectTo: "/kiosk" });
              }}>{t("signIn")}</Button>
            </VStack>
          )}
        </EmptyState.Content>
      </EmptyState.Root>
    );
  }

  return <KioskScreen />;
}
