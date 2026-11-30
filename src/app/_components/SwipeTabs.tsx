"use client";
import { ComponentProps, useRef, useState } from "react";

import { Tabs } from "@chakra-ui/react";

/** A swipe must move this far sideways, and mostly sideways, to change tabs. */
const MIN_DISTANCE = 60;

/** Something that scrolls sideways itself, such as a wide table, so a swipe on it is not a tab change. */
function scrollsSideways(target: Element, root: Element) {
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    const overflowX = getComputedStyle(el).overflowX;
    if ((overflowX === "auto" || overflowX === "scroll") && el.scrollWidth > el.clientWidth) return true;
  }
  return false;
}

/** Tabs that also change with a sideways swipe: left for the next tab, right for the previous one. */
export default function SwipeTabs(props: { values: string[] } & Omit<ComponentProps<typeof Tabs.Root>, "value" | "onValueChange">) {
  const { values, defaultValue, ...rootProps } = props;
  const [value, setValue] = useState(defaultValue ?? values[0]);
  const start = useRef<{ x: number; y: number } | null>(null);

  return (
    <Tabs.Root
      {...rootProps}
      value={value}
      onValueChange={(e) => setValue(e.value)}
      onTouchStart={(e) => {
        const root = e.currentTarget;
        const target = e.target as Element;
        // Touches in dialogs bubble here through React portals; only swipes on the page itself count.
        start.current = root.contains(target) && !scrollsSideways(target, root)
          ? { x: e.touches[0].clientX, y: e.touches[0].clientY }
          : null;
      }}
      onTouchEnd={(e) => {
        const from = start.current;
        start.current = null;
        if (!from) return;

        const dx = e.changedTouches[0].clientX - from.x;
        const dy = e.changedTouches[0].clientY - from.y;
        if (Math.abs(dx) < MIN_DISTANCE || Math.abs(dx) < Math.abs(dy) * 1.5) return;

        const next = values[values.indexOf(value) + (dx < 0 ? 1 : -1)];
        if (next) setValue(next);
      }}
    />
  );
}
