// Writes title / description / tag / thumbnail-text suggestions with Claude.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { getAiProvider, getModel, getSecrets } from "./settings";
import { runClaudeCode } from "./claudeCode";
import { standing, traffic } from "./insights";
import { getVideo, tagChars } from "./youtube";
import { MODELS, type Research, type Suggestions, type VideoFormat } from "../shared/types";

const Output = z.object({
  mainKeyword: z.string(),
  titles: z.array(z.object({ text: z.string(), why: z.string() })),
  description: z.string(),
  tags: z.array(z.string()),
  hashtags: z.array(z.string()),
  thumbnailTexts: z.array(z.string()),
  notes: z.string(),
});

const COMMON = `You are a YouTube SEO expert. You improve the title, description, tags, hashtags and thumbnail text of one video.

You get: the video format (Short or long), the current video data, the creator's notes, YouTube autocomplete phrases (what people really type, with a rough 0-100 demand score), the top videos for the main search phrase with their tags and views, the hashtags those top videos use (with how many use each and their total views), and the search terms that already bring viewers to this video.

Rules for every video:
- mainKeyword: the one search phrase (2-5 words) that best matches what this video is really about and that people search for. Prefer a specific phrase or question a viewer types (for example "how do trees share food") over a broad topic word. Pick it from the autocomplete phrases, the search terms, or the top videos. It can differ from the given main search phrase if that phrase is too broad or does not fit the video. Use it in the title, the first sentence of the description, and the first tag.
- Pick a mainKeyword this channel can rank for. Look at competitionForMainSearchPhrase (it is for the given main search phrase) and at channelSubscribers of the top videos. If the level is "very hard" or "hard", big channels own that phrase: choose a more specific, longer phrase (3-5 words) from the autocomplete phrases that still matches this video and that few top videos use (low usedByTopVideos). If the level is "good", keep the phrase if it fits the video. Never pick a phrase only because it is easy; it must match what the video is about.
- If keepMainSearchPhrase is true, the phrase was already chosen and researched: mainKeyword MUST be exactly mainSearchPhrase. Do not pick another one.
- viewSources shows where this video gets its views. If YouTube search is a small part (under about 20%), most viewers find it in a feed: make the title a strong hook first (curiosity, clear promise) and use keywords where they read naturally. If search is a big part, keep the mainKeyword near the start of the title.
- If videoPerformance.doingWell is true, this video already gets much more views than the channel's usual video. Do not risk it: titles[0] must be the current title, exactly. The other titles may only be small edits of it. Keep the first 2 lines of the current description; improve only what comes after them. Tags and hashtags may improve.
- Write in the same language and script as the current title. Keep the creator's style.
- Use only facts from the current title, description and the creator's notes. Do not invent facts, numbers, names, promises or timestamps.
- No misleading clickbait. The title must match the video.
- Never use other creators', channels', scholars' or shows' names in the title, description, tags or hashtags (for example "battle of uhud <speaker name>"), and never use phrases the video does not match (for example an exam name or "movie"/"series" when it is not one). YouTube treats these as misleading metadata and spam.
- Keep every link and call to action from the current description. No < or > characters anywhere.
- tags: start with the exact mainKeyword, then close variants, then specific phrases people really type (2-5 words), such as questions the video answers ("can trees talk to each other", "how do trees share food"). Prefer phrases from autocomplete, the creator's search terms, or several top videos. At most 2 one-word tags. No vague one-word tags like "film", "animated", "animation", "video", "trees": a small channel can never rank for them. Total length must stay under 450 characters.
- hashtags: a separate list of 3-10 hashtags, each starting with "#", lower case, no spaces, best first. Pick hashtags that match this video and that are popular: prefer hashtags used by the top videos with the most views, and hashtag versions of the strongest search phrases. No hashtags that do not match the video.
- The description must end with one line that holds all hashtags of the hashtags list, in the same order, and must contain no other hashtags (remove all other hashtags from the current text). YouTube shows the first 3 above the title.
- titles: exactly 5 different options. No hashtags in titles. "why": one short sentence.
- thumbnailTexts: exactly 3 options, each 2-5 words, big and bold. They must add to the title, not repeat it.
- notes: 2-4 short, practical tips for this video.`;

const SHORT_RULES = `This video is a YouTube SHORT (vertical, up to 3 minutes). Most Shorts views come from the Shorts feed, so the first words matter most.
- titles: 25-60 characters. The hook comes first: curiosity, a surprising fact, or a clear promise in the first 3-4 words. Keywords come second; use the mainKeyword only where it reads naturally. Short, clear, curious.
- description: short. 1-3 sentences, about 100-300 characters before the hashtag line, with the mainKeyword in the first sentence. Keep links from the current description. Do not add chapters.
- tags: 5-15 tags.
- hashtags: put "#shorts" first (YouTube finds Shorts without it, but it does no harm). Then 2-9 more.
- thumbnailTexts: Shorts often have no custom thumbnail in the feed; give big 1-3 word hooks that also work as on-screen text.`;

