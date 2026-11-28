import { useEffect, useMemo, useState } from "react";
import type { HistoryEntry, MetaChange, Research, Suggestions, VideoDetail } from "../shared/types";
import { api, errText, fmt } from "./api";
import { seoChecks, tagChars } from "./seo";
import { ThumbnailEditor } from "./Thumbnail";

interface Props {
  videoId: string;
  hasAi: boolean;
  onBack: () => void;
}

const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

export function Optimize({ videoId, hasAi, onBack }: Props) {
  const [video, setVideo] = useState<VideoDetail | null>(null);
  const [tab, setTab] = useState<"text" | "thumb">("text");
  const [seed, setSeed] = useState("");
  const [notes, setNotes] = useState("");
  const [research, setResearch] = useState<Research | null>(null);
  const [sugg, setSugg] = useState<Suggestions | null>(null);
  const [draft, setDraft] = useState<MetaChange>({ title: "", description: "", tags: [] });
  const [newTag, setNewTag] = useState("");
  const [busy, setBusy] = useState<"" | "research" | "ai" | "apply" | "undo">("");
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [hist, setHist] = useState<HistoryEntry[]>([]);

  const loadVideo = async () => {
    const v = await api.getVideo(videoId);
    setVideo(v);
    setDraft({ title: v.title, description: v.description, tags: v.tags });
    setHist(await api.history(videoId));
    return v;
  };

  useEffect(() => {
    loadVideo().then(
      (v) => setSeed(v.tags[0] || v.title),
      (e) => setErr(errText(e)),
    );
  }, [videoId]);

  const keyword = research?.seed || seed;
  const now = useMemo(() => (video ? seoChecks(video.title, video.description, video.tags, keyword) : null), [video, keyword]);
  const next = useMemo(() => seoChecks(draft.title, draft.description, draft.tags, keyword), [draft, keyword]);

  const run = async <T,>(kind: typeof busy, fn: () => Promise<T>) => {
    setBusy(kind);
    setErr("");
    setMsg("");
    try {
      return await fn();
    } catch (e) {
      setErr(errText(e));
      return undefined;
    } finally {
      setBusy("");
    }
  };

  const doResearch = () => run("research", async () => setResearch(await api.research(videoId, seed)));

  const doSuggest = () =>
    run("ai", async () => {
      // Run research again if the search phrase changed since the last research.
      const fresh = research && research.seed === seed.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 100);
      const r = fresh ? research : await api.research(videoId, seed);
      setResearch(r);
      const s = await api.suggest(videoId, r, notes);
      setSugg(s);
      setDraft({ title: s.titles[0]?.text ?? draft.title, description: s.description, tags: s.tags });
    });

  const changed = video && (draft.title !== video.title || draft.description !== video.description || !sameTags(draft.tags, video.tags));

  const doApply = () => {
    if (!video || !changed) return;
    const lines = [
      `Update this video on YouTube?`,
      ``,
      `Old title: ${video.title}`,
      `New title: ${draft.title}`,
      ``,
      `Description: ${draft.description === video.description ? "no change" : "changed"}`,
      `Tags: ${sameTags(draft.tags, video.tags) ? "no change" : `${draft.tags.length} tags`}`,
      ``,
      `The old version is saved. You can undo.`,
    ];
    if (!confirm(lines.join("\n"))) return;
    void run("apply", async () => {
      await api.applyMetadata(videoId, draft);
      await loadVideo();
      setMsg("Done. YouTube is updated.");
    });
  };

  const doUndo = () => {
    if (!confirm("Put back the title, description and tags from before the last change?")) return;
    void run("undo", async () => {
      await api.undoLast(videoId);
      await loadVideo();
      setMsg("Undo done.");
    });
  };

  const addTag = (t: string) => {
    const tag = t.replace(/[<>,]/g, " ").replace(/\s+/g, " ").trim();
    if (!tag || draft.tags.some((x) => x.toLowerCase() === tag.toLowerCase())) return;
    setDraft({ ...draft, tags: [...draft.tags, tag] });
  };

  if (!video) {
    return (
      <div className="page">
        <button onClick={onBack}>← Back</button>
        <div className="center">{err || "Loading video..."}</div>
      </div>
    );
  }

  const tc = tagChars(draft.tags);
  const titleLen = [...draft.title].length;
  const descBytes = new TextEncoder().encode(draft.description).length;
  const canUndo = hist.some((h) => h.kind === "metadata" && h.before);

  return (
    <div className="page">
      <div className="row">
        <button onClick={onBack}>← Back</button>
        <img className="thumb-sm" src={video.thumb} alt="" />
        <div className="grow">
          <h1 className="one-line">{video.title}</h1>
          <div className="muted">
            {fmt(video.views)} views · {fmt(video.likes)} likes · {fmt(video.comments)} comments ·{" "}
            {new Date(video.publishedAt).toLocaleDateString()} · {video.privacy}
          </div>
        </div>
        <div className="tabs">
          <button className={tab === "text" ? "tab on" : "tab"} onClick={() => setTab("text")}>
            Title, description, tags
          </button>
          <button className={tab === "thumb" ? "tab on" : "tab"} onClick={() => setTab("thumb")}>
            Thumbnail
          </button>
        </div>
      </div>

      {err && <div className="banner error">{err}</div>}
      {msg && <div className="banner good-bg">{msg}</div>}

      {tab === "thumb" && <ThumbnailEditor video={video} ideas={sugg?.thumbnailTexts ?? []} />}

      {tab === "text" && (
        <div className="cols">
          <div className="col">
            <section className="card">
              <h2>1. Research</h2>
              <label>
                Main search phrase (what should people type to find this video?)
                <input value={seed} onChange={(e) => setSeed(e.target.value)} />
              </label>
              <label>
                Notes for the AI (optional: what is the video about, who is it for)
                <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
              <div className="row">
                <button onClick={() => void doResearch()} disabled={!!busy || !seed.trim()}>
                  {busy === "research" ? "Researching..." : "Research keywords"}
                </button>
                <button className="primary" onClick={() => void doSuggest()} disabled={!!busy || !seed.trim() || !hasAi}>
                  {busy === "ai" ? "AI is writing..." : "Write suggestions with AI"}
                </button>
              </div>
              <p className="muted small">
                Research uses about 102 of your 10,000 free YouTube units per day.
                {!hasAi && " Add a Claude API key in Settings, or pick Claude Code there."}
              </p>
            </section>

            {research && (
              <>
                <section className="card">
                  <h2>Keywords from YouTube search</h2>
                  <p className="muted small">Demand is a rough guess from autocomplete order (not exact search numbers). Click to add as a tag.</p>
                  <table>
                    <thead>
                      <tr>
                        <th>Phrase</th>
                        <th>Demand</th>
                        <th title="How many top videos use it">Top videos</th>
                      </tr>
                    </thead>
                    <tbody>
                      {research.keywords.slice(0, 30).map((k) => (
                        <tr key={k.phrase} className="click" onClick={() => addTag(k.phrase)}>
                          <td>{k.phrase}</td>
                          <td>
                            <div className="bar">
                              <div style={{ width: `${k.demand}%` }} />
                            </div>
                          </td>
                          <td>{k.inCompetitors}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>

                <section className="card">
                  <h2>Your search terms</h2>
                  <p className="muted small">What viewers typed in YouTube search before they watched this video.</p>
                  {research.searchTermsNote && <p className="muted">{research.searchTermsNote}</p>}
                  <div className="chips">
                    {research.searchTerms.map((t) => (
                      <button key={t.term} className="chip" onClick={() => addTag(t.term)}>
                        {t.term} <b>{fmt(t.views)}</b>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="card">
                  <h2>Tags used by top videos</h2>
                  <div className="chips">
                    {research.topTags.map((t) => (
                      <button key={t.tag} className="chip" onClick={() => addTag(t.tag)}>
                        {t.tag} <b>×{t.count}</b>
                      </button>
                    ))}
                    {!research.topTags.length && <span className="muted">The top videos have no public tags.</span>}
                  </div>
                </section>

                <section className="card">
                  <h2>Top videos for "{research.seed}"</h2>
                  {research.competitors.map((c) => (
                    <div key={c.id} className="comp">
                      <img src={c.thumb} alt="" />
                      <div>
                        <div className="vtitle">{c.title}</div>
                        <div className="muted small">
                          {c.channel} · {fmt(c.views)} views · {new Date(c.publishedAt).toLocaleDateString()} · {c.tags.length} tags
                        </div>
                      </div>
                    </div>
                  ))}
                </section>
              </>
            )}
          </div>

          <div className="col">
            {sugg && (
              <section className="card">
                <h2>AI title ideas</h2>
                {sugg.titles.map((t) => (
                  <label key={t.text} className={draft.title === t.text ? "pick on" : "pick"}>
                    <input type="radio" name="title" checked={draft.title === t.text} onChange={() => setDraft({ ...draft, title: t.text })} />
                    <div>
                      <div>{t.text}</div>
                      <div className="muted small">
                        {[...t.text].length} chars · {t.why}
                      </div>
                    </div>
                  </label>
                ))}
                {sugg.notes && (
                  <p className="tip">
                    <b>Tips:</b> {sugg.notes}
                  </p>
                )}
                <p className="muted small">
                  {sugg.usage.billing === "subscription"
                    ? `Paid by your Claude subscription (${sugg.usage.inputTokens} in / ${sugg.usage.outputTokens} out tokens, ${sugg.usage.model})`
                    : `AI cost: about $${sugg.usage.costUsd.toFixed(3)} (${sugg.usage.inputTokens} in / ${sugg.usage.outputTokens} out tokens, ${sugg.usage.model})`}
                </p>
              </section>
            )}

            <section className="card">
              <div className="row">
                <h2 className="grow">2. Edit and apply</h2>
                <Score label="Now" value={now?.score ?? 0} />
                <Score label="New" value={next.score} />
              </div>
              <label>
                Title <span className={titleLen > 100 ? "bad" : "muted"}>{titleLen}/100</span>
                <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
              </label>
              <label>
                Description <span className={descBytes > 5000 ? "bad" : "muted"}>{descBytes}/5000</span>
                <textarea rows={12} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
              </label>
              <div className="lbl">
                Tags <span className={tc > 500 ? "bad" : "muted"}>{tc}/500</span>
              </div>
              <div className="chips">
                {draft.tags.map((t) => (
                  <span key={t} className="chip on">
                    {t}
                    <button className="x" title="Remove" onClick={() => setDraft({ ...draft, tags: draft.tags.filter((x) => x !== t) })}>
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="row">
                <input
                  className="grow"
                  placeholder="Add a tag and press Enter"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      addTag(newTag);
                      setNewTag("");
                    }
                  }}
                />
                <button onClick={() => navigator.clipboard.writeText(draft.tags.join(", "))}>Copy tags</button>
              </div>

              <ul className="checks">
                {next.checks.map((c) => (
                  <li key={c.text} className={c.ok ? "good" : "bad"}>
                    {c.ok ? "✓" : "✗"} {c.text}
                  </li>
                ))}
              </ul>

              <div className="row">
                <button className="primary" disabled={!changed || !!busy || titleLen > 100 || tc > 500 || descBytes > 5000} onClick={doApply}>
                  {busy === "apply" ? "Updating..." : "Apply to YouTube"}
                </button>
                <button disabled={!changed || !!busy} onClick={() => setDraft({ title: video.title, description: video.description, tags: video.tags })}>
                  Reset
                </button>
                <div className="spacer" />
                <button disabled={!canUndo || !!busy} onClick={doUndo}>
                  {busy === "undo" ? "Undoing..." : "Undo last change"}
                </button>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function Score({ label, value }: { label: string; value: number }) {
  const cls = value >= 75 ? "score good-bg" : value >= 50 ? "score warn-bg" : "score bad-bg";
  return (
    <div className={cls} title="Simple SEO checklist score">
      <div className="small">{label}</div>
      <b>{value}</b>
    </div>
  );
}
