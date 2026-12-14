import { getTranslations } from "next-intl/server";

import { Button, Container, EmptyState, Heading, Stack, VStack } from "@chakra-ui/react";
import { LuQrCode, LuTablet } from "react-icons/lu";

import CodeEntryForm from "@/app/_components/CodeEntryForm";
import { auth, Role, signIn } from "@/auth";
import { getActivePairRequest, KIOSK_DEVICE_DAYS, PERSONAL_DEVICE_DAYS } from "@/lib/data/kiosk-dto";
import { normalizeCode } from "@/lib/short-code";
import ApproveKioskForm from "./ApproveKioskForm";

/** Opened by an admin from the QR code a device shows on /kiosk, or by typing the code under it, to let that device be a kiosk. */
export default async function ApproveKioskPage(props: { searchParams: Promise<{ code?: string }> }) {
  const code = normalizeCode((await props.searchParams).code ?? "");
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
  const request = code ? await getActivePairRequest(code) : null;
  if (!request) {
    return notice(<LuQrCode />, code ? t("expired") : t("enterCode"), (
      <CodeEntryForm action="/kiosk/approve" label={t("code")} submit={t("next")} />
    ));
  }

  return (
    <Container maxW="sm" px={0}>
      <Stack gap={4}>
        <Heading as="h2" size="xl">{t("title")}</Heading>
        <ApproveKioskForm code={code} days={request.owner ? PERSONAL_DEVICE_DAYS : KIOSK_DEVICE_DAYS} owner={request.owner} />
      </Stack>
    </Container>
  );
}