const LONG_RULES = `This video is a LONG-FORM video (not a Short). Search and suggested videos matter most.
- titles: 40-70 characters (hard maximum 100). Put the mainKeyword near the start.
- description: about 1000-2000 characters (200+ words). The first 1-2 sentences hook the viewer and contain the mainKeyword, because YouTube shows them in search. Then a summary with natural search phrases. Keep every timestamp/chapter line exactly as it is. If there are no chapters, do not invent timestamps; mention in notes that chapters would help.
- tags: 10-25 tags.
- hashtags: never use #shorts.`;

function priceFor(model: string) {
  return MODELS.find((m) => m.id === model) ?? MODELS[0];
}

function fitTags(tags: string[]): string[] {
  const out: string[] = [];
  for (const t of tags.map((x) => x.replace(/[<>,]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean)) {
    if (out.some((o) => o.toLowerCase() === t.toLowerCase())) continue;
    if (tagChars([...out, t]) > 500) break;
    out.push(t);
  }
  return out;
}

/** "#word" form, no duplicates, 3-10 items. Shorts: #shorts first. Long videos: no #shorts. */
export function cleanHashtags(list: string[], format: VideoFormat): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const h = "#" + raw.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "").toLowerCase();
    if (h.length > 1 && !out.includes(h)) out.push(h);
  }
  const rest = out.filter((h) => h !== "#shorts");
  return (format === "short" ? ["#shorts", ...rest] : rest).slice(0, 10);
}

/** keepPhrase: round 2. The phrase is already researched, so the AI must keep it as mainKeyword. */
export async function suggest(
  videoId: string,
  research: Research,
  notes: string,
  formatIn?: VideoFormat,
  keepPhrase = false,
): Promise<Suggestions> {
  const provider = getAiProvider();
  const model = getModel();
  const video = await getVideo(videoId);
  const format: VideoFormat = formatIn ?? video.format;
  const system = `${COMMON}\n\n${format === "short" ? SHORT_RULES : LONG_RULES}`;

  const r = research ?? ({} as Research);
  // Facts from YouTube Analytics. If they fail, the AI works without them.
  const [traf, stand] = await Promise.all([traffic(videoId).catch(() => null), standing(videoId).catch(() => null)]);
  const data = {
    format: format === "short" ? "Short" : "long-form",
    video: {
      title: video.title,
      description: video.description.slice(0, 5000),
      tags: video.tags,
      views: video.views,
      publishedAt: video.publishedAt,
    },
    creatorNotes: typeof notes === "string" ? notes.slice(0, 3000) : "",
    viewSources: traf?.total
      ? traf.rows.slice(0, 6).map((x) => `${x.label}: ${Math.round(x.share * 100)}%`)
      : "unknown (too few views)",
    videoPerformance: stand
      ? {
          viewsPerDay: Math.round(stand.perDay * 10) / 10,
          channelUsualViewsPerDay: Math.round(stand.channelMedianPerDay * 10) / 10,
          doingWell: stand.doingWell,
        }
      : "unknown",
    mainSearchPhrase: String(r.seed ?? "").slice(0, 100),
    keepMainSearchPhrase: keepPhrase,
    autocomplete: (r.keywords ?? []).slice(0, 40).map((k) => ({ phrase: k.phrase, demand: k.demand, usedByTopVideos: k.inCompetitors })),
    topVideos: (r.competitors ?? []).slice(0, 15).map((c) => ({
      title: c.title,
      channel: c.channel,
      channelSubscribers: c.channelSubs ?? "hidden",
      views: c.views,
      publishedAt: c.publishedAt.slice(0, 10),
      tags: c.tags.slice(0, 20),
    })),
    competitionForMainSearchPhrase: r.competition
      ? {
          level: r.competition.level,
          yourChannelSubscribers: r.competition.yourSubs,
          topVideosFromSmallChannels: `${r.competition.smallChannels} of ${r.competition.known} (small = up to ${r.competition.smallLimit} subscribers)`,
          topVideosWithFewViewsOrNew: `${r.competition.weakOrNew} of ${r.competition.total}`,
          medianChannelSubscribers: r.competition.medianSubs,
          medianViews: r.competition.medianViews,
        }
      : "unknown",
    topCompetitorTags: (r.topTags ?? []).slice(0, 40),
    topVideoHashtags: (r.topHashtags ?? []).slice(0, 25),
    searchTermsThatBringViewers: (r.searchTerms ?? []).slice(0, 25),
  };
  const prompt = `Here is the data as JSON. Write the suggestions.\n\n${JSON.stringify(data)}`;

  const out =
    provider === "claude-code"
      ? await viaClaudeCode(Output, system, model, prompt)
      : await viaApi(Output, system, (await getSecrets()).anthropicKey, model, prompt);
  const parsed = out.parsed;

  const p = priceFor(model);
  return {
    mainKeyword: (keepPhrase && r.seed ? r.seed : parsed.mainKeyword).replace(/[<>]/g, "").trim().slice(0, 100),
    // A video that already does well keeps its title as the first choice, whatever the AI wrote.
    titles: (stand?.doingWell
      ? [
          { text: video.title, why: "Kept: this video already gets much more views than your usual video." },
          ...parsed.titles.filter((t) => t.text.trim() !== video.title.trim()),
        ]
      : parsed.titles
    )
      .slice(0, 5)
      .map((t) => ({ text: t.text.replace(/[<>]/g, "").slice(0, 100), why: t.why })),
    keptTitle: Boolean(stand?.doingWell),
    description: parsed.description.replace(/[<>]/g, ""),
    tags: fitTags(parsed.tags),
    hashtags: cleanHashtags(parsed.hashtags, format),
    thumbnailTexts: parsed.thumbnailTexts.slice(0, 3),
    notes: parsed.notes,
    usage: {
      inputTokens: out.inputTokens,
      outputTokens: out.outputTokens,
      costUsd: (out.inputTokens * p.inPerM + out.outputTokens * p.outPerM) / 1_000_000,
      model,
      billing: provider === "claude-code" ? "subscription" : "api",
    },
  };
}

