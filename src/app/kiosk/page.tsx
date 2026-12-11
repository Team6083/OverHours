import { getTranslations } from "next-intl/server";

import { EmptyState, VStack } from "@chakra-ui/react";
import { LuNfc } from "react-icons/lu";

import { isKioskRequest } from "@/lib/data/kiosk-dto";
import KioskPairing from "./KioskPairing";
import KioskScreen from "./KioskScreen";

/** Full-screen card reader page for a tablet at the door. The device becomes a kiosk when an admin scans the QR code it shows. */
export default async function KioskPage() {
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
        </EmptyState.Content>
      </EmptyState.Root>
    );
  }

  return <KioskScreen />;
}
