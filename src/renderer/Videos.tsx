import { useEffect, useState } from "react";
import type { ChannelInfo, VideoItem } from "../shared/types";
import { api, errText, fmt } from "./api";

export function Videos({ onOpen }: { onOpen: (id: string) => void }) {
  const [channel, setChannel] = useState<ChannelInfo | null>(null);
  const [items, setItems] = useState<VideoItem[]>([]);
  const [next, setNext] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState("");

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
            <div className="vtitle">{v.title}</div>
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
