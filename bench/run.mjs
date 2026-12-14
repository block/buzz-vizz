// node bench/run.mjs [path to Chrome or Chromium]
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";

const chrome = process.argv[2] ?? (process.platform === "darwin"
  ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "chromium");
const dir = mkdtempSync(join(tmpdir(), "buzz-vizz-"));
try {
  await build({
    configFile: false,
    logLevel: "error",
    oxc: { jsx: { runtime: "classic" } },
    build: {
      outDir: dir,
      emptyOutDir: false,
      lib: { entry: "bench/browser.js", name: "bench", formats: ["iife"], fileName: () => "bench.js" },
    },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  });
  const page = join(dir, "index.html");
  writeFileSync(page, '<!doctype html><body><script src="bench.js"></script>');
  const dom = execFileSync(chrome, [
    "--headless", "--disable-gpu", "--no-first-run", "--disable-background-networking",
    "--user-data-dir=" + join(dir, "profile"), "--dump-dom", pathToFileURL(page).href,
  ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 });
  const report = dom.match(/<pre>(.*?)<\/pre>/s)?.[1];
  if (!report) throw new Error(dom.slice(0, 500));
  console.log(report);
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

// Exercise onLive in Node with disk, credentials, transport and timers stubbed.
const src = readFileSync("src/firehose-worker.cjs", "utf8");
const load = new Function("require", "process", "onCommand", "emit", "setTimeout",
  src + "\nreturn firehose;");
const worker = load(() => ({ existsSync: () => false, join: () => "", homedir: () => "" }),
  { env: {} }, () => {}, () => {}, () => 0);
const samples = [];
for (let run = 0; run < 6; run++) {
  const batch = Array.from({ length: 50000 }, (_, i) => ({
    id: (run * 50000 + i).toString(16).padStart(64, "0"), kind: 9, content: "hello",
  }));
  const start = performance.now();
  for (const event of batch) worker.onLive(event);
  if (run) samples.push(performance.now() - start);
}
console.log("Worker median ms / 50k after warmup", samples.sort((a, b) => a - b)[2].toFixed(2));
