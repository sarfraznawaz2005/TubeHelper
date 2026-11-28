// Dev mode: compiles the main process, starts the Vite dev server (live reload for the screens),
// then opens Electron. Used by run.bat / `npm run dev`. No production build.
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);

const tsc = path.join(root, "node_modules", "typescript", "bin", "tsc");
console.log("Compiling main process...");
const r = spawnSync(process.execPath, [tsc, "-p", "tsconfig.main.json"], { stdio: "inherit" });
if (r.status !== 0) process.exit(r.status ?? 1);

// Recompile main-process code on change. Restart run.bat to load those changes.
const watcher = spawn(process.execPath, [tsc, "-p", "tsconfig.main.json", "--watch", "--preserveWatchOutput"], {
  stdio: ["ignore", "ignore", "inherit"],
});

const server = await createServer({ configFile: path.join(root, "vite.config.mts") });
await server.listen();
const url = server.resolvedUrls?.local?.[0];
if (!url) throw new Error("Vite dev server did not start.");
console.log(`Screens served from ${url} (live reload is on)`);

const electron = (await import("electron")).default; // path to electron.exe
const app = spawn(electron, [".", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, TUBEHELPER_DEV_URL: url },
});

const stop = async (code) => {
  watcher.kill();
  await server.close();
  process.exit(code ?? 0);
};
app.on("exit", (code) => void stop(code));
process.on("SIGINT", () => app.kill());
