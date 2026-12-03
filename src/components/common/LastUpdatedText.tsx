"use client";
import { useFormatter, useNow, useTranslations } from "use-intl";

import { ClientOnly, Text } from "@chakra-ui/react";
import { Tooltip } from "@team6083/ui";

import { ComponentPropsWithoutChildren } from "@/lib/util";

export default function LastUpdatedText(props: {
  date: Date;
  /** Short, like "Updated 10s ago". */
  compact?: boolean;
} & ComponentPropsWithoutChildren<typeof Text>) {
  const { date, compact, ...textProps } = props;

  const nextIntlNow = useNow({ updateInterval: 10000 });
  const now = date > nextIntlNow ? date : nextIntlNow; // Because useNow might be slightly behind

  const t = useTranslations("LastUpdatedText");
  const formatter = useFormatter();

  return (
    <ClientOnly>
      <Tooltip content={date.toLocaleString()}>
        <Text {...textProps}>
          {compact && now.getTime() - date.getTime() < 10000
            ? t("updatedJustNow")
            : compact
            ? t("updatedAgo", { timeString: formatter.relativeTime(date, { now, style: "narrow" }) })
            : t("lastUpdated", { timeString: formatter.relativeTime(date, now) })}
        </Text>
      </Tooltip>
    </ClientOnly>
  );
}
