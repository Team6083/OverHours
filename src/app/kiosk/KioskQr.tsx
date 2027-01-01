import { memo } from "react";

import { Box, BoxProps, QrCode } from "@chakra-ui/react";

/** A QR code on white, so phones can read it in dark mode too. */
export default memo(function KioskQr({ value, w }: { value: string; w: BoxProps["w"] }) {
  return (
    <Box w={w} bg="white" color="black" p={2} rounded="md">
      <QrCode.Root value={value} encoding={{ ecc: "M" }} size="full" w="full">
        <QrCode.Frame h="auto" display="block">
          <QrCode.Pattern />
        </QrCode.Frame>
      </QrCode.Root>
    </Box>
  );
});
