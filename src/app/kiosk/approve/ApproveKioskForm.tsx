"use client";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { Button, Card, Field, Input, Stack, Text } from "@chakra-ui/react";
import { LuCircleCheck, LuTablet } from "react-icons/lu";

import { approveKioskAction } from "./actions";

export default function ApproveKioskForm(props: { code: string; days: number; owner: string | null }) {
  const { code, days, owner } = props;
  const t = useTranslations("KioskApprove");
  const [name, setName] = useState("");
  const [result, setResult] = useState<boolean | null>(null);
  const [pending, startTransition] = useTransition();

  if (result) {
    return (
      <Stack align="center" textAlign="center" gap={3} py={6}>
        <LuCircleCheck size={40} color="var(--chakra-colors-green-fg)" />
        <Text fontWeight="semibold">{t("done", { name })}</Text>
        <Text fontSize="sm" color="fg.muted">{t("doneHint")}</Text>
      </Stack>
    );
  }

  return (
    <Card.Root size="sm">
      <Card.Header>
        <Card.Title display="flex" alignItems="center" gap={2}><LuTablet />{t("cardTitle")}</Card.Title>
        <Card.Description>{t("description", { days })}</Card.Description>
        {owner && <Card.Description color="orange.fg">{t("personal", { owner })}</Card.Description>}
      </Card.Header>
      <Card.Body>
        <Stack gap={4}>
          {result === false && <Text fontSize="sm" color="red.fg">{t("expired")}</Text>}
          <Field.Root>
            <Field.Label>{t("name")}</Field.Label>
            <Input value={name} maxLength={60} placeholder={t("namePlaceholder")} onChange={event => setName(event.target.value)} />
          </Field.Root>
          <Button
            colorPalette="brand"
            disabled={!name.trim()}
            loading={pending}
            onClick={() => startTransition(async () => setResult(await approveKioskAction(code, name).catch(() => false)))}
          >
            {t("approve")}
          </Button>
        </Stack>
      </Card.Body>
    </Card.Root>
  );
}