const SeedOut = z.object({ phrase: z.string() });

const SEED_SYSTEM = `You pick the main YouTube search phrase for one video.
Return "phrase": the 2-5 words a viewer most likely types into the YouTube search box to find this video.
- Use the title, description and tags. Pick what the video is really about, not the whole title.
- Specific, not broad: "how trees share food" is good, "trees" or "nature facts" is too broad for a small channel to rank.
- Prefer common, popular wording over rare wording.
- Same language and script as the title. Lower case.
- No channel, creator or show names. No hashtags, quotes or emojis.`;

/** Asks the AI for a short search phrase to start the research with. */
export async function guessSeed(videoId: string): Promise<string> {
  const provider = getAiProvider();
  const model = getModel();
  const video = await getVideo(videoId);
  const data = {
    title: video.title,
    description: video.description.slice(0, 1500),
    tags: video.tags.slice(0, 30),
  };
  const prompt = `Here is the video as JSON. Pick the search phrase.\n\n${JSON.stringify(data)}`;
  const out =
    provider === "claude-code"
      ? await viaClaudeCode(SeedOut, SEED_SYSTEM, model, prompt, "low")
      : await viaApi(SeedOut, SEED_SYSTEM, (await getSecrets()).anthropicKey, model, prompt, "low", 2000);
  return out.parsed.phrase.replace(/[<>"#]/g, "").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 100);
}

type Effort = "low" | "medium";
interface AiOut<T> {
  parsed: T;
  inputTokens: number;
  outputTokens: number;
}

/** Uses the user's Claude subscription through the local Claude Code CLI. No API key. */
async function viaClaudeCode<S extends z.ZodType>(
  schema: S,
  system: string,
  model: string,
  prompt: string,
  effort: Effort = "medium",
): Promise<AiOut<z.infer<S>>> {
  const r = await runClaudeCode({
    system,
    prompt,
    schema: zodOutputFormat(schema).schema,
    model,
    effort,
  });
  const check = schema.safeParse(r.data);
  if (!check.success) throw new Error("Claude Code's answer had the wrong shape. Try again.");
  return { parsed: check.data, inputTokens: r.inputTokens, outputTokens: r.outputTokens };
}

/** Uses a Claude API key (pay per use). */
async function viaApi<S extends z.ZodType>(
  schema: S,
  system: string,
  key: string | undefined,
  model: string,
  prompt: string,
  effort: Effort = "medium",
  maxTokens = 16000,
): Promise<AiOut<z.infer<S>>> {
  if (!key) throw new Error("Add your Claude API key in Settings first, or switch the AI source to Claude Code.");
  const client = new Anthropic({ apiKey: key });
  const base = {
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user" as const, content: prompt }],
    output_config: { effort, format: zodOutputFormat(schema) },
  };

  let parsed: z.infer<S> | null;
  let stop: string | null;
  let usage: { input_tokens: number; output_tokens: number };
  try {
    if (model === "claude-haiku-5-5") {
      // Haiku has no server-side fallback.
      const res = await client.messages.parse(base);
      parsed = res.parsed_output;
      stop = res.stop_reason;
      usage = res.usage;
    } else {
      // If the model declines, the API retries on a fallback model in the same call.
      const res = await client.beta.messages.parse({
        ...base,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      parsed = res.parsed_output;
      stop = res.stop_reason;
      usage = res.usage;
    }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error("Claude API key is wrong. Check it in Settings.");
    if (e instanceof Anthropic.RateLimitError) throw new Error("Claude API rate limit. Wait a minute and try again.");
    if (e instanceof Anthropic.APIError) throw new Error(`Claude API error (${e.status ?? "network"}): ${e.message}`);
    throw e;
  }

  if (stop === "refusal") throw new Error("Claude declined this request. Try again with different notes.");
  if (stop === "max_tokens") throw new Error("Claude's answer was cut off. Try again.");
  if (!parsed) throw new Error("Claude's answer could not be read. Try again.");
  return { parsed, inputTokens: usage.input_tokens, outputTokens: usage.output_tokens };
}
