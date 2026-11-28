import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const port = process.env.PORT ?? "3000";
const children: ChildProcess[] = [];

const root = fileURLToPath(new URL(".", import.meta.url));

function run(
  name: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  onLine?: (line: string) => void,
) {
  const child = spawn(process.execPath, args, {
    cwd: root,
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

let clientStarted = false;
run(
  "server",
  [
    "--watch-path=server",
    "--watch-path=common",
    "--watch-preserve-output",
    "server/server.ts",
  ],
  { PORT: port },
  (line) => {
    if (!clientStarted && line.includes("Listening")) {
      clientStarted = true;
      run("client", ["node_modules/vite/bin/vite.js", "client"], {
        PORT: port,
      });
      run("3d", ["node_modules/vite/bin/vite.js", "threejs_client"], {
        PORT: port,
      });
    }
  },
);
