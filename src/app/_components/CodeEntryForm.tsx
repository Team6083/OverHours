import { Button, HStack, Input } from "@chakra-ui/react";

/** Asks for the code shown under a QR code; submitting reopens the page with `?code=`. */
export default function CodeEntryForm(props: { action: string; label: string; submit: string }) {
  return (
    <form action={props.action} method="get">
      <HStack>
        <Input
          name="code"
          aria-label={props.label}
          placeholder={props.label}
          autoComplete="off"
          autoCapitalize="characters"
          maxLength={12}
          fontFamily="mono"
          textTransform="uppercase"
          required
        />
        <Button type="submit">{props.submit}</Button>
      </HStack>
    </form>
  );
}
