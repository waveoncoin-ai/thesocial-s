import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const backend = join(root, "backend");
const frontend = join(root, "frontend");
const args = new Set(process.argv.slice(2));
if ([...args].some(arg => arg !== "--production")) {
  throw new Error("Usage: node scripts/run-local.mjs [--production]");
}
const backendEnvFile = join(backend, ".env");
if (!existsSync(backendEnvFile)) throw new Error("Run scripts/setup.ps1 or scripts/setup.sh to create backend/.env.");
const backendSettings = parseEnv(readFileSync(backendEnvFile, "utf8"));
const backendEnv = { ...backendSettings, ...process.env };
if (!backendEnv.DATABASE_URL?.trim()) throw new Error("Set DATABASE_URL in backend/.env before starting.");
const frontendEnvFile = join(frontend, ".env");
const frontendSettings = existsSync(frontendEnvFile) ? parseEnv(readFileSync(frontendEnvFile, "utf8")) : {};

const windows = process.platform === "win32";
const python = backendEnv.FOODCOURT_PYTHON || join(backend, ".venv", windows ? "Scripts" : "bin", windows ? "python.exe" : "python");
const next = join(frontend, "node_modules", "next", "dist", "bin", "next");
if (!existsSync(next) || !existsSync(python)) throw new Error("Install project dependencies with the setup script first.");
const uiPort = process.env.FRONTEND_PORT || frontendSettings.FRONTEND_PORT || "3000";
const apiPort = backendEnv.BACKEND_PORT || "8000";
const backendUrl = `http://127.0.0.1:${apiPort}`;
const frontendUrl = `http://127.0.0.1:${uiPort}`;
const hosts = [frontendUrl, `http://localhost:${uiPort}`];
const lanOrigin = process.env.FOODCOURT_LAN_ORIGIN || frontendSettings.FOODCOURT_LAN_ORIGIN;
if (lanOrigin) {
  const lan = new URL(lanOrigin);
  if (lan.protocol !== "http:" && lan.protocol !== "https:") throw new Error("The LAN origin needs an HTTP or HTTPS URL.");
  hosts.push(lan.origin);
}

const allowedOrigins = [...new Set([
  ...(backendEnv.ALLOWED_ORIGINS || "").split(",").map(origin => origin.trim()).filter(Boolean),
  ...hosts,
])];
backendEnv.ALLOWED_ORIGINS = allowedOrigins.join(",");
const frontendEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !Object.hasOwn(backendSettings, name) && name !== "DATABASE_URL" && name !== "DIRECT_URL",
  )),
  BACKEND_URL: backendUrl,
  FOODCOURT_DEV_HOSTS: [...new Set(allowedOrigins.map(origin => new URL(origin).hostname))].join(","),
};
const services = [];
function run(executable, params, cwd, env) {
  const result = spawnSync(executable, params, { cwd, env, stdio: "inherit" });
  if (result.status !== 0) throw result.error || new Error(`Command failed: ${params.join(" ")}`);
}

function stop() {
  for (const service of services) {
    if (windows && service.pid) {
      spawnSync("taskkill", ["/PID", String(service.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      service.kill();
    }
  }
}

function start(executable, params, cwd, env) {
  const child = spawn(executable, params, { cwd, env, stdio: "inherit" });
  services.push(child);
  child.once("error", err => {
    console.error(err.message);
    process.exitCode = 1;
    stop();
  });
  child.once("exit", code => {
    if (code) process.exitCode = code;
    stop();
  });
}

async function check(url) {
  const end = Date.now() + 45000;
  while (Date.now() < end) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
      if (response.ok) return;
    } catch { /* Wait for startup. */ }
    await new Promise(resolve => setTimeout(resolve, 450));
  }
  throw new Error(`Health check did not pass for ${url}`);
}

async function ensurePortFree(url, name, port) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(800) });
    if (response.status) {
      throw new Error(`${name} port ${port} is already in use by an older running process. Stop it first before restarting.`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("already in use")) throw error;
  }
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  await ensurePortFree(`${backendUrl}/api/v1/health`, "Backend", apiPort);
  run(
    python,
    [
      "-c",
      "from alembic import command; from alembic.config import Config; from app.config import settings; from app.seed import seed; settings.validate(); command.upgrade(Config('alembic.ini'), 'head'); seed()",
    ],
    backend,
    backendEnv,
  );
  if (args.has("--production")) run(process.execPath, [next, "build", "--webpack"], frontend, frontendEnv);
  const uvicornArgs = ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", apiPort];
  if (!args.has("--production")) uvicornArgs.push("--reload", "--reload-dir", "app");
  start(python, uvicornArgs, backend, backendEnv);
  start(process.execPath, [next, args.has("--production") ? "start" : "dev", "--hostname", lanOrigin ? "0.0.0.0" : "127.0.0.1", "--port", uiPort], frontend, frontendEnv);
  await check(`${backendUrl}/api/v1/health`);
  await Promise.all([
    fetch(`${backendUrl}/api/v1/storefront`, { signal: AbortSignal.timeout(8000) }).catch(() => {}),
    fetch(`${backendUrl}/api/v1/shops`, { signal: AbortSignal.timeout(8000) }).catch(() => {}),
    check(`${frontendUrl}/api/v1/health`).then(() => Promise.all([
      fetch(`${frontendUrl}/`, { signal: AbortSignal.timeout(12000) }).catch(() => {}),
      fetch(`${frontendUrl}/shops`, { signal: AbortSignal.timeout(12000) }).catch(() => {}),
    ])),
  ]);
  console.log(`Storefront  ${frontendUrl}\nShop Admin  ${frontendUrl}/vendor-admin\nSuper Admin ${frontendUrl}/super-duper-admin`);
  if (lanOrigin) console.log(`Phone URL   ${new URL(lanOrigin).origin}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
  stop();
}
