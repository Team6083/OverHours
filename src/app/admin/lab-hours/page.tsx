import { redirect } from "next/navigation";

/** Old address: admins now manage the schedule on /lab-hours. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams({ manage: "1" });
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string" && key !== "manage") query.set(key, value);
  }
  redirect(`/lab-hours?${query}`);
}
