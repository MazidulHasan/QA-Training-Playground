#!/usr/bin/env node
// Write agent results back to the manual-test spreadsheets. NEVER deletes rows.
//   node scripts/excel-apply.js <feature> [--dry-run]
//
// 1. Appends reviewer-approved generated cases (generated-cases.json + review-manual.json)
//    with Lifecycle Status = "Draft - AI Generated" and the next ID in the sheet's pattern.
// 2. Writes lifecycle status changes (lifecycle-changes.json) into the "Lifecycle Status",
//    "Lifecycle Reason", "Superseded By", "Agent Updated On" columns (added at the end if missing).
// 3. Records assigned IDs and adds mappings for the new cases (source: "generated").
// Every modified workbook is backed up first to data/backups/<timestamp>/.
// CSV sources (Google Sheets exports) are not modified; an .xlsx with the changes is written
// to output/<feature>/sheets-writeback/ for the agent to push via the Google connector.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, featureFile, readJson, writeJson, positional, arg, fail, abs, rel, nowIso, ROOT, slugify } from './lib/common.js';
import { readInventory } from './lib/inventory.js';
import { applySheetChanges } from './lib/excel.js';

const feature = positional(0);
if (!feature) fail('usage: node scripts/excel-apply.js <feature> [--dry-run]');
const dryRun = Boolean(arg('dry-run'));
const config = loadConfig();
if (config.manual_tests?.excel?.write_back === false && !dryRun) fail('config.manual_tests.excel.write_back is false');

const inv = readInventory();
const caseByUid = new Map(inv.allCases.map((c) => [c.uid, c]));
const sheetInfo = new Map(inv.manual.sheets.filter((s) => s.status === 'parsed').map((s) => [`${s.file}::${s.sheet}`, s]));

const genFile = featureFile(feature, 'generated-cases.json');
const lcFile = featureFile(feature, 'lifecycle-changes.json');
const mapFile = featureFile(feature, 'mappings.json');
const gen = readJson(genFile, { cases: [] });
const lc = readJson(lcFile, { changes: [] });
const review = readJson(featureFile(feature, 'review-manual.json'), null);
const mapDoc = readJson(mapFile, { mappings: [] });

const verdict = new Map((review?.items || []).map((i) => [i.id, i.verdict]));
const toAppend = gen.cases.filter((c) => !c.assigned_id && !c.skipped && (review ? verdict.get(c.temp_id) === 'approved' : false));
const notApproved = gen.cases.filter((c) => !c.assigned_id && (!review || verdict.get(c.temp_id) !== 'approved'));
if (!review && gen.cases.length) console.log('WARNING: review-manual.json missing - no generated cases will be appended until the QA Reviewer has run.');

// ---- choose target sheet for each new case
function pickTarget(c) {
  if (c.target?.file && c.target?.sheet) return `${c.target.file}::${c.target.sheet}`;
  const cfg = config.manual_tests?.excel?.new_cases_target;
  if (cfg && cfg !== 'auto' && sheetInfo.has(cfg)) return cfg;
  const votes = {};
  const vote = (u, w) => { const x = caseByUid.get(u); if (x?.source?.sheet) { const k = `${x.source.file}::${x.source.sheet}`; votes[k] = (votes[k] || 0) + w; } };
  for (const m of mapDoc.mappings) if (m.test_case_uid && (c.requirement_ids || []).includes(m.requirement_id)) vote(m.test_case_uid, 3);
  for (const m of mapDoc.mappings) if (m.test_case_uid) vote(m.test_case_uid, 1);
  if (c.supersedes_uid) vote(c.supersedes_uid, 10);
  const mod = String(c.module || '').toLowerCase();
  if (mod) for (const x of inv.allCases) if (String(x.module).toLowerCase() === mod && x.source?.sheet) { const k = `${x.source.file}::${x.source.sheet}`; votes[k] = (votes[k] || 0) + 0.1; }
  const best = Object.entries(votes).filter(([k]) => sheetInfo.has(k)).sort((a, b) => b[1] - a[1])[0];
  if (best) return best[0];
  const biggest = [...sheetInfo.values()].sort((a, b) => b.case_count - a.case_count)[0];
  if (!biggest) fail('No parsed test-case sheet found to append to. Add an Excel file under manual_tests.excel.paths.');
  return `${biggest.file}::${biggest.sheet}`;
}

