#!/usr/bin/env node
// Validate an agent output file against its expected shape.
//   node scripts/validate.js <feature> <requirements|mappings|lifecycle|generated|review-manual|review-automation|automation>
// Exits 1 with a list of problems if invalid. Agents must run this after writing a file.
import fs from 'node:fs';
import { featureFile, readJson, positional, fail } from './lib/common.js';
import { readInventory } from './lib/inventory.js';

const feature = positional(0);
const kind = positional(1);
if (!feature || !kind) fail('usage: node scripts/validate.js <feature> <kind>');

const FILES = {
  requirements: 'requirements.json',
  mappings: 'mappings.json',
  lifecycle: 'lifecycle-changes.json',
  generated: 'generated-cases.json',
  'review-manual': 'review-manual.json',
  'review-automation': 'review-automation.json',
  automation: 'automation-result.json',
};
if (!FILES[kind]) fail(`unknown kind "${kind}". One of: ${Object.keys(FILES).join(', ')}`);
const file = featureFile(feature, FILES[kind]);
if (!fs.existsSync(file)) fail(`${file} does not exist`);
const data = readJson(file);
const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const oneOf = (v, list) => list.includes(v);
const num01 = (v) => typeof v === 'number' && v >= 0 && v <= 1;

const reqIds = () => {
  try { return new Set(readJson(featureFile(feature, 'requirements.json')).atomic_requirements.map((r) => r.id)); } catch { return new Set(); }
};

if (kind === 'requirements') {
  if (!data.feature?.name) err('feature.name missing');
  if (!Array.isArray(data.atomic_requirements) || !data.atomic_requirements.length) err('atomic_requirements must be a non-empty array');
  const seen = new Set();
  (data.atomic_requirements || []).forEach((r, i) => {
    const at = `atomic_requirements[${i}]`;
    if (!isStr(r.id)) err(`${at}.id missing`);
    if (seen.has(r.id)) err(`${at}.id "${r.id}" duplicated`);
    seen.add(r.id);
    if (!isStr(r.text)) err(`${at}.text missing`);
    if (!oneOf(r.change_type, ['NEW', 'MODIFIED', 'REMOVED', 'UNCHANGED', 'DEPENDENCY', 'UNKNOWN'])) err(`${at}.change_type invalid: ${r.change_type}`);
    if (typeof r.in_scope !== 'boolean') err(`${at}.in_scope must be boolean`);
    if (!isStr(r.source)) err(`${at}.source missing (cite the Jira key / doc / page)`);
    if (!num01(r.confidence)) err(`${at}.confidence must be 0..1`);
    if (r.change_type === 'MODIFIED' && !(r.old_text && r.new_text)) err(`${at}: MODIFIED needs old_text and new_text`);
    if (r.change_type === 'REMOVED' && !r.old_text) err(`${at}: REMOVED needs old_text`);
    if (r.priority && !oneOf(r.priority, ['critical', 'high', 'medium', 'low'])) err(`${at}.priority invalid`);
  });
}

if (kind === 'mappings') {
  const inv = readInventory();
  const caseUids = new Set(inv.allCases.map((c) => c.uid));
  const assetIds = new Set(inv.automation.assets.map((a) => a.asset_id));
  const ids = reqIds();
  if (!Array.isArray(data.mappings)) err('mappings must be an array');
  (data.mappings || []).forEach((m, i) => {
    const at = `mappings[${i}]`;
    if (!ids.has(m.requirement_id)) err(`${at}.requirement_id "${m.requirement_id}" not in requirements.json`);
    if (!m.test_case_uid && !m.automation_asset_id) err(`${at}: needs test_case_uid and/or automation_asset_id`);
    if (m.test_case_uid && !caseUids.has(m.test_case_uid)) err(`${at}.test_case_uid "${m.test_case_uid}" not in inventory (use the exact uid)`);
    if (m.automation_asset_id && !assetIds.has(m.automation_asset_id)) err(`${at}.automation_asset_id "${m.automation_asset_id}" not in inventory (use the exact asset_id)`);
    if (!oneOf(m.coverage, ['full', 'partial'])) err(`${at}.coverage must be full|partial`);
    if (!Array.isArray(m.evidence) || !m.evidence.length) err(`${at}.evidence must list concrete steps/assertions`);
    if (m.coverage === 'partial' && !(m.gaps || []).length) err(`${at}: partial coverage must list gaps`);
    if (!num01(m.confidence)) err(`${at}.confidence must be 0..1`);
  });
}

