"use client";
import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef } from "react";

import { Box, Text } from "@chakra-ui/react";

import KioskQr from "./KioskQr";
import { BOX, QR_APART, QR_SIZE } from "./ring-layout";

const MOVE_MS = 350;

type Card = { card: string; code: string; url: string };

/** One or two new cards' QR codes in the middle of the circle. One comes out of the middle and the other makes room for it. */
export default function NewCards({ cards }: { cards: Card[] }) {
  return (
    <Box position="relative" w={`${QR_SIZE / BOX * 100}cqw`} aspectRatio={1}>
      {cards.map((card, i) => <NewCard key={card.code} {...card} x={cards.length < 2 ? 0 : (i * 2 - 1) * QR_APART / BOX * 100} />)}
    </Box>
  );
}

function NewCard({ card, code, url, x }: Card & { x: number }) {
  const t = useTranslations("Kiosk");
  const box = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    box.current?.animate([{ transform: "translateX(0) scale(0.5)", opacity: 0, offset: 0 }], { duration: MOVE_MS, easing: "ease-out" });
  }, []);

  return (
    <Box ref={box} position="absolute" inset={0} whiteSpace="nowrap" transition={`transform ${MOVE_MS}ms ease-out`} _motionReduce={{ transition: "none" }}
      style={{ transform: `translateX(${x}cqw)` }}>
      <Text position="absolute" bottom="100%" insetX={0} mb="0.6cqw" fontSize="max(2.6cqw, 0.875rem)" lineHeight="1.2" fontWeight="semibold">{t("newCard", { card })}</Text>
      <KioskQr value={url} w="full" />
      <Text position="absolute" top="100%" insetX={0} fontFamily="mono" fontSize="xl" lineHeight="1.3" fontWeight="bold" letterSpacing="0.2em">{code}</Text>
    </Box>
  );
}
