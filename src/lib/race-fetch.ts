import * as cheerio from "cheerio";

export const VENUES = [
  ["kiryu", "桐生"], ["toda", "戸田"], ["edogawa", "江戸川"],
  ["heiwajima", "平和島"], ["tamagawa", "多摩川"], ["hamanako", "浜名湖"],
  ["gamagori", "蒲郡"], ["tokoname", "常滑"], ["tsu", "津"],
  ["mikuni", "三国"], ["biwako", "びわこ"], ["suminoe", "住之江"],
  ["amagasaki", "尼崎"], ["naruto", "鳴門"], ["marugame", "丸亀"],
  ["kojima", "児島"], ["miyajima", "宮島"], ["tokuyama", "徳山"],
  ["shimonoseki", "下関"], ["wakamatsu", "若松"], ["ashiya", "芦屋"],
  ["fukuoka", "福岡"], ["karatsu", "唐津"], ["omura", "大村"],
] as const;

export type VenueSlug = typeof VENUES[number][0];

export type RaceFetchInput = {
  date: string;
  venue: string;
  race: number;
};

export type FetchStatus = {
  role: string;
  url: string;
  status: "ok" | "failed";
  httpStatus?: number;
  message?: string;
};

export type RaceData = {
  raceId: string;
  venue: string;
  date: string;
  race: number;
  sourceBaseUrl: string;
  entries: Array<Record<string, string | number | null>>;
  weather: Record<string, string | null>;
  odds: Record<string, string | null>;
  result: Record<string, string | null>;
  pages: FetchStatus[];
};

const roles = ["race-detail", "data", "odds", "last-minute", "waku", "motor", "race-result", "result"] as const;

export function normalizeVenue(value: string): VenueSlug | null {
  const exact = VENUES.find(([slug, name]) => value === slug || value === name);
  return exact?.[0] ?? null;
}

export function validateRaceFetchInput(input: RaceFetchInput): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    return "date must use YYYY-MM-DD";
  }
  const date = new Date(`${input.date}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== input.date) {
    return "date must be a valid date";
  }
  if (!normalizeVenue(input.venue)) return "unsupported venue";
  if (!Number.isInteger(input.race) || input.race < 1 || input.race > 12) {
    return "race must be an integer from 1 to 12";
  }
  return null;
}

export function buildRaceUrls(baseUrl: string, input: RaceFetchInput) {
  const venue = normalizeVenue(input.venue);
  if (!venue) throw new Error("unsupported venue");
  const base = `${baseUrl.replace(/\/$/, "")}/race/${venue}/${input.date}/${input.race}R`;
  return roles.map((role) => ({ role, url: `${base}/${role}` }));
}

function textFromHtml(html: string): string {
  const $ = cheerio.load(html);
  $("script, style, noscript").remove();
  return $("body").text().replace(/\s+/g, " ").trim();
}

function extractLines(html: string): string[] {
  const $ = cheerio.load(html);
  $("script, style, noscript").remove();
  return $("body").text().replace(/\s+/g, "\n").split(/\n+/).map((line) => line.trim()).filter(Boolean);
}

function findNearby(lines: string[], keys: string[]): Record<string, string | null> {
  const result: Record<string, string | null> = {};
  for (const key of keys) {
    const index = lines.findIndex((line) => line.includes(key));
    result[key] = index >= 0 ? lines[index].replace(key, "").trim() || lines[index + 1]?.trim() || null : null;
  }
  return result;
}

export function parseRacePages(
  input: RaceFetchInput,
  baseUrl: string,
  pageResults: Array<{ role: string; url: string; html: string | null }>
): RaceData {
  const venue = normalizeVenue(input.venue) ?? input.venue;
  const detail = pageResults.find((page) => page.role === "race-detail")?.html ?? "";
  const data = pageResults.find((page) => page.role === "data")?.html ?? "";
  const lastMinute = pageResults.find((page) => page.role === "last-minute")?.html ?? "";
  const odds = pageResults.find((page) => page.role === "odds")?.html ?? "";
  const raceResult = pageResults.find((page) => page.role === "race-result")?.html ?? "";

  const detailLines = extractLines(detail);
  const entries: Array<Record<string, string | number | null>> = [];
  for (let course = 1; course <= 6; course += 1) {
    const nameIndex = detailLines.findIndex((line, index) =>
      index > 0 && (line === String(course) || line.includes(`${course}号艇`) || line.includes(`${course}枠`)));
    entries.push({
      course,
      racerName: nameIndex >= 0 ? detailLines[nameIndex + 1]?.trim() || null : null,
    });
  }

  const weatherLines = extractLines(lastMinute);
  const weather = findNearby(weatherLines, ["天候", "風向", "風速", "波高", "水温"]);

  const oddsLines = extractLines(odds);
  const oddsData = findNearby(oddsLines, ["単勝", "複勝", "2連単", "2連複", "3連単", "3連複"]);

  const resultHtml = raceResult || pageResults.find((page) => page.role === "result")?.html || "";
  const resultText = textFromHtml(resultHtml);
  const result = {
    trifecta: resultText.match(/3連単\s*[/:：]?\s*(\d[\d-]+)/)?.[1] ?? null,
    payout: resultText.match(/3連単払戻\s*[/:：]?\s*([0-9,]+円?)/)?.[1] ?? null,
  };

  return {
    raceId: `${venue}_${input.date}_${String(input.race).padStart(2, "0")}`,
    venue,
    date: input.date,
    race: input.race,
    sourceBaseUrl: baseUrl,
    entries,
    weather,
    odds: oddsData,
    result,
    pages: [],
  };
}
