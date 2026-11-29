import { useEffect, useMemo, useRef, useState } from "react";
import type { HistoryEntry, MetaChange, Research, Suggestions, VideoDetail, VideoFormat } from "../shared/types";
import { api, errText, fmt } from "./api";
import { cleanHashtag, hashtagsIn, putHashtags, seoChecks, tagChars } from "./seo";
import { ThumbnailEditor } from "./Thumbnail";
import { withWait } from "./wait";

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
  // "busy": the AI is picking the phrase. "ai": the AI picked it. "failed": the AI could not pick it.
  const [seedState, setSeedState] = useState<"" | "busy" | "ai" | "failed">("");
  const seedTouched = useRef(false);
  // The running AI phrase pick, so the AI button can wait for it.
  const seedJob = useRef<Promise<string> | null>(null);
  const [notes, setNotes] = useState("");
  const [research, setResearch] = useState<Research | null>(null);
  const [sugg, setSugg] = useState<Suggestions | null>(null);
  const [draft, setDraft] = useState<MetaChange>({ title: "", description: "", tags: [] });
  const [newTag, setNewTag] = useState("");
  const [busy, setBusy] = useState<"" | "research" | "ai" | "apply" | "undo">("");
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [hist, setHist] = useState<HistoryEntry[]>([]);
  const [format, setFormat] = useState<VideoFormat>("long");
  const [hashtags, setHashtagsState] = useState<string[]>([]);
  const [newHash, setNewHash] = useState("");

  const showVideo = (v: VideoDetail) => {
    setVideo(v);
    setDraft({ title: v.title, description: v.description, tags: v.tags });
    setHashtagsState(hashtagsIn(v.description));
  };

  /** Changes the hashtag list and keeps the hashtag line at the end of the description in step. */
  const setHashtags = (list: string[]) => {
    const clean = [...new Set(list.map(cleanHashtag).filter(Boolean))].slice(0, 10);
    setHashtagsState(clean);
    setDraft((d) => ({ ...d, description: putHashtags(d.description, clean) }));
  };

  const loadVideo = async () => {
    const v = await api.getVideo(videoId);
    showVideo(v);
    setHist(await api.history(videoId));
    return v;
  };

  useEffect(() => {
    let live = true;
    seedTouched.current = false;
    seedJob.current = null;
    setSeedState("");
    loadVideo().then(
      (v) => {
        if (!live) return;
        // Simple first value. The AI replaces it when it is ready, if the user did not type.
        setSeed(v.tags[0] || v.title);
        setFormat(v.format);
        if (!hasAi) return;
        setSeedState("busy");
        const job = api.guessSeed(videoId).catch(() => "");
        seedJob.current = job;
        job.then(
          (p) => {
            if (!live || seedTouched.current) return setSeedState("");
            if (!p) return setSeedState("failed");
            setSeed(p);
            setSeedState("ai");
          },
        );
      },
      (e) => live && setErr(errText(e)),
    );
    return () => {
      live = false;
    };
  }, [videoId]);

  // The phrase the score checks against. The AI's main phrase wins once it is there; the user can edit it.
  const [checkWord, setCheckWord] = useState("");
  const keyword = checkWord || research?.seed || seed;
  const now = useMemo(
    () => (video ? seoChecks(video.title, video.description, video.tags, keyword, format) : null),
    [video, keyword, format],
  );
  const next = useMemo(() => seoChecks(draft.title, draft.description, draft.tags, keyword, format), [draft, keyword, format]);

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

  const doResearch = () => run("research", async () => setResearch(await api.research(videoId, seed, format)));

  const doSuggest = () =>
    run("ai", () => withWait("Round 1: research and write", async (setStep) => {
      // If the AI is still picking the search phrase, wait for it. The user's own text always wins.
      let phrase = seed;
      try {
        if (seedJob.current && !seedTouched.current) {
          setStep("Round 1: pick the search phrase");
          const p = await seedJob.current;
          if (p && !seedTouched.current) phrase = p;
        }
        seedJob.current = null;
        const norm = (x: string) => x.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 100);
        // Run research again if the search phrase or the format changed since the last research.
        const fresh = research && research.format === format && research.seed === norm(phrase);
        setStep("Round 1: research keywords");
        let r = fresh ? research : await api.research(videoId, phrase, format);
        setResearch(r);
        setStep("Round 1: write with AI");
        let s = await api.suggest(videoId, r, notes, format);
        // The AI can find a better main phrase than the one we researched.
        // Then research that phrase too and write again, so all the data matches the best phrase. One extra round only.
        if (s.mainKeyword && norm(s.mainKeyword) !== r.seed) {
          const first = s.usage;
          setStep(`Round 2: research the better phrase "${s.mainKeyword}"`);
          r = await api.research(videoId, s.mainKeyword, format);
          setResearch(r);
          // Show the phrase that was really researched. A second click then uses the same data.
          setSeed(s.mainKeyword);
          setSeedState("ai");
          setStep("Round 2: write again with AI");
          s = await api.suggest(videoId, r, notes, format);
          s = {
            ...s,
            usage: {
              ...s.usage,
              inputTokens: s.usage.inputTokens + first.inputTokens,
              outputTokens: s.usage.outputTokens + first.outputTokens,
              costUsd: s.usage.costUsd + first.costUsd,
            },
          };
        }
        setSugg(s);
        if (s.mainKeyword) setCheckWord(s.mainKeyword);
        setHashtagsState(s.hashtags);
        setDraft({ title: s.titles[0]?.text ?? draft.title, description: putHashtags(s.description, s.hashtags), tags: s.tags });
      } finally {
        seedJob.current = null;
      }
    }));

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
      // Use the saved data that YouTube sent back. A new read right now can still show the old text.
      showVideo(await api.applyMetadata(videoId, draft));
      setHist(await api.history(videoId));
      setMsg("Done. YouTube is updated.");
    });
  };

  const doUndo = () => {
    if (!confirm("Put back the title, description and tags from before the last change?")) return;
    void run("undo", async () => {
      showVideo(await api.undoLast(videoId));
      setHist(await api.history(videoId));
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
            {new Date(video.publishedAt).toLocaleDateString()} · {video.privacy} · {mmss(video.durationSec)}
          </div>
          <div className="row small fmt-row">
            <span className="muted">Format:</span>
            {(["short", "long"] as VideoFormat[]).map((f) => (
              <button key={f} className={format === f ? "tab on" : "tab"} onClick={() => setFormat(f)} disabled={!!busy}>
                {f === "short" ? "Short" : "Long video"}
              </button>
            ))}
            <span className="muted">
              {format === video.format
                ? video.formatSure
                  ? "(found by YouTube)"
                  : "(a guess from the length; change it if wrong)"
                : "(you changed it)"}
            </span>
          </div>
        </div>
        <Score label="Now" value={now?.score ?? 0} />
        <Score label="New" value={next.score} />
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

      {tab === "thumb" && <ThumbnailEditor video={video} ideas={sugg?.thumbnailTexts ?? []} />}

      {tab === "text" && (
        <div className="cols">
          <div className="col">
            <section className="card">
              <h2>1. Research</h2>
              <label>
                Main search phrase (what should people type to find this video?)
                <input
                  value={seed}
                  onChange={(e) => {
                    seedTouched.current = true;
                    setSeedState("");
                    setSeed(e.target.value);
                  }}
                />
              </label>
              {seedState === "busy" && <p className="muted small">AI is picking a search phrase...</p>}
              {seedState === "ai" && <p className="muted small">Picked by AI from the title, description and tags. Change it if it is wrong.</p>}
              {seedState === "failed" && <p className="muted small">AI could not pick a phrase. This is the first tag or the title.</p>}
              <label>
                Notes for the AI (optional: what is the video about, who is it for)
                <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
              <div className="row">
                <button onClick={() => void doResearch()} disabled={!!busy || !seed.trim()}>
                  {busy === "research" ? "Researching..." : "Research keywords"}
                </button>
                <button className="primary" onClick={() => void doSuggest()} disabled={!!busy || !seed.trim() || !hasAi}>
                  {busy === "ai" ? "AI is working..." : "Write suggestions with AI"}
                </button>
              </div>
              <p className="muted small">
                Research uses about 102 of your 10,000 free YouTube units per day. The AI button can research 2 times (about 204 units) when the AI finds a better phrase.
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
                  <h2>Hashtags used by top videos</h2>
                  <p className="muted small">Sorted by the total views of the top videos that use each hashtag. Click to add.</p>
                  <div className="chips">
                    {research.topHashtags.map((h) => (
                      <button key={h.tag} className="chip" onClick={() => setHashtags([...hashtags, h.tag])}>
                        {h.tag} <b>{fmt(h.views)} views · ×{h.count}</b>
                      </button>
                    ))}
                    {!research.topHashtags.length && <span className="muted">The top videos use no hashtags.</span>}
                  </div>
                </section>

                <section className="card">
                  <h2>Top videos for "{research.seed}"{research.format === "short" ? " (Shorts)" : ""}</h2>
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
                {sugg.mainKeyword && (
                  <p className="tip">
                    <b>Best main search phrase:</b> {sugg.mainKeyword}
                  </p>
                )}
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
                Score checks this main search phrase
                <input value={keyword} onChange={(e) => setCheckWord(e.target.value)} />
              </label>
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

              <div className="lbl">
                Hashtags{" "}
                <span className={hashtags.length < 3 || hashtags.length > 10 ? "bad" : "muted"}>{hashtags.length}/10 (best: 3-10)</span>
                <span className="muted small"> · kept in step with the last line of the description · the first 3 show above the title</span>
              </div>
              <div className="chips">
                {hashtags.map((h) => (
                  <span key={h} className="chip on">
                    {h}
                    <button className="x" title="Remove" onClick={() => setHashtags(hashtags.filter((x) => x !== h))}>
                      ×
                    </button>
                  </span>
                ))}
              </div>
              {format === "short" && !hashtags.includes("#shorts") && (
                <div className="row">
                  <span className="bad small">Shorts need #shorts.</span>
                  <button onClick={() => setHashtags(["#shorts", ...hashtags])}>Add #shorts</button>
                </div>
              )}
              {format === "long" && hashtags.includes("#shorts") && (
                <div className="row">
                  <span className="bad small">#shorts does not belong on a long video.</span>
                  <button onClick={() => setHashtags(hashtags.filter((h) => h !== "#shorts"))}>Remove #shorts</button>
                </div>
              )}
              <div className="row">
                <input
                  className="grow"
                  placeholder="Add a hashtag and press Enter"
                  value={newHash}
                  onChange={(e) => setNewHash(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      setHashtags([...hashtags, newHash]);
                      setNewHash("");
                    }
                  }}
                />
                <button onClick={() => navigator.clipboard.writeText(hashtags.join(" "))}>Copy hashtags</button>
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
              {msg && <div className="banner good-bg" style={{ marginTop: 12 }}>{msg}</div>}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function mmss(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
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
