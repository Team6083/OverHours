import { NextRequest, NextResponse } from "next/server";

import { verifyApiKey } from "@/lib/admin-api-auth";
import { apiError, withApiErrors } from "@/lib/api-error";
import { datesInRange, isCalendarDate, MAX_RANGE_DAYS } from "@/lib/attendance";
import { getLabHours } from "@/lib/data/lab-hours-dto";
import { sessionId } from "@/lib/lab-hours";

export const GET = withApiErrors(async (req: NextRequest) => {
  const authError = await verifyApiKey(req, "labhours:read");
  if (authError) return authError;

  const params = req.nextUrl.searchParams;
  const id = params.get("session");
  const start = params.get("start") ?? "";
  const end = params.get("end") ?? "";
  if (["session", "start", "end"].some(key => params.getAll(key).length > 1)) {
    return apiError("invalid_request", "Supply each parameter only once");
  }
  if (id !== null) {
    if (params.has("start") || params.has("end") || !sessionId.safeParse(id).success) {
      return apiError("invalid_request", "Supply a session ID alone or a start and end date");
    }
  } else {
    if (!isCalendarDate(start) || !isCalendarDate(end)) {
      return apiError("invalid_request", "start and end must be YYYY-MM-DD");
    }
    if (!datesInRange(start, end)) {
      return apiError("invalid_request", `end must be on or after start, at most ${MAX_RANGE_DAYS} days`);
    }
  }

  const data = await getLabHours(id === null ? { start, end } : { id });
  if (id !== null && !data.sessions.length) return apiError("not_found", "Lab session not found");
  return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
});
