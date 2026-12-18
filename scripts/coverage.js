#!/usr/bin/env node
// Deterministic coverage calculation. The AI maps tests to requirements; this script does the math.
//   node scripts/coverage.js <feature>   -> data/features/<feature>/coverage.json
//
// Two views are always computed:
//   baseline  - only cases whose lifecycle status is countable (Active, Modified by default)
//   projected - baseline + AI-generated drafts (Draft - AI Generated) and new automation
// Deprecated / Superseded / Archived / Pending Review cases are never counted as coverage
// but are always reported in the counts.
import { loadConfig, featureFile, readJson, writeJson, positional, fail, nowIso, rel } from './lib/common.js';
import { readInventory } from './lib/inventory.js';

const feature = positional(0);
if (!feature) fail('usage: node scripts/coverage.js <feature>');
const config = loadConfig();
const cov = config.coverage || {};
const threshold = cov.mapping_confidence_threshold ?? 0.6;
const countable = new Set(cov.countable_lifecycle_statuses || ['Active', 'Modified']);
const projectedExtra = new Set(cov.projected_lifecycle_statuses || ['Draft - AI Generated']);

const reqDoc = readJson(featureFile(feature, 'requirements.json'));
const mapDoc = readJson(featureFile(feature, 'mappings.json'), { mappings: [] });
const inv = readInventory();
const caseByUid = new Map(inv.allCases.map((c) => [c.uid, c]));
const assetById = new Map(inv.automation.assets.map((a) => [a.asset_id, a]));

const EXEC_RANK = { passed: 5, executed: 4, implemented: 3, failed: 2, blocked: 1 };

function evaluate(req, mode) {
  const statuses = mode === 'projected' ? new Set([...countable, ...projectedExtra]) : countable;
  const maps = (mapDoc.mappings || []).filter((m) => m.requirement_id === req.id && m.review_status !== 'rejected');
  const confident = maps.filter((m) => m.confidence >= threshold);
  const uncertain = maps.filter((m) => m.confidence < threshold);

  const manualMaps = confident.filter((m) => {
    if (!m.test_case_uid) return false;
    const c = caseByUid.get(m.test_case_uid);
    return c && statuses.has(c.lifecycle_status);
  });
  const autoMaps = confident.filter((m) => {
    if (!m.automation_asset_id) return false;
    const a = assetById.get(m.automation_asset_id);
    if (!a) return false;
    if (mode === 'baseline' && m.source === 'generated') return false; // new automation only in projected view
    return true;
  });
  const state = (list) => (list.some((m) => m.coverage === 'full') ? 'full' : list.length ? 'partial' : 'none');
  let manual = state(manualMaps);
  let automated = state(autoMaps);
  if (manual === 'none' && uncertain.some((m) => m.test_case_uid)) manual = 'uncertain';
  if (automated === 'none' && uncertain.some((m) => m.automation_asset_id)) automated = 'uncertain';

  const fullAssets = autoMaps.filter((m) => m.coverage === 'full').map((m) => assetById.get(m.automation_asset_id));
  const execution = fullAssets.length
    ? fullAssets.map((a) => a.automation_status || 'implemented').sort((x, y) => (EXEC_RANK[y] || 0) - (EXEC_RANK[x] || 0))[0]
    : null;

  return {
    manual,
    automated,
    automation_execution: execution, // best status among fully-covering assets
    covered: manual === 'full' || automated === 'full',
    validated: automated === 'full' && execution === 'passed',
    manual_case_uids: [...new Set(manualMaps.map((m) => m.test_case_uid))],
    asset_ids: [...new Set(autoMaps.map((m) => m.automation_asset_id))],
  };
}

const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);

