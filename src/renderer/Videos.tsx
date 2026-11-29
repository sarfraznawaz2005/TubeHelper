import { useEffect, useState } from "react";
import type { ChannelInfo, OptimizedInfo, VideoItem } from "../shared/types";
import { api, errText, fmt } from "./api";

export function Videos({ onOpen }: { onOpen: (id: string) => void }) {
  const [channel, setChannel] = useState<ChannelInfo | null>(null);
  const [items, setItems] = useState<VideoItem[]>([]);
  const [next, setNext] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState("");
  const [done, setDone] = useState<Record<string, OptimizedInfo>>({});

  const more = async (token?: string) => {
    setLoading(true);
    setErr("");
    try {
      const r = await api.listVideos(token);
      setItems((old) => (token ? [...old, ...r.items] : r.items));
      setNext(r.nextPageToken);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    api.getChannel().then(setChannel, (e) => setErr(errText(e)));
    api.optimized().then(setDone, () => undefined);
    void more();
  }, []);

  const shown = items.filter((v) => v.title.toLowerCase().includes(filter.toLowerCase()));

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
