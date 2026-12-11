"use server";
import { revalidatePath } from "next/cache";

import { deleteKioskDevice, renewKioskDevice, revokeKioskDevice } from "@/lib/data/kiosk-dto";

export async function handleRevokeKiosk(id: string) {
  await revokeKioskDevice(id);
  revalidatePath("/admin/kiosks");
}

export async function handleRenewKiosk(id: string) {
  await renewKioskDevice(id);
  revalidatePath("/admin/kiosks");
}

export async function handleDeleteKiosk(id: string) {
  await deleteKioskDevice(id);
  revalidatePath("/admin/kiosks");
}
