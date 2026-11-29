"use client";
import { useFormatter, useNow, useTranslations } from "use-intl";

import { ClientOnly, Text } from "@chakra-ui/react";
import { Tooltip } from "@team6083/ui";

import { ComponentPropsWithoutChildren, formatDuration } from "@/lib/util";

export default function LastUpdatedText(props: {
  date: Date;
  /** Just the time since, like "13s", ticking every second. */
  compact?: boolean;
} & ComponentPropsWithoutChildren<typeof Text>) {
  const { date, compact, ...textProps } = props;

  const nextIntlNow = useNow({ updateInterval: compact ? 1000 : 10000 });
  const now = date > nextIntlNow ? date : nextIntlNow; // Because useNow might be slightly behind

  const t = useTranslations("LastUpdatedText");
  const formatter = useFormatter();

  return (
    <ClientOnly>
      <Tooltip content={date.toLocaleString()}>
        <Text {...textProps}>
          {compact
            ? formatDuration((now.getTime() - date.getTime()) / 1000, { hideSecondsFromMinute: true })
            : t("lastUpdated", { timeString: formatter.relativeTime(date, now) })}
        </Text>
      </Tooltip>
    </ClientOnly>
  );
}
