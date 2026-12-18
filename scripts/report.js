#!/usr/bin/env node
// Self-contained HTML coverage dashboard.
//   node scripts/report.js <feature>   -> data/features/<feature>/report.html (also copied to output/<feature>/report.html)
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, featureFile, readJson, positional, fail, rel, ROOT, ensureDir } from './lib/common.js';
import { readInventory } from './lib/inventory.js';

const feature = positional(0);
if (!feature) fail('usage: node scripts/report.js <feature>');
const config = loadConfig();
const F = (n, fb = null) => readJson(featureFile(feature, n), fb);
const meta = F('feature.json', { name: feature });
const reqDoc = F('requirements.json', null);
const cov = F('coverage.json', null);
if (!reqDoc || !cov) fail('requirements.json and coverage.json are required. Run the analysis first.');
const mapDoc = F('mappings.json', { mappings: [] });
const decisions = F('decisions.json', { decisions: [], queues: {} });
const lifecycle = F('lifecycle-changes.json', { changes: [] });
const generated = F('generated-cases.json', { cases: [] });
const reviewManual = F('review-manual.json', { items: [] });
const reviewAuto = F('review-automation.json', { items: [] });
const automation = F('automation-result.json', null);
const executions = F('executions.json', { runs: [] });
const execAnalysis = F('execution-analysis.json', { results: [] });
const runLog = F('run-log.json', { steps: [] });
const applyLog = F('excel-apply-log.json', null);
const inv = readInventory();
const caseByUid = new Map(inv.allCases.map((c) => [c.uid, c]));
const assetById = new Map(inv.automation.assets.map((a) => [a.asset_id, a]));

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const verdictOf = new Map(reviewManual.items.map((i) => [i.id, i]));

const STATE = {
  full: ['good', '✓', 'Full'],
  partial: ['warning', '◐', 'Partial'],
  none: ['critical', '✕', 'None'],
  uncertain: ['serious', '?', 'Uncertain'],
};
const chip = (state) => { const [cls, icon, label] = STATE[state] || ['neutral', '–', state || '—']; return `<span class="chip ${cls}"><span aria-hidden="true">${icon}</span> ${esc(label)}</span>`; };
const EXEC = { passed: ['good', '✓'], failed: ['critical', '✕'], flaky: ['warning', '≈'], blocked: ['serious', '⏸'], skipped: ['serious', '⏸'], implemented: ['neutral', '○'], executed: ['neutral', '●'], not_run: ['neutral', '○'] };
const execChip = (s) => (s ? `<span class="chip ${EXEC[s]?.[0] || 'neutral'}"><span aria-hidden="true">${EXEC[s]?.[1] || '•'}</span> ${esc(s)}</span>` : '<span class="muted">—</span>');
const LC = { Active: 'good', Modified: 'neutral', 'Draft - AI Generated': 'neutral', 'Pending Review': 'warning', Deprecated: 'serious', Superseded: 'serious', Archived: 'neutral' };
const lcChip = (s) => `<span class="chip ${LC[s] || 'neutral'}">${esc(s)}</span>`;
const changeBadge = (t) => `<span class="badge ct-${esc(String(t).toLowerCase())}">${esc(t)}</span>`;

const b = cov.baseline, p = cov.projected;
function tile(label, now, after, unit = '%', help = '') {
  const bar = (v, cls, lbl) => unit === '%' ? `<div class="barrow"><span class="barlbl">${lbl}</span><div class="track" title="${lbl}: ${v}%"><div class="fill ${cls}" style="width:${Math.max(0, Math.min(100, v))}%"></div></div><span class="barval">${v}%</span></div>` : '';
  return `<div class="tile" title="${esc(help)}"><div class="tlabel">${esc(label)}</div><div class="hero">${now}${unit}</div>
  ${after !== null && after !== now ? `<div class="sub">after agent: <b>${after}${unit}</b></div>` : '<div class="sub">&nbsp;</div>'}
  ${unit === '%' ? bar(now, 'now', 'Now') + (after !== null ? bar(after, 'after', 'After') : '') : ''}</div>`;
}

