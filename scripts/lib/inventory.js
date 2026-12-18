import path from 'node:path';
import { readJson, INVENTORY_DIR } from './common.js';

export function readInventory() {
  const inv = readJson(path.join(INVENTORY_DIR, 'inventory.json'), null);
  if (!inv) throw new Error('No inventory yet. Run: node scripts/discover.js');
  const allCases = [...(inv.manual?.cases || []), ...(inv.external?.cases || [])];
  return { ...inv, allCases };
}

const STOP = new Set('the a an and or of to in on for with is are be by as at from that this it user users should can cannot when then given verify check test page'.split(' '));

export function tokens(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9$%.]+/g, ' ')
    .split(' ')
    .filter((t) => t.length > 1 && !STOP.has(t));
}

function caseText(c) {
  return [c.test_case_id, c.title, c.description, c.module, c.feature, c.requirement_raw, (c.requirement_refs || []).join(' '), (c.preconditions || []).join(' '), (c.steps || []).map((s) => `${s.action} ${s.expected_result}`).join(' '), c.test_data].join(' ');
}

function assetText(a) {
  return [a.file, a.full_title, (a.tags || []).join(' '), (a.jira_keys || []).join(' '), (a.steps || []).join(' '), (a.assertions || []).map((x) => `${x.subject || ''} ${x.matcher} ${x.expected || ''}`).join(' '), (a.navigations || []).join(' '), (a.test_data || []).join(' '), (a.api_calls || []).map((x) => `${x.method} ${x.url}`).join(' '), (a.helper_calls || []).join(' ')].join(' ');
}

/** Rank cases and assets by keyword overlap. Exact keys (Jira keys, IDs) get a strong boost. */
export function search(inv, keywords, { limit = 60 } = {}) {
  const kw = keywords.flatMap((k) => tokens(k));
  const exact = keywords.map((k) => k.trim().toLowerCase()).filter((k) => /[a-z]+-\d+/.test(k));
  const score = (text) => {
    const t = text.toLowerCase();
    const toks = new Set(tokens(text));
    let s = 0;
    for (const k of kw) if (toks.has(k)) s += 1;
    for (const e of exact) if (t.includes(e)) s += 5;
    return s;
  };
  const cases = inv.allCases
    .map((c) => ({ score: score(caseText(c)), c }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: s, c }) => ({ score: s, uid: c.uid, test_case_id: c.test_case_id, title: c.title, module: c.module, feature: c.feature, lifecycle_status: c.lifecycle_status, requirement_refs: c.requirement_refs, automation: c.automation }));
  const assets = inv.automation.assets
    .map((a) => ({ score: score(assetText(a)), a }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: s, a }) => ({ score: s, asset_id: a.asset_id, framework: a.framework, kind: a.kind, assertions: a.assertion_count, status: a.automation_status, linked_case_ids: a.linked_case_ids }));
  return { cases, assets };
}