const groups = new Map(); // key -> { file, sheet, newCases, statusUpdates }
const group = (key) => {
  if (!groups.has(key)) { const [file, sheet] = key.split('::'); groups.set(key, { file, sheet, newCases: [], statusUpdates: [] }); }
  return groups.get(key);
};
for (const c of toAppend) {
  const key = pickTarget(c);
  group(key).newCases.push({ ...c, feature: c.feature || readJson(featureFile(feature, 'requirements.json')).feature?.name });
}

const isCsv = (f) => path.extname(f).toLowerCase() === '.csv';
const writebackOut = (file, sheet) => path.join(ROOT, 'output', feature, 'sheets-writeback', `${slugify(path.basename(file, '.csv'))}-${slugify(sheet)}.xlsx`);

// Fresh write-back copies each run (these are generated outputs, not source data).
if (!dryRun) fs.rmSync(path.join(ROOT, 'output', feature, 'sheets-writeback'), { recursive: true, force: true });

const log = { feature, at: nowIso(), dry_run: dryRun, appended: [], status_updates: [], skipped: [], backups: [], google_sheet_writebacks: [], not_approved: notApproved.map((c) => ({ temp_id: c.temp_id, verdict: verdict.get(c.temp_id) || 'no review' })) };
const tempToId = new Map(gen.cases.filter((c) => c.assigned_id).map((c) => [c.temp_id, c.assigned_id]));

// ---- pass 1: append new cases
for (const [key, g] of groups) {
  if (!g.newCases.length) continue;
  const info = sheetInfo.get(key);
  const res = await applySheetChanges({
    file: abs(g.file), sheet: g.sheet, config, dryRun,
    outputFile: isCsv(g.file) ? writebackOut(g.file, g.sheet) : null,
    changes: { newCases: g.newCases, statusUpdates: [], layout: info?.layout },
  });
  if (res.backup) log.backups.push(res.backup);
  if (isCsv(g.file) && !dryRun) log.google_sheet_writebacks.push({ source: g.file, sheet: g.sheet, xlsx_with_changes: res.output, appended: res.appended.length });
  for (const a of res.appended) {
    const c = gen.cases.find((x) => x.temp_id === a.temp_id);
    tempToId.set(a.temp_id, a.assigned_id);
    log.appended.push({ temp_id: a.temp_id, assigned_id: a.assigned_id, file: g.file, sheet: g.sheet, row: a.row });
    if (!dryRun && c) {
      c.assigned_id = a.assigned_id;
      c.assigned_uid = `${g.file}::${g.sheet}::${a.assigned_id}`;
      c.target = { file: g.file, sheet: g.sheet, row: a.row };
      c.applied_at = log.at;
    }
  }
}

