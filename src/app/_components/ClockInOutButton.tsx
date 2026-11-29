"use client";
import { useFormatter, useTranslations } from "next-intl";
import { useTransition } from "react";

import { Button, ButtonProps, Icon, Text } from "@chakra-ui/react";
import { toaster, useAppOutdated } from "@team6083/ui";
import { LuDoorOpen, LuTimer } from "react-icons/lu";

import { TimeLogDTO } from "@/lib/data/timelog-dto";
import { formatDuration } from "@/lib/util";
import { userClockToggle } from "../actions";
import { useClockStatus } from "./ClockStatus";

export default function ClockInOutButton(props: {
  isClockedIn: boolean,
  userId: string,
  /** Shows the clock status as small text after the label. */
  lastLog?: TimeLogDTO,
  showStatus?: boolean,
} & ButtonProps) {
  const { isClockedIn, userId, lastLog, showStatus, ...buttonProps } = props;
  const { statusText } = useClockStatus(lastLog);
  const t = useTranslations("HomePage");
  const format = useFormatter();

  const [isPending, startTransition] = useTransition();
  const outdated = useAppOutdated();

  const handleClick = () => startTransition(() => {
    return userClockToggle(userId, isClockedIn)
      .then((v) => {
        if (!v.ok && v.error) {
          if (v.error.name === "AlreadyClockedInError") {
            toaster.warning({
              title: t("userClockToggleButton.errors.alreadyClockedIn.title"),
              description: t("userClockToggleButton.errors.alreadyClockedIn.description")
            });
          } else if (v.error.name === "NotClockedInError") {
            toaster.warning({
              title: t("userClockToggleButton.errors.notClockedIn.title"),
              description: t("userClockToggleButton.errors.notClockedIn.description")
            });
          } else if (v.error.name === "TimeLogTooShortError") {
            const minDurationSec = "minDurationSec" in v.error ? v.error.minDurationSec : undefined;
            const minDurationStr = formatDuration(minDurationSec ?? 0);

            toaster.warning({
              title: t("userClockToggleButton.errors.timeLogTooShort.title"),
              description: t("userClockToggleButton.errors.timeLogTooShort.description", { minDuration: minDurationStr })
            });
          } else if (v.error.name === "AutoLockedError") {
            const cutoff = "cutoff" in v.error && v.error.cutoff
              ? format.dateTime(new Date(v.error.cutoff), { dateStyle: "short", timeStyle: "short" })
              : "-";

            toaster.error({
              title: t("userClockToggleButton.errors.autoLocked.title"),
              description: t("userClockToggleButton.errors.autoLocked.description", { cutoff }),
            });
          } else {
            toaster.error({
              title: t("userClockToggleButton.errors.genericError.title"),
              description: t("userClockToggleButton.errors.genericError.description")
            });
          }
        } else if (v.ok) {
          toaster.success({
            title: t(`userClockToggleButton.messages.${isClockedIn ? "clockedOut" : "clockedIn"}.title`),
            description: t(`userClockToggleButton.messages.${isClockedIn ? "clockedOut" : "clockedIn"}.description`)
          });
        }
      });
  });

  return (
    <Button
      width="full" size="xs" variant="surface"
      colorPalette={isClockedIn ? "purple" : "brand"}
      onClick={handleClick}
      loading={isPending}
      disabled={outdated}
      {...buttonProps}
    >
      {isClockedIn ? t("buttons.clockOut") : t("buttons.clockIn")}
      <Icon>{isClockedIn ? <LuDoorOpen /> : <LuTimer />}</Icon>
      {showStatus && <Text as="span" fontSize="2xs" fontWeight="normal" opacity={0.8} truncate suppressHydrationWarning>· {statusText}</Text>}
    </Button>
  );
}
