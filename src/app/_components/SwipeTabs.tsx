"use client";
import { ComponentProps, ReactNode, useEffect, useRef, useState } from "react";

import { Box, Flex, Tabs } from "@chakra-ui/react";

/**
 * Tabs whose pages sit side by side in a sideways scroller, so a swipe drags the next page in under
 * the finger and snaps to it; tapping a tab scrolls there.
 */
export default function SwipeTabs(props: {
  tabs: { value: string; label: ReactNode; content: ReactNode }[];
} & ComponentProps<typeof Box>) {
  const { tabs, ...boxProps } = props;
  const track = useRef<HTMLDivElement>(null);
  const panels = useRef<(HTMLDivElement | null)[]>([]);
  const [index, setIndex] = useState(0);
  const [height, setHeight] = useState<number>();

  // The track is as tall as the page shown, so a short page isn't followed by the other page's empty space.
  useEffect(() => {
    const panel = panels.current[index];
    if (!panel) return;
    const observer = new ResizeObserver(() => setHeight(panel.offsetHeight));
    observer.observe(panel);
    return () => observer.disconnect();
  }, [index]);

  // One page plus the gap between pages.
  const step = () => (panels.current[1]?.offsetLeft ?? 0) - (panels.current[0]?.offsetLeft ?? 0) || 1;

  const onScroll = () => {
    const el = track.current;
    if (el) setIndex(Math.round(el.scrollLeft / step()));
  };

  const select = (value: string) => {
    track.current?.scrollTo({ left: tabs.findIndex(tab => tab.value === value) * step(), behavior: "smooth" });
  };

  return (
    <Box {...boxProps}>
      <Tabs.Root value={tabs[index]?.value} onValueChange={(e) => select(e.value)}>
        <Tabs.List>
          {tabs.map(tab => <Tabs.Trigger key={tab.value} value={tab.value}>{tab.label}</Tabs.Trigger>)}
        </Tabs.List>
      </Tabs.Root>

      <Flex
        ref={track}
        onScroll={onScroll}
        align="flex-start"
        gap={6}
        overflowX="auto"
        overflowY="hidden"
        scrollSnapType="x mandatory"
        overscrollBehaviorX="contain"
        h={height ? `${height}px` : undefined}
        css={{ scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}
      >
        {tabs.map((tab, i) => (
          <Box
            key={tab.value}
            ref={(el: HTMLDivElement | null) => { panels.current[i] = el; }}
            role="tabpanel"
            aria-hidden={i !== index}
            flex="0 0 100%"
            minW={0}
            pt={4}
            scrollSnapAlign="start"
            scrollSnapStop="always"
          >
            {tab.content}
          </Box>
        ))}
      </Flex>
    </Box>
  );
}
