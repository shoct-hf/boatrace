import { describe, expect, it } from "vitest";
import { analyzeRace, calculateOdds, type RaceEntry } from "./race-analysis";

const sampleEntries: RaceEntry[] = [
  { course: 1, sixMonthWinRate: 7.1, venueWinRate: 6.8, leaderBoatWinRate: 6.2, gradeWinRate: 6.5 },
  { course: 2, sixMonthWinRate: 5.2, venueWinRate: 5.6, leaderBoatWinRate: 5.1, gradeWinRate: 5.4 },
  { course: 3, sixMonthWinRate: 6.1, venueWinRate: 6.2, leaderBoatWinRate: 6.0, gradeWinRate: 6.1 },
  { course: 4, sixMonthWinRate: 4.9, venueWinRate: 5.1, leaderBoatWinRate: 4.8, gradeWinRate: 5.0 },
  { course: 5, sixMonthWinRate: 3.8, venueWinRate: 4.2, leaderBoatWinRate: 3.9, gradeWinRate: 4.1 },
  { course: 6, sixMonthWinRate: 2.9, venueWinRate: 3.0, leaderBoatWinRate: 3.2, gradeWinRate: 3.1 },
];

describe("race model", () => {
  it("calculates every ordered top-three formation and normalized placement probabilities", () => {
    const result = analyzeRace(sampleEntries);
    expect(result.formations).toHaveLength(120);
    expect(result.probabilityTotal).toBeCloseTo(1, 12);
    for (const key of ["firstProbability", "secondProbability", "thirdProbability"] as const) {
      expect(result.entries.reduce((sum, entry) => sum + entry[key], 0)).toBeCloseTo(1, 12);
    }
    expect(result.entries[0].firstProbability).toBeGreaterThan(result.entries[5].firstProbability);
  });

  it("omits missing metrics and preserves baseline when applying Sum Theory", () => {
    const entries = sampleEntries.map((entry) => ({ ...entry }));
    entries[0].sumTheoryAdjustment = 20;
    const baseline = analyzeRace(entries);
    const adjusted = analyzeRace(entries, { useSumTheory: true });
    expect(baseline.entries[0].sumTheoryAdjustment).toBe(0);
    expect(adjusted.entries[0].sumTheoryAdjustment).toBe(20);
    expect(adjusted.entries[0].firstProbability).toBeGreaterThan(baseline.entries[0].firstProbability);

    const sparse = sampleEntries.map((entry) => ({
      course: entry.course,
      sixMonthWinRate: entry.sixMonthWinRate ?? null,
    }));
    expect(analyzeRace(sparse).availableMetrics).toEqual(["sixMonthWinRate"]);
  });

  it("calculates expected return only for supplied valid odds", () => {
    const result = analyzeRace(sampleEntries);
    const formation = result.formations[0];
    const odds = calculateOdds(result, { [formation.formation]: 12 });
    expect(odds).toHaveLength(1);
    expect(odds[0].expectedReturn).toBeCloseTo(formation.probability * 12);
    expect(() => calculateOdds(result, {})).toThrow(/No valid/);
  });

  it("rejects incomplete or invalid race entries and invalid Sum Theory values", () => {
    expect(() => analyzeRace(sampleEntries.slice(0, 5))).toThrow(/six/);
    const invalid = sampleEntries.map((entry) => ({ ...entry }));
    invalid[0].sumTheoryAdjustment = 60;
    expect(() => analyzeRace(invalid, { useSumTheory: true })).toThrow(/between -50 and 50/);
  });
});
