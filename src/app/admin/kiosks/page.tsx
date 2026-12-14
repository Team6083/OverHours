import { Badge, Button, Card, Heading, HStack, Icon, Stack, Text } from "@chakra-ui/react";
import { LuBan, LuRefreshCw, LuTrash2 } from "react-icons/lu";

import { getKioskDevices, KIOSK_DEVICE_DAYS, KioskDeviceDTO, PERSONAL_DEVICE_DAYS } from "@/lib/data/kiosk-dto";
import { handleDeleteKiosk, handleRenewKiosk, handleRevokeKiosk } from "./actions";

function status(device: KioskDeviceDTO, now: Date) {
  if (device.revokedAt) return { label: "Revoked", palette: "red" };
  if (device.expiresAt <= now) return { label: "Expired", palette: "orange" };
  return { label: "Active", palette: "green" };
}

/** Devices an admin let be a kiosk by scanning the QR code on /kiosk. */
export default async function KiosksPage() {
  const devices = await getKioskDevices();
  const now = new Date();

  return <Stack gap={3}>
    <Heading size="xl">Kiosks</Heading>
    <Text color="fg.muted" textStyle="sm">
      To add one, open /kiosk on the device and scan its QR code while signed in as an admin. A device works for
      {` ${KIOSK_DEVICE_DAYS} `}days; Renew gives it another {KIOSK_DEVICE_DAYS} days from now. Revoke stops it at once and it
      shows a new QR code. Opened while signed in with an account that may tap cards, the device becomes that
      person&apos;s own reader (an Android phone with NFC): it reads cards only while they are signed in on it, for
      {` ${PERSONAL_DEVICE_DAYS} `}day at a time, and Renew gives it another day.
    </Text>

    {devices.length === 0 && <Text textStyle="sm">No kiosks.</Text>}

    {devices.map(device => {
      const { label, palette } = status(device, now);
      return (
        <Card.Root key={device.id} size="sm">
          <Card.Body>
            <HStack justify="space-between" wrap="wrap" gap={2}>
              <Stack gap={0}>
                <HStack gap={2}>
                  <Text fontWeight="semibold">{device.name}</Text>
                  <Badge colorPalette={palette}>{label}</Badge>
                  {device.owner && <Badge>Phone of {device.owner}</Badge>}
                </HStack>
                <Text textStyle="xs" color="fg.muted">
                  Approved by {device.approvedBy || "unknown"} {device.createdAt.toLocaleString()}
                  {" · "}{device.revokedAt ? `Revoked ${device.revokedAt.toLocaleString()}` : `Expires ${device.expiresAt.toLocaleString()}`}
                  {" · "}Last seen {device.lastSeenAt?.toLocaleString() ?? "never"}
                </Text>
              </Stack>
              <HStack gap={2}>
                {!device.revokedAt && <>
                  <form action={handleRenewKiosk.bind(null, device.id)}>
                    <Button type="submit" size="xs" variant="outline"><Icon><LuRefreshCw /></Icon> Renew</Button>
                  </form>
                  <form action={handleRevokeKiosk.bind(null, device.id)}>
                    <Button type="submit" size="xs" variant="outline" colorPalette="red"><Icon><LuBan /></Icon> Revoke</Button>
                  </form>
                </>}
                {device.revokedAt && (
                  <form action={handleDeleteKiosk.bind(null, device.id)}>
                    <Button type="submit" size="xs" variant="outline" colorPalette="red"><Icon><LuTrash2 /></Icon> Delete</Button>
                  </form>
                )}
              </HStack>
            </HStack>
          </Card.Body>
        </Card.Root>
      );
    })}
  </Stack>;
}
