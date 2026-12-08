import { getTranslations } from "next-intl/server";

import { EmptyState, Text, VStack } from "@chakra-ui/react";
import { LuNfc } from "react-icons/lu";

import { auth } from "@/auth";
import { isKioskRequest } from "@/lib/data/kiosk-dto";
import KioskPairing from "./KioskPairing";
import KioskScreen from "./KioskScreen";

/**
 * Full-screen card reader page for a tablet at the door, or the phone of someone who may tap cards. The device becomes
 * a kiosk when an admin scans the QR code it shows; a phone opened while signed in works only for that account.
 */
export default async function KioskPage() {
  const t = await getTranslations("Kiosk");
  const personal = !!(await auth())?.user.canTapCards;

  if (!(await isKioskRequest())) {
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
