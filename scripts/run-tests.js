#!/usr/bin/env node
// Run Playwright tests in the target repo against staging and record evidence.
//   node scripts/run-tests.js <feature> [--files "tests/a.spec.ts,tests/b.spec.ts"] [--grep "regex"] [--project chromium] [--list-only]
//
// - Loads .env (STAGING_URL etc.) and exports STAGING_URL as BASE_URL if BASE_URL is unset.
// - Uses the JSON reporter; maps each result to an inventory asset_id (<file>::<describe > title>).
// - Writes data/executions/runs/<run_id>.json, updates data/executions/latest-by-asset.json,
//   and appends the run to data/features/<feature>/executions.json.
// --list-only runs `playwright test --list` (compile/discovery check, no browser, no app).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadConfig, abs, rel, readJson, writeJson, loadEnvFile, positional, arg, fail, nowIso, timestampForPath, featureFile, EXECUTIONS_DIR, ROOT, ensureDir } from './lib/common.js';

const feature = positional(0);
if (!feature) fail('usage: node scripts/run-tests.js <feature> [--files a,b] [--grep re] [--project name] [--list-only]');
const config = loadConfig();
if (config.execution?.enabled === false) fail('execution is disabled in config.execution.enabled');
const repo = abs(config.automation?.local_path || 'workspace/repo');
if (!fs.existsSync(repo)) fail(`repo not found at ${rel(repo)}; run node scripts/repo.js sync`);

const listOnly = Boolean(arg('list-only'));
const runId = `${timestampForPath()}${listOnly ? '-list' : ''}`;
const rawDir = ensureDir(path.join(EXECUTIONS_DIR, 'raw'));
const reportFile = path.join(rawDir, `${runId}.json`);

const dotenv = loadEnvFile(path.join(ROOT, config.execution?.env_file || '.env'));
const env = { ...process.env, ...dotenv, PLAYWRIGHT_JSON_OUTPUT_NAME: reportFile, CI: '1' };
if (env.STAGING_URL && !env.BASE_URL) env.BASE_URL = env.STAGING_URL;

const files = arg('files') ? String(arg('files')).split(',').map((s) => s.trim()).filter(Boolean) : [];
const args = [...files, '--reporter=json'];
if (listOnly) args.push('--list');
if (arg('grep')) args.push('--grep', String(arg('grep')));
if (arg('project')) args.push('--project', String(arg('project')));

const base = (config.execution?.test_command || 'npx playwright test');
const quoted = args.map((a) => (/[\s"|&<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(' ');
const command = `${base} ${quoted}`;
console.log(`> (in ${rel(repo)}) ${command}${env.BASE_URL ? `   [BASE_URL=${env.BASE_URL}]` : '   [BASE_URL not set]'}`);
const started = Date.now();
const proc = spawnSync(command, { cwd: repo, env, shell: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: (config.execution?.timeout_minutes || 30) * 60000 });
const durationMs = Date.now() - started;

let report = null;
if (fs.existsSync(reportFile)) {
  try { report = JSON.parse(fs.readFileSync(reportFile, 'utf8')); } catch { /* fall through */ }
}
if (!report && proc.stdout) {
  const i = proc.stdout.indexOf('{');
  try { report = JSON.parse(proc.stdout.slice(i)); fs.writeFileSync(reportFile, proc.stdout.slice(i)); } catch { /* not JSON */ }
}
if (!report) {
  console.error((proc.stderr || '').slice(-4000));
  console.error((proc.stdout || '').slice(-4000));
  fail(`Playwright did not produce a JSON report (exit ${proc.status}). Is the repo installed? Try: node scripts/repo.js install`);
}

const rootDir = report.config?.rootDir || repo;
const results = [];
function walkSuites(suites, describes = []) {
  for (const s of suites || []) {
    const isFileSuite = !describes.length && s.file && s.title === s.file;
    const nextDescribes = isFileSuite ? [] : [...describes, s.title].filter(Boolean);
    for (const spec of s.specs || []) {
      const fileRel = path.relative(repo, path.resolve(rootDir, spec.file || s.file)).split(path.sep).join('/');
      const fullTitle = [...nextDescribes, spec.title].join(' > ');
      const perProject = (spec.tests || []).map((t) => {
        const last = (t.results || [])[t.results.length - 1] || {};
        const status = { expected: 'passed', unexpected: 'failed', flaky: 'flaky', skipped: 'skipped' }[t.status] || last.status || 'unknown';
        return {
          project: t.projectName,
          status,
          duration_ms: last.duration,
          retries: (t.results || []).length - 1,
          error: last.error?.message ? last.error.message.replace(/\u001b\[[0-9;]*m/g, '').slice(0, 1500) : null,
          attachments: (last.attachments || []).filter((a) => a.path).map((a) => ({ name: a.name, path: a.path })),
        };
      });
      const agg = listOnly ? 'listed'
        : perProject.some((p) => p.status === 'failed') ? 'failed'
          : perProject.some((p) => p.status === 'flaky') ? 'flaky'
            : perProject.length && perProject.every((p) => p.status === 'skipped') ? 'skipped'
              : perProject.length ? 'passed' : 'unknown';
      results.push({ asset_id: `${fileRel}::${fullTitle}`, file: fileRel, full_title: fullTitle, line: spec.line, status: agg, projects: perProject });
    }
    walkSuites(s.suites, nextDescribes);
  }
}
walkSuites(report.suites);

const summary = {
  run_id: runId,
  feature,
  at: nowIso(),
  list_only: listOnly,
  command,
  base_url: env.BASE_URL || null,
  exit_code: proc.status,
  duration_ms: durationMs,
  totals: results.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a; }, {}),
  load_errors: (report.errors || []).map((e) => (e.message || '').replace(/\u001b\[[0-9;]*m/g, '').slice(0, 1500)),
  raw_report: rel(reportFile),
  results,
};

writeJson(path.join(EXECUTIONS_DIR, 'runs', `${runId}.json`), summary);
if (!listOnly) {
  const latestFile = path.join(EXECUTIONS_DIR, 'latest-by-asset.json');
  const latest = readJson(latestFile, {});
  for (const r of results) {
    if (r.status === 'unknown') continue;
    latest[r.asset_id] = { status: r.status, at: summary.at, run_id: runId, error: r.projects.find((p) => p.error)?.error || null };
  }
  writeJson(latestFile, latest);
}
const featExec = readJson(featureFile(feature, 'executions.json'), { runs: [] });
featExec.runs.push({ run_id: runId, at: summary.at, list_only: listOnly, base_url: summary.base_url, totals: summary.totals, load_errors: summary.load_errors, file: rel(path.join(EXECUTIONS_DIR, 'runs', `${runId}.json`)) });
writeJson(featureFile(feature, 'executions.json'), featExec);

console.log(`Run ${runId}: ${JSON.stringify(summary.totals)} in ${Math.round(durationMs / 1000)}s (exit ${proc.status})`);
if (summary.load_errors.length) console.log(`Load/compile errors:\n${summary.load_errors.join('\n---\n')}`);
for (const r of results.filter((x) => x.status === 'failed')) {
  console.log(`FAILED ${r.asset_id}\n  ${(r.projects.find((p) => p.error)?.error || '').split('\n').slice(0, 6).join('\n  ')}`);
}
console.log(`Details: ${rel(path.join(EXECUTIONS_DIR, 'runs', `${runId}.json`))}`);
