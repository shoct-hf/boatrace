"use client";

import { FormEvent, useMemo, useState } from "react";
import type { RaceModel } from "@/lib/race-analysis";
import type { RaceData } from "@/lib/race-fetch";

const venues = [
  "桐生", "戸田", "江戸川", "平和島", "多摩川", "浜名湖", "蒲郡", "常滑", "津", "三国",
  "びわこ", "住之江", "尼崎", "鳴門", "丸亀", "児島", "宮島", "徳山", "下関", "若松",
  "芦屋", "福岡", "唐津", "大村",
];
const metricLabels = [
  ["sixMonthWinRate", "全国勝率"],
  ["venueWinRate", "当地勝率"],
  ["leaderBoatWinRate", "先頭艇別"],
  ["gradeWinRate", "グレード"],
] as const;
const screens = [
  ["first", "1着率", "6艇の1着率を比較"],
  ["places", "1〜3着率", "着順ごとの確率と補正前後"],
  ["leader", "先頭艇別", "1着艇ごとの2・3着確率"],
  ["formations", "成立率", "3連単120通りの成立率"],
  ["expected", "期待値一覧", "オッズに対する期待倍率"],
  ["chase", "期待値追い", "期待値順の買い目とオッズ更新"],
] as const;
type Screen = typeof screens[number][0] | "home" | "review" | "menu";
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

