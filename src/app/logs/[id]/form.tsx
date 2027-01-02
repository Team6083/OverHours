"use client";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";

import { Button, Combobox, DataList, Field, Fieldset, GridItem, HStack, Input, Portal, SegmentGroup, SimpleGrid, Stack, Textarea, useFilter, useListCollection } from "@chakra-ui/react";
import { useAppOutdated } from "@team6083/ui";
import { LuCircleCheckBig, LuLock, LuTimer } from "react-icons/lu";

import { maskUid } from "@/lib/cards";
import { TimeLogDTO } from "@/lib/data/timelog-dto";
import { formSubmit } from "./actions";

const statusOptions = [
  {
    value: "CURRENTLY_IN",
    label: <HStack color="fg.info"><LuTimer />Currently In</HStack>
  },
  {
    value: "DONE",
    label: <HStack color="fg.success"><LuCircleCheckBig />Done</HStack>
  },
  {
    value: "LOCKED",
    label: <HStack color="fg.error"><LuLock />Locked</HStack>
  },
];

export default function LogForm(props: {
  isNew?: boolean;
  timeLog?: TimeLogDTO;
  userOptions: { label: string; value: string }[];
}) {
  const { isNew, timeLog, userOptions } = props;
  const t = useTranslations("LogEditPage.form");
  const tLock = useTranslations("LogEditPage.form.lock");
  const tVia = useTranslations("ClockVia");
  const via = (how?: TimeLogDTO["inVia"], card?: string, reader?: string) => {
    if (!how) return "-";
    if (how !== "Card" || !card) return tVia(how);
    return reader ? tVia("cardAt", { card: maskUid(card), reader }) : tVia("card", { card: maskUid(card) });
  };

  const tzOffset = new Date().getTimezoneOffset();

  const { contains } = useFilter({ sensitivity: "base" });

  const { collection, filter } = useListCollection({
    initialItems: userOptions,
    filter: contains,
  });

  const [state, action, pending] = useActionState(formSubmit, {
    prevValues: timeLog ? {
      id: timeLog.id,
      user: timeLog.userId,
      status: timeLog.status,
      clockInTime: new Date(timeLog.inTime.getTime() - tzOffset * 60 * 1000).toISOString().slice(0, 19),
      clockOutTime: timeLog.outTime ? new Date(timeLog.outTime.getTime() - tzOffset * 60 * 1000).toISOString().slice(0, 19) : undefined,
      notes: timeLog.notes || undefined,
    } : undefined
  });
  const outdated = useAppOutdated();

  const [selectedStatus, setSelectedStatus] = useState<string | null>(state.prevValues?.status || "CURRENTLY_IN");
  // Follow the status the server echoes back after a submit (adjusting state during render, not in an effect)
  const [syncedStatus, setSyncedStatus] = useState(state.prevValues?.status);
  if (state.prevValues?.status !== syncedStatus) {
    setSyncedStatus(state.prevValues?.status);
    if (state.prevValues?.status) setSelectedStatus(state.prevValues.status);
  }

  const userFieldError = state.issues?.filter(issue => issue.path[0] === "user").map(issue => issue.message).join(", ");
  const statusFieldError = state.issues?.filter(issue => issue.path[0] === "status").map(issue => issue.message).join(", ");
  const clockInFieldError = state.issues?.filter(issue => issue.path[0] === "clockInTime").map(issue => issue.message).join(", ");
  const clockOutFieldError = state.issues?.filter(issue => issue.path[0] === "clockOutTime").map(issue => issue.message).join(", ");
  const notesFieldError = state.issues?.filter(issue => issue.path[0] === "notes").map(issue => issue.message).join(", ");
  // Lock metadata is set by the server when the status changes (see lockFieldsForStatusChange)
  const wasLocked = timeLog?.status === "LOCKED";
  const willBeLocked = selectedStatus === "LOCKED";
  const lockHint = !wasLocked && willBeLocked ? tLock("willLock")
    : wasLocked && !willBeLocked ? tLock("willUnlock")
      : undefined;
  const lockedByLabel = timeLog?.lockedById
    ? userOptions.find(u => u.value === timeLog.lockedById)?.label ?? timeLog.lockedById
    : timeLog?.lockReason === "AUTO_TIMEOUT" ? tLock("bySystem")
      : timeLog?.lockReason === "ADMIN" ? tLock("byApi")
        : "-";

  const hasFieldErrors = !!(userFieldError || statusFieldError || clockInFieldError || clockOutFieldError || notesFieldError);

  return <form action={action}>
    <Fieldset.Root size="lg" invalid={hasFieldErrors} disabled={pending}>
      <Stack>
        <Fieldset.Legend>{isNew ? t("headings.createLog") : t("headings.editLog")}</Fieldset.Legend>
        <Fieldset.HelperText>
          {isNew
            ? t("helperText.createLog")
            : t("helperText.editLog")}
        </Fieldset.HelperText>
      </Stack>

      {timeLog && <input type="hidden" name="id" value={timeLog.id} />}

      <input type="hidden" name="tzOffset" value={tzOffset} />

      <Fieldset.Content>
        <SimpleGrid columns={{ base: 1, md: 2 }} gap={4}>
          {/* User Select */}
          <Field.Root required invalid={!!userFieldError}>
            <Field.Label>
              {t("labels.user")}
              <Field.RequiredIndicator />
            </Field.Label>

            <Combobox.Root
              collection={collection}
              onInputValueChange={(e) => filter(e.inputValue)}
              defaultValue={state.prevValues ? [state.prevValues.user] : undefined}
              required
            >
              <Combobox.Context>
                {(ctx) => <input type="hidden" name="user" value={ctx.value} />}
              </Combobox.Context>
              <Combobox.Control>
                <Combobox.Input placeholder={t("combobox.placeholder")} />
                <Combobox.IndicatorGroup>
                  <Combobox.ClearTrigger />
                  <Combobox.Trigger />
                </Combobox.IndicatorGroup>
              </Combobox.Control>
              <Portal>
                <Combobox.Positioner>
                  <Combobox.Content>
                    <Combobox.Empty>{t("combobox.noOptions")}</Combobox.Empty>
                    {collection.items.map((item) => (
                      <Combobox.Item item={item} key={item.value}>
                        {item.label}
                        <Combobox.ItemIndicator />
                      </Combobox.Item>
                    ))}
                  </Combobox.Content>
                </Combobox.Positioner>
              </Portal>
            </Combobox.Root>

            <Field.ErrorText>{userFieldError}</Field.ErrorText>
          </Field.Root>

          {/* Status */}
          <Field.Root required invalid={!!statusFieldError}>
            <Field.Label>
              {t("labels.status")}
              <Field.RequiredIndicator />
            </Field.Label>

            <SegmentGroup.Root
              name="status"
              size={{ base: "xs", sm: "sm", md: "md" }}
              value={selectedStatus}
              onValueChange={({ value }) => setSelectedStatus(value)}
            >
              <SegmentGroup.Indicator />
              <SegmentGroup.Items h={10} items={statusOptions} />
            </SegmentGroup.Root>

            {lockHint && <Field.HelperText>{lockHint}</Field.HelperText>}
            <Field.ErrorText>{statusFieldError}</Field.ErrorText>
          </Field.Root>

          {/* Clock-in Time */}
          <Field.Root required invalid={!!clockInFieldError}>
            <Field.Label>
              {t("labels.clockInTime")}
              <Field.RequiredIndicator />
            </Field.Label>
            <Input type="datetime-local" step="1" name="clockInTime" defaultValue={state.prevValues?.clockInTime} />
            <Field.ErrorText>{clockInFieldError}</Field.ErrorText>
          </Field.Root>

          {/* Clock-out Time */}
          <Field.Root disabled={selectedStatus === "CURRENTLY_IN"} invalid={!!clockOutFieldError}>
            <Field.Label>
              {t("labels.clockOutTime")}
              <Field.RequiredIndicator />
            </Field.Label>
            <Input type="datetime-local" step="1" name="clockOutTime" defaultValue={state.prevValues?.clockOutTime} />
            <Field.ErrorText>{clockOutFieldError}</Field.ErrorText>
          </Field.Root>

          {/* Notes */}
          <GridItem colSpan={{ base: 1, md: 2 }}>
            <Field.Root invalid={!!notesFieldError}>
              <Field.Label>
                {t("labels.notes")}
                <Field.RequiredIndicator />
              </Field.Label>
              <Textarea name="notes" defaultValue={state.prevValues?.notes} />
              <Field.ErrorText>{notesFieldError}</Field.ErrorText>
            </Field.Root>
          </GridItem>
        </SimpleGrid>
      </Fieldset.Content>

      {timeLog && (
        <DataList.Root orientation="horizontal">
          <DataList.Item>
            <DataList.ItemLabel>{t("labels.createdAt")}</DataList.ItemLabel>
            <DataList.ItemValue>{timeLog.createdAt.toLocaleString()}</DataList.ItemValue>
          </DataList.Item>
          <DataList.Item>
            <DataList.ItemLabel>{t("labels.lastUpdatedAt")}</DataList.ItemLabel>
            <DataList.ItemValue>{timeLog.updatedAt.toLocaleString()}</DataList.ItemValue>
          </DataList.Item>
          <DataList.Item>
            <DataList.ItemLabel>{tVia("inLabel")}</DataList.ItemLabel>
            <DataList.ItemValue>{via(timeLog.inVia, timeLog.inCard, timeLog.inReader)}</DataList.ItemValue>
          </DataList.Item>
          {timeLog.status === "DONE" && (
            <DataList.Item>
              <DataList.ItemLabel>{tVia("outLabel")}</DataList.ItemLabel>
              <DataList.ItemValue>{via(timeLog.outVia, timeLog.outCard, timeLog.outReader)}</DataList.ItemValue>
            </DataList.Item>
          )}
          {wasLocked && <>
            <DataList.Item>
              <DataList.ItemLabel>{tLock("reason")}</DataList.ItemLabel>
              <DataList.ItemValue>{tLock(`reasons.${timeLog.lockReason ?? "UNKNOWN"}`)}</DataList.ItemValue>
            </DataList.Item>
            <DataList.Item>
              <DataList.ItemLabel>{tLock("lockedAt")}</DataList.ItemLabel>
              <DataList.ItemValue>{timeLog.lockedAt ? timeLog.lockedAt.toLocaleString() : "-"}</DataList.ItemValue>
            </DataList.Item>
            <DataList.Item>
              <DataList.ItemLabel>{tLock("lockedBy")}</DataList.ItemLabel>
              <DataList.ItemValue>{lockedByLabel}</DataList.ItemValue>
            </DataList.Item>
          </>}
        </DataList.Root>
      )}

      <Button type="submit" loading={pending} disabled={outdated}>
        {isNew ? t("buttons.submitCreate") : t("buttons.submitEdit")}
      </Button>

      <Fieldset.ErrorText>
        {t("errors.someFieldsInvalid")}
      </Fieldset.ErrorText>
    </Fieldset.Root>
  </form>;
}
