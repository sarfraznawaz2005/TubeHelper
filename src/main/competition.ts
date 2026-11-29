// "Can I win this phrase?": compares the channels of the top videos with this channel.
import type { Competition, Competitor } from "../shared/types";

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/**
 * Rough guess: can a channel of this size rank for the phrase?
 * If small channels or weak/new videos are in the top results, YouTube lets new videos in.
 * Hidden subscriber counts count as unknown, not as small.
 */
export function competitionOf(top: Competitor[], yourSubs: number, now = Date.now()): Competition | undefined {
  // Floor: for a very small channel, "10x your size" is still tiny, so channels up to 5,000 also count as small.
  const smallLimit = Math.max(yourSubs * 10, 5000);
  const known = top.filter((c) => c.channelSubs !== null);
  // Too few known channel sizes (hidden, or the request failed): no guess, rather than a wrong "very hard".
  if (known.length < 5) return undefined;
  const smallChannels = known.filter((c) => (c.channelSubs ?? 0) <= smallLimit).length;
  const weakOrNew = top.filter((c) => c.views < 10_000 || now - new Date(c.publishedAt).getTime() < 90 * 86_400_000).length;
  const level: Competition["level"] =
    smallChannels >= 4 || (smallChannels >= 3 && weakOrNew >= 5)
      ? "good"
      : smallChannels >= 2 || weakOrNew >= 4
        ? "hard"
        : "very hard";
  return {
    yourSubs,
    smallLimit,
    smallChannels,
    weakOrNew,
    known: known.length,
    total: top.length,
    medianSubs: median(known.map((c) => c.channelSubs ?? 0)),
    medianViews: median(top.map((c) => c.views)) ?? 0,
    level,
  };
}