function metrics(rows, mode) {
  const scope = rows.filter((r) => r.in_scope);
  const n = scope.length;
  const v = (r) => r[mode];
  const count = (fn) => scope.filter((r) => fn(v(r))).length;

  // Scenario automation coverage: distinct countable manual cases mapped to in-scope requirements.
  const statuses = mode === 'projected' ? new Set([...countable, ...projectedExtra]) : countable;
  const scenarioCases = new Map();
  for (const m of mapDoc.mappings || []) {
    if (!m.test_case_uid || m.review_status === 'rejected' || m.confidence < threshold) continue;
    if (!scope.some((r) => r.id === m.requirement_id)) continue;
    const c = caseByUid.get(m.test_case_uid);
    if (!c || !statuses.has(c.lifecycle_status)) continue;
    const viaMapping = (mapDoc.mappings || []).some((x) => x.test_case_uid === m.test_case_uid && x.automation_asset_id && assetById.has(x.automation_asset_id) && (mode === 'projected' || x.source !== 'generated'));
    const prev = scenarioCases.get(m.test_case_uid) || false;
    scenarioCases.set(m.test_case_uid, prev || viaMapping || (c.automation.asset_ids || []).length > 0);
  }
  const scenarios = scenarioCases.size;
  const scenariosAutomated = [...scenarioCases.values()].filter(Boolean).length;

  return {
    in_scope_requirements: n,
    covered: count((x) => x.covered),
    requirement_coverage_pct: pct(count((x) => x.covered), n),
    manual_full: count((x) => x.manual === 'full'),
    manual_partial: count((x) => x.manual === 'partial'),
    manual_coverage_pct: pct(count((x) => x.manual === 'full'), n),
    automated_full: count((x) => x.automated === 'full'),
    automated_partial: count((x) => x.automated === 'partial'),
    automation_coverage_pct: pct(count((x) => x.automated === 'full'), n),
    validated_automation: count((x) => x.validated),
    validated_automation_pct: pct(count((x) => x.validated), n),
    automation_failing: count((x) => x.automated === 'full' && x.automation_execution === 'failed'),
    automation_gaps: count((x) => x.automated !== 'full'),
    manual_gaps: count((x) => x.manual !== 'full'),
    uncovered: count((x) => !x.covered && x.manual !== 'partial' && x.automated !== 'partial'),
    uncertain: count((x) => x.manual === 'uncertain' || x.automated === 'uncertain'),
    scenarios_in_scope: scenarios,
    scenarios_automated: scenariosAutomated,
    scenario_automation_pct: pct(scenariosAutomated, scenarios),
  };
}

const rows = reqDoc.atomic_requirements.map((r) => {
  const inScope = r.in_scope !== false && r.change_type !== 'REMOVED';
  return {
    id: r.id,
    text: r.text,
    change_type: r.change_type,
    priority: r.priority || 'medium',
    in_scope: inScope,
    baseline: evaluate(r, 'baseline'),
    projected: evaluate(r, 'projected'),
  };
});

// Feature-related test cases by lifecycle (includes deprecated, never hidden)
const relatedUids = new Set((mapDoc.mappings || []).map((m) => m.test_case_uid).filter(Boolean));
for (const ch of readJson(featureFile(feature, 'lifecycle-changes.json'), { changes: [] }).changes) relatedUids.add(ch.test_case_uid);
const generated = readJson(featureFile(feature, 'generated-cases.json'), { cases: [] }).cases;
for (const g of generated) if (g.assigned_uid) relatedUids.add(g.assigned_uid);
const related = [...relatedUids].map((u) => caseByUid.get(u)).filter(Boolean);
const byLifecycle = related.reduce((a, c) => { a[c.lifecycle_status] = (a[c.lifecycle_status] || 0) + 1; return a; }, {});

const result = {
  feature,
  generated_at: nowIso(),
  inventory_generated_at: inv.generated_at,
  confidence_threshold: threshold,
  countable_statuses: [...countable],
  baseline: metrics(rows, 'baseline'),
  projected: metrics(rows, 'projected'),
  feature_cases: { total: related.length, by_lifecycle: byLifecycle },
  inventory_counts: inv.counts,
  removed_requirements: rows.filter((r) => r.change_type === 'REMOVED').map((r) => r.id),
  requirements: rows,
};
writeJson(featureFile(feature, 'coverage.json'), result);

const b = result.baseline, p = result.projected;
console.log(`Coverage written: ${rel(featureFile(feature, 'coverage.json'))}`);
console.log(`In-scope requirements: ${b.in_scope_requirements}`);
console.log(`                    baseline  -> projected`);
console.log(`Requirement cov.:   ${b.requirement_coverage_pct}%  -> ${p.requirement_coverage_pct}%`);
console.log(`Manual cov.:        ${b.manual_coverage_pct}%  -> ${p.manual_coverage_pct}%`);
console.log(`Automation cov.:    ${b.automation_coverage_pct}%  -> ${p.automation_coverage_pct}%`);
console.log(`Validated (passed): ${b.validated_automation_pct}%  -> ${p.validated_automation_pct}%`);
console.log(`Scenario automation:${b.scenario_automation_pct}%  -> ${p.scenario_automation_pct}%`);
console.log(`Gaps (baseline): manual ${b.manual_gaps}, automation ${b.automation_gaps}, uncertain ${b.uncertain}`);