const reqRows = cov.requirements.map((r) => {
  const req = reqDoc.atomic_requirements.find((x) => x.id === r.id) || {};
  const maps = mapDoc.mappings.filter((m) => m.requirement_id === r.id);
  const dec = decisions.decisions.find((d) => d.requirement_id === r.id);
  const gens = generated.cases.filter((g) => (g.requirement_ids || []).includes(r.id));
  const autos = (automation?.tests || []).filter((t) => (t.requirement_ids || []).includes(r.id));
  const mapRows = maps.map((m) => {
    const c = m.test_case_uid ? caseByUid.get(m.test_case_uid) : null;
    const a = m.automation_asset_id ? assetById.get(m.automation_asset_id) : null;
    return `<tr><td>${c ? `<b>${esc(c.test_case_id)}</b> ${esc(c.title)}<br><span class="muted">${esc(c.source.file)}${c.source.sheet ? ` :: ${esc(c.source.sheet)} row ${c.source.row}` : ''}</span> ${lcChip(c.lifecycle_status)}` : '<span class="muted">—</span>'}</td>
      <td>${a ? `<code>${esc(a.file)}</code><br>${esc(a.full_title)} ${execChip(a.automation_status)}` : m.automation_asset_id ? `<code>${esc(m.automation_asset_id)}</code>` : '<span class="muted">—</span>'}</td>
      <td>${chip(m.coverage)}<br><span class="muted">conf ${m.confidence}${m.source === 'generated' ? ' · generated' : ''}</span></td>
      <td><ul>${(m.evidence || []).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>${(m.gaps || []).length ? `<div class="gaps"><b>Gaps:</b><ul>${m.gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul></div>` : ''}</td></tr>`;
  }).join('');
  return `<tr class="req ${r.in_scope ? '' : 'oos'}">
    <td><b>${esc(r.id)}</b></td>
    <td>${esc(r.text)}${r.in_scope ? '' : ' <span class="muted">(out of scope)</span>'}</td>
    <td>${changeBadge(r.change_type)}</td>
    <td>${esc(r.priority)}</td>
    <td>${chip(r.baseline.manual)}${r.projected.manual !== r.baseline.manual ? ` → ${chip(r.projected.manual)}` : ''}</td>
    <td>${chip(r.baseline.automated)}${r.projected.automated !== r.baseline.automated ? ` → ${chip(r.projected.automated)}` : ''}</td>
    <td>${execChip(r.projected.automation_execution)}</td>
    <td>${(dec?.actions || []).map((a) => `<span class="action">${esc(a.replace(/_/g, ' ').toLowerCase())}</span>`).join(' ')}</td></tr>
  <tr class="detail"><td></td><td colspan="7"><details><summary>Evidence, tests and changes</summary>
    <div class="dgrid">
      <div><b>Source:</b> ${esc(req.source)} · confidence ${esc(req.confidence)}${req.evidence ? `<br><b>Quote:</b> <i>${esc(req.evidence)}</i>` : ''}</div>
      ${req.old_text || req.new_text ? `<div><b>Previous:</b> ${esc(req.old_text || '—')}<br><b>New:</b> ${esc(req.new_text || req.text)}</div>` : ''}
    </div>
    ${maps.length ? `<table class="inner"><thead><tr><th>Manual case</th><th>Automation</th><th>Coverage</th><th>Evidence</th></tr></thead><tbody>${mapRows}</tbody></table>` : '<p class="muted">No existing tests mapped to this requirement.</p>'}
    ${gens.length ? `<p><b>Generated manual cases:</b> ${gens.map((g) => `${esc(g.assigned_id || g.temp_id)} – ${esc(g.title)} (${esc(verdictOf.get(g.temp_id)?.verdict || 'not reviewed')})`).join('; ')}</p>` : ''}
    ${autos.length ? `<p><b>Generated automation:</b> ${autos.map((t) => `<code>${esc(t.file)}</code> ${esc(t.title)} ${execChip(t.status)}`).join('; ')}</p>` : ''}
  </details></td></tr>`;
}).join('');

const q = decisions.queues || {};
const recs = [
  ['New manual cases required', (q.manual_generation || []).length],
  ['Manual cases to automate', (q.automation_generation || []).reduce((n, x) => n + Math.max(1, (x.test_case_uids || []).length), 0)],
  ['Existing automation to execute', (q.execute_existing || []).length],
  ['Failing automation to investigate', (q.investigate_failure || []).length],
  ['Requirements with lifecycle impact', (q.lifecycle_review || []).length],
  ['Needs human review', (q.human_review || []).length],
  ['Reuse as-is', (q.reuse || []).length],
];

const lcRows = lifecycle.changes.map((c) => {
  const tc = caseByUid.get(c.test_case_uid);
  return `<tr><td><b>${esc(c.test_case_id || tc?.test_case_id)}</b> ${esc(tc?.title || '')}<br><span class="muted">${esc(tc?.source?.file || '')} ${tc?.source?.sheet ? `:: ${esc(tc.source.sheet)} row ${tc.source.row}` : ''}</span></td>
  <td>${lcChip(c.current_status || tc?.lifecycle_status || 'Active')} → ${lcChip(c.new_status)}</td><td>${esc(c.requirement_id || '')}</td><td>${esc(c.reason)}</td>
  <td>${esc(c.superseded_by || c.superseded_by_temp_id || '')}</td><td>${c.applied_at ? '✓ written to sheet' : '<span class="muted">not written</span>'}</td></tr>`;
}).join('');

const genRows = generated.cases.map((g) => {
  const v = verdictOf.get(g.temp_id);
  return `<tr><td><b>${esc(g.assigned_id || g.temp_id)}</b></td><td>${esc(g.title)}<details><summary>steps</summary><ol>${(g.steps || []).map((s) => `<li>${esc(s.action)}<br><span class="muted">→ ${esc(s.expected_result)}</span></li>`).join('')}</ol></details></td>
  <td>${esc((g.requirement_ids || []).join(', '))}</td><td>${esc(g.test_type)}</td><td>${esc(g.priority || '')}</td>
  <td>${v ? `<span class="chip ${v.verdict === 'approved' ? 'good' : v.verdict === 'rejected' ? 'critical' : 'warning'}">${esc(v.verdict)}</span>` : '<span class="muted">not reviewed</span>'}</td>
  <td>${g.target ? `${esc(g.target.file)} :: ${esc(g.target.sheet)} row ${g.target.row}` : '<span class="muted">not written</span>'}</td></tr>`;
}).join('');

const autoRows = (automation?.tests || []).map((t) => `<tr><td><code>${esc(t.file)}</code></td><td>${esc(t.title)}</td><td>${esc((t.test_case_ids || []).join(', '))}</td><td>${esc((t.requirement_ids || []).join(', '))}</td><td>${execChip(t.status)}</td><td>${esc(t.notes || '')}</td></tr>`).join('');
const autoReviewIssues = reviewAuto.items.filter((i) => i.verdict !== 'approved');
const execRows = executions.runs.slice(-10).reverse().map((r) => `<tr><td>${esc(r.run_id)}</td><td>${r.list_only ? 'list/compile' : 'execution'}</td><td>${esc(r.base_url || '')}</td><td>${esc(Object.entries(r.totals || {}).map(([k, v]) => `${k}: ${v}`).join(', '))}</td></tr>`).join('');
const analysisRows = (execAnalysis.results || []).map((r) => `<tr><td><code>${esc(r.asset_id)}</code></td><td>${execChip(r.status)}</td><td><span class="badge">${esc(r.classification || '')}</span></td><td>${esc(r.summary || '')}${r.defect_candidate ? `<br><b>Defect candidate:</b> ${esc(r.defect_candidate.title)}` : ''}</td></tr>`).join('');

const ic = inv.counts;
const lcCounts = Object.entries(ic.manual_by_lifecycle || {}).map(([k, v]) => `${lcChip(k)} <b>${v}</b>`).join(' &nbsp; ');
const srcRows = Object.entries(ic.manual_by_source || {}).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v}</td></tr>`).join('');
const featureLc = Object.entries(cov.feature_cases?.by_lifecycle || {}).map(([k, v]) => `${lcChip(k)} <b>${v}</b>`).join(' &nbsp; ');

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>QA Coverage – ${esc(meta.name)}</title>
<style>
:root{color-scheme:light;--surface:#ffffff;--plane:#f9f9f9;--ink:#191919;--ink2:#666666;--grid:#e7e7e7;--axis:#c2c2c2;--ring:rgba(11,11,11,.10);
--s1:#257de0;--s1soft:#84b9f3;--good:#0aac23;--warning:#fbb315;--serious:#f18a59;--critical:#dc3c3d;--goodtext:#006c10}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--surface:#191919;--plane:#0b0b0b;--ink:#efefef;--ink2:#9c9c9c;--grid:#303030;--axis:#474747;--ring:rgba(255,255,255,.10);--s1:#338ced;--s1soft:#1757ac;--goodtext:#53c556}}
*{box-sizing:border-box}body{margin:0;background:var(--plane);color:var(--ink);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1280px;margin:0 auto;padding:24px}
h1{font-size:22px;margin:0 0 2px}h2{font-size:16px;margin:28px 0 10px}.muted{color:var(--ink2)}
.card{background:var(--surface);border:1px solid var(--ring);border-radius:10px;padding:16px;margin-bottom:12px}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}
.tile{background:var(--surface);border:1px solid var(--ring);border-radius:10px;padding:14px}
.tlabel{color:var(--ink2);font-size:12px;text-transform:uppercase;letter-spacing:.04em}.hero{font-size:30px;font-weight:650;margin:4px 0 0}.sub{color:var(--ink2);font-size:12px;margin-bottom:6px}
.barrow{display:grid;grid-template-columns:38px 1fr 44px;align-items:center;gap:6px;font-size:11px;color:var(--ink2);margin-top:3px}
.track{height:8px;background:var(--grid);border-radius:4px;overflow:hidden}.fill{height:100%;border-radius:4px}.fill.now{background:var(--s1)}.fill.after{background:var(--s1soft)}.barval{text-align:right}
table{width:100%;border-collapse:collapse;background:var(--surface)}th,td{text-align:left;vertical-align:top;padding:7px 8px;border-bottom:1px solid var(--grid)}
th{font-size:12px;color:var(--ink2);font-weight:600;border-bottom:1px solid var(--axis)}td.num{text-align:right;font-variant-numeric:tabular-nums}
tr.detail td{border-bottom:1px solid var(--axis);padding-top:0}tr.req td{border-bottom:none}tr.oos{opacity:.6}
table.inner{margin-top:8px;font-size:13px}table.inner td{border-bottom:1px solid var(--grid)}
details summary{cursor:pointer;color:var(--s1);font-size:12px}ul{margin:2px 0;padding-left:18px}ol{margin:4px 0;padding-left:18px}
.chip{display:inline-flex;gap:4px;align-items:center;padding:1px 8px;border-radius:999px;font-size:12px;border:1px solid var(--ring);white-space:nowrap;color:var(--ink)}
.chip.good{background:color-mix(in srgb,var(--good) 18%,transparent)}.chip.warning{background:color-mix(in srgb,var(--warning) 25%,transparent)}
.chip.serious{background:color-mix(in srgb,var(--serious) 22%,transparent)}.chip.critical{background:color-mix(in srgb,var(--critical) 18%,transparent)}.chip.neutral{background:var(--grid)}
.badge{font-size:11px;padding:1px 6px;border-radius:4px;background:var(--grid);font-weight:600}
.action{display:inline-block;font-size:11px;padding:1px 6px;border:1px solid var(--axis);border-radius:4px;margin:1px 0}
.gaps{margin-top:4px}.dgrid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:8px 0}code{font-size:12px}
.recs{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px}.rec{display:flex;justify-content:space-between;gap:10px;align-items:center;background:var(--surface);border:1px solid var(--ring);border-radius:8px;padding:10px 12px}.rec b{font-size:18px}
.note{font-size:12px;color:var(--ink2)}
</style></head><body><main>
<h1>Release QA Intelligence – ${esc(meta.name)}</h1>
<div class="muted">${esc(config.project_name)}${meta.release ? ` · Release ${esc(meta.release)}` : ''}${reqDoc.feature?.module ? ` · ${esc(reqDoc.feature.module)}` : ''} · report ${esc(cov.generated_at.slice(0, 16).replace('T', ' '))} UTC · inventory read ${esc(inv.generated_at.slice(0, 16).replace('T', ' '))} UTC</div>
${reqDoc.feature?.summary ? `<p>${esc(reqDoc.feature.summary)}</p>` : ''}

<h2>Coverage</h2>
<div class="tiles">
${tile('In-scope requirements', b.in_scope_requirements, null, '')}
${tile('Requirement coverage', b.requirement_coverage_pct, p.requirement_coverage_pct, '%', 'Requirements fully covered by a manual or automated test')}
${tile('Manual coverage', b.manual_coverage_pct, p.manual_coverage_pct, '%', 'Requirements fully covered by an active manual case')}
${tile('Automation coverage', b.automation_coverage_pct, p.automation_coverage_pct, '%', 'Requirements fully covered by an automated test (implemented)')}
${tile('Validated automation', b.validated_automation_pct, p.validated_automation_pct, '%', 'Requirements whose covering automation passed on its latest run')}
${tile('Scenario automation', b.scenario_automation_pct, p.scenario_automation_pct, '%', 'Mapped manual scenarios that have automation')}
${tile('Automation gaps', b.automation_gaps, p.automation_gaps, '', 'In-scope requirements without full automation')}
${tile('Manual gaps', b.manual_gaps, p.manual_gaps, '', 'In-scope requirements without a full manual case')}
</div>
<p class="note">"Now" counts only cases with lifecycle status ${esc(cov.countable_statuses.join(' / '))}. "After" also counts reviewer-approved AI-generated drafts and newly generated automation. Mappings with confidence below ${cov.confidence_threshold} are treated as uncertain and never count. Deprecated and superseded cases are never deleted and never counted as coverage.</p>

<h2>Test inventory (re-read from source this run)</h2>
<div class="card">
<div><b>${ic.manual_total}</b> manual cases · <b>${ic.manual_new_since_last_run}</b> new since last run · <b>${ic.manual_missing_from_source}</b> no longer in source (kept in registry) · <b>${ic.automation_total}</b> automated tests (${esc(Object.entries(ic.automation_by_framework || {}).map(([k, v]) => `${k} ${v}`).join(', '))}) · <b>${ic.automation_without_assertions}</b> without assertions</div>
<div style="margin-top:8px">All cases by lifecycle: ${lcCounts}</div>
<div style="margin-top:6px">Cases related to this feature (${cov.feature_cases?.total || 0}): ${featureLc || '<span class="muted">none</span>'}</div>
<details style="margin-top:8px"><summary>Cases per source file / sheet</summary><table><thead><tr><th>Source</th><th class="num">Cases</th></tr></thead><tbody>${srcRows}</tbody></table></details>
</div>

<h2>Agent recommendations</h2>
<div class="recs">${recs.map(([l, n]) => `<div class="rec"><span>${esc(l)}</span><b>${n}</b></div>`).join('')}</div>

<h2>Requirement coverage</h2>
<table><thead><tr><th>ID</th><th>Requirement</th><th>Change</th><th>Priority</th><th>Manual</th><th>Automated</th><th>Latest run</th><th>Actions</th></tr></thead><tbody>${reqRows}</tbody></table>

${lifecycle.changes.length ? `<h2>Lifecycle changes (nothing deleted)</h2><table><thead><tr><th>Test case</th><th>Status</th><th>Req.</th><th>Reason</th><th>Superseded by</th><th>Sheet</th></tr></thead><tbody>${lcRows}</tbody></table>` : ''}

${generated.cases.length ? `<h2>Generated manual test cases</h2><table><thead><tr><th>ID</th><th>Title</th><th>Reqs</th><th>Type</th><th>Priority</th><th>Review</th><th>Written to</th></tr></thead><tbody>${genRows}</tbody></table>` : ''}
${applyLog?.google_sheet_writebacks?.length ? `<p class="note">Google Sheet changes: ${applyLog.google_sheet_writebacks.map((g) => `${esc(g.source)} → ${esc(g.xlsx_with_changes)}`).join('; ')}</p>` : ''}

${automation ? `<h2>Generated automation</h2><div class="card">Branch <code>${esc(automation.branch)}</code>${automation.commit ? ` · commit <code>${esc(automation.commit)}</code>` : ''} · local only, not pushed<br>Files: ${(automation.files_changed || []).map((f) => `<code>${esc(f)}</code>`).join(', ')}</div>
<table><thead><tr><th>File</th><th>Test</th><th>Manual cases</th><th>Reqs</th><th>Status</th><th>Notes</th></tr></thead><tbody>${autoRows}</tbody></table>
${autoReviewIssues.length ? `<p><b>Reviewer findings:</b></p><ul>${autoReviewIssues.map((i) => `<li><code>${esc(i.id)}</code> – ${esc(i.verdict)}: ${esc((i.issues || []).map((x) => `[${x.severity}] ${x.message}`).join('; '))}</li>`).join('')}</ul>` : ''}` : ''}

${executions.runs.length ? `<h2>Executions</h2><table><thead><tr><th>Run</th><th>Type</th><th>Base URL</th><th>Totals</th></tr></thead><tbody>${execRows}</tbody></table>` : ''}
${analysisRows ? `<h2>Failure analysis</h2><table><thead><tr><th>Test</th><th>Status</th><th>Classification</th><th>Summary</th></tr></thead><tbody>${analysisRows}</tbody></table>` : ''}

${(reqDoc.open_questions || []).length ? `<h2>Open questions</h2><ul>${reqDoc.open_questions.map((x) => `<li>${esc(typeof x === 'string' ? x : x.question)}</li>`).join('')}</ul>` : ''}
${(q.human_review || []).length ? `<h2>Needs human review</h2><ul>${q.human_review.map((h) => `<li><b>${esc(h.requirement_id)}</b>: ${esc(h.reason)}</li>`).join('')}</ul>` : ''}
${runLog.steps?.length ? `<h2>Run log</h2><table><thead><tr><th>Step</th><th>Status</th><th>Note</th></tr></thead><tbody>${runLog.steps.map((s) => `<tr><td>${esc(s.step)}</td><td>${esc(s.status)}</td><td>${esc(s.note || '')}</td></tr>`).join('')}</tbody></table>` : ''}
</main></body></html>`;

const out = featureFile(feature, 'report.html');
fs.writeFileSync(out, html);
const copy = path.join(ensureDir(path.join(ROOT, 'output', feature)), 'report.html');
fs.copyFileSync(out, copy);
console.log(`Report: ${rel(out)}  (copy: ${rel(copy)})`);
