#!/usr/bin/env node
// Feature workspace management.
//   node scripts/feature.js init <slug> [--name "Transaction Limits"] [--release 2.4] [--module "Spend Account"] [--sources "SPEND-105, https://x.atlassian.net/wiki/..., inputs/docs/spec.pdf"]
//   node scripts/feature.js list
//   node scripts/feature.js status <slug>     which pipeline artifacts exist
import fs from 'node:fs';
import path from 'node:path';
import { featureDir, featureFile, readJson, writeJson, positional, arg, fail, nowIso, slugify, FEATURES_DIR, rel } from './lib/common.js';

const cmd = positional(0);
const ARTIFACTS = ['feature.json', 'requirements.json', 'mappings.json', 'coverage.json', 'decisions.json', 'lifecycle-changes.json', 'generated-cases.json', 'review-manual.json', 'excel-apply-log.json', 'automation-result.json', 'review-automation.json', 'executions.json', 'run-log.json', 'report.html'];

function classify(ref) {
  const r = ref.trim();
  if (/^[A-Z][A-Z0-9]{1,9}-\d+$/.test(r)) return { type: 'jira', ref: r };
  if (/atlassian\.net\/wiki|confluence/i.test(r)) return { type: 'confluence', ref: r };
  if (/atlassian\.net\/browse\/|\/jira\//i.test(r)) return { type: 'jira', ref: r.match(/[A-Z][A-Z0-9]{1,9}-\d+/)?.[0] || r };
  if (/^https?:\/\//.test(r)) return { type: 'url', ref: r };
  if (fs.existsSync(r)) return { type: fs.statSync(r).isDirectory() ? 'folder' : 'file', ref: r };
  return { type: 'text', ref: r };
}

if (cmd === 'init') {
  const slug = slugify(positional(1) || '');
  if (!slug) fail('usage: node scripts/feature.js init <slug> [--name ..] [--release ..] [--module ..] [--sources "a, b"]');
  const file = featureFile(slug, 'feature.json');
  const existing = readJson(file, null);
  const sources = arg('sources') ? String(arg('sources')).split(/\s*[,;]\s*/).filter(Boolean).map(classify) : [];
  const doc = {
    slug,
    name: arg('name') || existing?.name || slug.replace(/-/g, ' '),
    release: arg('release') || existing?.release || null,
    module: arg('module') || existing?.module || null,
    sources: [...(existing?.sources || []), ...sources.filter((s) => !(existing?.sources || []).some((e) => e.ref === s.ref))],
    created_at: existing?.created_at || nowIso(),
    updated_at: nowIso(),
  };
  fs.mkdirSync(path.join(featureDir(slug), 'input'), { recursive: true });
  writeJson(file, doc);
  console.log(`Feature workspace: ${rel(featureDir(slug))}`);
  console.log(`Drop extra documents / screenshots / PDFs into: ${rel(path.join(featureDir(slug), 'input'))}`);
  console.log(JSON.stringify(doc, null, 2));
} else if (cmd === 'list') {
  if (!fs.existsSync(FEATURES_DIR)) { console.log('(no features yet)'); process.exit(0); }
  for (const d of fs.readdirSync(FEATURES_DIR)) {
    const f = readJson(path.join(FEATURES_DIR, d, 'feature.json'), null);
    const cov = readJson(path.join(FEATURES_DIR, d, 'coverage.json'), null);
    console.log(`${d.padEnd(32)} ${f?.name || ''}  ${f?.release ? `release ${f.release}` : ''}  ${cov ? `coverage ${cov.baseline.requirement_coverage_pct}% -> ${cov.projected.requirement_coverage_pct}%` : ''}`);
  }
} else if (cmd === 'status') {
  const slug = positional(1);
  if (!slug) fail('usage: node scripts/feature.js status <slug>');
  for (const a of ARTIFACTS) {
    const p = featureFile(slug, a);
    console.log(`${fs.existsSync(p) ? '[x]' : '[ ]'} ${a}${fs.existsSync(p) ? `  (${fs.statSync(p).mtime.toISOString().slice(0, 16)})` : ''}`);
  }
  const input = path.join(featureDir(slug), 'input');
  if (fs.existsSync(input)) console.log(`input/: ${fs.readdirSync(input).join(', ') || '(empty)'}`);
} else {
  fail('usage: node scripts/feature.js <init|list|status>');
}
