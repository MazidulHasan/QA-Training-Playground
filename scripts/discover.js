#!/usr/bin/env node
// Build the test inventory from scratch on every run.
//   node scripts/discover.js            -> data/inventory/inventory.json (+ summary on stdout)
//   node scripts/discover.js --json     -> print the summary as JSON
//
// Sources:
//   1. Excel / CSV files under config.manual_tests.excel.paths  (re-read every run)
//   2. data/inventory/external/sheets/*.csv|xlsx                 (Google Sheets exported by the discovery agent)
//   3. data/inventory/external/*.json                            (Jira/Xray/Zephyr cases normalized by the agent)
//   4. The automation repo at config.automation.local_path       (Playwright + Postman, AST scan)
//
// Nothing is ever deleted: cases that disappear from a source stay in
// data/knowledge/test-case-registry.json with present=false.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig, abs, rel, readJson, writeJson, walk, nowIso, arg, INVENTORY_DIR, EXTERNAL_DIR, KNOWLEDGE_DIR, EXECUTIONS_DIR, normalizeLifecycle } from './lib/common.js';
import { readAllManualTests } from './lib/excel.js';
import { scanRepository } from './lib/automation-scan.js';

const config = loadConfig();
const inventoryFile = path.join(INVENTORY_DIR, 'inventory.json');
const registryFile = path.join(KNOWLEDGE_DIR, 'test-case-registry.json');
const previous = readJson(inventoryFile, null);

// 1+2. Spreadsheets (local Excel + exported Google Sheets)
const sheetsExportDir = path.join(EXTERNAL_DIR, 'sheets');
const manual = await readAllManualTests(config, fs.existsSync(sheetsExportDir) ? [rel(sheetsExportDir)] : []);

// 3. External normalized JSON (Jira / Xray / Zephyr / anything already in the universal format)
const externalCases = [];
const externalErrors = [];
if (fs.existsSync(EXTERNAL_DIR)) {
  for (const f of walk(EXTERNAL_DIR, { filter: (p) => p.endsWith('.json') && !p.includes(`${path.sep}sheets${path.sep}`) })) {
    try {
      const j = readJson(f);
      const list = Array.isArray(j) ? j : j.cases || [];
      for (const c of list) {
        if (!c.test_case_id) { externalErrors.push({ file: rel(f), error: 'case without test_case_id skipped' }); continue; }
        externalCases.push({
          ...c,
          uid: c.uid || `${rel(f)}::${c.test_case_id}`,
          source: { type: c.source?.type || 'jira', file: rel(f), ...(c.source || {}) },
          steps: c.steps || [],
          preconditions: c.preconditions || [],
          requirement_refs: c.requirement_refs || c.requirement_ids || [],
          automation: { status: 'unknown', asset_ids: [], ...(c.automation || {}) },
          lifecycle_status: normalizeLifecycle(c.lifecycle_status),
        });
      }
    } catch (e) {
      externalErrors.push({ file: rel(f), error: e.message });
    }
  }
}

const allCases = [...manual.cases, ...externalCases];

