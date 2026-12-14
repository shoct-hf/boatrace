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

function metricKey(header: string): "sixMonthWinRate" | "venueWinRate" | "leaderBoatWinRate" | "gradeWinRate" | null {
  const normalized = header.replace(/\s+/g, "");
  if (/(6ヶ月|六ヶ月|全国)勝率/.test(normalized)) return "sixMonthWinRate";
  if (/当地勝率/.test(normalized)) return "venueWinRate";
  if (/(先頭艇別|先頭艇|1着艇別|1着艇)勝率/.test(normalized)) return "leaderBoatWinRate";
  if (/(グレードレース|グレード|記念|G[123])勝率/.test(normalized)) return "gradeWinRate";
  return null;
}

function parseTableEntries(html: string): Map<number, Record<string, string | number | null>> {
  const parsed = new Map<number, Record<string, string | number | null>>();
  if (!html) return parsed;
  const $ = cheerio.load(html);
  $("table").each((_, table) => {
    const rows = $(table).find("tr").toArray().map((row) =>
      $(row).find("th, td").toArray().map((cell) => $(cell).text().replace(/\s+/g, " ").trim()),
    );
    const headerIndex = rows.findIndex((row) => row.some((cell) => metricKey(cell) !== null));
    if (headerIndex < 0) return;
    const headers = rows[headerIndex];
    for (const row of rows.slice(headerIndex + 1)) {
      const courseCell = row.find((cell) => /^(?:[1-6]|[1-6]号艇|[1-6]枠)$/.test(cell));
      const course = courseCell ? Number(courseCell.match(/[1-6]/)?.[0]) : null;
      if (course === null || !Number.isInteger(course)) continue;
      const entry = parsed.get(course) ?? { course };
      row.forEach((value, index) => {
        const key = metricKey(headers[index] ?? "");
        if (!key || !value) return;
        const match = value.match(/\d+(?:\.\d+)?/);
        if (match) entry[key] = Number(match[0]);
      });
      parsed.set(course, entry);
    }
  });
  return parsed;
}

function parseTrifectaOdds(html: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  if (!html) return parsed;
  const $ = cheerio.load(html);
  $("table tr").each((_, row) => {
    const cells = $(row).find("th, td").toArray().map((cell) => $(cell).text().replace(/\s+/g, " ").trim());
    const joined = cells.join(" ");
    const match = joined.match(/(?<!\d)([1-6])\s*[-ー－]\s*([1-6])\s*[-ー－]\s*([1-6])(?!\d)/);
    if (!match) return;
    const formation = `${match[1]}-${match[2]}-${match[3]}`;
    const matchIndex = cells.findIndex((cell) => /[1-6]\s*[-ー－]\s*[1-6]\s*[-ー－]\s*[1-6]/.test(cell));
    const possibleOdds = cells.slice(matchIndex + 1).find((cell) => /^\s*[\d,]+(?:\.\d+)?\s*(?:倍)?\s*$/.test(cell));
    if (possibleOdds) parsed[formation] = possibleOdds.replace(/[,\s倍]/g, "");
  });
  return parsed;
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
  const tableEntries = [
    ...parseTableEntries(detail).entries(),
    ...parseTableEntries(data).entries(),
    ...parseTableEntries(pageResults.find((page) => page.role === "waku")?.html ?? "").entries(),
  ];
  const parsedMetrics = new Map<number, Record<string, string | number | null>>();
  for (const [course, values] of tableEntries) {
    parsedMetrics.set(course, { ...(parsedMetrics.get(course) ?? {}), ...values });
  }
  const entries: Array<Record<string, string | number | null>> = [];
  for (let course = 1; course <= 6; course += 1) {
    const nameIndex = detailLines.findIndex((line, index) =>
      index > 0 && (line === String(course) || line.includes(`${course}号艇`) || line.includes(`${course}枠`)));
    entries.push({
      ...(parsedMetrics.get(course) ?? {}),
      course,
      racerName: nameIndex >= 0 ? detailLines[nameIndex + 1]?.trim() || null : null,
    });
  }

  const weatherLines = extractLines(lastMinute);
  const weather = findNearby(weatherLines, ["天候", "風向", "風速", "波高", "水温"]);

  const oddsLines = extractLines(odds);
  const oddsData = findNearby(oddsLines, ["単勝", "複勝", "2連単", "2連複", "3連単", "3連複"]);
  Object.assign(oddsData, parseTrifectaOdds(odds));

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
