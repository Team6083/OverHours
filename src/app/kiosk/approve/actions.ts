"use server";
import * as z from "zod";

import { approvePairing } from "@/lib/data/kiosk-dto";

const schema = z.object({ code: z.string().min(1).max(64), name: z.string().trim().min(1).max(60) });

export async function approveKioskAction(code: string, name: string): Promise<boolean> {
  const parsed = schema.safeParse({ code, name });
  if (!parsed.success) return false;

  try {
    return await approvePairing(parsed.data.code, parsed.data.name);
  } catch (error) {
    console.error("Failed to approve a kiosk", error);
    return false;
  }
}
