"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";

import { Alert, Box, Button, Checkbox, Flex, Input, SegmentGroup, Slider, Stack, Text } from "@chakra-ui/react";
import { toaster, useApiErrorMessage, useAppOutdated } from "@team6083/ui";

import DeleteDialog from "@/components/common/DeleteDialog";
import { LabDay, layers, planKey, PlanSummary, repeatKey, statuses } from "@/lib/lab-hours";
import { saveHours } from "./actions";

function minutes(value: string) {
  const [hours, mins] = value.split(":").map(Number);
  return hours * 60 + mins;
}
function time(value: number) {
  return [Math.floor(value / 60), value % 60].map(n => String(n).padStart(2, "0")).join(":");
}

type Props = { today: string; repeat?: PlanSummary; start: string; row?: LabDay; series: boolean; onDone: (date: string) => string | undefined; onCancel: () => void };

export default function HoursForm(props: Props) {
  const t = useTranslations("LabHours");
  const [whole, setWhole] = useState(props.series && !!props.repeat);
  return <Stack gap={4}>
    {props.row && props.repeat && <Button size="sm" variant="outline" onClick={() => setWhole(!whole)}>
      {t(whole ? "oneDay" : "whole")}
    </Button>}
    <Editor key={String(whole)} {...props} series={props.series || whole} repeat={whole ? props.repeat : undefined} />
  </Stack>;
}

