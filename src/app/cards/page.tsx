import { getFormatter, getTranslations } from "next-intl/server";

import { Badge, Button, Card, Code, Container, Heading, HStack, Icon, Stack, Text } from "@chakra-ui/react";
import { LuTrash2 } from "react-icons/lu";

import { auth } from "@/auth";
import { maskUid } from "@/lib/cards";
import { getKioskPinRequiredFor, kioskPinWhen } from "@/lib/config";
import { getUserCards, hasKioskPin } from "@/lib/data/card-dto";
import { redirectToSignIn } from "@/lib/require-sign-in";
import { removeMyCard } from "./actions";
import PinForm from "./PinForm";

/** The signed-in member's cards, and the PIN a kiosk asks for when a card is read by a keyboard-style reader. */
export default async function MyCardsPage() {
  const session = await auth();
  if (!session?.user.id) return redirectToSignIn();

  const t = await getTranslations("MyCards");
  const format = await getFormatter();
  const [cards, hasPin] = await Promise.all([getUserCards(session.user.id), hasKioskPin()]);

  return (
    <Container maxW="md" px={0}>
      <Stack gap={6}>
        <Heading as="h2" size="xl">{t("title")}</Heading>

        {getKioskPinRequiredFor() !== "none" && <Stack gap={3}>
          <HStack gap={2}>
            <Heading as="h3" size="md">{t("pin.title")}</Heading>
            <Badge colorPalette={hasPin ? "green" : "orange"}>{hasPin ? t("pin.isSet") : t("pin.notSet")}</Badge>
          </HStack>
          <Text fontSize="sm" color="fg.muted">{t("pin.description", { when: kioskPinWhen() })}</Text>
          <PinForm hasPin={hasPin} />
        </Stack>}

        <Stack gap={3}>
          <Heading as="h3" size="md">{t("cards")}</Heading>
          <Text fontSize="sm" color="fg.muted">{t("cardsHint")}</Text>
          {cards.length === 0 && <Text fontSize="sm">{t("noCards")}</Text>}
          {cards.map(card => (
            <Card.Root key={card.id} size="sm">
              <Card.Body>
                <HStack justify="space-between" gap={2}>
                  <Stack gap={0}>
                    <Code w="fit-content">{maskUid(card.uid)}</Code>
                    <Text textStyle="xs" color="fg.muted">
                      {t("lastUsed", { time: card.lastUsedAt ? format.relativeTime(card.lastUsedAt) : t("never") })}
                    </Text>
                  </Stack>
                  <form action={removeMyCard.bind(null, card.id)}>
                    <Button type="submit" size="xs" variant="outline" colorPalette="red">
                      <Icon><LuTrash2 /></Icon>{t("remove")}
                    </Button>
                  </form>
                </HStack>
              </Card.Body>
            </Card.Root>
          ))}
        </Stack>
      </Stack>
    </Container>
  );
}
