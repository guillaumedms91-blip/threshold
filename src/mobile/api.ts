/** Read-only JSON API for the My Garmin Performance Dashboard PWA.
 * All routes are protected by the existing OAuthProvider at the /mcp resource prefix.
 */
import { readActivities } from "../archive/store";
import { createContext } from "../context";
import type { Env } from "../env";
import { activityData, activitySummary, briefingData, loadData, recoveryData } from "../mcp/tools";

const json = (body: unknown, status = 200, origin?: string) => {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  });
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  }
  return Response.json(body, { status, headers });
};

export function dashboardOriginAllowed(request: Request, env: Env): string | undefined {
  const origin = request.headers.get("Origin");
  if (!origin) return undefined;
  const allowed = env.DASHBOARD_ORIGIN?.trim();
  if (allowed && origin === allowed) return origin;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return undefined;
}

export function dashboardPreflight(request: Request, env: Env): Response {
  const origin = dashboardOriginAllowed(request, env);
  if (!origin) return new Response(null, { status: 403 });
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Max-Age": "600",
      "Vary": "Origin",
    },
  });
}

export async function handleDashboardApi(request: Request, env: Env): Promise<Response> {
  const origin = dashboardOriginAllowed(request, env);
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, origin);
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/mcp\/mobile\/v1\/?/, "");
  try {
    const ctx = await createContext(env, { mode: "tool" });
    if (path === "overview") {
      const [briefing, recovery, load] = await Promise.all([
        briefingData(ctx, {}),
        recoveryData(ctx, {}),
        loadData(ctx, { days: 90 }, true),
      ]);
      return json({ date: ctx.today, time_zone: ctx.timeZone, briefing: briefing.data, recovery: recovery.data, load: load.data, load_chart: load.chart ?? null, notes: ctx.notes }, 200, origin);
    }
    if (path === "activities") {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
      const from = url.searchParams.get("from") || "1900-01-01";
      const to = url.searchParams.get("to") || ctx.today;
      const rows = await readActivities(ctx.db, from, to);
      const activities = rows
        .filter((row) => row.sport === "running" || row.sport === "hiking" || row.sport === "walking")
        .sort((a, b) => (b.start_local ?? "").localeCompare(a.start_local ?? ""))
        .slice(0, limit)
        .map((row) => activitySummary(row, "km"));
      return json({ activities, count: activities.length }, 200, origin);
    }
    const activityMatch = /^activities\/(\d+)$/.exec(path);
    if (activityMatch) {
      const result = await activityData(ctx, {
        activity_id: Number(activityMatch[1]),
        samples: 0,
        include_route: false,
        include_raw_hidden: false,
      });
      return json({ ...result, notes: ctx.notes }, 200, origin);
    }
    return json({ error: "not_found" }, 404, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected server error";
    return json({ error: "request_failed", message: "Unable to load dashboard data." }, 500, origin);
  }
}
