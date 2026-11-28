// Runs the user's own Claude Code CLI (claude.exe) in headless mode.
// It uses the user's existing Claude subscription login, so no API key is needed.
import { app } from "electron";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Finds claude.exe: PATH first, then the default install folder. */
export function findClaude(): string | undefined {
  const names = process.platform === "win32" ? ["claude.exe"] : ["claude"];
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  dirs.push(path.join(os.homedir(), ".local", "bin"));
  for (const dir of dirs) {
    for (const n of names) {
      const p = path.join(dir, n);
      try {
        if (fs.statSync(p).isFile()) return p;
      } catch {
        /* not here */
      }
    }
  }
  return undefined;
}

/** Environment for the child process: no API key, so Claude Code uses the subscription login. */
function childEnv() {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  return env;
}

export function claudeVersion(): Promise<{ path: string; version: string }> {
  const exe = findClaude();
  if (!exe) return Promise.reject(new Error(notFound()));
  return new Promise((resolve, reject) => {
    execFile(exe, ["--version"], { timeout: 20_000, env: childEnv(), windowsHide: true }, (err, stdout) => {
      if (err) reject(new Error(`Claude Code did not start: ${err.message}`));
      else resolve({ path: exe, version: stdout.trim() });
    });
  });
}

const notFound = () =>
  "Claude Code (claude.exe) was not found. Install it from https://claude.com/claude-code and log in once by running \"claude\" in a terminal.";

interface CliResult {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  structured_output?: unknown;
  usage?: { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };
}

/**
 * Sends one prompt and returns JSON that matches `schema`.
 * No tools, no MCP servers, no settings/hooks, no saved session.
 */
export async function runClaudeCode(opts: {
  system: string;
  prompt: string;
  schema: object;
  model: string;
  effort: "low" | "medium" | "high";
  timeoutMs?: number;
}): Promise<{ data: unknown; inputTokens: number; outputTokens: number }> {
  const exe = findClaude();
  if (!exe) throw new Error(notFound());

  // Empty work folder, so no project files or CLAUDE.md from elsewhere are loaded.
  const cwd = path.join(app.getPath("temp"), "tubehelper-ai");
  fs.mkdirSync(cwd, { recursive: true });

  const args = [
    "-p",
    "--output-format", "json",
    "--json-schema", JSON.stringify(opts.schema),
    "--system-prompt", opts.system,
    "--tools", "",
    "--model", opts.model,
    "--effort", opts.effort,
    "--no-session-persistence",
    "--strict-mcp-config",
    "--setting-sources", "",
    "--disable-slash-commands",
  ];

  const out = await new Promise<string>((resolve, reject) => {
    const child = spawn(exe, args, { cwd, env: childEnv(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Claude Code took too long (over 5 minutes). Try again."));
    }, opts.timeoutMs ?? 5 * 60_000);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`Claude Code did not start: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (stdout.trim()) resolve(stdout);
      else reject(new Error(`Claude Code stopped (code ${code}). ${stderr.trim().slice(0, 400)}`));
    });
    // The prompt goes in through stdin, so it has no command-line length limit.
    child.stdin.end(opts.prompt, "utf8");
  });

  let res: CliResult;
  try {
    res = JSON.parse(out.trim().split(/\r?\n/).pop() ?? "") as CliResult;
  } catch {
    throw new Error(`Claude Code gave an answer that could not be read: ${out.slice(0, 300)}`);
  }
  if (res.is_error || res.subtype !== "success") {
    const why = (res.result || res.subtype || "unknown error").slice(0, 400);
    const login = /log ?in|auth|credential|401/i.test(why) ? ' Open a terminal, run "claude", and log in again.' : "";
    throw new Error(`Claude Code error: ${why}.${login}`);
  }
  if (res.structured_output === undefined) throw new Error("Claude Code did not return structured data. Try again.");

  const u = res.usage ?? {};
  return {
    data: res.structured_output,
    inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
    outputTokens: u.output_tokens ?? 0,
  };
}
