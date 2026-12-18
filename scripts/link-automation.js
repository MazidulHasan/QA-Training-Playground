#!/usr/bin/env node
// Link tests from automation-result.json to requirements (run after discover.js re-scans the repo).
//   node scripts/link-automation.js <feature>
// For every generated test: requirement_ids x asset_id -> mapping with source "generated".
// Coverage level is inherited from the manual case's mapping for that requirement (full/partial),
// and only if the test exists in the inventory (i.e. the scanner found it on the branch).
import { featureFile, readJson, writeJson, positional, fail } from './lib/common.js';
import { readInventory } from './lib/inventory.js';

const feature = positional(0);
if (!feature) fail('usage: node scripts/link-automation.js <feature>');
const result = readJson(featureFile(feature, 'automation-result.json'), null);
if (!result) fail('automation-result.json not found');
const mapFile = featureFile(feature, 'mappings.json');
const mapDoc = readJson(mapFile, { mappings: [] });
const inv = readInventory();
const assetIds = new Set(inv.automation.assets.map((a) => a.asset_id));
const caseById = new Map(inv.allCases.map((c) => [String(c.test_case_id), c]));

let added = 0;
const missing = [];
for (const t of result.tests || []) {
  const assetId = t.asset_id && assetIds.has(t.asset_id)
    ? t.asset_id
    : inv.automation.assets.find((a) => a.file === t.file && (a.title === t.title || a.full_title.endsWith(t.title)))?.asset_id;
  if (!assetId) { missing.push(`${t.file} :: ${t.title}`); continue; }
  t.asset_id = assetId;
  for (const caseId of t.test_case_ids || []) {
    const c = caseById.get(String(caseId));
    const reqs = new Set(t.requirement_ids || []);
    if (c) for (const m of mapDoc.mappings) if (m.test_case_uid === c.uid) reqs.add(m.requirement_id);
    for (const rid of reqs) {
      if (mapDoc.mappings.some((m) => m.requirement_id === rid && m.automation_asset_id === assetId)) continue;
      const manualMap = c ? mapDoc.mappings.find((m) => m.requirement_id === rid && m.test_case_uid === c.uid) : null;
      mapDoc.mappings.push({
        requirement_id: rid,
        test_case_uid: c?.uid,
        test_case_id: caseId,
        automation_asset_id: assetId,
        coverage: manualMap?.coverage || 'full',
        evidence: [`Automates ${caseId}; status ${t.status}${t.attempts ? ` after ${t.attempts} attempt(s)` : ''}`],
        gaps: manualMap?.gaps || [],
        confidence: t.status === 'passed' ? 0.9 : 0.75,
        review_status: 'auto_accepted',
        source: 'generated',
      });
      added++;
    }
  }
}
writeJson(mapFile, mapDoc);
writeJson(featureFile(feature, 'automation-result.json'), result);
console.log(`Linked ${added} requirement/automation mapping(s).`);
if (missing.length) console.log(`Not found in inventory (re-run discover.js on the qa-agent branch?):\n  ${missing.join('\n  ')}`);
