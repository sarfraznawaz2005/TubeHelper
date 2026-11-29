// Keyword research: YouTube autocomplete + top competitor videos + the video's own search terms.
import { searchCompetitors, searchTerms, getVideo, getChannel } from "./youtube";
import type { Keyword, Research, VideoFormat } from "../shared/types";
import { competitionOf } from "./competition";

/** YouTube search box suggestions. This source is not official; Google can change it. */
async function autocomplete(q: string, lang: string): Promise<string[]> {
  const url =
    "https://suggestqueries.google.com/complete/search?client=firefox&ds=yt" +
    `&hl=${encodeURIComponent(lang)}&q=${encodeURIComponent(q)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    const data = (await res.json()) as [string, string[]];
    return Array.isArray(data?.[1]) ? data[1].filter((s) => typeof s === "string").slice(0, 10) : [];
  } catch {
    return [];
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const n = i++;
      out[n] = await fn(items[n]);
    }
  });
  await Promise.all(workers);
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Rough language guess from the script of the text. Only used for the autocomplete "hl" value. */
function guessLang(text: string): string {
  if (/[؀-ۿ]/.test(text)) return "ur";
  if (/[ऀ-ॿ]/.test(text)) return "hi";
  return "en";
}

export async function research(videoId: string, seedIn: string, formatIn?: VideoFormat): Promise<Research> {
  const video = await getVideo(videoId);
  const format: VideoFormat = formatIn === "short" || formatIn === "long" ? formatIn : video.format;
  const seed = norm(typeof seedIn === "string" && seedIn.trim() ? seedIn : video.title).slice(0, 100);
  const lang = guessLang(seed + " " + video.title);

  // 1) Autocomplete: the seed, then the seed + each letter a-z.
  const queries = [seed, ...Array.from("abcdefghijklmnopqrstuvwxyz", (ch) => `${seed} ${ch}`)];
  const lists = await mapLimit(queries, 5, (q) => autocomplete(q, lang));
  const demand = new Map<string, number>();
  lists.forEach((list, qi) => {
    const weight = qi === 0 ? 3 : 1; // suggestions for the plain seed count more
    list.forEach((s, pos) => {
      const k = norm(s);
      demand.set(k, (demand.get(k) ?? 0) + weight * (10 - pos));
    });
  });

  // 2) Competitors and their tags. 3) Own search terms. 4) Own channel size. Run all at the same time.
  const [competitors, terms, me] = await Promise.all([
    searchCompetitors(seed, format),
    searchTerms(videoId, video.publishedAt).then(
      (t) => ({ ok: true as const, t }),
      (e: Error) => ({ ok: false as const, e }),
    ),
    getChannel().catch(() => null),
  ]);
  const others = competitors.filter((c) => c.id !== videoId);

  const tagCount = new Map<string, number>();
  for (const c of others) {
    for (const t of new Set(c.tags.map(norm))) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  }
  const topTags = [...tagCount]
    .filter(([, n]) => n >= 2 || tagCount.size < 40)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 50)
    .map(([tag, count]) => ({ tag, count }));

  // Hashtags of the top videos, ranked by the total views of the videos that use them.
  const hashMap = new Map<string, { count: number; views: number }>();
  for (const c of others) {
    for (const h of c.hashtags) {
      const e = hashMap.get(h) ?? { count: 0, views: 0 };
      e.count += 1;
      e.views += c.views;
      hashMap.set(h, e);
    }
  }
  const topHashtags = [...hashMap]
    .map(([tag, e]) => ({ tag, ...e }))
    .sort((a, b) => b.views - a.views || b.count - a.count)
    .slice(0, 30);

  const max = Math.max(1, ...demand.values());
  const keywords: Keyword[] = [...demand]
    .map(([phrase, d]) => ({
      phrase,
      demand: Math.round((d / max) * 100),
      inCompetitors: others.filter(
        (c) => norm(c.title).includes(phrase) || c.tags.some((t) => norm(t) === phrase),
      ).length,
    }))
    .sort((a, b) => b.demand - a.demand)
    .slice(0, 60);

  return {
    seed,
    keywords,
    competitors: others,
    topTags,
    topHashtags,
    format,
    competition: me ? competitionOf(others, me.subscribers) : undefined,
    searchTerms: terms.ok ? terms.t : [],
    searchTermsNote: terms.ok
      ? terms.t.length
        ? undefined
        : "No YouTube search data for this video yet."
      : `Could not load search terms: ${terms.e.message}`,
  };
}
