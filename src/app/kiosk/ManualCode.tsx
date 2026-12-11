"use client";
import { useTranslations } from "next-intl";

import { Stack, Text } from "@chakra-ui/react";

/** The code behind a QR code, with where to type it, for someone without a phone that can scan. */
export default function ManualCode(props: { code: string; url: string }) {
  const t = useTranslations("Kiosk");
  const page = new URL(props.url);

  return (
    <Stack align="center" gap={0}>
      <Text fontFamily="mono" fontSize="3xl" fontWeight="bold" letterSpacing="0.2em">{props.code}</Text>
      <Text fontSize="sm" color="fg.muted">{t("typeCode", { page: `${page.host}${page.pathname}` })}</Text>
    </Stack>
  );
}