// 4. Automation repository
const repoPath = abs(config.automation?.local_path || 'workspace/repo');
let automation = { repo_path: rel(repoPath), available: false, assets: [], support: [], hooks: [], errors: [], conventions: {} };
if (fs.existsSync(repoPath)) {
  const scan = scanRepository(repoPath, config);
  let commit = null, branch = null;
  try {
    commit = execFileSync('git', ['-C', repoPath, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    branch = execFileSync('git', ['-C', repoPath, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { /* not a git repo */ }
  automation = { repo_path: rel(repoPath), available: true, commit, branch, ...scan };
}

// Latest execution result per automation asset (from scripts/run-tests.js history)
const latestRuns = readJson(path.join(EXECUTIONS_DIR, 'latest-by-asset.json'), {});
for (const a of automation.assets) {
  const r = latestRuns[a.asset_id];
  a.execution = r ? { status: r.status, at: r.at, run_id: r.run_id, error: r.error || null } : null;
  a.automation_status = a.modifiers?.includes('skip') || a.modifiers?.includes('fixme')
    ? 'blocked'
    : r ? ({ passed: 'passed', failed: 'failed', timedOut: 'failed', interrupted: 'blocked', skipped: 'blocked', flaky: 'passed' }[r.status] || 'executed')
      : 'implemented';
}

// Deterministic manual <-> automation links: a test that names a manual case ID.
const caseIds = new Map(allCases.map((c) => [String(c.test_case_id).toLowerCase(), c]));
for (const a of automation.assets) {
  const hay = `${a.full_title} ${a.comments || ''} ${(a.tags || []).join(' ')} ${(a.annotations || []).join(' ')}`;
  // IDs may have several parts (TC-AUTH-012) as well as the simple form (TC-101, SPEND_7).
  const tokens = hay.match(/[A-Za-z][A-Za-z0-9_]*(?:-[A-Za-z0-9_]+)*[-_]\d+/g) || [];
  a.linked_case_ids = [];
  for (const t of tokens) {
    // Try the whole token, then each shorter tail that starts after a - or _ (longest first),
    // so "foo-TC-AUTH-012" still finds TC-AUTH-012 and "TC-101" still finds TC-101.
    let c = null;
    for (let i = 0; i < t.length && !c; i += 1) {
      if (i === 0 || t[i - 1] === '-' || t[i - 1] === '_') c = caseIds.get(t.slice(i).toLowerCase()) || null;
    }
    if (c && !a.linked_case_ids.includes(c.test_case_id)) {
      c.automation.asset_ids.push(a.asset_id);
      a.linked_case_ids.push(c.test_case_id);
    }
  }
}

// Duplicates
const byId = {};
const byFp = {};
for (const c of allCases) {
  (byId[c.test_case_id] ||= []).push(c.uid);
  if (c.fingerprint) (byFp[c.fingerprint] ||= []).push(c.uid);
}
const duplicates = {
  same_id: Object.entries(byId).filter(([, v]) => v.length > 1).map(([id, uids]) => ({ test_case_id: id, uids })),
  same_content: Object.values(byFp).filter((v) => v.length > 1),
};

// Registry: remember every case ever seen; never drop one.
const registry = readJson(registryFile, { cases: {} });
const now = nowIso();
const presentUids = new Set(allCases.map((c) => c.uid));
for (const c of allCases) {
  const r = registry.cases[c.uid];
  registry.cases[c.uid] = {
    test_case_id: c.test_case_id,
    title: c.title,
    source: c.source,
    lifecycle_status: c.lifecycle_status,
    first_seen: r?.first_seen || now,
    last_seen: now,
    present: true,
    fingerprint: c.fingerprint,
    snapshot: c, // last known full content, kept even if the row is later removed from the source
  };
}
const missingFromSource = [];
for (const [uid, r] of Object.entries(registry.cases)) {
  if (!presentUids.has(uid) && r.present !== false) { r.present = false; r.missing_since = now; }
  if (!presentUids.has(uid)) missingFromSource.push({ uid, test_case_id: r.test_case_id, title: r.title, last_seen: r.last_seen, missing_since: r.missing_since });
}
registry.updated_at = now;
writeJson(registryFile, registry);

// Diff vs previous run
const prevCases = new Map((previous?.manual?.cases || []).concat(previous?.external?.cases || []).map((c) => [c.uid, c]));
const prevAssets = new Map((previous?.automation?.assets || []).map((a) => [a.asset_id, a]));
const diff = {
  since: previous?.generated_at || null,
  manual_added: allCases.filter((c) => !prevCases.has(c.uid)).map((c) => c.uid),
  manual_changed: allCases.filter((c) => prevCases.has(c.uid) && prevCases.get(c.uid).fingerprint !== c.fingerprint).map((c) => c.uid),
  manual_missing: [...prevCases.keys()].filter((u) => !presentUids.has(u)),
  automation_added: automation.assets.filter((a) => !prevAssets.has(a.asset_id)).map((a) => a.asset_id),
  automation_removed: [...prevAssets.keys()].filter((id) => !automation.assets.some((a) => a.asset_id === id)),
};

const countBy = (list, fn) => list.reduce((acc, x) => { const k = fn(x) || '(blank)'; acc[k] = (acc[k] || 0) + 1; return acc; }, {});
const counts = {
  manual_total: allCases.length,
  manual_by_lifecycle: countBy(allCases, (c) => c.lifecycle_status),
  manual_by_source: countBy(allCases, (c) => `${c.source.file}${c.source.sheet ? ` :: ${c.source.sheet}` : ''}`),
  manual_by_module: countBy(allCases, (c) => c.module),
  manual_with_automation_link: allCases.filter((c) => c.automation.asset_ids.length || c.automation.status === 'automated_claimed').length,
  manual_without_requirement_link: allCases.filter((c) => !c.requirement_refs?.length).length,
  manual_new_since_last_run: diff.manual_added.length,
  manual_missing_from_source: missingFromSource.length,
  automation_total: automation.assets.length,
  automation_by_framework: countBy(automation.assets, (a) => a.framework),
  automation_by_kind: countBy(automation.assets, (a) => a.kind),
  automation_by_status: countBy(automation.assets, (a) => a.automation_status),
  automation_without_assertions: automation.assets.filter((a) => a.weak).length,
  page_objects_and_helpers: automation.support.length,
};

const inventory = {
  generated_at: now,
  project_id: config.project_id,
  counts,
  diff,
  duplicates,
  missing_from_source: missingFromSource,
  manual: { files: manual.files, sheets: manual.sheets, errors: manual.errors, cases: manual.cases },
  external: { cases: externalCases, errors: externalErrors },
  automation,
};
if (previous) writeJson(path.join(INVENTORY_DIR, 'inventory.prev.json'), previous);
writeJson(inventoryFile, inventory);
writeJson(path.join(INVENTORY_DIR, 'column-mappings.json'), manual.sheets);

const summary = {
  inventory: rel(inventoryFile),
  counts,
  new_since_last_run: diff.manual_added.length,
  changed_since_last_run: diff.manual_changed.length,
  sheets_parsed: manual.sheets.filter((s) => s.status === 'parsed').length,
  sheets_skipped: manual.sheets.filter((s) => s.status !== 'parsed').map((s) => `${s.file} :: ${s.sheet} (${s.reason})`),
  read_errors: [...manual.errors, ...externalErrors, ...automation.errors.slice(0, 20)],
  duplicate_ids: duplicates.same_id.length,
  duplicate_content_groups: duplicates.same_content.length,
  automation_repo: automation.available ? `${automation.repo_path} @ ${automation.branch} ${automation.commit}` : `not found at ${automation.repo_path} (run: node scripts/repo.js sync)`,
};

if (arg('json')) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  console.log(`Inventory written: ${summary.inventory}`);
  console.log(`Manual cases: ${counts.manual_total}  (new since last run: ${summary.new_since_last_run}, changed: ${summary.changed_since_last_run}, missing from source: ${counts.manual_missing_from_source})`);
  console.log(`  by lifecycle: ${JSON.stringify(counts.manual_by_lifecycle)}`);
  for (const [src, n] of Object.entries(counts.manual_by_source)) console.log(`  ${n.toString().padStart(5)}  ${src}`);
  for (const s of manual.sheets.filter((x) => x.status === 'parsed')) {
    console.log(`  columns [${s.file} :: ${s.sheet}] header row ${s.header_row}, ${s.layout}: ${Object.entries(s.column_map).map(([k, v]) => `${k}="${v}"`).join(', ')}`);
  }
  if (summary.sheets_skipped.length) console.log(`  skipped sheets: ${summary.sheets_skipped.join('; ')}`);
  console.log(`Automation tests: ${counts.automation_total}  ${JSON.stringify(counts.automation_by_framework)}  status ${JSON.stringify(counts.automation_by_status)}`);
  console.log(`  without assertions: ${counts.automation_without_assertions}; page objects/helpers: ${counts.page_objects_and_helpers}`);
  console.log(`Repo: ${summary.automation_repo.replace(/^ @/, '. @')}`);
  if (summary.read_errors.length) console.log(`Read errors: ${JSON.stringify(summary.read_errors, null, 1)}`);
  if (duplicates.same_id.length) console.log(`Duplicate IDs: ${duplicates.same_id.map((d) => d.test_case_id).slice(0, 15).join(', ')}`);
}
