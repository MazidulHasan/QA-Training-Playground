#!/usr/bin/env node
// Query the inventory without loading the whole file into an agent's context.
//   node scripts/inventory.js stats
//   node scripts/inventory.js search "transaction limit, daily limit, SPEND-105" [--limit 60]
//   node scripts/inventory.js case <uid | test_case_id>       full universal case(s)
//   node scripts/inventory.js asset <asset_id | substring>    full automation asset(s): steps, assertions, data
//   node scripts/inventory.js file <relative/spec/path>       all tests in one spec file
//   node scripts/inventory.js support [filter]                page objects / helpers / fixtures
//   node scripts/inventory.js conventions                     repo conventions (language, config, test dir)
//   node scripts/inventory.js sheets                          detected sheets + column mappings
//   node scripts/inventory.js module <name>                   all cases whose module/feature contains <name>
import { positional, arg, fail } from './lib/common.js';
import { readInventory, search } from './lib/inventory.js';

const inv = readInventory();
const cmd = positional(0);
const q = positional(1);
const out = (x) => console.log(JSON.stringify(x, null, 2));
const strip = (c) => { const { raw, ...rest } = c; return rest; };

switch (cmd) {
  case 'stats':
    out({ generated_at: inv.generated_at, counts: inv.counts, diff: { since: inv.diff.since, manual_added: inv.diff.manual_added.length, manual_changed: inv.diff.manual_changed.length, manual_missing: inv.diff.manual_missing.length }, duplicates: { same_id: inv.duplicates.same_id.length, same_content: inv.duplicates.same_content.length } });
    break;
  case 'search': {
    if (!q) fail('usage: search "kw1, kw2, KEY-1"');
    out(search(inv, q.split(','), { limit: Number(arg('limit', 60)) }));
    break;
  }
  case 'case': {
    const hits = inv.allCases.filter((c) => c.uid === q || String(c.test_case_id) === q);
    if (!hits.length) fail(`no case ${q}`);
    out(hits.map(strip));
    break;
  }
  case 'asset': {
    const hits = inv.automation.assets.filter((a) => a.asset_id === q);
    out(hits.length ? hits : inv.automation.assets.filter((a) => a.asset_id.toLowerCase().includes(String(q).toLowerCase())).slice(0, 20));
    break;
  }
  case 'file':
    out(inv.automation.assets.filter((a) => a.file === q));
    break;
  case 'support':
    out(inv.automation.support.filter((s) => !q || s.file.toLowerCase().includes(q.toLowerCase())));
    break;
  case 'conventions':
    out({ ...inv.automation.conventions, repo_path: inv.automation.repo_path, branch: inv.automation.branch, commit: inv.automation.commit, hooks: inv.automation.hooks?.slice(0, 30) });
    break;
  case 'sheets':
    out(inv.manual.sheets);
    break;
  case 'module': {
    const n = String(q || '').toLowerCase();
    out(inv.allCases.filter((c) => `${c.module} ${c.feature}`.toLowerCase().includes(n)).map((c) => ({ uid: c.uid, test_case_id: c.test_case_id, title: c.title, lifecycle_status: c.lifecycle_status })));
    break;
  }
  default:
    fail('usage: node scripts/inventory.js <stats|search|case|asset|file|support|conventions|sheets|module> [query]');
}