function Editor({ start, today, row, repeat, series, onDone, onCancel }: Props) {
  const source = repeat ?? row;
  const standalone = row?.layer === "single" && !row.fallback && row.date >= today;
  const t = useTranslations("LabHours");
  const router = useRouter();
  const locale = useLocale();
  const outdated = useAppOutdated();
  const message = useApiErrorMessage();
  const [pending, transition] = useTransition();
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<FormData | null>(null);
  const [layer, setLayer] = useState<typeof layers[number]>("regular");
  const [state, setState] = useState<LabDay["status"]>(source?.status ?? "OPEN");
  const [timed, setTimed] = useState(!!source?.opens);
  const [range, setRange] = useState([minutes(source?.opens ?? "09:00"), minutes(source?.closes ?? "21:00")]);
  const [following, setFollowing] = useState(false);
  const [expected] = useState(repeat ? repeatKey(repeat) : row && planKey(row));
  const sliderLabels = { "aria-label": [t("opens"), t("closes")] };
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });

  async function submit(data: FormData) {
    setError("");
    try {
      const saved = await saveHours(source?.id ?? null, data);
      if (saved === "invalid" || saved === "failed" || saved === "conflict") {
        setError(t(saved));
        return;
      }
      const href = onDone(saved);
      if (href) router.push(href);
      toaster.create({ type: "success", title: t("saved") });
    } catch (e) {
      setError(message(e));
    }
  }

  return <form onSubmit={event => {
    event.preventDefault();
    if (pending || outdated) return;
    const data = new FormData(event.currentTarget);
    const button = (event.nativeEvent as SubmitEvent).submitter;
    if (button instanceof HTMLButtonElement && button.name) data.set(button.name, button.value);
    data.set("layer", series ? layer : "single");
    if (repeat) data.set("whole", repeat.layer);
    data.set("status", state);
    if (state === "OPEN" && timed) {
      data.set("opens", time(range[0]));
      data.set("closes", time(range[1]));
    }
    if (!series && !row) {
      data.set("start", start);
      data.set("end", start);
      for (let i = 0; i < 7; i++) data.append("weekdays", String(i));
    } else if (expected) {
      data.set("expected", expected);
    }
    if (data.has("remove")) setRemoving(data);
    else transition(() => submit(data));
  }}>
    <Stack gap="4">
      {series && <>
        {repeat ? <Stack gap={1}>
          <Text fontWeight="medium">{t(repeat.layer)}</Text>
          <Text fontSize="sm" color="fg.muted">{t("wholeHint")}</Text>
        </Stack> : <>
        <SegmentGroup.Root value={layer} onValueChange={e => {
          const next = layers.find(value => value === e.value);
          if (next) setLayer(next);
        }}>
          <SegmentGroup.Indicator />
          {layers.map(value => <SegmentGroup.Item key={value} value={value} flex="1" justifyContent="center">
            <SegmentGroup.ItemText>{t(value)}</SegmentGroup.ItemText><SegmentGroup.ItemHiddenInput />
          </SegmentGroup.Item>)}
        </SegmentGroup.Root>
        <Text fontSize="sm" color="fg.muted">{layer === "regular" ? t("regularHint") : t("periodHint")}</Text>
        </>}
        <Flex gap="3" wrap="wrap">
          <Stack as="label" gap={2} flex="1" minW="0">{t("from")}<Input required name="start" type="date" min={repeat ? today : undefined} defaultValue={repeat?.date ?? start} /></Stack>
          <Stack as="label" gap={2} flex="1" minW="0">{t("to")}<Input required name="end" type="date" min={repeat ? today : undefined} defaultValue={repeat?.end ?? start} /></Stack>
        </Flex>
        <fieldset>
          <legend>{t("repeat")}</legend>
          <Flex gap="3" wrap="wrap" mt="2">
            {Array.from({ length: 7 }, (_, i) => <Checkbox.Root key={i} name="weekdays" value={String(i)} defaultChecked={repeat?.weekdays.includes(i) ?? true}>
              <Checkbox.HiddenInput /><Checkbox.Control />
              <Checkbox.Label>{weekday.format(Date.UTC(2024, 0, 1 + i))}</Checkbox.Label>
            </Checkbox.Root>)}
          </Flex>
        </fieldset>
      </>}
      {!series && <Text fontSize="sm" color="fg.muted">
        {row && t("source", { layer: t(row.layer) })} {t(following ? "followingHint" : "singleHint")}
      </Text>}
      {!series && row && row.date >= today && row.layer !== "single" && <Checkbox.Root name="following" value={row.layer} checked={following}
        onCheckedChange={e => setFollowing(e.checked === true)}>
        <Checkbox.HiddenInput /><Checkbox.Control /><Checkbox.Label>{t("applyLater")}</Checkbox.Label>
      </Checkbox.Root>}
      {!series && row && !following && <Stack as="label" gap={2}>{t("date")}<Input required name="date" type="date" defaultValue={row.date} /></Stack>}
      <Stack gap="2">
        <Text>{t("status")}</Text>
        <SegmentGroup.Root value={state} onValueChange={e => {
          const next = statuses.find(s => s === e.value);
          if (next) setState(next);
        }}>
          <SegmentGroup.Indicator />
          {statuses.map(s => <SegmentGroup.Item key={s} value={s} flex="1" justifyContent="center">
            <SegmentGroup.ItemText>{t(s)}</SegmentGroup.ItemText><SegmentGroup.ItemHiddenInput />
          </SegmentGroup.Item>)}
        </SegmentGroup.Root>
      </Stack>
      {state === "ON_REQUEST" && <Text color="fg.muted" fontSize="sm">{t("requestHint")}</Text>}
      {state === "OPEN" && <Checkbox.Root checked={timed} onCheckedChange={e => setTimed(e.checked === true)}>
        <Checkbox.HiddenInput /><Checkbox.Control /><Checkbox.Label>{t("time")}</Checkbox.Label>
      </Checkbox.Root>}
      {state === "OPEN" && timed && <Box px="3" pb="2">
        <Slider.Root min={0} max={1425} step={15} minStepsBetweenThumbs={1} value={range}
          {...sliderLabels} onValueChange={e => setRange(e.value)}>
          <Flex justify="space-between" mb="3" fontVariantNumeric="tabular-nums">
            <Text>{t("opens")} {time(range[0])}</Text><Text>{t("closes")} {time(range[1])}</Text>
          </Flex>
          <Slider.Control><Slider.Track><Slider.Range /></Slider.Track>
            <Slider.Thumbs />
          </Slider.Control>
        </Slider.Root>
      </Box>}
      <Stack as="label" gap={2}>{t("note")}<Input name="note" maxLength={200} placeholder={t("hint")} defaultValue={source?.note} /></Stack>
      {error && <Alert.Root status="error"><Alert.Indicator /><Alert.Title>{error}</Alert.Title></Alert.Root>}
      <Flex justify="end" gap="2">
        <Button variant="outline" type="button" disabled={pending} onClick={onCancel}>{t("dismiss")}</Button>
        <Button type="submit" disabled={outdated || state === "PENDING"} loading={pending}>{source ? t("save") : t("add")}</Button>
      </Flex>
      {(following || repeat || standalone) && <Button variant="outline" colorPalette="red" type="submit" name="remove" value="1"
        formNoValidate disabled={outdated} loading={pending}>
        {t(repeat ? "removeWhole" : standalone ? "removeDay" : "remove")}
      </Button>}
      {!series && row?.fallback && !following && <Button variant="outline" type="submit" name="restore" value={row.layer}
        formNoValidate disabled={outdated} loading={pending}>
        {t("restore", { layer: t(row.fallback) })}
      </Button>}
    </Stack>
    <DeleteDialog open={!!removing} onOpenChange={open => { if (!open) setRemoving(null); }}
      message={t(repeat ? "wholeConfirm" : standalone ? "dayConfirm" : "removeConfirm")} onDelete={async () => { if (removing) await submit(removing); }} />
  </form>;
}
