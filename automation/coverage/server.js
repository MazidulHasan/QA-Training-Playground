// Serves the automation-coverage dashboard. Every refresh rescans the manual cases,
// the Playwright tests and the last run, so the page always shows the working tree.
//
//   npm run coverage:dashboard            http://localhost:4400
//   COVERAGE_PORT=5000 npm run coverage:dashboard
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectCoverage } from "./collect.js";

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.COVERAGE_PORT ?? 4400);
const host = process.env.COVERAGE_HOST ?? "127.0.0.1";

const send = (res, status, type, body) => {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
};

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  try {
    if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      // Read on each request so edits to the page show up without a restart.
      return send(res, 200, "text/html; charset=utf-8", readFileSync(join(here, "dashboard.html")));
    }
    if (req.method === "GET" && pathname === "/api/coverage") {
      return send(res, 200, "application/json; charset=utf-8", JSON.stringify(await collectCoverage()));
    }
    return send(res, 404, "text/plain; charset=utf-8", "Not found");
  } catch (error) {
    return send(res, 500, "application/json; charset=utf-8", JSON.stringify({ error: error.message }));
  }
}).listen(port, host, () => {
  console.log(`Automation coverage dashboard: http://${host === "0.0.0.0" ? "localhost" : host}:${port}`);
  console.log("Press Ctrl+C to stop.");
});
