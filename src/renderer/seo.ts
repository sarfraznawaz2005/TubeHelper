// Simple, offline SEO checklist. Same rules for current and new text, so you can compare.
// Rules differ for Shorts and long videos.
import type { VideoFormat } from "../shared/types";

export function tagChars(tags: string[]): number {
  if (!tags.length) return 0;
  return tags.reduce((n, t) => n + [...t].length + (t.includes(" ") ? 2 : 0), 0) + (tags.length - 1);
}

/** Hashtags in a text, lower case, with "#". */
export function hashtagsIn(text: string): string[] {
  return [...new Set((text.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((h) => h.toLowerCase()))];
}

const HASH_LINE = /^\s*(#[\p{L}\p{N}_]+\s*)+$/u;

/** Removes lines that hold only hashtags, then adds one hashtag line at the end. */
export function putHashtags(description: string, hashtags: string[]): string {
  const body = description
    .split("\n")
    .filter((l) => !HASH_LINE.test(l))
    .join("\n")
    .replace(/\s+$/, "");
  if (!hashtags.length) return body;
  return `${body}\n\n${hashtags.join(" ")}`;
}

/** "#word" form, lower case, no duplicates. */
export function cleanHashtag(raw: string): string {
  const h = "#" + raw.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "").toLowerCase();
  return h.length > 1 ? h : "";
}

export interface Check {
  ok: boolean;
  text: string;
  /** How much this check counts in the score. Title checks count most. */
  weight: number;
}

/**
 * YouTube shows chapters only if all these rules pass:
 * at least 3 timestamps, the first is 0:00, in order, each at least 10 seconds after the one before.
 */
export function chapterCheck(description: string): { ok: boolean; count: number; problem?: string } {
  const times: number[] = [];
  for (const line of description.split("\n")) {
    const m = /^\s*\(?(\d{1,2}(?::\d{2}){1,2})\)?\s*(?:[-–—:|]\s*)?\S/.exec(line);
    if (m) times.push(m[1].split(":").reduce((a, x) => a * 60 + Number(x), 0));
  }
  if (!times.length) return { ok: false, count: 0, problem: "none found" };
  if (times[0] !== 0) return { ok: false, count: times.length, problem: "the first one must be 0:00" };
  if (times.length < 3) return { ok: false, count: times.length, problem: "need at least 3" };
  for (let i = 1; i < times.length; i++) {
    if (times[i] - times[i - 1] < 10) {
      return { ok: false, count: times.length, problem: "they must be in order, each 10+ seconds after the one before" };
    }
  }
  return { ok: true, count: times.length };
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export function seoChecks(
  title: string,
  description: string,
  tags: string[],
  keyword: string,
  format: VideoFormat,
): { score: number; checks: Check[] } {
  const k = norm(keyword);
  const t = norm(title);
  const d = norm(description);
  const tLen = [...title].length;
  const first = d.slice(0, format === "short" ? 120 : 160);
  const tc = tagChars(tags);
  const hashes = hashtagsIn(`${title} ${description}`);
  const hasShorts = hashes.includes("#shorts");
  const short = format === "short";

  const ch = chapterCheck(description);
  // Weights: title checks count most (people decide to click on the title), then the start of the description.
  // Chapters count little: the AI must not invent timestamps, so only the creator can add them.
  const checks: Check[] = short
    ? [
        // Shorts get most views from the Shorts feed, not search, so keyword checks count less here.
        // The hook in the title matters most, but a simple checklist cannot judge a hook.
        { weight: 3, ok: tLen >= 20 && tLen <= 60, text: `Title length is ${tLen} (best for Shorts: 20-60)` },
        { weight: 2, ok: Boolean(k) && t.includes(k), text: "Main keyword is in the title" },
        { weight: 1, ok: Boolean(k) && t.indexOf(k) >= 0 && t.indexOf(k) <= 15, text: "Main keyword is at the start of the title" },
        { weight: 1, ok: Boolean(k) && first.includes(k), text: "Main keyword is in the first sentence of the description" },
        { weight: 1, ok: description.length >= 80, text: `Description length is ${description.length} (best for Shorts: 80+)` },
        // Weight 0: shown for information only. YouTube finds Shorts by length and shape, not by #shorts.
        { weight: 0, ok: hasShorts, text: "#shorts is in the title or description (optional)" },
        { weight: 1, ok: hashes.length >= 3 && hashes.length <= 10, text: `${hashes.length} hashtags (best: 3-10, never over 15)` },
        { weight: 1, ok: tags.length >= 5, text: `${tags.length} tags (best for Shorts: 5+)` },
        { weight: 1, ok: Boolean(k) && tags.some((x) => norm(x) === k), text: "Main keyword is a tag" },
      ]
    : [
        { weight: 2, ok: tLen >= 40 && tLen <= 70, text: `Title length is ${tLen} (best: 40-70)` },
        { weight: 4, ok: Boolean(k) && t.includes(k), text: "Main keyword is in the title" },
        { weight: 2, ok: Boolean(k) && t.indexOf(k) >= 0 && t.indexOf(k) <= 20, text: "Main keyword is near the start of the title" },
        { weight: 2, ok: Boolean(k) && first.includes(k), text: "Main keyword is in the first 2 lines of the description" },
        { weight: 1, ok: description.length >= 1000, text: `Description length is ${description.length} (best: 1000+, about 200 words)` },
        {
          weight: 1,
          ok: ch.ok,
          text: ch.ok
            ? `${ch.count} chapters in the description`
            : `Chapters in the description (${ch.problem}; you add these, the AI does not invent times)`,
        },
        { weight: 1, ok: hashes.length >= 3 && hashes.length <= 10, text: `${hashes.length} hashtags (best: 3-10, never over 15)` },
        { weight: 1, ok: !hasShorts, text: "No #shorts on a long video" },
        { weight: 1, ok: tags.length >= 8, text: `${tags.length} tags (best: 8+)` },
        { weight: 1, ok: tc >= 200 && tc <= 500, text: `Tags use ${tc} of 500 characters (best: 200+)` },
        { weight: 1, ok: Boolean(k) && tags.some((x) => norm(x) === k), text: "Main keyword is a tag" },
      ];
  const total = checks.reduce((a, c) => a + c.weight, 0);
  const got = checks.reduce((a, c) => a + (c.ok ? c.weight : 0), 0);
  const score = Math.round((got / total) * 100);
  return { score, checks };
}
