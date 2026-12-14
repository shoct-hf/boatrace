import { NextResponse } from "next/server";
import { getRace } from "@/lib/race-store";

export async function GET(_request: Request, context: { params: Promise<{ raceId: string }> }) {
  const { raceId } = await context.params;
  try {
    const race = await getRace(raceId);
    if (!race) return NextResponse.json({ error: "Race not found" }, { status: 404 });
    return NextResponse.json(race);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to load race";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
