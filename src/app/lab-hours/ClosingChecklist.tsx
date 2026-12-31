"use client";

import { useTranslations } from "next-intl";

import { Badge, Button, Grid, HStack, Stack, Text } from "@chakra-ui/react";

import Disclosure from "@/components/common/Disclosure";
import type { ClosingSnapshot } from "@/generated/prisma";
import { type CheckState, states } from "@/lib/closing-checklist";

const colors = { unchecked: "orange", done: "green", na: "gray" };

export function ClosingChecklist({ labels, answers, onChange, disabled }: {
  labels: string[];
  answers: CheckState[];
  onChange: (next: CheckState[]) => void;
  disabled: boolean;
}) {
  const t = useTranslations("ClosingChecklist");
  return <Stack gap={3}>
    {labels.map((label, index) => <Stack key={label} gap={1}>
      <Text fontSize="sm" fontWeight="medium" overflowWrap="anywhere">{label}</Text>
      <Grid role="group" aria-label={label} templateColumns="repeat(3, minmax(0, 1fr))" gap={1}>
        {states.map(state => <Button size="xs" key={state} type="button" disabled={disabled}
          variant={answers[index] === state ? "subtle" : "outline"}
          colorPalette={answers[index] === state ? colors[state] : "gray"}
          aria-pressed={answers[index] === state}
          onClick={() => onChange(answers.map((old, i) => i === index ? state : old))}>
          {t(state)}
        </Button>)}
      </Grid>
    </Stack>)}
  </Stack>;
}

export function ChecklistResult({ snapshot }: { snapshot: ClosingSnapshot }) {
  const t = useTranslations("ClosingChecklist");
  return <Disclosure label={t("result")}>
    <Stack gap={2} py={3}>
      <Text color="fg.muted" fontSize="sm">{t(snapshot.block ? "block" : "warn")}</Text>
      {snapshot.labels.map((label, index) => {
        const value = states.find(state => state === snapshot.states[index]) ?? "unchecked";
        return <HStack key={label} justify="space-between">
          <Text fontSize="sm" overflowWrap="anywhere">{label}</Text>
          <Badge colorPalette={colors[value]}>{t(value)}</Badge>
        </HStack>;
      })}
    </Stack>
  </Disclosure>;
}
