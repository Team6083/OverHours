"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Box, Button, HStack, IconButton, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { LuChevronLeft, LuChevronRight } from "react-icons/lu";

import { addMonths, monthDates, weekDates } from "@/lib/attendance";

type Props = {
  month: string;
  selected: string;
  today: string;
  onMonthChange: (month: string) => void;
  onSelectDate: (date: string) => void;
  dayContent: (date: string) => { label: string; content: ReactNode };
  loading?: boolean;
  children?: ReactNode;
};

export default function MonthGrid(props: Props) {
  const { month, selected, today, onMonthChange, onSelectDate } = props;
  const format = useFormatter();
  const t = useTranslations("Attendance");
  const dates = monthDates(month);
  const offset = (new Date(`${dates[0]}T00:00:00Z`).getUTCDay() + 6) % 7;
  const weekdays = weekDates("2024-01-01").map(date =>
    format.dateTime(new Date(`${date}T00:00:00Z`), { timeZone: "UTC", weekday: "narrow" }));
  const monthLabel = format.dateTime(new Date(`${month}-01T00:00:00Z`), { timeZone: "UTC", year: "numeric", month: "long" });

  return (
    <Stack gap={3}>
      <HStack justify="space-between">
        <IconButton size="xs" variant="ghost" aria-label={t("calendar.previousMonth")} onClick={() => onMonthChange(addMonths(month, -1))}>
          <LuChevronLeft />
        </IconButton>
        <Text fontWeight="medium">{monthLabel}</Text>
        <IconButton size="xs" variant="ghost" aria-label={t("calendar.nextMonth")} onClick={() => onMonthChange(addMonths(month, 1))}>
          <LuChevronRight />
        </IconButton>
      </HStack>

      {props.children}
      <SimpleGrid columns={7} gap={1} opacity={props.loading ? 0.5 : 1}>
        {weekdays.map((weekday, index) => (
          <Text key={index} fontSize="xs" color="fg.muted" textAlign="center">{weekday}</Text>
        ))}
        {Array.from({ length: offset }, (_, index) => <Box key={`blank-${index}`} />)}
        {dates.map(date => {
          const { label, content } = props.dayContent(date);
          return (
            <Button
              key={date}
              variant="plain"
              h="auto"
              minW={0}
              px={0.5}
              py={1}
              rounded="md"
              borderWidth={date === selected ? "2px" : "1px"}
              borderColor={date === selected ? "brand.solid" : "border.muted"}
              title={label}
              aria-label={label}
              onClick={() => onSelectDate(date)}
              _hover={{ borderColor: "brand.solid" }}
            >
              <Stack gap={0} align="center" w="full" minW={0}>
                <Text fontSize="sm" lineHeight="1.25rem" fontWeight={date === today ? "bold" : "normal"} color={date === today ? "brand.fg" : undefined}>
                  {Number(date.slice(8))}
                </Text>
                {content}
              </Stack>
            </Button>
          );
        })}
      </SimpleGrid>
    </Stack>
  );
}
