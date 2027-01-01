"use client";
import { useTranslations } from "next-intl";

import { Stack, Text } from "@chakra-ui/react";

/** Where to type the code. */
export const typeAt = (url: string) => {
  const page = new URL(url);
  return `${page.host}${page.pathname}`;
};

/** The code behind a QR code, with where to type it, for someone without a phone that can scan. */
export default function ManualCode(props: { code: string; url: string }) {
  const t = useTranslations("Kiosk");

  return (
    <Stack align="center" gap={0}>
      <Text fontFamily="mono" fontSize="3xl" fontWeight="bold" letterSpacing="0.2em">{props.code}</Text>
      <Text fontSize="sm" color="fg.muted">{t("typeCode", { page: typeAt(props.url) })}</Text>
    </Stack>
  );
}
