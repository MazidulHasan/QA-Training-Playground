#!/usr/bin/env node
// Setup check: prints what is configured and what is missing.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, CONFIG_PATH, abs, rel, walk, loadEnvFile } from './lib/common.js';

const ok = (m) => console.log(`  [ok]   ${m}`);
const warn = (m) => console.log(`  [warn] ${m}`);
const bad = (m) => console.log(`  [MISSING] ${m}`);

console.log('QA agent setup check');
const [maj, min] = process.versions.node.split('.').map(Number);
(maj > 20 || (maj === 20 && min >= 12)) ? ok(`node ${process.versions.node}`) : bad(`node >= 20.12 required (have ${process.versions.node})`);
fs.existsSync(path.join(ROOT, 'node_modules', 'exceljs')) ? ok('dependencies installed') : bad('dependencies: run  npm install');
try { execFileSync('git', ['--version']); ok('git available'); } catch { bad('git not found'); }

if (!fs.existsSync(CONFIG_PATH)) { bad('config/project.config.json'); process.exit(1); }
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
ok(`project: ${config.project_name} (${config.project_id})`);

const ex = config.manual_tests?.excel || {};
const exts = ex.extensions || ['.xlsx', '.xlsm', '.csv'];
let n = 0;
for (const p of ex.paths || []) {
  const full = abs(p);
  if (!fs.existsSync(full)) { bad(`excel path ${p} does not exist (create it and drop your .xlsx files there)`); continue; }
  const files = fs.statSync(full).isFile() ? [full] : walk(full, { filter: (f) => exts.includes(path.extname(f).toLowerCase()) && !path.basename(f).startsWith('~$') });
  n += files.length;
  files.length ? ok(`excel path ${p}: ${files.length} file(s) - ${files.slice(0, 5).map((f) => path.basename(f)).join(', ')}${files.length > 5 ? ', …' : ''}`) : warn(`excel path ${p}: no spreadsheet files yet`);
}
if (!n) warn('no manual-test spreadsheets found');
(config.manual_tests?.google_sheets || []).length ? ok(`google sheets configured: ${config.manual_tests.google_sheets.length}`) : warn('no Google Sheets configured (optional)');
config.manual_tests?.jira_tests?.enabled ? ok(`Jira test cases: ${config.manual_tests.jira_tests.jql}`) : warn('Jira/Xray test-case import disabled (optional)');
config.requirements?.jira_project_key ? ok(`Jira project: ${config.requirements.jira_project_key}`) : warn('requirements.jira_project_key empty (optional, used for searches)');

config.automation?.repo_url ? ok(`automation repo: ${config.automation.repo_url}`)
  : fs.existsSync(path.join(abs(config.automation?.local_path || 'workspace/repo'), '.git')) ? ok('automation repo: local folder (no repo_url needed)')
  : bad('automation.repo_url empty');
const repo = abs(config.automation?.local_path || 'workspace/repo');
fs.existsSync(path.join(repo, '.git')) ? ok(`repo ready at ${rel(repo) || '. (this folder)'}`) : bad(`repo not cloned: node scripts/repo.js sync`);
fs.existsSync(path.join(repo, 'node_modules')) ? ok('repo dependencies installed') : warn('repo dependencies not installed: node scripts/repo.js install');

const envFile = path.join(ROOT, config.execution?.env_file || '.env');
if (!fs.existsSync(envFile)) bad(`${rel(envFile)} (copy .env.example and set STAGING_URL)`);
else {
  const env = loadEnvFile(envFile);
  env.STAGING_URL || env.BASE_URL ? ok(`.env STAGING_URL set`) : bad('.env has no STAGING_URL');
}
console.log('\nIntegrations (Atlassian MCP for Jira/Confluence, Google Drive connector for Sheets) are checked by Claude at run time.');
