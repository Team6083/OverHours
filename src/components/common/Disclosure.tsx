"use client";
import type { ReactNode } from "react";

import { Button, Collapsible } from "@chakra-ui/react";
import { LuChevronDown } from "react-icons/lu";

/** A label that shows or hides what is under it. The content stays mounted, so a form in it keeps its values. */
export default function Disclosure({ label, children, ...rootProps }: { label: ReactNode; children: ReactNode } & Collapsible.RootProps) {
  return <Collapsible.Root {...rootProps}>
    <Collapsible.Trigger asChild>
      <Button size="sm" variant="ghost" px={2} ms={-2}>
        {label}
        <Collapsible.Indicator transition="transform 0.2s" _open={{ transform: "rotate(180deg)" }}><LuChevronDown /></Collapsible.Indicator>
      </Button>
    </Collapsible.Trigger>
    <Collapsible.Content>{children}</Collapsible.Content>
  </Collapsible.Root>;
}
