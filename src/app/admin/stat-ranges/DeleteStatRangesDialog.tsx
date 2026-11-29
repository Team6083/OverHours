"use client";
import { useFormatter, useTranslations } from "next-intl";

import { Badge, HStack, Text } from "@chakra-ui/react";
import { FactList } from "@team6083/ui";

import GenericClipboard from "@/components/common/Clipboard";
import DeleteDialog, { type DeleteDialogControls } from "@/components/common/DeleteDialog";
import { StatRangeDTO } from "@/lib/data/statrange-dto";
import { handleDeleteStatRanges } from "./actions";

/** Asks before deleting stat ranges: the facts of one range, or a badge per range. */
export default function DeleteStatRangesDialog(props: DeleteDialogControls & {
  statRanges: StatRangeDTO[];
}) {
  const { statRanges, ...controls } = props;
  const t = useTranslations("DeleteDialog");
  const format = useFormatter();

  return <DeleteDialog
    {...controls}
    message={t("statRanges.message", { count: statRanges.length })}
    onDelete={() => handleDeleteStatRanges(statRanges.map(statRange => statRange.id))}
  >
    {statRanges.length === 1 ? (
      <FactList alignItems="start" items={[
        { label: t("facts.id"), value: <GenericClipboard wordBreak="break-all" value={statRanges[0].id} /> },
        { label: t("facts.name"), value: statRanges[0].name },
        { label: t("facts.startDate"), value: format.dateTime(statRanges[0].startDate, { dateStyle: "medium" }) },
        { label: t("facts.endDate"), value: format.dateTime(statRanges[0].endDate, { dateStyle: "medium" }) },
        {
          label: t("facts.status"),
          value: <Badge colorPalette={statRanges[0].status === "ACTIVE" ? "green" : "gray"}>{statRanges[0].status}</Badge>,
        },
        { label: t("facts.createdAt"), value: format.dateTime(statRanges[0].createdAt, { dateStyle: "medium", timeStyle: "short" }) },
      ]} />
    ) : <>
      <HStack flexWrap="wrap" gap={2}>
        {statRanges.map(statRange => <Badge key={statRange.id} colorPalette="brand">{statRange.name}</Badge>)}
      </HStack>
      <Text color="fg.muted">{t("statRanges.selected", { count: statRanges.length })}</Text>
    </>}
  </DeleteDialog>;
}
