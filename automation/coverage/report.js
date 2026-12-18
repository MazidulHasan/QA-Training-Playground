// Prints the automation-coverage summary in the terminal (and for CI).
//
//   npm run coverage                         table per module
//   npm run coverage -- --json coverage.json also write the full report as JSON
//   npm run coverage -- --min 40             exit 1 when overall coverage is below 40 %
import { writeFileSync } from "node:fs";
import { collectCoverage } from "./collect.js";

const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const report = await collectCoverage().catch((error) => {
  console.error(error.message);
  process.exit(2);
});

const bar = (pct, width = 20) => "█".repeat(Math.round((pct / 100) * width)).padEnd(width, "·");
const rows = report.modules.map((m) => ({
  Module: `${m.number} ${m.name}`,
  Cases: m.total,
  Automated: m.automated,
  "Manual only": m.manualOnly,
  Coverage: `${bar(m.coveragePct)} ${m.coveragePct.toFixed(1)}%`,
}));
console.log("\nAutomation coverage of the manual test cases\n");
console.table(rows);
const t = report.totals;
console.log(`Overall: ${t.automated} of ${t.total} cases automated (${t.coveragePct}%); ` +
  `${t.automatableCoveragePct}% of the ${t.automatable} automatable cases.`);
console.log(`By priority: ${report.byPriority.map((p) => `${p.priority} ${p.coveragePct}%`).join(" · ")}`);
console.log(`Automated tests: ${report.automatedTests.total} (${report.automatedTests.traced} linked to a case, ` +
  `${report.untracedTests.length} without a TC tag)`);
if (report.unknownTags.length) console.warn(`Tags that match no manual case: ${report.unknownTags.map((u) => u.id).join(", ")}`);
if (report.staleManualOnly.length) console.warn(`manual-only.json lists automated or unknown cases: ${report.staleManualOnly.join(", ")}`);

const out = option("--json");
if (out) {
  writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(`Wrote ${out}`);
}
const min = option("--min");
if (min !== undefined && t.coveragePct < Number(min)) {
  console.error(`Coverage ${t.coveragePct}% is below the minimum of ${min}%.`);
  process.exit(1);
}
