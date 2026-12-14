import { NextRequest, NextResponse } from "next/server";
import { analyzeRace, type RaceEntry, type StoredRace } from "@/lib/race-analysis";
import { buildRaceUrls, parseRacePages, validateRaceFetchInput } from "@/lib/race-fetch";
import { saveRace } from "@/lib/race-store";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "request body must be an object" }, { status: 400 });
  }
  const input = body as { date?: string; venue?: string; race?: number };
  const validation = validateRaceFetchInput({
    date: input.date ?? "",
    venue: input.venue ?? "",
    race: input.race ?? 0,
  });
  if (validation) return NextResponse.json({ error: validation }, { status: 400 });

  const baseUrl = (process.env.BOATRACE_SOURCE_BASE_URL ?? "https://boaters-boatrace.com").replace(/\/$/, "");
  const timeoutMs = Number(process.env.BOATRACE_FETCH_TIMEOUT_MS ?? 8000);
  const raceInput = { date: input.date!, venue: input.venue!, race: input.race! };
  const pages = buildRaceUrls(baseUrl, raceInput);
  const pageResults: Array<{ role: string; url: string; html: string | null }> = [];
  const statuses: Array<{ role: string; url: string; status: "ok" | "failed"; httpStatus?: number; message?: string }> = [];

  await Promise.all(pages.map(async (page) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(page.url, {
        headers: {
          "user-agent": "BoatraceDataCollector/1.0",
          "accept-language": "ja,en;q=0.8",
        },
        cache: "no-store",
        signal: controller.signal,
      });
      const html = await response.text();
      const ok = response.ok && html.length > 100;
      pageResults.push({ role: page.role, url: page.url, html: ok ? html : null });
      statuses.push({
        role: page.role,
        url: page.url,
        status: ok ? "ok" : "failed",
        httpStatus: response.status,
        message: ok ? undefined : "response was empty or returned an error page",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "fetch failed";
      pageResults.push({ role: page.role, url: page.url, html: null });
      statuses.push({ role: page.role, url: page.url, status: "failed", message });
    } finally {
      clearTimeout(timer);
    }
  }));

  const data = parseRacePages(raceInput, baseUrl, pageResults);
  data.pages = statuses.sort((a, b) => rolesIndex(a.role) - rolesIndex(b.role));
  const okCount = statuses.filter((status) => status.status === "ok").length;
  let baseline = null;
  let analysisError: string | undefined;
  try {
    baseline = analyzeRace(data.entries as RaceEntry[]);
  } catch (error) {
    analysisError = error instanceof Error ? error.message : "Race analysis failed";
  }
  const stored: StoredRace = {
    data,
    baseline,
    sumTheory: null,
    oddsAnalysis: null,
    analysisError,
    updatedAt: new Date().toISOString(),
  };
  await saveRace(stored);
  return NextResponse.json({
    data,
    baseline,
    analysisError,
    meta: {
      okPages: okCount,
      totalPages: statuses.length,
      partial: okCount === 0 ? false : okCount < statuses.length,
    },
  }, { status: okCount === 0 ? 502 : 200 });
}

function rolesIndex(role: string) {
  return ["race-detail", "data", "odds", "last-minute", "waku", "motor", "race-result", "result"].indexOf(role);
}
