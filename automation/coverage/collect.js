// Builds the automation-coverage report: manual test cases (docs/manual-test-cases/*.csv)
// matched against the Playwright tests that carry their id as a tag, e.g.
//   test("logout ends the session", { tag: ["@TC-AUTH-012"] }, async ({ page }) => { ... });
//
// Sources, all read fresh on every call:
//   - the manual cases          docs/manual-test-cases/*.csv (+ README.md for Jira keys and sheet links)
//   - the automated tests       `playwright test --list --reporter=json` (no browser, no app needed)
//   - the last test run         test-results/results.json (written by the json reporter), if present
//   - manual-only decisions     coverage/manual-only.json
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const AUTOMATION_DIR = resolve(here, "..");
export const CASES_DIR = resolve(AUTOMATION_DIR, "../docs/manual-test-cases");
export const RESULTS_FILE = join(AUTOMATION_DIR, "test-results", "results.json");
const MANUAL_ONLY_FILE = join(here, "manual-only.json");
const TC_ID = /^TC-[A-Z]+-\d{3}$/;
const LAYERS = { api: "API", ui: "UI", behaviour: "Behaviour" };

/** RFC 4180 CSV: quoted fields may hold commas, quotes ("") and line breaks. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const [header, ...body] = rows.filter((r) => r.some((v) => v.trim() !== ""));
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.replace(/^\uFEFF/, "").trim(), (r[i] ?? "").trim()])));
}

/** Jira task and Google Sheet link per CSV file, from the table in docs/manual-test-cases/README.md. */
function readModuleIndex() {
  const index = {};
  const readme = join(CASES_DIR, "README.md");
  if (!existsSync(readme)) return index;
  for (const line of readFileSync(readme, "utf8").split(/\r?\n/)) {
    const cells = line.split("|").map((c) => c.trim());
    const file = cells[2]?.match(/\(([^)]+\.csv)\)/)?.[1];
    if (!file) continue;
    index[file] = { jira: cells[4] || null, stories: cells[5] || null, sheet: cells[6]?.match(/\((https?:[^)]+)\)/)?.[1] ?? null };
  }
  return index;
}

function readManualOnly() {
  if (!existsSync(MANUAL_ONLY_FILE)) return {};
  return JSON.parse(readFileSync(MANUAL_ONLY_FILE, "utf8")).cases ?? {};
}

/** Every spec in a Playwright JSON report (list or run), flattened, with its describe path. */
function flattenSpecs(suites, parents = []) {
  const out = [];
  for (const suite of suites ?? []) {
    const path = [...parents, suite.title];
    // The top-level suite is the file itself; only describe() blocks belong in the title path.
    for (const spec of suite.specs ?? []) out.push({ ...spec, describe: path.filter((t) => t && !/\.(spec|test)\.[cm]?[jt]s$/.test(t)) });
    out.push(...flattenSpecs(suite.suites, path));
  }
  return out;
}

const tcTags = (tags) => (tags ?? []).map((t) => t.replace(/^@/, "")).filter((t) => TC_ID.test(t));
const runKey = (spec, project) => `${spec.id}|${project}`;

function listTests() {
  const cli = join(AUTOMATION_DIR, "node_modules", "@playwright", "test", "cli.js");
  if (!existsSync(cli)) {
    return Promise.reject(new Error("Playwright is not installed. Run `npm ci` in the automation folder (or `make automation-install`)."));
  }
  const env = { ...process.env };
  delete env.PLAYWRIGHT_JSON_OUTPUT_NAME; // keep the report on stdout
  return new Promise((ok, fail) => {
    execFile(process.execPath, [cli, "test", "--list", "--reporter=json"], { cwd: AUTOMATION_DIR, env, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        try {
          const report = JSON.parse(stdout);
          if (report.errors?.length) return fail(new Error(report.errors.map((e) => e.message).join("\n")));
          ok(report);
        } catch {
          fail(new Error(`Could not list the Playwright tests.\n${stderr || error?.message || stdout}`.trim()));
        }
      });
  });
}

/** Outcome of each test in the last run: passed | failed | flaky | skipped. */
function readLastRun() {
  if (!existsSync(RESULTS_FILE)) return null;
  try {
    const report = JSON.parse(readFileSync(RESULTS_FILE, "utf8"));
    const outcomes = new Map();
    for (const spec of flattenSpecs(report.suites)) {
      for (const t of spec.tests ?? []) {
        const outcome = { expected: "passed", unexpected: "failed", flaky: "flaky", skipped: "skipped" }[t.status] ?? "skipped";
        outcomes.set(runKey(spec, t.projectName), outcome);
      }
    }
    const s = report.stats ?? {};
    return {
      startTime: s.startTime ?? statSync(RESULTS_FILE).mtime.toISOString(),
      durationMs: Math.round(s.duration ?? 0),
      passed: s.expected ?? 0, failed: s.unexpected ?? 0, flaky: s.flaky ?? 0, skipped: s.skipped ?? 0,
      outcomes,
    };
  } catch {
    return null;
  }
}