function dateToday() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export default function Home() {
  const [date, setDate] = useState(dateToday);
  const [venue, setVenue] = useState("江戸川");
  const [raceNumber, setRaceNumber] = useState("1");
  const [screen, setScreen] = useState<Screen>("home");
  const [fetched, setFetched] = useState<FetchResponse | null>(null);
  const [sumTheory, setSumTheory] = useState<RaceModel | null>(null);
  const [adjustments, setAdjustments] = useState<Record<string, string>>({});
  const [oddsText, setOddsText] = useState("");
  const [oddsResults, setOddsResults] = useState<OddsResult[] | null>(null);
  const [oddsUpdatedAt, setOddsUpdatedAt] = useState("");
  const [leader, setLeader] = useState(1);
  const [filterLeader, setFilterLeader] = useState("all");
  const [formationType, setFormationType] = useState<"trifecta" | "exacta">("trifecta");
  const [sortExpected, setSortExpected] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState("");

  const activeModel = sumTheory ?? fetched?.baseline ?? null;
  const sortedOdds = useMemo(() => {
    if (!oddsResults) return [];
    return [...oddsResults]
      .filter(({ formation }) => filterLeader === "all" || formation.startsWith(`${filterLeader}-`))
      .sort((a, b) => sortExpected ? b.expectedReturn - a.expectedReturn : a.formation.localeCompare(b.formation));
  }, [oddsResults, filterLeader, sortExpected]);

  async function requestRaceData(input: { date: string; venue: string; race: number }, action: string) {
    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      setLoading(attempt === 1 ? action : `${action}・再試行 ${attempt - 1}/3`);
      try {
        const response = await fetch("/api/races/fetch", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
        });
        const body: FetchResponse & { error?: string } = await response.json();
        if (!response.ok) throw new Error(body.analysisError ?? body.error ?? `データ取得に失敗しました (HTTP ${response.status})`);
        return body;
      } catch (cause) {
        lastError = cause instanceof Error ? cause : new Error("データ取得に失敗しました");
        if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, attempt * 500));
      }
    }
    throw lastError ?? new Error("データ取得に失敗しました");
  }

  async function fetchRace(event?: FormEvent) {
    event?.preventDefault();
    setLoading("レース情報を取得中");
    setError("");
    setNotice("");
    try {
      const body = await requestRaceData({ date, venue, race: Number(raceNumber) }, "レース情報を取得中");
      setFetched(body);
      setSumTheory(null);
      setOddsResults(null);
      setOddsUpdatedAt("");
      setFilterLeader("all");
      setAdjustments(Object.fromEntries(body.data.entries.map((entry: RaceData["entries"][number]) => [String(entry.course), "0"])));
      setOddsText(Object.entries(body.data.odds as Record<string, string>)
        .filter(([formation]) => /^[1-6]-[1-6]-[1-6]$/.test(formation))
        .map(([formation, odds]) => `${formation}, ${odds}`).join("\n"));
      setScreen("review");
      if (body.analysisError) setNotice(`取得データは保存しましたが、基準分析は未実行です: ${body.analysisError}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "データ取得に失敗しました");
    } finally {
      setLoading("");
    }
  }

  async function applySumTheory() {
    if (!fetched) return;
    setLoading("分析中");
    setError("");
    try {
      const response = await fetch(`/api/races/${fetched.data.raceId}/sum-theory`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ adjustments: Object.fromEntries(Object.entries(adjustments).map(([course, value]) => [course, Number(value)])) }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "分析に失敗しました");
      setSumTheory(body.sumTheory);
      setOddsResults(null);
      setNotice("分析結果を更新しました。入力した補正値を使用しています。");
      setScreen("places");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "分析に失敗しました");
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
    setLoading("期待値を計算中");
    setError("");
    try {
      const response = await fetch(`/api/races/${fetched.data.raceId}/odds`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(oddsText.trim() ? { odds } : {}),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "期待値を計算できませんでした");
      setOddsResults(body.oddsAnalysis);
      setOddsUpdatedAt(body.updatedAt);
      setNotice("期待値を更新しました。表示対象は入力または取得できた3連単オッズです。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "期待値を計算できませんでした");
    } finally {
      setLoading("");
    }
  }

  async function reanalyze() {
      if (!fetched) return;
      const raceId = fetched.data.raceId;
      const priorOddsResults = oddsResults;
      setLoading("レース情報を再取得中");
      setError("");
      setNotice("");
      try {
        const body = await requestRaceData(
          { date: fetched.data.date, venue: fetched.data.venue, race: fetched.data.race },
          "最新レース情報を取得中",
        );
        if (body.data.raceId !== raceId) throw new Error("対象レースが変わったため、再分析を中止しました。");
        if (!body.baseline) throw new Error(body.analysisError ?? "基準分析を実行できませんでした");
        setFetched(body);
        setSumTheory(null);
        setOddsResults(priorOddsResults);
        setAdjustments(Object.fromEntries(body.data.entries.map((entry) => [String(entry.course), "0"])));
        setOddsText(Object.entries(body.data.odds as Record<string, string>)
          .filter(([formation]) => /^[1-6]-[1-6]-[1-6]$/.test(formation))
          .map(([formation, odds]) => `${formation}, ${odds}`).join("\n"));
        setNotice("最新データで基準分析を更新しました。展示タイムは取得できないため、サム理論補正は未実施です。");
        setScreen("places");
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "再分析に失敗しました");
      } finally {
        setLoading("");
    }
  }

  function header(title: string, back: Screen = "menu") {
    return <div className="page-heading">
      <button className="back-button" type="button" onClick={() => setScreen(back)}>‹ 戻る</button>
      <div><p className="eyebrow">RACE ANALYSIS</p><h1>{title}</h1></div>
    </div>;
  }

  function raceIdentity() {
    return fetched && <div className="race-identity">
      <span className="race-mark">R</span>
      <div><strong>{fetched.data.venue} {fetched.data.race}R</strong><span>{fetched.data.date}</span></div>
      <span className="race-meta">{fetched.meta.okPages}/{fetched.meta.totalPages} ページ取得</span>
    </div>;
  }

  function renderMenu() {
    return <>
      {header("分析メニュー", "review")}
      {raceIdentity()}
      <p className="lead">見たい分析を選択してください。</p>
      {fetched?.meta.partial && <p className="notice">一部の情報を取得できていません。欠損項目は結果画面で確認できます。</p>}
      {sumTheory && sumTheory.entries.every((entry) => entry.sumTheoryAdjustment === 0) &&
        <p className="notice">サム理論補正は未実施です。展示タイムの自動取得は未対応のため、下の分析画面で補正値を入力してください。</p>}
      {fetched?.baseline && <button className="secondary wide" type="button" disabled={Boolean(loading)} onClick={reanalyze}>
        {loading.startsWith("最新レース情報") ? loading : "最新情報を取得して再分析"}
      </button>}
      <div className="menu-grid">
        {screens.map(([id, title, description], index) => <button className="menu-card" type="button" key={id} onClick={() => setScreen(id)}>
          <span className="menu-index">{String(index + 1).padStart(2, "0")}</span>
          <span className="menu-copy"><strong>{title}</strong><small>{description}</small></span>
          <span className="chevron">›</span>
        </button>)}
      </div>
    </>;
  }

  function renderReview() {
    if (!fetched) return null;
    return <>
      {header("レース情報の確認", "home")}
      {raceIdentity()}
      <p className="lead">取得した情報を確認してから分析を開始します。</p>
      <section className="card">
        <div className="section-title"><div><p className="eyebrow">ENTRY LIST</p><h2>出走選手・勝率</h2></div><span className="chip">{fetched.data.entries.length}艇分</span></div>
        <div className="entry-list">
          {fetched.data.entries.map((entry) => <article className="entry-card" key={String(entry.course)}>
            <span className={`lane lane-${entry.course}`}>{entry.course}</span>
            <div className="entry-main"><strong>{entry.racerName || "選手情報未取得"}</strong><span>{metricLabels.map(([key, label]) =>
              `${label} ${typeof entry[key] === "number" ? entry[key] : "未取得"}`).join(" ・ ")}</span></div>
            <span className="entry-state">{entry.racerName ? "出走表取得" : "情報未取得"}</span>
          </article>)}
        </div>
        <div className="data-note">未取得の選手情報や勝率を推測で補完せず、そのまま表示しています。</div>
      </section>
      <section className="card">
        <div className="section-title"><div><p className="eyebrow">RACE CONDITIONS</p><h2>展示・天候・オッズ</h2></div></div>
        <div className="status-list">
          {[
            ["オリジナル展示タイム", "自動取得対象外", "サム理論の自動判定は行っていません"],
            ["天候・展示情報", Object.values(fetched.data.weather).some(Boolean) ? "一部取得" : "未取得", "取得できた項目のみ使用"],
            ["3連単オッズ", Object.keys(fetched.data.odds).length ? "一部取得" : "未取得", "未取得の買い目は期待値を算出しません"],
          ].map(([label, status, detail]) => <div className="status-row" key={label}><div><strong>{label}</strong><small>{detail}</small></div><span className="status-tag">{status}</span></div>)}
        </div>
      </section>
      {fetched.analysisError && <p className="error">{fetched.analysisError}</p>}
      <button className="primary wide" type="button" disabled={Boolean(loading) || !fetched.baseline} onClick={() => setScreen("menu")}>
        {fetched.baseline ? "分析結果を確認する" : "分析結果を表示できません"}
      </button>
      <button className="text-button wide" type="button" onClick={() => setScreen("home")}>検索条件を変更</button>
    </>;
  }

  function renderFirst() {
    if (!activeModel) return null;
    return <>
      {header("6艇の1着率")}
      {raceIdentity()}
      <p className="lead">1着になる確率を艇ごとに比較します。</p>
      <section className="card">
        <div className="ranking-list">{[...activeModel.entries].sort((a, b) => b.firstProbability - a.firstProbability).map((entry, index) =>
          <div className="ranking-row" key={entry.course}>
            <span className={`lane lane-${entry.course}`}>{entry.course}</span>
            <div className="rank-track"><div className="rank-label"><strong>{entry.course}号艇</strong><span>{percentage(entry.firstProbability)}</span></div>
              <div className="track"><span style={{ width: `${Math.max(2, entry.firstProbability * 100)}%` }} /></div>
            </div><span className="rank-num">{index + 1}</span>
          </div>)}</div>
        <p className="footnote">モデル: {activeModel.version} ・ 各艇の1着率合計 {percentage(activeModel.entries.reduce((sum, entry) => sum + entry.firstProbability, 0))}</p>
      </section>
    </>;
  }

  function renderPlaces() {
    if (!fetched) return null;
    return <>
      {header("6艇の1〜3着率")}
      {raceIdentity()}
      <p className="lead">統計分析と補正後の確率を分けて確認できます。</p>
      {activeModel && <section className="card"><ProbabilityTable model={activeModel} title={sumTheory ? "現在の分析結果（補正後）" : "統計分析（補正前）"} /></section>}
      {fetched.baseline && <section className="card">
        <div className="section-title"><div><p className="eyebrow">SUM THEORY</p><h2>補正値を入力</h2></div><span className="chip">±50%</span></div>
        <p className="subtle">展示タイムは自動取得できないため、ここでは入力した値のみ適用します。0%は補正なしです。</p>
        <div className="adjustment-grid">{fetched.data.entries.map((entry) => <label className="adjustment-field" key={String(entry.course)}>
          <span className={`lane lane-${entry.course}`}>{entry.course}</span>
          <span>{entry.course}号艇</span>
          <input aria-label={`${entry.course}号艇 サム理論補正`} type="number" min="-50" max="50" step="0.1" value={adjustments[String(entry.course)] ?? "0"}
            onChange={(event) => setAdjustments({ ...adjustments, [String(entry.course)]: event.target.value })} />
          <span>%</span>
        </label>)}</div>
        <button className="primary wide" type="button" disabled={Boolean(loading)} onClick={applySumTheory}>{loading === "分析中" ? loading : "補正を適用して再分析"}</button>
      </section>}
    </>;
  }

  function renderLeader() {
    if (!activeModel) return null;
    const leaderEntry = activeModel.entries.find((entry) => entry.course === leader)!;
    const rows = activeModel.formations.filter((item) => item.formation.startsWith(`${leader}-`));
    const secondProbabilities = Array(6).fill(0) as number[];
    const thirdProbabilities = Array(6).fill(0) as number[];
    const exactaProbabilities: Record<string, number> = {};
    for (const item of rows) {
      const [first, second, third] = item.formation.split("-").map(Number);
      secondProbabilities[second - 1] += item.probability / leaderEntry.firstProbability;
      thirdProbabilities[third - 1] += item.probability / leaderEntry.firstProbability;
      const exacta = `${first}-${second}`;
      exactaProbabilities[exacta] = (exactaProbabilities[exacta] ?? 0) + item.probability / leaderEntry.firstProbability;
    }
    return <>
      {header("先頭艇別の分析")}
      {raceIdentity()}
      <p className="lead">1着になる艇を選び、続く着順の確率を確認します。</p>
      <LanePicker selected={leader} onChange={setLeader} />
      <section className="card">
        <div className="section-title"><div><p className="eyebrow">CONDITIONAL RESULT</p><h2>{leader}号艇が1着の場合</h2></div></div>
        <p className="subtle">この艇の1着率 {percentage(leaderEntry.firstProbability)} を前提とした条件付き確率です。</p>
        <div className="conditional-grid">{[
          ["2着になる確率", secondProbabilities],
          ["3着になる確率", thirdProbabilities],
        ].map(([label, values]) => <div className="conditional-column" key={String(label)}><h3>{String(label)}</h3>
          {(values as number[]).map((probability, index) => index + 1 !== leader && <div className="conditional-row" key={index + 1}>
            <span>{index + 1}号艇</span><strong>{percentage(probability)}</strong>
          </div>)}
        </div>)}</div>
        <h3 className="subheading">2連単（1着固定・条件付き確率）</h3>
        <FormationList items={Object.entries(exactaProbabilities).map(([formation, probability]) => ({ formation, probability }))} />
        <h3 className="subheading">この艇が1着のときの3連単</h3>
        <FormationList items={rows} />
      </section>
    </>;
  }

  function renderFormations() {
    if (!activeModel) return null;
    const formationRows = formationType === "trifecta"
      ? activeModel.formations
      : Object.values(activeModel.formations.reduce<Record<string, { formation: string; probability: number }>>((result, item) => {
        const formation = item.formation.split("-").slice(0, 2).join("-");
        result[formation] ??= { formation, probability: 0 };
        result[formation].probability += item.probability;
        return result;
      }, {}));
    const rows = formationRows.filter((item) => filterLeader === "all" || item.formation.startsWith(`${filterLeader}-`));
    return <>
      {header("組み合わせの成立率")}
      {raceIdentity()}
      <p className="lead">3連単の成立率を確認します。先頭艇で絞り込めます。</p>
      <LanePicker selected={filterLeader === "all" ? 0 : Number(filterLeader)} onChange={(value) => setFilterLeader(value === 0 ? "all" : String(value))} allowAll />
      <div className="type-switch" role="group" aria-label="組み合わせの種類">
        <button className={formationType === "trifecta" ? "selected" : ""} type="button" onClick={() => setFormationType("trifecta")}>3連単・120通り</button>
        <button className={formationType === "exacta" ? "selected" : ""} type="button" onClick={() => setFormationType("exacta")}>2連単・30通り</button>
      </div>
      <section className="card"><div className="section-title"><h2>{formationType === "trifecta" ? "3連単" : "2連単"} <span className="count">{rows.length}通り</span></h2></div><FormationList items={rows} /></section>
      <p className="footnote">2連単の確率は3連単の成立率を集計して算出しています。オッズ取得は3連単のみ対応しています。</p>
    </>;
  }

  function renderExpected(chase: boolean) {
    if (!activeModel) return null;
    return <>
      {header(chase ? "期待値追い" : "期待値一覧")}
      {raceIdentity()}
      <p className="lead">{chase ? "入力・取得済みのオッズから期待値順に買い目を確認します。" : "成立率とオッズから期待倍率を確認します。"}</p>
      <section className="card">
        <div className="section-title"><div><p className="eyebrow">ODDS ANALYSIS</p><h2>オッズ・期待値</h2></div>
          {oddsResults && oddsUpdatedAt && <span className="chip">更新 {new Date(oddsUpdatedAt).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}</span>}
        </div>
        <p className="subtle">現在のデータソースでは最新オッズの再取得に対応していません。失敗時にも既存結果を保持します。下記を編集して計算できます。</p>
        <label className="field-label" htmlFor="odds-input">3連単オッズ（1組み合わせずつ入力）</label>
        <textarea id="odds-input" rows={5} placeholder={"1-2-3, 12.5\n1-3-2, 18.0"} value={oddsText} onChange={(event) => setOddsText(event.target.value)} />
        <button className="primary wide" type="button" disabled={Boolean(loading)} onClick={calculateExpectedValue}>{loading === "期待値を計算中" ? loading : "入力したオッズで期待値を計算"}</button>
        {oddsResults ? <>
          <div className="toolbar"><LanePicker selected={filterLeader === "all" ? 0 : Number(filterLeader)} onChange={(value) => setFilterLeader(value === 0 ? "all" : String(value))} allowAll compact />
            <button className="sort-button" type="button" onClick={() => setSortExpected(!sortExpected)}>{sortExpected ? "期待値順 ↓" : "組み合わせ順"}</button></div>
          <OddsList items={sortedOdds} />
        </> : <p className="empty-state">オッズを計算すると、成立率と期待倍率がここに表示されます。</p>}
      </section>
      {chase && <p className="footnote">期待値は成立率×オッズの期待倍率です。購入の推奨・自動ベットは行いません。</p>}
    </>;
  }

  const currentTitle = screens.find(([id]) => id === screen)?.[1] ?? "分析";

  return <main className="app-shell">
    <header className="topbar"><button className="brand" onClick={() => setScreen(fetched ? "menu" : "home")} type="button"><span className="brand-icon">舟</span><span>BOAT<span className="brand-accent">RACE</span><small>RACE ANALYSIS</small></span></button>
      {fetched && <button className="change-race" onClick={() => setScreen("home")} type="button">レース変更</button>}</header>
    <div className="content">
      {error && <p role="alert" className="error">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {screen === "home" && <>
        <div className="hero"><p className="eyebrow">DATA-DRIVEN RACE INSIGHTS</p><h1>次のレースを、<br /><span>データで読み解く。</span></h1><p>レースを選択して、出走データと確率を確認しましょう。</p></div>
        <section className="card search-card">
          <div className="section-title"><div><p className="eyebrow">NEW ANALYSIS</p><h2>レースを選ぶ</h2></div><span className="step-label">STEP 01</span></div>
          <form onSubmit={fetchRace}>
            <label className="field-label" htmlFor="race-date">開催日</label><input id="race-date" className="control" required type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            <label className="field-label" htmlFor="race-venue">競艇場</label><select id="race-venue" className="control" value={venue} onChange={(event) => setVenue(event.target.value)}>{venues.map((item) => <option key={item}>{item}</option>)}</select>
            <label className="field-label" htmlFor="race-number">レース番号</label><select id="race-number" className="control" value={raceNumber} onChange={(event) => setRaceNumber(event.target.value)}>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}R</option>)}</select>
            <button className="primary wide search-submit" disabled={Boolean(loading)} type="submit">{loading || "レース情報を取得する"} <span>→</span></button>
          </form>
          <p className="privacy-note">選択したレースのみ取得します。処理に少し時間がかかる場合があります。</p>
        </section>
        <section className="how-it-works"><p className="eyebrow">HOW IT WORKS</p><h2>シンプルな3ステップ</h2><div className="steps"><span>01 <b>レースを選択</b></span><i>→</i><span>02 <b>情報を確認</b></span><i>→</i><span>03 <b>分析を見る</b></span></div></section>
      </>}
      {screen === "review" && renderReview()}
      {screen === "menu" && renderMenu()}
      {screen === "first" && renderFirst()}
      {screen === "places" && renderPlaces()}
      {screen === "leader" && renderLeader()}
      {screen === "formations" && renderFormations()}
      {screen === "expected" && renderExpected(false)}
      {screen === "chase" && renderExpected(true)}
      {screen !== "home" && screen !== "review" && screen !== "menu" && !activeModel && <p className="empty-state">{currentTitle}を表示するには、先にレース情報を取得してください。</p>}
    </div>
    <footer>本分析は取得可能なデータに基づく参考情報です。結果や利益を保証するものではありません。</footer>
    <style jsx global>{`
      * { box-sizing: border-box; }
      html { background: #f5f6f8; }
      body { margin: 0; background: #f5f6f8; color: #172033; font-family: -apple-system, BlinkMacSystemFont, "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif; -webkit-font-smoothing: antialiased; }
      button, input, select, textarea { font: inherit; }
      button { -webkit-tap-highlight-color: transparent; }
      .app-shell { min-height: 100vh; }
      .topbar { height: 68px; padding: 0 max(20px, calc((100vw - 780px) / 2)); display: flex; align-items: center; justify-content: space-between; background: #fff; border-bottom: 1px solid #e9ebef; }
      .brand { display: flex; align-items: center; gap: 10px; border: 0; padding: 0; background: transparent; color: #172033; font-weight: 900; letter-spacing: .02em; text-align: left; line-height: 1; }
      .brand-icon { display: grid; place-items: center; width: 37px; height: 37px; border-radius: 12px; color: white; background: #146b62; font-size: 17px; }
      .brand-accent { color: #168276; }
      .brand small { display: block; margin-top: 5px; font-size: 9px; color: #8b94a3; letter-spacing: .14em; }
      .change-race, .back-button, .text-button { border: 0; background: transparent; color: #536172; font-size: 13px; font-weight: 700; min-height: 44px; padding: 8px; cursor: pointer; }
      .content { width: min(100% - 32px, 700px); margin: 0 auto; padding: 30px 0 64px; }
      .hero { padding: 20px 4px 28px; }
      .eyebrow { margin: 0 0 8px; color: #168276; font-size: 10px; font-weight: 800; letter-spacing: .16em; }
      .hero h1 { margin: 0; font-size: clamp(30px, 8vw, 44px); line-height: 1.25; letter-spacing: -.04em; }
      .hero h1 span { color: #168276; }
      .hero > p:last-child { color: #6f7888; font-size: 14px; line-height: 1.7; }
      .card { margin: 16px 0; padding: 22px; border: 1px solid #e9ebef; border-radius: 18px; background: #fff; box-shadow: 0 5px 20px #19243408; }
      .search-card { padding: 22px; }
      .section-title { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
      .section-title h2, .page-heading h1 { margin: 0; font-size: 20px; letter-spacing: -.02em; }
      .step-label, .chip { border-radius: 100px; padding: 7px 10px; color: #177469; background: #e9f5f2; font-size: 11px; font-weight: 800; white-space: nowrap; }
      .field-label { display: block; margin: 16px 0 7px; color: #4c5666; font-size: 12px; font-weight: 750; }
      .control, textarea, .adjustment-field input { width: 100%; min-height: 50px; border: 1px solid #dfe3e9; border-radius: 11px; padding: 0 13px; outline: none; color: #172033; background: #fff; }
      .control:focus, textarea:focus, .adjustment-field input:focus { border-color: #168276; box-shadow: 0 0 0 3px #16827620; }
      .primary { display: inline-flex; align-items: center; justify-content: center; gap: 10px; min-height: 50px; border: 0; border-radius: 11px; padding: 12px 16px; color: #fff; background: #146b62; font-weight: 800; cursor: pointer; }
      .primary:disabled, .secondary:disabled { opacity: .55; cursor: wait; }
      .wide { width: 100%; }
      .search-submit { margin-top: 22px; }
      .search-submit span { font-size: 20px; line-height: 1; }
      .privacy-note, .footnote, .subtle { color: #808998; font-size: 11px; line-height: 1.7; }
      .privacy-note { margin: 14px 0 0; text-align: center; }
      .how-it-works { padding: 28px 4px; }
      .how-it-works h2 { margin: 0 0 18px; font-size: 18px; }
      .steps { display: flex; justify-content: space-between; align-items: center; color: #697384; font-size: 11px; }
      .steps b { display: block; margin-top: 5px; color: #253143; font-size: 12px; }
      .steps i { color: #aab2bd; font-style: normal; }
      .page-heading { display: flex; align-items: center; gap: 12px; margin: 2px 0 18px; }
      .back-button { margin-left: -8px; color: #168276; white-space: nowrap; }
      .page-heading .eyebrow { margin-bottom: 4px; }
      .race-identity { display: flex; align-items: center; gap: 12px; margin: 12px 0 18px; padding: 14px; border: 1px solid #e6eeed; border-radius: 14px; background: #f0f7f5; }
      .race-mark { display: grid; place-items: center; width: 38px; height: 38px; flex: 0 0 auto; border-radius: 12px; color: #fff; background: #146b62; font-weight: 900; }
      .race-identity strong, .race-identity div > span { display: block; }
      .race-identity strong { font-size: 14px; }
      .race-identity div > span { margin-top: 3px; color: #747f8d; font-size: 11px; }
      .race-meta { margin-left: auto; color: #5d756f; font-size: 10px; white-space: nowrap; }
      .lead { margin: -3px 0 18px; color: #717b89; font-size: 13px; line-height: 1.65; }
      .entry-list, .status-list { display: grid; gap: 9px; }
      .entry-card { display: flex; align-items: center; gap: 11px; min-width: 0; padding: 11px 0; border-top: 1px solid #eff1f4; }
      .lane { display: grid; place-items: center; width: 34px; height: 34px; flex: 0 0 auto; border-radius: 10px; color: #111827; background: #f4f5f6; font-weight: 900; }
      .lane-1 { background: #fff; border: 1px solid #d8dce2; }
      .lane-2 { background: #27354a; color: white; }
      .lane-3 { background: #d84c49; color: white; }
      .lane-4 { background: #3478c8; color: white; }
      .lane-5 { background: #eacb3b; }
      .lane-6 { background: #36a464; color: white; }
      .entry-main { min-width: 0; flex: 1; }
      .entry-main strong, .entry-main span { display: block; overflow: hidden; text-overflow: ellipsis; }
      .entry-main strong { font-size: 13px; }
      .entry-main span { margin-top: 4px; color: #727c8a; font-size: 10px; white-space: nowrap; }
      .entry-state, .status-tag { color: #718078; font-size: 9px; white-space: nowrap; }
      .data-note { margin: 12px -2px -2px; padding: 10px; border-radius: 9px; color: #63716e; background: #f3f7f6; font-size: 10px; line-height: 1.6; }
      .status-row { display: flex; justify-content: space-between; gap: 12px; padding: 12px 0; border-top: 1px solid #eff1f4; }
      .status-row strong, .status-row small { display: block; }
      .status-row strong { font-size: 12px; }
      .status-row small { margin-top: 4px; color: #818a97; font-size: 10px; }
      .status-tag { align-self: center; padding: 6px 8px; border-radius: 100px; background: #f1f3f6; color: #596575; }
      .notice, .error { padding: 12px 14px; border-radius: 11px; font-size: 12px; line-height: 1.7; }
      .notice { color: #805e19; background: #fff8e8; }
      .error { color: #9d3232; background: #fff0f0; }
      .secondary { min-height: 46px; border: 1px solid #c9dfdb; border-radius: 11px; color: #146b62; background: #fff; font-weight: 750; cursor: pointer; }
      .menu-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 16px; }
      .menu-card { display: flex; align-items: center; gap: 10px; min-height: 86px; padding: 13px; border: 1px solid #e7eaef; border-radius: 14px; background: #fff; text-align: left; cursor: pointer; }
      .menu-card:active, .primary:active { transform: scale(.99); }
      .menu-index { align-self: flex-start; color: #168276; font-size: 10px; font-weight: 900; }
      .menu-copy { min-width: 0; flex: 1; }
      .menu-copy strong, .menu-copy small { display: block; }
      .menu-copy strong { font-size: 12px; }
      .menu-copy small { margin-top: 5px; color: #7a8492; font-size: 9px; line-height: 1.4; }
      .chevron { color: #9ba4af; font-size: 20px; }
      .ranking-list { display: grid; gap: 18px; }
      .ranking-row { display: flex; align-items: center; gap: 12px; }
      .rank-track { flex: 1; }
      .rank-label { display: flex; justify-content: space-between; margin-bottom: 7px; font-size: 12px; }
      .rank-label span { font-weight: 800; }
      .track { height: 7px; overflow: hidden; border-radius: 9px; background: #edf0f3; }
      .track span { display: block; height: 100%; border-radius: inherit; background: #168276; }
      .rank-num { width: 22px; color: #9099a6; text-align: right; font-size: 11px; }
      .footnote { margin: 14px 0 0; }
      .prob-table-wrap { overflow-x: auto; }
      .prob-table { width: 100%; border-collapse: collapse; font-size: 11px; }
      .prob-table th, .prob-table td { padding: 12px 8px; border-bottom: 1px solid #edf0f3; text-align: right; white-space: nowrap; }
      .prob-table th { color: #788291; font-weight: 700; }
      .prob-table th:first-child, .prob-table td:first-child { text-align: left; }
      .prob-table td { font-variant-numeric: tabular-nums; }
      .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 16px 0 12px; }
      .lane-picker { display: flex; gap: 6px; margin: 12px 0 18px; }
      .lane-picker button { min-width: 38px; height: 40px; border: 1px solid #e0e4ea; border-radius: 10px; color: #5d6776; background: #fff; font-size: 11px; font-weight: 750; cursor: pointer; }
      .lane-picker button.selected { border-color: #146b62; color: #146b62; background: #eaf5f2; }
      .lane-picker.compact { margin: 0; gap: 4px; }
      .lane-picker.compact button { min-width: 32px; height: 34px; font-size: 10px; }
      .stat-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
      .stat { padding: 13px 8px; border-radius: 11px; background: #f5f7f8; text-align: center; }
      .stat span, .stat strong { display: block; }
      .stat span { color: #77818e; font-size: 10px; }
      .stat strong { margin-top: 7px; font-size: 17px; }
      .conditional-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
      .conditional-column { padding: 11px; border-radius: 12px; background: #f5f7f8; }
      .conditional-column h3 { margin: 0 0 8px; color: #647080; font-size: 10px; }
      .conditional-row { display: flex; justify-content: space-between; padding: 7px 0; border-top: 1px solid #e8ebee; font-size: 11px; }
      .conditional-row strong { font-variant-numeric: tabular-nums; }
      .subheading { margin: 22px 0 9px; font-size: 13px; }
      .formation-list, .odds-list { display: grid; }
      .formation-row, .odds-row { display: flex; align-items: center; justify-content: space-between; min-height: 46px; gap: 12px; border-top: 1px solid #eff1f4; font-size: 12px; }
      .formation-row strong, .odds-row strong { font-variant-numeric: tabular-nums; }
      .formation-row span, .odds-row span { color: #596575; font-variant-numeric: tabular-nums; }
      .count { color: #7d8794; font-size: 12px; font-weight: 500; }
      .sort-button { min-height: 36px; padding: 6px 10px; border: 1px solid #e0e4ea; border-radius: 9px; color: #4d5968; background: #fff; font-size: 10px; cursor: pointer; white-space: nowrap; }
      .type-switch { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 12px 0; padding: 4px; border-radius: 12px; background: #e9edf0; }
      .type-switch button { min-height: 40px; border: 0; border-radius: 9px; color: #687381; background: transparent; font-size: 11px; font-weight: 750; cursor: pointer; }
      .type-switch button.selected { color: #146b62; background: #fff; box-shadow: 0 1px 4px #1a273012; }
      textarea { display: block; min-height: 120px; padding: 12px; resize: vertical; line-height: 1.7; font-size: 12px; }
      .empty-state { padding: 24px 12px; border-radius: 12px; color: #798391; background: #f5f7f8; text-align: center; font-size: 12px; line-height: 1.7; }
      .adjustment-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 14px 0; }
      .adjustment-field { display: flex; align-items: center; gap: 6px; color: #5f6a78; font-size: 10px; }
      .adjustment-field .lane { width: 27px; height: 27px; border-radius: 8px; }
      .adjustment-field input { min-width: 0; min-height: 40px; padding: 0 7px; text-align: right; font-size: 12px; }
      .text-button { margin-top: 8px; }
      footer { padding: 20px 24px 28px; color: #939ba6; text-align: center; font-size: 10px; }
      @media (max-width: 430px) {
        .content { width: min(100% - 24px, 700px); padding-top: 20px; }
        .topbar { height: 60px; padding: 0 14px; }
        .card { padding: 17px; border-radius: 15px; }
        .menu-grid { grid-template-columns: 1fr; }
        .menu-card { min-height: 70px; }
        .entry-state { display: none; }
        .entry-main span { font-size: 9px; }
        .race-meta { font-size: 9px; }
      }
    `}</style>
  </main>;
}

function LanePicker({ selected, onChange, allowAll = false, compact = false }: {
  selected: number;
  onChange: (course: number) => void;
  allowAll?: boolean;
  compact?: boolean;
}) {
  return <div className={`lane-picker${compact ? " compact" : ""}`} aria-label="先頭艇で絞り込み">
    {allowAll && <button className={selected === 0 ? "selected" : ""} type="button" onClick={() => onChange(0)}>全艇</button>}
    {Array.from({ length: 6 }, (_, index) => index + 1).map((course) =>
      <button className={selected === course ? "selected" : ""} type="button" key={course} onClick={() => onChange(course)}>{course}号艇</button>)}
  </div>;
}

function ProbabilityTable({ model, title }: { model: RaceModel; title: string }) {
  return <div>
    <div className="section-title"><div><p className="eyebrow">PLACE PROBABILITY</p><h2>{title}</h2></div></div>
    <p className="subtle">モデル {model.version} ・ 3連単合計 {percentage(model.probabilityTotal)}</p>
    {model.warnings.map((warning) => <p className="notice" key={warning}>{warning}</p>)}
    <div className="prob-table-wrap"><table className="prob-table"><thead><tr><th>艇</th><th>1着</th><th>2着</th><th>3着</th></tr></thead>
      <tbody>{model.entries.map((entry) => <tr key={entry.course}><td>{entry.course}号艇</td><td>{percentage(entry.firstProbability)}</td>
        <td>{percentage(entry.secondProbability)}</td><td>{percentage(entry.thirdProbability)}</td></tr>)}</tbody></table></div>
  </div>;
}

function FormationList({ items }: { items: Array<{ formation: string; probability: number }> }) {
  return <div className="formation-list">{items.map((item) => <div className="formation-row" key={item.formation}>
    <strong>{item.formation}</strong><span>{percentage(item.probability)}</span></div>)}</div>;
}

function OddsList({ items }: { items: OddsResult[] }) {
  return <div className="odds-list">{items.map((item) => <div className="odds-row" key={item.formation}>
    <strong>{item.formation}</strong><span>{percentage(item.probability)} · {item.odds}倍 · <b>{item.expectedReturn.toFixed(3)}倍</b></span></div>)}</div>;
}
