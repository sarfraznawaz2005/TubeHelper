// Writes title / description / tag / thumbnail-text suggestions with Claude.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { getAiProvider, getModel, getSecrets } from "./settings";
import { runClaudeCode } from "./claudeCode";
import { getVideo, tagChars } from "./youtube";
import { MODELS, type Research, type Suggestions } from "../shared/types";

const Output = z.object({
  titles: z.array(z.object({ text: z.string(), why: z.string() })),
  description: z.string(),
  tags: z.array(z.string()),
  thumbnailTexts: z.array(z.string()),
  notes: z.string(),
});

const SYSTEM = `You are a YouTube SEO expert. You improve the title, description, tags and thumbnail text of one video.

You get: the current video data, the creator's notes, YouTube autocomplete phrases (what people really type, with a rough 0-100 demand score), the top videos for the main search phrase with their tags and views, and the search terms that already bring viewers to this video.

Rules:
- Write in the same language and script as the current title. Keep the creator's style.
- Use only facts from the current title, description and the creator's notes. Do not invent facts, numbers, names or promises.
- No misleading clickbait. The title must match the video.
- titles: exactly 5 different options. Each 40-70 characters (hard maximum 100). Put the strongest real search phrase near the start. Make people curious. "why": one short sentence.
- description: up to about 2000 characters. The first 2 lines (about 150 characters) must hook the viewer and contain the main search phrase. Then a short summary with natural search phrases. Keep every link, timestamp/chapter line, and call to action from the current description. End with 3 relevant hashtags. No < or > characters.
- tags: 10-25 tags. Start with the exact main phrase, then close variants, then broader topic tags. Prefer phrases that appear in autocomplete, the creator's search terms, or several top videos. Total length must stay under 450 characters.
- thumbnailTexts: exactly 3 options, each 2-5 words, big and bold. They must add to the title, not repeat it.
- notes: 2-4 short tips for this video (for example: a better topic angle or a gap that the top videos miss).`;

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

export async function suggest(videoId: string, research: Research, notes: string): Promise<Suggestions> {
  const provider = getAiProvider();
  const model = getModel();
  const video = await getVideo(videoId);

  const r = research ?? ({} as Research);
  const data = {
    video: {
      title: video.title,
      description: video.description.slice(0, 5000),
      tags: video.tags,
      views: video.views,
      publishedAt: video.publishedAt,
    },
    creatorNotes: typeof notes === "string" ? notes.slice(0, 3000) : "",
    mainSearchPhrase: String(r.seed ?? "").slice(0, 100),
    autocomplete: (r.keywords ?? []).slice(0, 40).map((k) => ({ phrase: k.phrase, demand: k.demand, usedByTopVideos: k.inCompetitors })),
    topVideos: (r.competitors ?? []).slice(0, 15).map((c) => ({ title: c.title, channel: c.channel, views: c.views, tags: c.tags.slice(0, 20) })),
    topCompetitorTags: (r.topTags ?? []).slice(0, 40),
    searchTermsThatBringViewers: (r.searchTerms ?? []).slice(0, 25),
  };
  const prompt = `Here is the data as JSON. Write the suggestions.\n\n${JSON.stringify(data)}`;

  const out =
    provider === "claude-code"
      ? await viaClaudeCode(model, prompt)
      : await viaApi((await getSecrets()).anthropicKey, model, prompt);
  const parsed = out.parsed;

  const p = priceFor(model);
  return {
    titles: parsed.titles.slice(0, 5).map((t) => ({ text: t.text.replace(/[<>]/g, "").slice(0, 100), why: t.why })),
    description: parsed.description.replace(/[<>]/g, ""),
    tags: fitTags(parsed.tags),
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

type Parsed = z.infer<typeof Output>;
interface AiOut {
  parsed: Parsed;
  inputTokens: number;
  outputTokens: number;
}

/** Uses the user's Claude subscription through the local Claude Code CLI. No API key. */
async function viaClaudeCode(model: string, prompt: string): Promise<AiOut> {
  const r = await runClaudeCode({
    system: SYSTEM,
    prompt,
    schema: zodOutputFormat(Output).schema,
    model,
    effort: "medium",
  });
  const check = Output.safeParse(r.data);
  if (!check.success) throw new Error("Claude Code's answer had the wrong shape. Try again.");
  return { parsed: check.data, inputTokens: r.inputTokens, outputTokens: r.outputTokens };
}

/** Uses a Claude API key (pay per use). */
async function viaApi(key: string | undefined, model: string, prompt: string): Promise<AiOut> {
  if (!key) throw new Error("Add your Claude API key in Settings first, or switch the AI source to Claude Code.");
  const client = new Anthropic({ apiKey: key });
  const base = {
    model,
    max_tokens: 16000,
    system: SYSTEM,
    messages: [{ role: "user" as const, content: prompt }],
    output_config: { effort: "medium" as const, format: zodOutputFormat(Output) },
  };

  let parsed: Parsed | null;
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
