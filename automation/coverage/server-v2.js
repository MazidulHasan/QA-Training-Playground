// Automation coverage dashboard, version 2.
//
//   npm run coverage:v2   (repo root)   or   make coverage-dashboard-v2   →  http://localhost:4401
//
// Version 1 (server.js, dashboard.html) is unchanged. Version 2 adds the QA agent kit:
//   GET  /                 the v2 page
//   GET  /api/coverage     instant recount: manual cases vs tagged Playwright tests (no AI)
//   *    /agent/...        forwarded to the kit's control-panel server (scripts/ui-server.js),
//                          which runs the /qa-* slash commands with the Claude Code CLI.
//                          The kit server is started on demand on its own port (QA_V2_KIT_PORT,
//                          default 4322), so it never collides with a control panel you opened
//                          yourself with `npm run qa:ui` (4321) or one from another project.
//
// Like the kit server, this listens on 127.0.0.1 only and refuses POSTs from other web pages:
// a forwarded run can edit files and commit, so a foreign page must never be able to start one.
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectCoverage } from "./collect.js";

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(here, "..", "..");
const port = Number(process.env.COVERAGE_V2_PORT ?? 4401);
const kitPort = Number(process.env.QA_V2_KIT_PORT ?? 4322);
const KIT_HOST = `127.0.0.1:${kitPort}`;

const send = (res, status, type, body) => {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(body);
};
const json = (res, status, body) => send(res, status, "application/json; charset=utf-8", JSON.stringify(body));

function sameOrigin(req) {
  const host = req.headers.host || "";
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return false;
  if (req.method === "GET" || req.method === "HEAD") return true;
  return req.headers.origin === `http://${host}`;
}

// ---- The kit server: reuse a running one, or start it -----------------------------------------
let kitChild = null;
let kitStarting = null;

const samePath = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();

// "ours" = a kit server for THIS repository; "foreign" = something else answers on the port.
function pingKit() {
  return new Promise((ok) => {
    const r = request({ host: "127.0.0.1", port: kitPort, path: "/api/state", headers: { host: KIT_HOST }, timeout: 3000 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { body += c; });
      res.on("end", () => {
        try { ok(samePath(JSON.parse(body).root, REPO_ROOT) ? "ours" : "foreign"); } catch { ok("foreign"); }
      });
    });
    r.on("error", () => ok("none"));
    r.on("timeout", () => { r.destroy(); ok("none"); });
    r.end();
  });
}

async function ensureKit() {
  const found = await pingKit();
  if (found === "ours") return;
  if (found === "foreign") {
    throw new Error(`Port ${kitPort} is used by another program or by the QA agent of a different folder. Set QA_V2_KIT_PORT to a free port and restart.`);
  }
  if (!kitStarting) {
    kitStarting = (async () => {
      console.log(`Starting the QA agent server (scripts/ui-server.js) on port ${kitPort}…`);
      kitChild = spawn(process.execPath, ["scripts/ui-server.js", "--port", String(kitPort), "--no-open"], {
        cwd: REPO_ROOT, stdio: ["ignore", "inherit", "inherit"], windowsHide: true,
      });
      kitChild.on("exit", (code) => { console.log(`QA agent server stopped (exit ${code}).`); kitChild = null; });
      for (let i = 0; i < 40; i += 1) {
        if ((await pingKit()) === "ours") return;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error("The QA agent server did not start. Run `npm install` in the repo root, then `node scripts/doctor.js`.");
    })().finally(() => { kitStarting = null; });
  }
  await kitStarting;
}

// Forward /agent/<path> to the kit server. Host and Origin are rewritten to the kit's own, which is
// safe only because sameOrigin() has already accepted the request for this server.
function forward(req, res, path) {
  const headers = { ...req.headers, host: KIT_HOST };
  if (req.headers.origin) headers.origin = `http://${KIT_HOST}`;
  delete headers.referer;
  const upstream = request({ host: "127.0.0.1", port: kitPort, method: req.method, path, headers }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res); // also streams the run's server-sent events as they arrive
  });
  upstream.on("error", (e) => { if (!res.headersSent) json(res, 502, { error: `QA agent server: ${e.message}` }); else res.end(); });
  // The browser went away (e.g. closed the live log) before the answer finished: drop the upstream call.
  // (req "close" fires as soon as the request body is read, so it must not be used for this.)
  res.on("close", () => { if (!res.writableEnded) upstream.destroy(); });
  req.pipe(upstream);
}

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (!sameOrigin(req)) return json(res, 403, { error: "Forbidden" });
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return send(res, 200, "text/html; charset=utf-8", readFileSync(join(here, "dashboard-v2.html")));
    }
    if (req.method === "GET" && url.pathname === "/api/coverage") {
      return json(res, 200, await collectCoverage());
    }
    if (url.pathname.startsWith("/agent/")) {
      await ensureKit();
      return forward(req, res, url.pathname.slice("/agent".length) + url.search);
    }
    return send(res, 404, "text/plain; charset=utf-8", "Not found");
  } catch (error) {
    return json(res, 500, { error: error.message });
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`Automation coverage dashboard v2: http://127.0.0.1:${port}`);
  console.log("Press Ctrl+C to stop.");
});

const shutdown = () => { kitChild?.kill(); process.exit(0); };
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
