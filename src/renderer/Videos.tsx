import { useEffect, useState } from "react";
import type { ChannelInfo, OptimizedInfo, VideoItem } from "../shared/types";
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
