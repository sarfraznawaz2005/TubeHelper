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

  const checks: Check[] = short
    ? [
        { ok: tLen >= 20 && tLen <= 60, text: `Title length is ${tLen} (best for Shorts: 20-60)` },
        { ok: Boolean(k) && t.includes(k), text: "Main keyword is in the title" },
        { ok: Boolean(k) && t.indexOf(k) >= 0 && t.indexOf(k) <= 15, text: "Main keyword is at the start of the title" },
        { ok: Boolean(k) && first.includes(k), text: "Main keyword is in the first sentence of the description" },
        { ok: description.length >= 80, text: `Description length is ${description.length} (best for Shorts: 80+)` },
        { ok: hasShorts, text: "#shorts is in the title or description" },
        { ok: hashes.length >= 3 && hashes.length <= 10, text: `${hashes.length} hashtags (best: 3-10, never over 15)` },
        { ok: tags.length >= 5, text: `${tags.length} tags (best for Shorts: 5+)` },
        { ok: Boolean(k) && tags.some((x) => norm(x) === k), text: "Main keyword is a tag" },
      ]
    : [
        { ok: tLen >= 40 && tLen <= 70, text: `Title length is ${tLen} (best: 40-70)` },
        { ok: Boolean(k) && t.includes(k), text: "Main keyword is in the title" },
        { ok: Boolean(k) && t.indexOf(k) >= 0 && t.indexOf(k) <= 20, text: "Main keyword is near the start of the title" },
        { ok: Boolean(k) && first.includes(k), text: "Main keyword is in the first 2 lines of the description" },
        { ok: description.length >= 1000, text: `Description length is ${description.length} (best: 1000+, about 200 words)` },
        { ok: /(^|\n)\s*0:00\b/.test(description), text: "Chapters in the description (start at 0:00)" },
        { ok: hashes.length >= 3 && hashes.length <= 10, text: `${hashes.length} hashtags (best: 3-10, never over 15)` },
        { ok: !hasShorts, text: "No #shorts on a long video" },
        { ok: tags.length >= 8, text: `${tags.length} tags (best: 8+)` },
        { ok: tc >= 200 && tc <= 500, text: `Tags use ${tc} of 500 characters (best: 200+)` },
        { ok: Boolean(k) && tags.some((x) => norm(x) === k), text: "Main keyword is a tag" },
      ];
  const score = Math.round((checks.filter((c) => c.ok).length / checks.length) * 100);
  return { score, checks };
}
