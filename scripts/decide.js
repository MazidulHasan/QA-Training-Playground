#!/usr/bin/env node
// Deterministic decision engine: turns coverage.json into work queues.
//   node scripts/decide.js <feature>   -> data/features/<feature>/decisions.json
//
// Matrix (per in-scope requirement, baseline view):
//   manual full  + auto passed       -> REUSE
//   manual full  + auto none/partial -> GENERATE_AUTOMATION (from the existing manual case; never regenerate it)
//   manual full  + auto implemented  -> EXECUTE_EXISTING
//   manual full  + auto failed       -> INVESTIGATE_FAILURE (before generating replacements)
//   manual partial                   -> FILL_MANUAL_GAPS (+ automation afterwards)
//   manual none  + auto full         -> DOCUMENT_MANUAL_CASE (write the manual case the automation already verifies)
//   manual none  + auto none         -> GENERATE_MANUAL_AND_AUTOMATION
//   any uncertain mapping / UNKNOWN  -> HUMAN_REVIEW
//   change_type REMOVED / MODIFIED   -> LIFECYCLE_REVIEW for every test mapped to it
import { featureFile, readJson, writeJson, positional, fail, nowIso, rel } from './lib/common.js';
import { readInventory } from './lib/inventory.js';

const feature = positional(0);
if (!feature) fail('usage: node scripts/decide.js <feature>');
const cov = readJson(featureFile(feature, 'coverage.json'));
const reqDoc = readJson(featureFile(feature, 'requirements.json'));
const mapDoc = readJson(featureFile(feature, 'mappings.json'), { mappings: [] });
const inv = readInventory();
const caseByUid = new Map(inv.allCases.map((c) => [c.uid, c]));
const reqById = new Map(reqDoc.atomic_requirements.map((r) => [r.id, r]));

const decisions = [];
const queues = {
  manual_generation: [],
  automation_generation: [],
  execute_existing: [],
  investigate_failure: [],
  lifecycle_review: [],
  human_review: [],
  reuse: [],
};

for (const row of cov.requirements) {
  const req = reqById.get(row.id);
  const b = row.baseline;
  const maps = mapDoc.mappings.filter((m) => m.requirement_id === row.id);
  const gaps = [...new Set(maps.filter((m) => m.coverage === 'partial').flatMap((m) => m.gaps || []))];
  const actions = [];

  if (row.change_type === 'REMOVED' || row.change_type === 'MODIFIED') {
    const tests = maps.filter((m) => m.test_case_uid).map((m) => m.test_case_uid);
    // MODIFIED: every existing case that tested the OLD behavior must be checked.
    queues.lifecycle_review.push({ requirement_id: row.id, change_type: row.change_type, old_text: req.old_text, new_text: req.new_text, mapped_case_uids: tests });
    actions.push('LIFECYCLE_REVIEW');
  }
  if (!row.in_scope) {
    decisions.push({ requirement_id: row.id, in_scope: false, actions: actions.length ? actions : ['OUT_OF_SCOPE'] });
    continue;
  }
  if (row.change_type === 'UNKNOWN' || b.manual === 'uncertain' || b.automated === 'uncertain') {
    queues.human_review.push({ requirement_id: row.id, reason: row.change_type === 'UNKNOWN' ? 'change type UNKNOWN' : 'low-confidence mapping', uncertain_mappings: maps.filter((m) => m.confidence < cov.confidence_threshold) });
    actions.push('HUMAN_REVIEW');
  }

  const manualCases = b.manual_case_uids.filter((u) => maps.some((m) => m.test_case_uid === u && m.coverage === 'full'));
  if (b.manual === 'full') {
    if (b.automated === 'full') {
      if (b.automation_execution === 'passed') { actions.push('REUSE'); queues.reuse.push(row.id); }
      else if (b.automation_execution === 'failed') { actions.push('INVESTIGATE_FAILURE'); queues.investigate_failure.push({ requirement_id: row.id, asset_ids: b.asset_ids }); }
      else { actions.push('EXECUTE_EXISTING'); queues.execute_existing.push({ requirement_id: row.id, asset_ids: b.asset_ids }); }
    } else {
      actions.push('GENERATE_AUTOMATION');
      queues.automation_generation.push({
        requirement_id: row.id,
        from: 'existing_manual_case',
        test_case_uids: manualCases,
        test_case_ids: manualCases.map((u) => caseByUid.get(u)?.test_case_id),
        existing_partial_assets: maps.filter((m) => m.automation_asset_id && m.coverage === 'partial').map((m) => ({ asset_id: m.automation_asset_id, gaps: m.gaps })),
      });
    }
  } else if (b.manual === 'partial') {
    actions.push('FILL_MANUAL_GAPS');
    queues.manual_generation.push({ requirement_id: row.id, text: row.text, reason: 'partial', gaps, partial_case_uids: b.manual_case_uids });
    if (b.automated !== 'full') actions.push('GENERATE_AUTOMATION_AFTER_MANUAL');
  } else if (b.automated === 'full') {
    actions.push('DOCUMENT_MANUAL_CASE');
    queues.manual_generation.push({ requirement_id: row.id, text: row.text, reason: 'automated_only', reference_asset_ids: b.asset_ids });
  } else {
    actions.push('GENERATE_MANUAL_AND_AUTOMATION');
    queues.manual_generation.push({ requirement_id: row.id, text: row.text, reason: 'missing', gaps });
  }
  decisions.push({ requirement_id: row.id, in_scope: true, priority: row.priority, manual: b.manual, automated: b.automated, execution: b.automation_execution, actions });
}

const out = { feature, generated_at: nowIso(), decisions, queues };
writeJson(featureFile(feature, 'decisions.json'), out);
console.log(`Decisions written: ${rel(featureFile(feature, 'decisions.json'))}`);
for (const [k, v] of Object.entries(queues)) console.log(`  ${k.padEnd(22)} ${v.length}`);
