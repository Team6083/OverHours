"use server";
import { revalidatePath } from "next/cache";

import { removeCard, setKioskPin } from "@/lib/data/card-dto";
import { PIN_PATTERN } from "@/lib/kiosk-pin";

export async function setKioskPinAction(pin: string): Promise<boolean> {
  if (!PIN_PATTERN.test(pin)) return false;
  try {
    await setKioskPin(pin);
    revalidatePath("/cards");
    return true;
  } catch (error) {
    console.error("Failed to set a kiosk PIN", error);
    return false;
  }
}

export async function removeMyCard(cardId: string) {
  await removeCard(cardId);
  revalidatePath("/cards");
}
