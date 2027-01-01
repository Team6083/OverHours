import { NextRequest, NextResponse } from "next/server";

import { verifyApiKey } from "@/lib/admin-api-auth";
import { apiError, withApiErrors } from "@/lib/api-error";
import { datesInRange, MAX_RANGE_DAYS } from "@/lib/attendance";
import { getLabHours } from "@/lib/data/lab-hours-dto";
import { validDate } from "@/lib/lab-hours";

export const GET = withApiErrors(async (req: NextRequest) => {
  const authError = await verifyApiKey(req, "labhours:read");
  if (authError) return authError;

  const params = req.nextUrl.searchParams;
  const date = params.get("session");
  const start = params.get("start") ?? "";
  const end = params.get("end") ?? "";
  if (["session", "start", "end"].some(key => params.getAll(key).length > 1)) {
    return apiError("invalid_request", "Supply each parameter only once");
  }
  if (date !== null) {
    if (params.has("start") || params.has("end") || !validDate(date)) {
      return apiError("invalid_request", "Supply a session date alone or a start and end date");
    }
  } else {
    if (!validDate(start) || !validDate(end)) {
      return apiError("invalid_request", "start and end must be YYYY-MM-DD");
    }
    if (!datesInRange(start, end)) {
      return apiError("invalid_request", `end must be on or after start, at most ${MAX_RANGE_DAYS} days`);
    }
  }

  const data = await getLabHours(date === null ? { start, end } : { date });
  if (date !== null && !data.sessions.length) return apiError("not_found", "Lab session not found");
  return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
});
