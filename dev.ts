import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const port = process.env.PORT ?? "3000";
const children: ChildProcess[] = [];

function run(name: string, script: string, env: NodeJS.ProcessEnv, onLine?: (line: string) => void) {
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  for (const stream of [child.stdout!, child.stderr!]) {
    createInterface({ input: stream }).on("line", (line) => {
      console.log(`[${name}] ${line}`);
      onLine?.(line);
    });
  }
  child.on("exit", (code) => {
    console.log(`[${name}] exited (${code ?? "signal"})`);
    shutdown(code ?? 0);
  });
}

let stopping = false;
function shutdown(code: number) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill();
  process.exitCode = code;
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

const vite = fileURLToPath(new URL("./node_modules/vite/bin/vite.js", import.meta.url));

let clientStarted = false;
run("server", "server.ts", { PORT: port }, (line) => {
  if (!clientStarted && line.includes("Listening")) {
    clientStarted = true;
    run("client", vite, { PORT: port });
  }
});