const pct = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);

function summarise(cases) {
  const count = (status) => cases.filter((c) => c.automation === status).length;
  const total = cases.length;
  const automated = count("automated");
  const manualOnly = count("manual-only");
  const automatable = total - manualOnly;
  const run = cases.filter((c) => c.automation === "automated").map((c) => c.lastRun);
  return {
    total, automated, notAutomated: count("not-automated"), manualOnly, automatable,
    coveragePct: pct(automated, total),
    automatableCoveragePct: pct(automated, automatable),
    lastRun: {
      passed: run.filter((r) => r === "passed").length,
      failed: run.filter((r) => r === "failed").length,
      flaky: run.filter((r) => r === "flaky").length,
      notRun: run.filter((r) => r === "not-run" || r === "skipped").length,
    },
  };
}

export async function collectCoverage() {
  const manualOnly = readManualOnly();
  const moduleIndex = readModuleIndex();
  const [list, lastRun] = [await listTests(), readLastRun()];

  // Automated tests, one entry per (spec, project).
  const tests = [];
  for (const spec of flattenSpecs(list.suites)) {
    for (const t of spec.tests ?? []) {
      tests.push({
        title: [...spec.describe, spec.title].join(" › "),
        file: `tests/${spec.file}`,
        line: spec.line,
        project: t.projectName,
        layer: LAYERS[t.projectName] ?? t.projectName,
        tags: tcTags(spec.tags),
        lastRun: lastRun ? lastRun.outcomes.get(runKey(spec, t.projectName)) ?? "not-run" : "not-run",
      });
    }
  }
  const byTag = new Map();
  for (const t of tests) for (const id of t.tags) byTag.set(id, [...(byTag.get(id) ?? []), t]);

  // Manual cases, module by module.
  const knownIds = new Set();
  const modules = [];
  for (const file of readdirSync(CASES_DIR).filter((f) => /^\d+-.*\.csv$/.test(f)).sort()) {
    const rows = parseCsv(readFileSync(join(CASES_DIR, file), "utf8")).filter((r) => r["Test Case ID"]);
    const cases = rows.map((r) => {
      const id = r["Test Case ID"];
      knownIds.add(id);
      const linked = byTag.get(id) ?? [];
      const automation = linked.length ? "automated" : manualOnly[id] ? "manual-only" : "not-automated";
      // A case is as healthy as its worst automated test.
      const order = ["failed", "flaky", "not-run", "skipped", "passed"];
      const worst = linked.map((t) => t.lastRun).sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
      return {
        id, title: r.Title, priority: r.Priority || "—", type: r.Type || "—", story: r["Related Story"] || null,
        manualStatus: r.Status || "Not Run",
        automation,
        manualOnlyReason: automation === "manual-only" ? manualOnly[id] : null,
        layers: [...new Set(linked.map((t) => t.layer))],
        tests: linked.map(({ title, file: f, line, layer, lastRun: lr }) => ({ title, file: f, line, layer, lastRun: lr })),
        lastRun: linked.length ? worst : null,
      };
    });
    const number = file.slice(0, 2);
    modules.push({
      number,
      name: rows[0]?.Module ?? file.replace(/^\d+-|\.csv$/g, ""),
      file: `docs/manual-test-cases/${file}`,
      jira: moduleIndex[file]?.jira ?? null,
      sheet: moduleIndex[file]?.sheet ?? null,
      ...summarise(cases),
      cases,
    });
  }

  const allCases = modules.flatMap((m) => m.cases);
  const byPriority = ["High", "Medium", "Low"].map((p) => ({ priority: p, ...summarise(allCases.filter((c) => c.priority === p)) }));
  const byLayer = Object.values(LAYERS).map((layer) => ({
    layer,
    tests: tests.filter((t) => t.layer === layer).length,
    cases: allCases.filter((c) => c.layers.includes(layer)).length,
  }));

  return {
    generatedAt: new Date().toISOString(),
    totals: summarise(allCases),
    byPriority,
    byLayer,
    automatedTests: {
      total: tests.length,
      traced: tests.filter((t) => t.tags.length).length,
    },
    lastRun: lastRun && { startTime: lastRun.startTime, durationMs: lastRun.durationMs, passed: lastRun.passed, failed: lastRun.failed, flaky: lastRun.flaky, skipped: lastRun.skipped },
    modules,
    // Housekeeping: tests that no manual case points to, and tags that point to no case.
    untracedTests: tests.filter((t) => !t.tags.length).map(({ title, file, line, layer }) => ({ title, file, line, layer })),
    unknownTags: [...byTag.entries()].filter(([id]) => !knownIds.has(id))
      .map(([id, ts]) => ({ id, tests: ts.map((t) => `${t.file}:${t.line}`) })),
    staleManualOnly: Object.keys(manualOnly).filter((id) => byTag.has(id) || !knownIds.has(id)),
  };
}
