import { NextRequest, NextResponse } from "next/server";
import { calculateOdds } from "@/lib/race-analysis";
import { getRace, saveRace } from "@/lib/race-store";

export async function POST(request: NextRequest, context: { params: Promise<{ raceId: string }> }) {
  const { raceId } = await context.params;
  const race = await getRace(raceId);
  if (!race) return NextResponse.json({ error: "Race not found" }, { status: 404 });
  if (!race.sumTheory) {
    return NextResponse.json({ error: "Apply Sum Theory before calculating expected value" }, { status: 409 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "request body must be an object" }, { status: 400 });
  }
  const odds = (body as { odds?: Record<string, unknown> }).odds ?? race.data.odds;
  if (!odds || typeof odds !== "object" || Array.isArray(odds)) {
    return NextResponse.json({ error: "odds must be an object keyed by formation, e.g. 1-2-3" }, { status: 400 });
  }
  for (const [formation, value] of Object.entries(odds)) {
    if (!/^[1-6]-[1-6]-[1-6]$/.test(formation) || new Set(formation.split("-")).size !== 3) {
      return NextResponse.json({ error: `Invalid formation: ${formation}` }, { status: 400 });
    }
    const numericOdds = typeof value === "number" ? value : Number(String(value).replace(/[,倍\s]/g, ""));
    if (!Number.isFinite(numericOdds) || numericOdds <= 0) {
      return NextResponse.json({ error: `Odds for ${formation} must be greater than zero` }, { status: 400 });
    }
  }
  try {
    race.oddsAnalysis = calculateOdds(race.sumTheory, odds);
    race.data.odds = Object.fromEntries(Object.entries(odds).map(([key, value]) => [key, String(value)]));
    race.updatedAt = new Date().toISOString();
    await saveRace(race);
    return NextResponse.json({ oddsAnalysis: race.oddsAnalysis, updatedAt: race.updatedAt });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Odds analysis failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
