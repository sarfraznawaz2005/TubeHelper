// Google login (OAuth 2.0 for desktop apps: loopback redirect + PKCE), one login per channel,
// and a small fetch helper that uses the active channel's login.
import { shell } from "electron";
import crypto from "node:crypto";
import http from "node:http";
import { activeChannel, getSecrets, setActiveChannelId, updateSecrets, type ChannelLogin } from "./settings";

const SCOPES = [
  "https://www.googleapis.com/auth/youtube",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
].join(" ");

/** Access tokens in memory only, one per channel. */
const cache = new Map<string, { token: string; expires: number }>();

let cancelLogin: (() => void) | null = null;

/** Stops a login that is waiting for the browser. */
export function cancelPendingLogin() {
  cancelLogin?.();
}

const b64url = (buf: Buffer) => buf.toString("base64url");

async function clientOrThrow() {
  const s = await getSecrets();
  if (!s.googleClientId || !s.googleClientSecret) {
    throw new Error("Add your Google Client ID and Client Secret in Settings first.");
  }
  return { id: s.googleClientId, secret: s.googleClientSecret };
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
  const json = (await res.json()) as TokenResponse;
  if (!res.ok || !json.access_token) {
    throw new Error(`Google login failed: ${json.error_description || json.error || res.status}`);
  }
  return json;
}

const PAGE = (msg: string) =>
  `<!doctype html><meta charset="utf-8"><title>TubeHelper</title>` +
  `<body style="font:18px system-ui;background:#111;color:#eee;display:grid;place-items:center;height:100vh">` +
  `<div>${msg}</div></body>`;

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let json: unknown = undefined;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const err = (json as { error?: { message?: string; errors?: { reason?: string; message?: string }[] } } | undefined)?.error;
    const msg = err?.message || text.slice(0, 300) || res.statusText;
    // The exact reason (for example "invalidTags") says much more than the general message.
    const reasons = [...new Set((err?.errors ?? []).map((e) => e.reason).filter(Boolean))].join(", ");
    throw new Error(`YouTube API error (${res.status}): ${msg}${reasons ? ` [reason: ${reasons}]` : ""}`);
  }
  return json as T;
}

/** Opens the browser. The user picks a Google account and a channel. Saves that channel's login. */
export async function addChannel(): Promise<void> {
  const client = await clientOrThrow();
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const redirect = `http://127.0.0.1:${port}`;

  try {
    const codePromise = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Login timed out after 5 minutes.")), 5 * 60_000);
      cancelLogin = () => {
        clearTimeout(timer);
        reject(new Error("Login cancelled."));
      };
      server.on("request", (req, res) => {
        const url = new URL(req.url || "/", redirect);
        const code = url.searchParams.get("code");
        const err = url.searchParams.get("error");
        if (url.searchParams.get("state") !== state || (!code && !err)) {
          res.writeHead(400, { "Content-Type": "text/html" }).end(PAGE("Wrong request."));
          return;
        }
        clearTimeout(timer);
        if (err) {
          res.writeHead(200, { "Content-Type": "text/html" }).end(PAGE("Login cancelled. You can close this tab."));
          reject(new Error(`Google login cancelled: ${err}`));
          return;
        }
        res
          .writeHead(200, { "Content-Type": "text/html" })
          .end(PAGE("Login done. You can close this tab and go back to TubeHelper."));
        resolve(code!);
      });
    });

    const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    auth.search = new URLSearchParams({
      client_id: client.id,
      redirect_uri: redirect,
      response_type: "code",
      scope: SCOPES,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      access_type: "offline",
      prompt: "select_account consent",
    }).toString();
    await shell.openExternal(auth.toString());

    const code = await codePromise;
    const tok = await tokenRequest({
      code,
      client_id: client.id,
      client_secret: client.secret,
      redirect_uri: redirect,
      grant_type: "authorization_code",
      code_verifier: verifier,
    });
    if (!tok.refresh_token) throw new Error("Google did not return a refresh token. Try again.");

    // Find out which channel this login belongs to.
    const me = await readJson<{
      items?: { id: string; snippet: { title: string; thumbnails?: { default?: { url: string } } } }[];
    }>(
      await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
        headers: { Authorization: `Bearer ${tok.access_token}` },
      }),
    );
    const ch = me.items?.[0];
    if (!ch) throw new Error("This Google account has no YouTube channel. Pick an account or channel that has one.");

    const login: ChannelLogin = {
      id: ch.id,
      title: ch.snippet.title,
      thumb: ch.snippet.thumbnails?.default?.url ?? "",
      refreshToken: tok.refresh_token,
    };
    await updateSecrets((s) => ({
      ...s,
      channels: [...(s.channels ?? []).filter((c) => c.id !== login.id), login],
    }));
    await setActiveChannelId(login.id);
    cache.set(login.id, { token: tok.access_token!, expires: Date.now() + (tok.expires_in ?? 3600) * 1000 });
  } finally {
    cancelLogin = null;
    server.close();
  }
}

export async function removeChannel(id: string): Promise<void> {
  const s = await getSecrets();
  const login = s.channels?.find((c) => c.id === id);
  cache.delete(id);
  await updateSecrets((x) => ({ ...x, channels: (x.channels ?? []).filter((c) => c.id !== id) }));
  if ((await activeChannel())?.id === undefined) await setActiveChannelId(undefined);
  if (login) {
    await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: login.refreshToken }),
    }).catch(() => undefined);
  }
}

export async function switchChannel(id: string): Promise<void> {
  const s = await getSecrets();
  if (!s.channels?.some((c) => c.id === id)) throw new Error("That channel is not signed in.");
  await setActiveChannelId(id);
}

async function accessToken(): Promise<string> {
  const ch = await activeChannel();
  if (!ch) throw new Error("No channel signed in. Go to Settings and click \"Add channel\".");
  const hit = cache.get(ch.id);
  if (hit && hit.expires - 60_000 > Date.now()) return hit.token;
  const client = await clientOrThrow();
  try {
    const tok = await tokenRequest({
      client_id: client.id,
      client_secret: client.secret,
      refresh_token: ch.refreshToken,
      grant_type: "refresh_token",
    });
    cache.set(ch.id, { token: tok.access_token!, expires: Date.now() + (tok.expires_in ?? 3600) * 1000 });
    return tok.access_token!;
  } catch (e) {
    throw new Error(`${(e as Error).message}. Remove "${ch.title}" in Settings and add it again.`);
  }
}

/** Calls a Google API as the active channel. Throws a readable error. */
export async function gfetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = await accessToken();
  const res = await fetch(url, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
  });
  return readJson<T>(res);
}
