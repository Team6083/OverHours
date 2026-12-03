import { useLocale, useTranslations } from "next-intl";

import { Table, Text } from "@chakra-ui/react";

import RankingBadge from "@/components/ranking/RankingBadge";
import { formatDuration } from "@/lib/util";

export default function LeaderboardTable(props: {
  rankings: { id: string, name: string, duration: number }[];
  limits?: number;
  /** One number, like "203.5 h", which is easier to compare on a phone. */
  hoursOnly?: boolean;
}) {
  const { rankings, limits, hoursOnly } = props;
  const t = useTranslations("LeaderboardTable");
  const locale = useLocale();
  // Right-aligned with even-width digits so the decimal points line up down the column
  const hoursAlign = hoursOnly ? { textAlign: "end", fontVariantNumeric: "tabular-nums" } as const : {};

  return (
    <Table.Root size="sm">
      <Table.Header>
        <Table.Row bg="transparent">
          <Table.ColumnHeader>{t("columns.ranking")}</Table.ColumnHeader>
          <Table.ColumnHeader>{t("columns.user")}</Table.ColumnHeader>
          <Table.ColumnHeader {...hoursAlign}>{t("columns.totalTime")}</Table.ColumnHeader>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {rankings.slice(0, limits).map(({ id, name, duration }, index) => (
          <Table.Row key={id} bg="transparent">
            <Table.Cell><RankingBadge ranking={index + 1} size="md" /></Table.Cell>
            <Table.Cell>{name}</Table.Cell>
            <Table.Cell {...hoursAlign}>
              {hoursOnly ? (
                <Text fontWeight="medium">
                  {formatDuration(duration, { hoursOnly: true, locale })}
                  <Text as="span" fontSize="xs" color="fg.muted"> h</Text>
                </Text>
              ) : formatDuration(duration)}
            </Table.Cell>
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  )
}
