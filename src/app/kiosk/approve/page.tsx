import { getTranslations } from "next-intl/server";

import { Button, Container, EmptyState, Heading, Stack, VStack } from "@chakra-ui/react";
import { LuQrCode, LuTablet } from "react-icons/lu";

import { auth, Role, signIn } from "@/auth";
import { isPairCodeActive, KIOSK_DEVICE_DAYS } from "@/lib/data/kiosk-dto";
import ApproveKioskForm from "./ApproveKioskForm";

/** Opened by an admin from the QR code a device shows on /kiosk, to let that device be a kiosk. */
export default async function ApproveKioskPage(props: { searchParams: Promise<{ code?: string }> }) {
  const { code = "" } = await props.searchParams;
  const t = await getTranslations("KioskApprove");
  const session = await auth();

  const notice = (icon: React.ReactNode, description: string, action?: React.ReactNode) => (
    <EmptyState.Root>
      <EmptyState.Content>
        <EmptyState.Indicator>{icon}</EmptyState.Indicator>
        <VStack textAlign="center">
          <EmptyState.Title>{t("title")}</EmptyState.Title>
          <EmptyState.Description>{description}</EmptyState.Description>
        </VStack>
        {action}
      </EmptyState.Content>
    </EmptyState.Root>
  );

  if (!session) {
    return notice(<LuTablet />, t("signInRequired"), (
      <Button onClick={async () => {
        "use server";
        return signIn("keycloak", { redirectTo: `/kiosk/approve?code=${encodeURIComponent(code)}` });
      }}>{t("signIn")}</Button>
    ));
  }
  if (session.user.role !== Role.ADMIN) return notice(<LuTablet />, t("adminOnly"));
  if (!code || !(await isPairCodeActive(code))) return notice(<LuQrCode />, t("expired"));

  return (
    <Container maxW="sm" px={0}>
      <Stack gap={4}>
        <Heading as="h2" size="xl">{t("title")}</Heading>
        <ApproveKioskForm code={code} days={KIOSK_DEVICE_DAYS} />
      </Stack>
    </Container>
  );
}
