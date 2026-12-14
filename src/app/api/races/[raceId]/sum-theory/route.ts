import { NextRequest, NextResponse } from "next/server";
import { analyzeRace, type RaceEntry } from "@/lib/race-analysis";
import { getRace, saveRace } from "@/lib/race-store";

export async function POST(request: NextRequest, context: { params: Promise<{ raceId: string }> }) {
  const { raceId } = await context.params;
  const race = await getRace(raceId);
  if (!race) return NextResponse.json({ error: "Race not found" }, { status: 404 });
  if (!race.baseline) {
    return NextResponse.json({ error: race.analysisError ?? "Baseline analysis is unavailable" }, { status: 422 });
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
  const adjustments = (body as { adjustments?: Record<string, unknown> }).adjustments;
  if (!adjustments || typeof adjustments !== "object" || Array.isArray(adjustments)) {
    return NextResponse.json({ error: "adjustments must be an object keyed by course number" }, { status: 400 });
  }
  const invalidCourse = race.data.entries.find((entry) => {
    const value = adjustments[String(entry.course)];
    return value !== undefined && (typeof value !== "number" || !Number.isFinite(value));
  });
  if (invalidCourse) {
    return NextResponse.json({ error: `Adjustment for course ${invalidCourse.course} must be a finite number` }, { status: 400 });
  }
  const entries = race.data.entries.map((entry) => {
    const value = adjustments[String(entry.course)] ?? 0;
    const adjustment = typeof value === "number" ? value : 0;
    return { ...entry, sumTheoryAdjustment: adjustment };
  });
  try {
    const sumTheory = analyzeRace(entries as RaceEntry[], { useSumTheory: true });
    race.data.entries = entries;
    race.sumTheory = sumTheory;
    race.oddsAnalysis = null;
    race.updatedAt = new Date().toISOString();
    await saveRace(race);
    return NextResponse.json(race);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sum Theory analysis failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