// ---- pass 2: lifecycle status updates (grouped by the case's own sheet)
const pending = lc.changes.filter((ch) => !ch.applied_at);
const updatesByKey = new Map();
for (const ch of pending) {
  const c = caseByUid.get(ch.test_case_uid);
  if (!c) { log.skipped.push({ test_case_uid: ch.test_case_uid, reason: 'case not in inventory' }); continue; }
  if (!c.source?.sheet || !['excel', 'csv', 'google_sheet_export'].includes(c.source.type)) {
    log.skipped.push({ test_case_uid: ch.test_case_uid, reason: `source type ${c.source?.type} is not a spreadsheet; update it in the source tool (e.g. Jira) manually or via MCP` });
    continue;
  }
  const supersededBy = ch.superseded_by || (ch.superseded_by_temp_id ? tempToId.get(ch.superseded_by_temp_id) : '');
  if (ch.new_status === 'Superseded' && !supersededBy) {
    log.skipped.push({ test_case_uid: ch.test_case_uid, reason: `replacement ${ch.superseded_by_temp_id} was not appended (not approved?) - left unchanged` });
    continue;
  }
  const key = `${c.source.file}::${c.source.sheet}`;
  if (!updatesByKey.has(key)) updatesByKey.set(key, []);
  updatesByKey.get(key).push({ change: ch, test_case_id: c.test_case_id, row: c.source.row, status: ch.new_status, reason: ch.reason, superseded_by: supersededBy });
}
for (const [key, ups] of updatesByKey) {
  const [file, sheet] = key.split('::');
  const res = await applySheetChanges({
    file: abs(file), sheet, config, dryRun,
    outputFile: isCsv(file) ? writebackOut(file, sheet) : null,
    changes: { newCases: [], statusUpdates: ups },
  });
  if (res.backup) log.backups.push(res.backup);
  if (isCsv(file) && !dryRun) log.google_sheet_writebacks.push({ source: file, sheet, xlsx_with_changes: res.output, status_updates: res.status_updated.length });
  for (const u of res.status_updated) {
    log.status_updates.push({ file, sheet, ...u });
    const up = ups.find((x) => x.test_case_id === u.test_case_id);
    if (!dryRun && up) { up.change.applied_at = log.at; up.change.applied_row = u.row; if (up.superseded_by) up.change.superseded_by = up.superseded_by; }
  }
  for (const s of res.status_skipped) log.skipped.push({ file, sheet, ...s });
}

// ---- record results + mappings for new cases
if (!dryRun) {
  writeJson(genFile, gen);
  writeJson(lcFile, lc);
  const existing = new Set(mapDoc.mappings.map((m) => `${m.requirement_id}|${m.test_case_uid}`));
  for (const c of gen.cases.filter((x) => x.assigned_uid)) {
    for (const rid of c.requirement_ids || []) {
      if (existing.has(`${rid}|${c.assigned_uid}`)) continue;
      mapDoc.mappings.push({
        requirement_id: rid,
        test_case_uid: c.assigned_uid,
        test_case_id: c.assigned_id,
        coverage: c.coverage_claim?.[rid] || 'full',
        evidence: [`AI-generated case "${c.title}" written for this requirement and approved by the QA Reviewer`],
        gaps: [],
        confidence: 0.9,
        review_status: 'auto_accepted',
        source: 'generated',
      });
    }
  }
  writeJson(mapFile, mapDoc);
  writeJson(featureFile(feature, `excel-apply-log.json`), log);
}

console.log(`${dryRun ? '[DRY RUN] ' : ''}Appended ${log.appended.length} new case(s); updated ${log.status_updates.length} lifecycle status(es); skipped ${log.skipped.length}.`);
for (const a of log.appended) console.log(`  + ${a.assigned_id}  (${a.temp_id})  -> ${a.file} :: ${a.sheet} row ${a.row}`);
for (const s of log.status_updates) console.log(`  ~ ${s.test_case_id} -> ${s.status}  (${s.file} :: ${s.sheet} row ${s.row})`);
for (const s of log.skipped) console.log(`  ! skipped ${s.test_case_uid || s.test_case_id}: ${s.reason}`);
if (log.not_approved.length) console.log(`  not appended (review verdict): ${log.not_approved.map((x) => `${x.temp_id}=${x.verdict}`).join(', ')}`);
if (log.backups.length) console.log(`Backups: ${[...new Set(log.backups)].join(', ')}`);
if (log.google_sheet_writebacks.length) console.log(`Google Sheet changes to push: ${JSON.stringify(log.google_sheet_writebacks)}`);
if (!dryRun) console.log('Re-run: node scripts/discover.js  (so the inventory includes the new rows)');
