import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeResult, Competition, HistoryEntry, MetaChange, RankSnapshot, Research, SearchTerm, Standing, Traffic, Suggestions, VideoDetail, VideoFormat } from "../shared/types";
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
  // Where to show the error: at the top, or under the Apply button (for Apply and Undo).
  const [errAtApply, setErrAtApply] = useState(false);
  const [msg, setMsg] = useState("");
  // Yellow note after Apply: the title was not changed because a Test & Compare test runs.
  const [testNote, setTestNote] = useState(false);
  const [hist, setHist] = useState<HistoryEntry[]>([]);
  const [format, setFormat] = useState<VideoFormat>("long");
  const [hashtags, setHashtagsState] = useState<string[]>([]);
  const [newHash, setNewHash] = useState("");
  // Saved rank checks, newest first, and the state of the background check.
  const [ranks, setRanks] = useState<RankSnapshot[]>([]);
  const [rankState, setRankState] = useState<"" | "checking" | "error">("");
  // Facts from YouTube Analytics, loaded in the background.
  const [traf, setTraf] = useState<Traffic | null>(null);
  const [stand, setStand] = useState<Standing | null>(null);
  const [result, setResult] = useState<ChangeResult | null>(null);
  const [readyOn, setReadyOn] = useState("");
  const [terms, setTerms] = useState<SearchTerm[]>([]);
  const [factsErr, setFactsErr] = useState("");
  const [tooNew, setTooNew] = useState(false);

  /** Checks where the video ranks for these phrases. Runs in the background; never blocks the screen. */
  const runRanks = (phrases: string[]) => {
    // Only phrases of 2+ words. One-word phrases are too broad to rank for, so their rank tells nothing.
    const list = [...new Set(phrases.map((p) => p.toLowerCase().replace(/\s+/g, " ").trim()))]
      .filter((p) => p.split(" ").length >= 2)
      .slice(0, 11);
    if (!list.length) return;
    setRankState("checking");
    api.checkRanks(videoId, list).then(
      async () => {
        setRanks(await api.ranks(videoId));
        setRankState("");
      },
      () => setRankState("error"),
    );
  };

  /** The phrases to track: main phrase, the top search words that bring viewers, then tags. */
  const rankPhrases = (main: string, tags: string[], words: SearchTerm[] = terms) => [
    main,
    ...words.slice(0, 5).map((t) => t.term),
    ...tags,
  ];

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
    setRanks([]);
    setRankState("");
    setTraf(null);
    setStand(null);
    setResult(null);
    setReadyOn("");
    setTerms([]);
    setFactsErr("");
    setTooNew(false);
    const fail = (e: unknown) => live && setFactsErr(errText(e));
    api.traffic(videoId).then((t) => live && setTraf(t), fail);
    api.standing(videoId).then((x) => live && setStand(x), fail);
    api.results().then(
      (r) => {
        if (!live) return;
        setResult(r.measured.find((m) => m.videoId === videoId) ?? null);
        setReadyOn(r.pending.find((m) => m.videoId === videoId)?.readyOn ?? "");
        setTooNew(r.tooNew.some((m) => m.videoId === videoId));
      },
      fail,
    );
    const termsJob = api.searchTerms(videoId).catch(() => [] as SearchTerm[]);
    termsJob.then((t) => live && setTerms(t));
    loadVideo().then(
      (v) => {
        if (!live) return;
        // Rank check on open: only if the last check is older than 20 hours.
        const autoRanks = async (phrase: string) => {
          const saved = await api.ranks(videoId).catch(() => [] as RankSnapshot[]);
          if (!live) return;
          setRanks(saved);
          // Only videos checked or changed before. New videos get their first check when you apply a change.
          if (!saved.length) {
            const changed = await api.optimized().then((m) => Boolean(m[videoId]?.text), () => false);
            if (!changed || !live) return;
          }
          const fresh = saved[0] && Date.now() - Date.parse(saved[0].time) < 20 * 3_600_000;
          if (!fresh) runRanks(rankPhrases(phrase, v.tags, await termsJob));
        };
        // Simple first value. The AI replaces it when it is ready, if the user did not type.
        setSeed(v.tags[0] || v.title);
        setFormat(v.format);
        if (!hasAi) return void autoRanks(v.tags[0] || v.title);
        setSeedState("busy");
        const job = api.guessSeed(videoId).catch(() => "");
        seedJob.current = job;
        job.then(
          (p) => {
            void autoRanks(p || v.tags[0] || v.title);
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
    setTestNote(false);
    try {
      return await fn();
    } catch (e) {
      setErr(errText(e));
      setErrAtApply(kind === "apply" || kind === "undo");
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
        // Shorts get 1 round: keep the researched phrase, so the research data matches the title.
        let s = await api.suggest(videoId, r, notes, format, format === "short");
        // The AI can find a better main phrase than the one we researched.
        // Then research that phrase too and write again, so all the data matches the best phrase. One extra round only.
        if (format === "long" && s.mainKeyword && norm(s.mainKeyword) !== r.seed) {
          const first = s.usage;
          setStep(`Round 2: research the better phrase "${s.mainKeyword}"`);
          r = await api.research(videoId, s.mainKeyword, format);
          setResearch(r);
          // Show the phrase that was really researched. A second click then uses the same data.
          setSeed(s.mainKeyword);
          setSeedState("ai");
          setStep("Round 2: write again with AI");
          s = await api.suggest(videoId, r, notes, format, true);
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

  // Days since the last text change made with this app. null: never changed.
  const lastChangeAt = hist.find((h) => h.kind === "metadata" && h.before)?.time;
  const lastChangeDays = lastChangeAt ? Math.floor((Date.now() - Date.parse(lastChangeAt)) / 86_400_000) : null;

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
      ...(lastChangeDays !== null && lastChangeDays < 14
        ? [
            ``,
            `Note: you changed this video ${lastChangeDays === 0 ? "today" : `${lastChangeDays} days ago`}.`,
            `A new change now resets the before/after test. Waiting 14 days gives a clear result.`,
          ]
        : []),
    ];
    if (!confirm(lines.join("\n"))) return;
    void run("apply", async () => {
      // Use the saved data that YouTube sent back. A new read right now can still show the old text.
      setTestNote(false);
      const wanted = draft.title.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
      const saved = await api.applyMetadata(videoId, draft);
      showVideo(saved);
      setHist(await api.history(videoId));
      if (saved.title !== wanted) {
        setTestNote(true);
        setMsg("Done. Description and tags are updated. The title is NOT changed (see below).");
      } else {
        setMsg("Done. YouTube is updated.");
      }
      // First rank check for the new phrases. YouTube needs some days to rank the new text; later checks show the change.
      runRanks(rankPhrases(keyword, draft.tags));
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

  const rankCard = (
    <RankCard
      ranks={ranks}
      state={rankState}
      short={format === "short"}
      onCheck={() => runRanks(ranks[0]?.rows.map((r) => r.phrase) ?? rankPhrases(keyword, video.tags))}
    />
  );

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

      {err && !errAtApply && <div className="banner error">{err}</div>}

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
                Research uses about 104 of your 10,000 free YouTube units per day. For long videos, the AI button can research 2 times (about 208 units) when the AI finds a better phrase. Shorts: 1 time.
                {!hasAi && " Add a Claude API key in Settings, or pick Claude Code there."}
              </p>
            </section>

            <InsightCard
              traf={traf}
              stand={stand}
              // A result for an older change is not about the last change: do not show it.
              result={result && result.changedAt === lastChangeAt ? result : null}
              readyOn={readyOn}
              tooNew={tooNew}
              lastChangeDays={lastChangeDays}
              err={factsErr}
            />

            {format === "long" && rankCard}

            {research && (
              <>
                {research.competition && <CompetitionCard c={research.competition} seed={research.seed} />}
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
                          {c.channel} ({c.channelSubs === null ? "subscribers hidden" : `${fmt(c.channelSubs)} subscribers`}) · {fmt(c.views)} views · {new Date(c.publishedAt).toLocaleDateString()} · {c.tags.length} tags
                        </div>
                      </div>
                    </div>
                  ))}
                </section>
              </>
            )}
            {format === "short" && rankCard}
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
                  <span className="muted small">#shorts is optional. YouTube finds Shorts by length and shape.</span>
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

              {lastChangeDays !== null && lastChangeDays < 14 && (
                <p className="warn small">
                  You changed this video {lastChangeDays === 0 ? "today" : `${lastChangeDays} days ago`}. Another change now resets the
                  before/after test. Best: wait until {new Date(Date.parse(lastChangeAt!) + 14 * 86_400_000).toLocaleDateString()}.
                </p>
              )}
              {stand?.doingWell && (
                <p className="good small">This video already does well, so the AI keeps its title as the first choice.</p>
              )}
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
              {testNote && (
                <div className="banner warn-bg" style={{ marginTop: 12 }}>
                  This video has a <b>Test &amp; Compare</b> test running in YouTube Studio. YouTube does not allow title changes until the
                  test ends (up to 2 weeks; YouTube then keeps the title with the most watch time). To use the new title now, stop the test
                  in YouTube Studio, then click Apply again.{" "}
                  <button onClick={() => void api.openExternal(`https://studio.youtube.com/video/${videoId}/edit`)}>
                    Open in YouTube Studio
                  </button>
                </div>
              )}
              {err && errAtApply && (
                <div className="banner error" style={{ marginTop: 12 }}>
                  {applyErrText(err)}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const perDayText = (x: number) => (x >= 10 ? Math.round(x).toString() : x.toFixed(1));
const change = (before: number, after: number) => (before > 0 ? after / before - 1 : null);
const changeText = (x: number | null) => (x === null ? "-" : `${x >= 0 ? "+" : ""}${Math.round(x * 100)}%`);

/** How people find this video, how it does against the channel, and did the last change help. */
function InsightCard({
  traf,
  stand,
  result,
  readyOn,
  tooNew,
  lastChangeDays,
  err,
}: {
  traf: Traffic | null;
  stand: Standing | null;
  result: ChangeResult | null;
  readyOn: string;
  tooNew: boolean;
  lastChangeDays: number | null;
  err: string;
}) {
  const v = result ? change(result.beforePerDay, result.afterPerDay) : null;
  const c = result ? change(result.channelBeforePerDay, result.channelAfterPerDay) : null;
  // Under about 5 views per day, the numbers are mostly luck: no green or red.
  const enough = result ? result.beforePerDay + result.afterPerDay >= 5 : false;
  return (
    <section className="card">
      <h2>How this video is doing</h2>
      {traf && traf.total > 0 ? (
        <>
          <div className="lbl">Where its views come from (last {traf.days} days, {fmt(traf.total)} views)</div>
          <ul className="muted small">
            {traf.rows.slice(0, 5).map((r) => (
              <li key={r.source}>
                {r.label}: <b>{pct(r.share)}</b>
              </li>
            ))}
          </ul>
          {traf.searchShare < 0.2 && (
            <p className="muted small">Few views come from search, so the AI puts a strong hook in the title before keywords.</p>
          )}
        </>
      ) : (
        <p className="muted small">{traf ? "No views in the last 90 days yet." : err ? "" : "Loading where views come from..."}</p>
      )}
      {stand && stand.channelMedianPerDay > 0 && (
        <p className="small">
          {perDayText(stand.perDay)} views per day. Your usual video: {perDayText(stand.channelMedianPerDay)} per day.{" "}
          {stand.doingWell && <b className="good">Doing well: the AI keeps its title.</b>}
        </p>
      )}
      {result && (
        <p className="small">
          <b>Last change:</b> views per day {perDayText(result.beforePerDay)} → {perDayText(result.afterPerDay)} (
          <span className={!enough ? "" : v !== null && c !== null && v > c ? "good" : "bad"}>{changeText(v)}</span>). Whole channel in the
          same days: {changeText(c)}.{!enough && " Too few views to judge."}
        </p>
      )}
      {!result && lastChangeDays !== null && (
        <p className="muted small">
          Changed {lastChangeDays === 0 ? "today" : `${lastChangeDays} days ago`}.{" "}
          {tooNew
            ? "It was under 4 weeks old at the change, so launch views make a fair before/after test impossible."
            : readyOn
              ? `Before/after result on ${new Date(readyOn).toLocaleDateString()}.`
              : "Before/after result is not ready yet."}
        </p>
      )}
      {err && <p className="bad small">Could not load YouTube Analytics: {err}</p>}
      <p className="muted small">From YouTube Analytics (no API units). Numbers come 2-3 days late.</p>
    </section>
  );
}

/** Error text under the Apply button. */
const applyErrText = (e: string) => `Not updated. Error: ${e}`;

function mmss(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const rankText = (rank: number | null, of: number, failed?: boolean) =>
  failed ? "error" : rank !== null ? `#${rank}` : `not in top ${of}`;

/** Where this video shows in YouTube search for each phrase: now, and at the first check. */
function RankCard({
  ranks,
  state,
  short,
  onCheck,
}: {
  ranks: RankSnapshot[];
  state: "" | "checking" | "error";
  short: boolean;
  onCheck: () => void;
}) {
  const last = ranks[0];
  return (
    <section className="card">
      <div className="row">
        <h2 className="grow">Where this video ranks in YouTube search</h2>
        <button onClick={onCheck} disabled={state === "checking"}>
          {state === "checking" ? "Checking..." : "Check now"}
        </button>
      </div>
      {short && <p className="muted small">This is a Short. Shorts get most views from the Shorts feed, so search rank matters less.</p>}
      {state === "error" && <p className="bad small">Could not read the YouTube search page. Try again later.</p>}
      {!last && state !== "checking" && <p className="muted small">No check yet.</p>}
      {!last && state === "checking" && <p className="muted small">Checking each phrase on YouTube search...</p>}
      {last && (
        <table>
          <thead>
            <tr>
              <th>Phrase</th>
              <th>Now</th>
              <th>First check</th>
              <th>Change</th>
            </tr>
          </thead>
          <tbody>
            {last.rows.filter((r) => r.phrase.split(" ").length >= 2).map((r) => {
              // The oldest check of the same phrase that worked.
              const first = [...ranks]
                .reverse()
                .find((s) => s !== last && s.rows.some((x) => x.phrase === r.phrase && !x.failed));
              const before = first?.rows.find((x) => x.phrase === r.phrase);
              let change = "";
              let cls = "muted";
              if (before && !r.failed) {
                if (r.rank !== null && before.rank !== null) {
                  const d = before.rank - r.rank;
                  change = d > 0 ? `▲ ${d}` : d < 0 ? `▼ ${-d}` : "same";
                  cls = d > 0 ? "good" : d < 0 ? "bad" : "muted";
                } else if (r.rank !== null) {
                  change = "▲ new";
                  cls = "good";
                } else if (before.rank !== null) {
                  change = "▼ out";
                  cls = "bad";
                }
              }
              return (
                <tr key={r.phrase}>
                  <td>{r.phrase}</td>
                  <td className={r.rank !== null ? "good" : "muted"}>{rankText(r.rank, r.of, r.failed)}</td>
                  <td className="muted">
                    {before && first ? `${rankText(before.rank, before.of)} (${new Date(first.time).toLocaleDateString()})` : "-"}
                  </td>
                  <td className={cls}>{change}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="muted small">
        {last ? `Last check: ${new Date(last.time).toLocaleString()}. ` : ""}
        Checks the first page of YouTube search (no API units). Ranks change by country and day, so use them as a rough guide. The app checks again
        when you open the video after 20 hours, and right after you apply a change. New text needs some days to rank.
      </p>
    </section>
  );
}

/** "Can you win this phrase?" A rough guess from the size of the channels in the top results. */
function CompetitionCard({ c, seed }: { c: Competition; seed: string }) {
  const look =
    c.level === "good"
      ? { cls: "good", text: "Good chance. Small channels rank here." }
      : c.level === "hard"
        ? { cls: "warn", text: "Hard. Mostly bigger channels. A more specific phrase can help." }
        : { cls: "bad", text: "Very hard. Big channels own this phrase. Pick a more specific phrase." };
  return (
    <section className="card">
      <h2>Can you win "{seed}"?</h2>
      <p className={look.cls}>
        <b>{look.text}</b>
      </p>
      <ul className="muted small">
        <li>
          Your channel: {fmt(c.yourSubs)} subscribers. Typical top channel: {c.medianSubs === null ? "not known" : `${fmt(c.medianSubs)} subscribers`}.
        </li>
        <li>
          {c.smallChannels} of {c.known} top videos come from small channels (up to {fmt(c.smallLimit)} subscribers)
          {c.known < c.total ? `; ${c.total - c.known} channels hide their size` : ""}.
        </li>
        <li>
          {c.weakOrNew} of {c.total} top videos have under 10K views or are less than 90 days old.
        </li>
      </ul>
      <p className="muted small">A rough guess, not exact. The AI uses it to pick a phrase you can rank for.</p>
    </section>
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
