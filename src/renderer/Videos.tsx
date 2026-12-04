import { useEffect, useState } from "react";
import type { ChannelInfo, OptimizedInfo, ResultsSummary, Traffic, VideoItem } from "../shared/types";
import { api, errText, fmt } from "./api";

type SortKey = "new" | "old" | "views" | "fewViews" | "notDone" | "done";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "new", label: "Newest first" },
  { key: "old", label: "Oldest first" },
  { key: "views", label: "Most views" },
  { key: "fewViews", label: "Fewest views" },
  { key: "notDone", label: "Not optimized first" },
  { key: "done", label: "Recently optimized first" },
];

// The last sort. Lives in memory only, so it resets to "newest first" when the app restarts.
let savedSort: SortKey = "new";

const time = (iso?: string) => (iso ? Date.parse(iso) : 0);

export function Videos({ onOpen }: { onOpen: (id: string) => void }) {
  const [channel, setChannel] = useState<ChannelInfo | null>(null);
  const [items, setItems] = useState<VideoItem[]>([]);
  const [next, setNext] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState("");
  const [done, setDone] = useState<Record<string, OptimizedInfo>>({});
  // Facts from YouTube Analytics, loaded in the background.
  const [traf, setTraf] = useState<Traffic | null>(null);
  const [results, setResults] = useState<ResultsSummary | null>(null);
  const [factsErr, setFactsErr] = useState("");
  // Kept while the app runs (also when you open a video and come back). "Newest first" after a restart.
  const [sort, setSortState] = useState<SortKey>(() => savedSort);
  const setSort = (k: SortKey) => {
    savedSort = k;
    setSortState(k);
  };

  /** Loads one page. Returns the token of the next page. */
  const more = async (token?: string) => {
    setLoading(true);
    setErr("");
    try {
      const r = await api.listVideos(token);
      setItems((old) => (token ? [...old, ...r.items] : r.items));
      setNext(r.nextPageToken);
      return r.nextPageToken;
    } catch (e) {
      setErr(errText(e));
      return undefined;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    api.getChannel().then(setChannel, (e) => setErr(errText(e)));
    api.optimized().then(setDone, () => undefined);
    api.traffic().then(setTraf, (e) => setFactsErr(errText(e)));
    api.results().then(setResults, (e) => setFactsErr(errText(e)));
    // With a saved sort other than "newest first", load all videos so the sort covers all of them.
    void more().then((token) => {
      if (savedSort !== "new" && token) void loadAll(token);
    });
  }, []);

  /** Loads all pages that are not loaded yet, so a sort covers every video, not only the first pages. */
  const loadAll = async (from = next) => {
    let token = from;
    setLoading(true);
    setErr("");
    try {
      // Safety cap: 50 pages (about 1,200 videos). Each page costs about 2 YouTube units.
      for (let n = 0; token && n < 50; n++) {
        const r = await api.listVideos(token);
        setItems((old) => [...old, ...r.items]);
        token = r.nextPageToken;
        setNext(token);
      }
    } catch (e) {
      setErr(errText(e));
    } finally {
      setLoading(false);
    }
  };

  const changeSort = (k: SortKey) => {
    setSort(k);
    if (k !== "new" && next) void loadAll();
  };

  const optimizedAt = (id: string) => time(done[id]?.text ?? done[id]?.thumb);
  const shown = items
    .filter((v) => v.title.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => {
      switch (sort) {
        case "old":
          return time(a.publishedAt) - time(b.publishedAt);
        case "views":
          return b.views - a.views;
        case "fewViews":
          return a.views - b.views;
        case "notDone":
          // Not optimized first; inside each group, newest first.
          return Number(Boolean(done[a.id])) - Number(Boolean(done[b.id])) || time(b.publishedAt) - time(a.publishedAt);
        case "done":
          return optimizedAt(b.id) - optimizedAt(a.id) || time(b.publishedAt) - time(a.publishedAt);
        default:
          return time(b.publishedAt) - time(a.publishedAt);
      }
    });

  return (
    <div className="page">
      <div className="row">
        {channel && (
          <>
            <img className="avatar" src={channel.thumb} alt="" />
            <div>
              <h1 style={{ margin: 0 }}>{channel.title}</h1>
              <div className="muted">
                {fmt(channel.subscribers)} subscribers · {channel.videoCount} videos
              </div>
            </div>
          </>
        )}
        <div className="spacer" />
        <select value={sort} onChange={(e) => changeSort(e.target.value as SortKey)} title="Sort videos">
          {SORTS.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
        <input className="search" placeholder="Filter loaded videos..." value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {err && <div className="banner error">{err}</div>}
      <ChannelFacts traf={traf} results={results} err={factsErr} />
      <div className="grid">
        {shown.map((v) => (
          <button key={v.id} className="vcard" onClick={() => onOpen(v.id)}>
            <img src={v.thumb} alt="" loading="lazy" />
            <div className={done[v.id] ? "vtitle done" : "vtitle"}>
              {done[v.id] && <DoneBadge info={done[v.id]} />}
              {v.title}
            </div>
            <div className="muted small">
              {fmt(v.views)} views · {new Date(v.publishedAt).toLocaleDateString()}
              {v.format === "short" && <span className="pill short">Short</span>}
              {v.privacy !== "public" && <span className="pill">{v.privacy}</span>}

            </div>
          </button>
        ))}
      </div>
      <div className="row center-row">
        {loading && <span className="muted">Loading...</span>}
        {!loading && next && <button onClick={() => void more(next)}>Load more</button>}
        {!loading && !items.length && !err && <span className="muted">No videos found.</span>}
      </div>
    </div>
  );
}

/** "today", "1 day ago", "5 days ago", "3 months ago". */
function ago(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days < 1) return "today";
  if (days < 60) return days === 1 ? "1 day ago" : `${days} days ago`;
  return `${Math.floor(days / 30)} months ago`;
}

