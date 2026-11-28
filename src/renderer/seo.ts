// Simple, offline SEO checklist. Same rules for current and new text, so you can compare.

export function tagChars(tags: string[]): number {
  if (!tags.length) return 0;
  return tags.reduce((n, t) => n + [...t].length + (t.includes(" ") ? 2 : 0), 0) + (tags.length - 1);
}

export interface Check {
  ok: boolean;
  text: string;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export function seoChecks(title: string, description: string, tags: string[], keyword: string): { score: number; checks: Check[] } {
  const k = norm(keyword);
  const t = norm(title);
  const d = norm(description);
  const tLen = [...title].length;
  const first = d.slice(0, 160);
  const tc = tagChars(tags);
  const hashtags = (description.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;

  const checks: Check[] = [
    { ok: tLen >= 30 && tLen <= 70, text: `Title length is ${tLen} (best: 30-70)` },
    { ok: Boolean(k) && t.includes(k), text: "Main keyword is in the title" },
    { ok: Boolean(k) && t.indexOf(k) >= 0 && t.indexOf(k) <= 20, text: "Main keyword is near the start of the title" },
    { ok: Boolean(k) && first.includes(k), text: "Main keyword is in the first 2 lines of the description" },
    { ok: description.length >= 250, text: `Description length is ${description.length} (best: 250+)` },
    { ok: tags.length >= 8, text: `${tags.length} tags (best: 8+)` },
    { ok: tc >= 200 && tc <= 500, text: `Tags use ${tc} of 500 characters (best: 200+)` },
    { ok: Boolean(k) && tags.some((x) => norm(x) === k), text: "Main keyword is a tag" },
    { ok: hashtags >= 1 && hashtags <= 5, text: `${hashtags} hashtags in description (best: 1-5)` },
  ];
  const score = Math.round((checks.filter((c) => c.ok).length / checks.length) * 100);
  return { score, checks };
}
