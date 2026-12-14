import type { RaceData } from "@/lib/race-fetch";

export const MODEL_VERSION = "plackett-luce-win-rates-v1";

export type RateMetric = "sixMonthWinRate" | "venueWinRate" | "leaderBoatWinRate" | "gradeWinRate";
export type RaceEntry = RaceData["entries"][number] & {
  sixMonthWinRate?: number | null;
  venueWinRate?: number | null;
  leaderBoatWinRate?: number | null;
  gradeWinRate?: number | null;
  sumTheoryAdjustment?: number;
};
export type RaceModel = {
  version: string;
  entries: Array<{
    course: number;
    metrics: Record<RateMetric, number | null>;
    score: number;
    firstProbability: number;
    secondProbability: number;
    thirdProbability: number;
    sumTheoryAdjustment: number;
  }>;
  formations: Array<{ formation: string; probability: number }>;
  probabilityTotal: number;
  availableMetrics: RateMetric[];
  warnings: string[];
};
export type StoredRace = {
  data: RaceData;
  baseline: RaceModel | null;
  sumTheory: RaceModel | null;
  oddsAnalysis: Array<{ formation: string; probability: number; odds: number; expectedReturn: number }> | null;
  analysisError?: string;
  updatedAt: string;
};

const metrics: Array<{ key: RateMetric; weight: number }> = [
  { key: "sixMonthWinRate", weight: 0.4 },
  { key: "venueWinRate", weight: 0.25 },
  { key: "leaderBoatWinRate", weight: 0.2 },
  { key: "gradeWinRate", weight: 0.15 },
];

function numericRate(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 && value <= 20 ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value.replace(/[％%]/g, "").trim());
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 20 ? parsed : null;
}

function normalize(values: Array<number | null>): Array<number | null> {
  const available = values.filter((value): value is number => value !== null);
  if (available.length < 2) return values.map(() => 0);
  const mean = available.reduce((sum, value) => sum + value, 0) / available.length;
  const variance = available.reduce((sum, value) => sum + (value - mean) ** 2, 0) / available.length;
  const deviation = Math.sqrt(variance);
  if (deviation === 0) return values.map(() => 0);
  return values.map((value) => value === null ? null : (value - mean) / deviation);
}

function enumerateFormations(strengths: number[]) {
  const formations: Array<{ formation: string; probability: number }> = [];
  const firstMarginals = Array(6).fill(0) as number[];
  const secondMarginals = Array(6).fill(0) as number[];
  const thirdMarginals = Array(6).fill(0) as number[];
  const total = strengths.reduce((sum, value) => sum + value, 0);

  for (let first = 0; first < 6; first += 1) {
    const firstProbability = strengths[first] / total;
    const afterFirst = total - strengths[first];
    for (let second = 0; second < 6; second += 1) {
      if (second === first) continue;
      const secondProbability = strengths[second] / afterFirst;
      const afterSecond = afterFirst - strengths[second];
      for (let third = 0; third < 6; third += 1) {
        if (third === first || third === second) continue;
        const probability = firstProbability * secondProbability * strengths[third] / afterSecond;
        formations.push({
          formation: `${first + 1}-${second + 1}-${third + 1}`,
          probability,
        });
        firstMarginals[first] += probability;
        secondMarginals[second] += probability;
        thirdMarginals[third] += probability;
      }
    }
  }
  return { formations, firstMarginals, secondMarginals, thirdMarginals };
}

export function analyzeRace(
  entries: RaceEntry[],
  options: { useSumTheory?: boolean } = {},
): RaceModel {
  if (entries.length !== 6) throw new Error("Exactly six race entries are required");
  const courses = new Set(entries.map((entry) => Number(entry.course)));
  if (courses.size !== 6 || [...courses].some((course) => !Number.isInteger(course) || course < 1 || course > 6)) {
    throw new Error("Race entries must have unique courses 1 through 6");
  }

  const metricValues = Object.fromEntries(
    metrics.map(({ key }) => [key, entries.map((entry) => numericRate(entry[key]))]),
  ) as Record<RateMetric, Array<number | null>>;
  const availableMetrics = metrics
    .filter(({ key }) => metricValues[key].some((value) => value !== null))
    .map(({ key }) => key);
  if (availableMetrics.length === 0) {
    throw new Error("No usable win-rate metrics were found; baseline analysis was not calculated");
  }

  const normalized = Object.fromEntries(
    metrics.map(({ key }) => [key, normalize(metricValues[key])]),
  ) as Record<RateMetric, Array<number | null>>;
  const availableWeight = metrics
    .filter(({ key }) => availableMetrics.includes(key))
    .reduce((sum, metric) => sum + metric.weight, 0);
  const scored = entries.map((entry, index) => {
    const weightedScore = metrics.reduce((sum, metric) => {
      if (!availableMetrics.includes(metric.key)) return sum;
      return sum + (normalized[metric.key][index] ?? 0) * metric.weight / availableWeight;
    }, 0);
    const adjustment = options.useSumTheory ? Number(entry.sumTheoryAdjustment ?? 0) : 0;
    if (!Number.isFinite(adjustment) || adjustment < -50 || adjustment > 50) {
      throw new Error(`Sum Theory adjustment for course ${entry.course} must be between -50 and 50 percent`);
    }
    return {
      entry,
      metrics: Object.fromEntries(metrics.map(({ key }) => [key, metricValues[key][index]])) as Record<RateMetric, number | null>,
      score: weightedScore + 0.8 * Math.log1p(adjustment / 100),
      adjustment,
    };
  });

  const strengths = scored.map(({ score }) => Math.exp(score / 0.8));
  const { formations, firstMarginals, secondMarginals, thirdMarginals } = enumerateFormations(strengths);
  const warnings = availableMetrics.length < metrics.length
    ? [`利用可能な勝率は${availableMetrics.length}/4項目。欠損項目は重みを再配分しています。`]
    : [];
  if (availableMetrics.some((key) => metricValues[key].filter((value) => value !== null).length < 2)) {
    warnings.push("一部の勝率は1艇分しかなく、平均との差を評価できないため、その項目の寄与は0です。");
  }
  if (options.useSumTheory && scored.every(({ adjustment }) => adjustment === 0)) {
    warnings.push("サム理論補正値が全艇0%のため、基準分析と同じ確率です。");
  }

  return {
    version: MODEL_VERSION,
    entries: scored.map(({ entry, metrics: values, score, adjustment }, index) => ({
      course: Number(entry.course),
      metrics: values,
      score,
      firstProbability: firstMarginals[index],
      secondProbability: secondMarginals[index],
      thirdProbability: thirdMarginals[index],
      sumTheoryAdjustment: adjustment,
    })),
    formations,
    probabilityTotal: formations.reduce((sum, formation) => sum + formation.probability, 0),
    availableMetrics,
    warnings,
  };
}

export function calculateOdds(
  model: RaceModel,
  odds: Record<string, unknown>,
) {
  const calculated = model.formations.flatMap(({ formation, probability }) => {
    const raw = odds[formation];
    if (raw === undefined || raw === null || raw === "") return [];
    const value = typeof raw === "number" ? raw : Number(String(raw).replace(/[,倍\s]/g, ""));
    if (!Number.isFinite(value) || value <= 0) return [];
    return [{ formation, probability, odds: value, expectedReturn: probability * value }];
  });
  if (calculated.length === 0) throw new Error("No valid trifecta odds were provided");
  return calculated;
}
