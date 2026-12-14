import { describe, expect, it } from "vitest";
import { buildRaceUrls, normalizeVenue, validateRaceFetchInput, parseRacePages } from "../../../../lib/race-fetch";

describe("race fetch", () => {
  it("validates and normalizes venues", () => {
    expect(normalizeVenue("江戸川")).toBe("edogawa");
    expect(validateRaceFetchInput({ date: "2026-12-06", venue: "edogawa", race: 1 })).toBeNull();
    expect(validateRaceFetchInput({ date: "2026-13-06", venue: "edogawa", race: 1 })).toBeTruthy();
  });

  it("builds all role URLs", () => {
    const urls = buildRaceUrls("https://boaters-boatrace.com", {
      date: "2026-12-06",
      venue: "edogawa",
      race: 1,
    });
    expect(urls).toHaveLength(8);
    expect(urls[0].url).toBe("https://boaters-boatrace.com/race/edogawa/2026-12-06/1R/race-detail");
    expect(urls.find((page) => page.role === "data")?.url).toMatch(/\/1R\/data$/);
  });

  it("parses visible weather and result text", () => {
    const data = parseRacePages(
      { date: "2026-12-06", venue: "edogawa", race: 1 },
      "https://example.com",
      [
        { role: "race-detail", url: "detail", html: "<html><body>出走表 1号艇 選手A 2号艇 選手B</body></html>" },
        { role: "last-minute", url: "last", html: "<html><body>天候 晴 風向 北 風速 3m 波高 2cm 水温 24℃</body></html>" },
        { role: "odds", url: "odds", html: "<html><body>単勝 120 2連単 340</body></html>" },
        { role: "race-result", url: "result", html: "<html><body>3連単 1-2-3 3連単払戻 1230円</body></html>" },
      ]
    );
    expect(data.raceId).toBe("edogawa_2026-12-06_01");
    expect(data.result).toEqual({ trifecta: "1-2-3", payout: "1230円" });
  });
});
