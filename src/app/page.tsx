"use client";

import { FormEvent, useState } from "react";
import type { RaceModel } from "@/lib/race-analysis";
import type { RaceData } from "@/lib/race-fetch";

const venues = [
  "桐生", "戸田", "江戸川", "平和島", "多摩川", "浜名湖", "蒲郡", "常滑", "津", "三国",
  "びわこ", "住之江", "尼崎", "鳴門", "丸亀", "児島", "宮島", "徳山", "下関", "若松",
  "芦屋", "福岡", "唐津", "大村",
];
const metricLabels = [
  ["sixMonthWinRate", "六ヶ月勝率"],
  ["venueWinRate", "当地勝率"],
  ["leaderBoatWinRate", "先頭艇別勝率"],
  ["gradeWinRate", "グレードレース勝率"],
] as const;
type FetchResponse = {
  data: RaceData;
  baseline: RaceModel | null;
  analysisError?: string;
  meta: { okPages: number; totalPages: number; partial: boolean };
};
type OddsResult = { formation: string; probability: number; odds: number; expectedReturn: number };

function percentage(value: number) {
  return `${(value * 100).toFixed(2)}%`;
}

export default function Home() {
  const [date, setDate] = useState("2026-12-06");
  const [venue, setVenue] = useState("江戸川");
  const [raceNumber, setRaceNumber] = useState("1");
  const [fetched, setFetched] = useState<FetchResponse | null>(null);
  const [sumTheory, setSumTheory] = useState<RaceModel | null>(null);
  const [adjustments, setAdjustments] = useState<Record<string, string>>({});
  const [oddsText, setOddsText] = useState("");
  const [oddsResults, setOddsResults] = useState<OddsResult[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading("取得中");
    setError("");
    setFetched(null);
    setSumTheory(null);
    setOddsResults(null);
    try {
      const response = await fetch("/api/races/fetch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ date, venue, race: Number(raceNumber) }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.analysisError ?? body.error ?? `データ取得に失敗しました (HTTP ${response.status})`);
      setFetched(body);
      setAdjustments(Object.fromEntries(body.data.entries.map((entry: RaceData["entries"][number]) => [String(entry.course), "0"])));
      const fetchedOdds = Object.entries(body.data.odds as Record<string, string>)
        .filter(([formation]) => /^[1-6]-[1-6]-[1-6]$/.test(formation))
        .map(([formation, odds]) => `${formation}, ${odds}`).join("\n");
      setOddsText(fetchedOdds);
      if (body.analysisError) setError(`取得データは保存しましたが、基準分析は未実行です: ${body.analysisError}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "取得に失敗しました");
    } finally {
      setLoading("");
    }
  }

  async function applySumTheory() {
    if (!fetched) return;
    setLoading("サム理論適用中");
    setError("");
    try {
      const response = await fetch(`/api/races/${fetched.data.raceId}/sum-theory`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adjustments: Object.fromEntries(Object.entries(adjustments).map(([course, value]) => [course, Number(value)])) }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "サム理論補正に失敗しました");
      setSumTheory(body.sumTheory);
      setOddsResults(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "サム理論補正に失敗しました");
    } finally {
      setLoading("");
    }
  }

  async function calculateExpectedValue() {
    if (!fetched) return;
    const odds: Record<string, number> = {};
    for (const line of oddsText.split(/\n+/)) {
      const match = line.trim().match(/^([1-6]-[1-6]-[1-6])\s*[,:\s]\s*([\d.]+)\s*倍?$/);
      if (match) odds[match[1]] = Number(match[2]);
    }
    setLoading("オッズ計算中");
    setError("");
    try {
      const response = await fetch(`/api/races/${fetched.data.raceId}/odds`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(oddsText.trim() ? { odds } : {}),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "オッズ計算に失敗しました");
      setOddsResults(body.oddsAnalysis);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "オッズ計算に失敗しました");
    } finally {
      setLoading("");
    }
  }

  const selectedModel = sumTheory;

  return (
    <main style={{ maxWidth: 1120, margin: "36px auto", padding: "0 20px", fontFamily: "sans-serif", color: "#172033" }}>
      <h1>ボートレース分析</h1>
      <p>レース情報を取得し、基準確率を保存してからサム理論補正を適用します。オッズ分析はボタン操作時のみ実行します。</p>
      <form onSubmit={submit} style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "end", margin: "24px 0" }}>
        <label>日付<br /><input required type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <label>場<br /><select value={venue} onChange={(event) => setVenue(event.target.value)}>{venues.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>レース<br /><input required type="number" min="1" max="12" value={raceNumber} onChange={(event) => setRaceNumber(event.target.value)} /></label>
        <button disabled={Boolean(loading)} type="submit">{loading || "データ取得・基準分析"}</button>
      </form>
      {error && <p role="alert" style={{ color: "#a32121" }}>{error}</p>}

      {fetched && <>
        <section>
          <h2>{fetched.data.venue} {fetched.data.date} {fetched.data.race}R</h2>
          <p>取得ページ: {fetched.meta.okPages}/{fetched.meta.totalPages}{fetched.meta.partial ? " (一部取得)" : ""} ・ 保存ID: {fetched.data.raceId}</p>
          <h3>取得した勝率データ</h3>
          <div style={{ overflowX: "auto" }}>
            <table><thead><tr><th>艇</th><th>選手</th>{metricLabels.map(([, label]) => <th key={label}>{label}</th>)}</tr></thead>
              <tbody>{fetched.data.entries.map((entry) => <tr key={String(entry.course)}>
                <td>{entry.course}</td><td>{entry.racerName ?? "未取得"}</td>
                {metricLabels.map(([key]) => <td key={key}>{typeof entry[key] === "number" ? entry[key] : "欠損"}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
          {fetched.analysisError
            ? <p>基準分析できません: {fetched.analysisError}</p>
            : fetched.baseline && <ProbabilityTable model={fetched.baseline} title="基準分析 (サム理論適用前)" />}
        </section>

        {fetched.baseline && <section style={{ marginTop: 32 }}>
          <h2>サム理論補正</h2>
          <p>艇ごとの補正値を勝率評価へ乗算します。0%は補正なし。分析前の基準結果は別途保持されます。</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end" }}>
            {fetched.data.entries.map((entry) => <label key={String(entry.course)}>{entry.course}号艇 補正 (%)<br />
              <input aria-label={`${entry.course}号艇 サム理論補正`} type="number" min="-50" max="50" step="0.1"
                value={adjustments[String(entry.course)] ?? "0"}
                onChange={(event) => setAdjustments({ ...adjustments, [String(entry.course)]: event.target.value })} />
            </label>)}
            <button type="button" disabled={Boolean(loading)} onClick={applySumTheory}>{loading === "サム理論適用中" ? loading : "サム理論を適用して保存"}</button>
          </div>
          {selectedModel && <ProbabilityTable model={selectedModel} title="サム理論適用後" />}
        </section>}

        {selectedModel && <section style={{ marginTop: 32 }}>
          <h2>期待値分析</h2>
          <p>オッズを「組み合わせ, オッズ」の形式で入力します (例: <code>1-2-3, 12.5</code>)。未入力の組み合わせは対象外です。</p>
          <textarea aria-label="3連単オッズ" rows={6} style={{ width: "100%", maxWidth: 520, display: "block", marginBottom: 10 }}
            placeholder={"1-2-3, 12.5\n1-3-2, 18.0"} value={oddsText} onChange={(event) => setOddsText(event.target.value)} />
          <button type="button" disabled={Boolean(loading)} onClick={calculateExpectedValue}>{loading === "オッズ計算中" ? loading : "オッズ計算"}</button>
          {oddsResults && <div style={{ overflowX: "auto", marginTop: 16 }}>
            <table><thead><tr><th>買い目</th><th>成立率</th><th>オッズ</th><th>期待倍率</th></tr></thead>
              <tbody>{oddsResults.map((item) => <tr key={item.formation}><td>{item.formation}</td><td>{percentage(item.probability)}</td><td>{item.odds}</td><td>{item.expectedReturn.toFixed(3)}倍</td></tr>)}</tbody>
            </table>
          </div>}
        </section>}
      </>}

      <style jsx>{`
        table { border-collapse: collapse; width: 100%; margin-top: 12px; }
        th, td { border: 1px solid #cbd2dc; padding: 8px; text-align: left; white-space: nowrap; }
        th { background: #eef2f7; }
        input, select, textarea, button { padding: 8px; font: inherit; }
        button { cursor: pointer; }
        button:disabled { cursor: wait; }
      `}</style>
    </main>
  );
}

function ProbabilityTable({ model, title }: { model: RaceModel; title: string }) {
  return <div style={{ overflowX: "auto", marginTop: 20 }}>
    <h3>{title}</h3>
    <p>モデル: {model.version} ・ 3連単120通り合計: {percentage(model.probabilityTotal)}</p>
    {model.warnings.map((warning) => <p key={warning} style={{ color: "#805d00" }}>{warning}</p>)}
    <table><thead><tr><th>艇</th><th>1着率</th><th>2着率</th><th>3着率</th></tr></thead>
      <tbody>{model.entries.map((entry) => <tr key={entry.course}>
        <td>{entry.course}号艇</td><td>{percentage(entry.firstProbability)}</td>
        <td>{percentage(entry.secondProbability)}</td><td>{percentage(entry.thirdProbability)}</td>
      </tr>)}</tbody>
    </table>
    <details style={{ marginTop: 12 }}><summary>3連単の成立率 120通り</summary>
      <table><thead><tr><th>買い目</th><th>成立率</th></tr></thead><tbody>
        {model.formations.map((item) => <tr key={item.formation}><td>{item.formation}</td><td>{percentage(item.probability)}</td></tr>)}
      </tbody></table>
    </details>
  </div>;
}