if (kind === 'lifecycle') {
  const inv = readInventory();
  const caseUids = new Set(inv.allCases.map((c) => c.uid));
  (data.changes || []).forEach((c, i) => {
    const at = `changes[${i}]`;
    if (!caseUids.has(c.test_case_uid)) err(`${at}.test_case_uid "${c.test_case_uid}" not in inventory`);
    if (!oneOf(c.new_status, ['Active', 'Modified', 'Deprecated', 'Superseded', 'Pending Review', 'Archived'])) err(`${at}.new_status invalid: ${c.new_status}`);
    if (!isStr(c.reason)) err(`${at}.reason missing`);
    if (!num01(c.confidence)) err(`${at}.confidence must be 0..1`);
    if (c.new_status === 'Superseded' && !c.superseded_by && !c.superseded_by_temp_id) err(`${at}: Superseded needs superseded_by or superseded_by_temp_id`);
    if (['Deprecated', 'Superseded'].includes(c.new_status) && c.confidence < 0.8) warnings.push(`${at}: confidence < 0.8 for ${c.new_status}; consider "Pending Review"`);
  });
  if ((data.delete || data.deletions)?.length) err('deletions are not allowed; use lifecycle statuses');
}

if (kind === 'generated') {
  const ids = reqIds();
  const temp = new Set();
  if (!Array.isArray(data.cases)) err('cases must be an array');
  (data.cases || []).forEach((c, i) => {
    const at = `cases[${i}]`;
    if (!isStr(c.temp_id)) err(`${at}.temp_id missing`);
    if (temp.has(c.temp_id)) err(`${at}.temp_id duplicated`);
    temp.add(c.temp_id);
    if (!isStr(c.title)) err(`${at}.title missing`);
    if (!Array.isArray(c.requirement_ids) || !c.requirement_ids.length) err(`${at}.requirement_ids missing`);
    for (const r of c.requirement_ids || []) if (!ids.has(r)) err(`${at}: requirement "${r}" not in requirements.json`);
    if (!Array.isArray(c.steps) || !c.steps.length) err(`${at}.steps missing`);
    (c.steps || []).forEach((s, j) => {
      if (!isStr(s.action)) err(`${at}.steps[${j}].action missing`);
      if (!isStr(s.expected_result)) err(`${at}.steps[${j}].expected_result missing`);
    });
    if (!oneOf(c.test_type, ['positive', 'negative', 'boundary', 'edge', 'regression', 'security', 'permission', 'api', 'ui', 'integration', 'data'])) err(`${at}.test_type invalid: ${c.test_type}`);
    if (!c.duplicate_check) err(`${at}.duplicate_check missing (state the closest existing case checked)`);
  });
}

if (kind.startsWith('review-')) {
  if (!Array.isArray(data.items)) err('items must be an array');
  (data.items || []).forEach((it, i) => {
    if (!isStr(it.id)) err(`items[${i}].id missing`);
    if (!oneOf(it.verdict, ['approved', 'needs_changes', 'rejected'])) err(`items[${i}].verdict invalid`);
    if (it.verdict !== 'approved' && !(it.issues || []).length) err(`items[${i}]: non-approved verdict needs issues`);
  });
}

if (kind === 'automation') {
  if (!isStr(data.branch)) err('branch missing');
  (data.tests || []).forEach((t, i) => {
    if (!isStr(t.file) || !isStr(t.title)) err(`tests[${i}] needs file and title`);
    if (!Array.isArray(t.test_case_ids) || !t.test_case_ids.length) err(`tests[${i}].test_case_ids missing`);
    if (!oneOf(t.status, ['passed', 'failed', 'not_run', 'blocked'])) err(`tests[${i}].status invalid`);
  });
}

if (errors.length) {
  console.error(`INVALID ${FILES[kind]} (${errors.length} problems):`);
  for (const e of errors.slice(0, 60)) console.error(`  - ${e}`);
  if (warnings.length) for (const w of warnings) console.error(`  ~ ${w}`);
  process.exit(1);
}
console.log(`OK ${FILES[kind]}${warnings.length ? ` (${warnings.length} warnings)` : ''}`);
for (const w of warnings) console.log(`  ~ ${w}`);
