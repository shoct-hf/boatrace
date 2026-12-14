"use client";

import { FormEvent, useState } from "react";

const venues = [
  "桐生", "戸田", "江戸川", "平和島", "多摩川", "浜名湖", "蒲郡", "常滑", "津", "三国",
  "びわこ", "住之江", "尼崎", "鳴門", "丸亀", "児島", "宮島", "徳山", "下関", "若松",
  "芦屋", "福岡", "唐津", "大村",
];

export default function Home() {
  const [date, setDate] = useState("2026-12-06");
  const [venue, setVenue] = useState("江戸川");
  const [race, setRace] = useState("1");
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/races/fetch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ date, venue, race: Number(race) }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "取得に失敗しました");
      setResult(body);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "取得に失敗しました");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ maxWidth: 960, margin: "40px auto", padding: "0 20px", fontFamily: "sans-serif" }}>
      <h1>ボートレース データ取得</h1>
      <form onSubmit={submit} style={{ display: "flex", gap: 12, alignItems: "end", marginBottom: 24 }}>
        <label>日付<br /><input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <label>場<br /><select value={venue} onChange={(event) => setVenue(event.target.value)}>{venues.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>レース<br /><input type="number" min="1" max="12" value={race} onChange={(event) => setRace(event.target.value)} /></label>
        <button disabled={loading} type="submit">{loading ? "取得中..." : "取得"}</button>
      </form>
      {error && <p style={{ color: "#b00020" }}>{error}</p>}
      {result && <pre style={{ background: "#f5f5f5", padding: 16, overflow: "auto" }}>{JSON.stringify(result, null, 2)}</pre>}
    </main>
  );
}