/** Small green check icon before the title: this video was changed with TubeHelper. */
function DoneBadge({ info }: { info: OptimizedInfo }) {
  const lines = [
    info.text && `Title, description and tags changed ${ago(info.text)} (${new Date(info.text).toLocaleString()})`,
    info.thumb && `Thumbnail uploaded ${ago(info.thumb)} (${new Date(info.thumb).toLocaleString()})`,
  ].filter(Boolean);
  return (
    <span className="done-icon" title={lines.join("\n")} aria-label="Optimized with TubeHelper">
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <circle cx="8" cy="8" r="8" fill="#33c47a" />
        <path d="M4.5 8.3l2.3 2.3 4.7-5" fill="none" stroke="#04200f" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const changeText = (before: number, after: number) => {
  if (before <= 0) return "-";
  const x = after / before - 1;
  return `${x >= 0 ? "+" : ""}${Math.round(x * 100)}%`;
};

/** Where the channel's views come from, and did the changes made with this app help. */
function ChannelFacts({ traf, results, err }: { traf: Traffic | null; results: ResultsSummary | null; err: string }) {
  const [open, setOpen] = useState(false);
  if (!err && !traf?.total && !results?.measured.length && !results?.pending.length && !results?.tooNew.length) return null;
  // Under about 5 views per day in total, the numbers are mostly luck: no green or red.
  const enough = results ? results.changedBefore + results.changedAfter >= 5 : false;
  const m = results?.measured ?? [];
  const vid = results && results.changedBefore > 0 ? results.changedAfter / results.changedBefore - 1 : null;
  const ch = results && results.channelBefore > 0 ? results.channelAfter / results.channelBefore - 1 : null;
  return (
    <section className="card" style={{ marginBottom: 14 }}>
      {traf && traf.total > 0 && (
        <p className="small" style={{ marginTop: 0 }}>
          <b>Where your views come from</b> (last {traf.days} days):{" "}
          {traf.rows
            .slice(0, 4)
            .map((r) => `${r.label} ${pct(r.share)}`)
            .join(" · ")}
        </p>
      )}
      {results && m.length > 0 && (
        <p className="small">
          <b>Did your changes work?</b> {m.length} changed {m.length === 1 ? "video" : "videos"}: views per day{" "}
          <span className={!enough ? "" : vid !== null && ch !== null && vid > ch ? "good" : "bad"}>
            {changeText(results.changedBefore, results.changedAfter)}
          </span>{" "}
          after the change. Whole channel in the same days: {changeText(results.channelBefore, results.channelAfter)}.
          {!enough && " Too few views to judge."}{" "}
          <button className="tab" onClick={() => setOpen(!open)}>
            {open ? "Hide videos" : "Show videos"}
          </button>
        </p>
      )}
      {results && !m.length && results.pending.length > 0 && (
        <p className="small muted">
          <b>Did your changes work?</b> Not ready yet. The first result comes on{" "}
          {new Date(results.pending[results.pending.length - 1].readyOn).toLocaleDateString()}.
        </p>
      )}
      {open && (
        <table>
          <thead>
            <tr>
              <th>Video</th>
              <th>Changed</th>
              <th>Views/day before → after</th>
              <th>Video</th>
              <th>Channel</th>
            </tr>
          </thead>
          <tbody>
            {m.map((r) => (
              <tr key={r.videoId}>
                <td>{r.title}</td>
                <td className="muted">{new Date(r.changedAt).toLocaleDateString()}</td>
                <td>
                  {r.beforePerDay.toFixed(1)} → {r.afterPerDay.toFixed(1)}
                </td>
                <td>{changeText(r.beforePerDay, r.afterPerDay)}</td>
                <td className="muted">{changeText(r.channelBeforePerDay, r.channelAfterPerDay)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {err && <p className="bad small">Could not load YouTube Analytics: {err}</p>}
      {results && (m.length > 0 || results.pending.length > 0 || results.tooNew.length > 0) && (
        <p className="muted small" style={{ marginBottom: 0 }}>
          Compares up to 14 days before each change with up to 14 days after it. The whole channel in the same days shows what
          would happen anyway. On small numbers, luck plays a big part. From YouTube Analytics (no API units).
          {results.pending.length > 0 && ` ${results.pending.length} newer changes are not ready yet.`}
          {results.tooNew.length > 0 &&
            ` ${results.tooNew.length} changes were made on videos under 4 weeks old; launch views make a fair test impossible, so they are left out.`}
        </p>
      )}
    </section>
  );
}
