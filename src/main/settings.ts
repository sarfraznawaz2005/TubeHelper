// Settings storage. Secrets are encrypted with Windows DPAPI via Electron safeStorage.
// Secrets never leave the main process. The screens only see "is it set: yes/no".
import { app, safeStorage } from "electron";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_MODEL, MODELS, type AiProvider, type SettingsInput, type SettingsView } from "../shared/types";

export interface ChannelLogin {
  id: string;
  title: string;
  thumb: string;
  refreshToken: string;
}

interface Secrets {
  googleClientId?: string;
  googleClientSecret?: string;
  anthropicKey?: string;
  channels?: ChannelLogin[];
}

interface FileShape {
  model: string;
  aiProvider?: AiProvider;
  activeChannelId?: string;
  secrets?: string; // base64 of encrypted JSON
}

const file = () => path.join(app.getPath("userData"), "settings.json");

function readFile(): FileShape {
  try {
    const data = JSON.parse(fs.readFileSync(file(), "utf8")) as FileShape;
    return {
      model: data.model || DEFAULT_MODEL,
      aiProvider: data.aiProvider,
      activeChannelId: data.activeChannelId,
      secrets: data.secrets,
    };
  } catch {
    return { model: DEFAULT_MODEL };
  }
}

function writeFile(data: FileShape) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = file() + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, file());
}

const canEncrypt = () => safeStorage.isAsyncEncryptionAvailable();

// Serialize writes so two quick saves cannot overwrite each other.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

export async function getSecrets(): Promise<Secrets> {
  const data = readFile();
  if (!data.secrets) return {};
  // A blob exists but cannot be read: stop, so a later save does not wipe it.
  if (!(await canEncrypt())) throw new Error("Windows secure storage is not available. Cannot read saved keys.");
  try {
    const out = await safeStorage.decryptStringAsync(Buffer.from(data.secrets, "base64"));
    return JSON.parse(out.result) as Secrets;
  } catch {
    throw new Error(`Saved keys cannot be read. To start again, delete ${file()}`);
  }
}

async function writeSecrets(next: Secrets) {
  if (!(await canEncrypt())) {
    throw new Error("Windows secure storage is not available. Secrets were not saved.");
  }
  const data = readFile();
  data.secrets = (await safeStorage.encryptStringAsync(JSON.stringify(next))).toString("base64");
  writeFile(data);
}

export function updateSecrets(fn: (s: Secrets) => Secrets): Promise<void> {
  return serial(async () => writeSecrets(fn(await getSecrets())));
}

export function getModel(): string {
  const m = readFile().model;
  return MODELS.some((x) => x.id === m) ? m : DEFAULT_MODEL;
}

/** Default: Claude Code with the user's subscription. */
export function getAiProvider(): AiProvider {
  return readFile().aiProvider === "api" ? "api" : "claude-code";
}

export async function activeChannel(): Promise<ChannelLogin | undefined> {
  const list = (await getSecrets()).channels ?? [];
  const id = readFile().activeChannelId;
  return list.find((c) => c.id === id) ?? list[0];
}

export function setActiveChannelId(id: string | undefined) {
  return serial(async () => {
    const data = readFile();
    data.activeChannelId = id;
    writeFile(data);
  });
}

export async function view(): Promise<SettingsView> {
  const s = await getSecrets();
  const active = await activeChannel();
  return {
    aiProvider: getAiProvider(),
    hasGoogleClient: Boolean(s.googleClientId && s.googleClientSecret),
    hasAnthropicKey: Boolean(s.anthropicKey),
    model: getModel(),
    secureStorage: await canEncrypt(),
    channels: (s.channels ?? []).map((c) => ({ id: c.id, title: c.title, thumb: c.thumb })),
    activeChannelId: active?.id,
  };
}

export async function save(input: SettingsInput): Promise<SettingsView> {
  const clean = (v: unknown, max: number) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;

  const id = clean(input.googleClientId, 300);
  const secret = clean(input.googleClientSecret, 300);
  const key = clean(input.anthropicKey, 300);
  if (id || secret || key) {
    await updateSecrets((s) => {
      const next = { ...s };
      if (id) next.googleClientId = id;
      if (secret) next.googleClientSecret = secret;
      if (key) next.anthropicKey = key;
      // Logins made with another Google client do not work with a new one.
      if ((id && id !== s.googleClientId) || (secret && secret !== s.googleClientSecret)) next.channels = [];
      return next;
    });
  }

  const model = typeof input.model === "string" && MODELS.some((m) => m.id === input.model) ? input.model : undefined;
  const provider = input.aiProvider === "api" || input.aiProvider === "claude-code" ? input.aiProvider : undefined;
  if (model || provider) {
    await serial(async () => {
      const data = readFile();
      if (model) data.model = model;
      if (provider) data.aiProvider = provider;
      writeFile(data);
    });
  }
  return view();
}
