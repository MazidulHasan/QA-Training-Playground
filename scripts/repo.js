#!/usr/bin/env node
// Manage the target automation repository (cloned into this folder).
//   node scripts/repo.js sync                 clone (first time) or fetch + fast-forward the base branch
//   node scripts/repo.js branch <feature>     create / switch to qa-agent/<feature> from the base branch
//   node scripts/repo.js install              install the repo's dependencies and Playwright browsers
//   node scripts/repo.js status               show branch, commit, uncommitted changes
// Nothing is ever pushed. Commits are made by the Automation Agent on the qa-agent/* branch only.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { loadConfig, abs, rel, loadEnvFile, positional, fail, slugify, ROOT } from './lib/common.js';

const config = loadConfig();
const repoUrl = config.automation?.repo_url;
const repoPath = abs(config.automation?.local_path || 'workspace/repo');
const env = loadEnvFile(path.join(ROOT, config.execution?.env_file || '.env'));

function git(args, opts = {}) {
  const extra = [];
  if (env.GITHUB_TOKEN && /^https:\/\/github\.com\//.test(repoUrl || '')) {
    const basic = Buffer.from(`x-access-token:${env.GITHUB_TOKEN}`).toString('base64');
    extra.push('-c', `http.https://github.com/.extraheader=AUTHORIZATION: basic ${basic}`);
  }
  return execFileSync('git', [...extra, ...args], { encoding: 'utf8', stdio: opts.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'], cwd: opts.cwd });
}

function inRepo(args, opts = {}) {
  return git(['-C', repoPath, ...args], opts);
}

function baseBranch() {
  if (config.automation?.base_branch) return config.automation.base_branch;
  try {
    return inRepo(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).trim().replace(/^origin\//, '');
  } catch {
    // no origin/HEAD: first existing of main / master (remote, then local), else the current branch
    for (const b of ['main', 'master']) {
      for (const ref of [`refs/remotes/origin/${b}`, `refs/heads/${b}`]) {
        try { inRepo(['rev-parse', '--verify', '--quiet', ref]); return b; } catch { /* try next */ }
      }
    }
    return inRepo(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  }
}

function isClean() {
  return inRepo(['status', '--porcelain']).trim() === '';
}

const cmd = positional(0);

if (cmd === 'sync') {
  if (!fs.existsSync(path.join(repoPath, '.git'))) {
    if (!repoUrl) fail('config.automation.repo_url is empty. Set it with /qa-setup or edit config/project.config.json.');
    fs.mkdirSync(path.dirname(repoPath), { recursive: true });
    console.log(`Cloning ${repoUrl} -> ${rel(repoPath)}`);
    git(['clone', repoUrl, repoPath], { inherit: true });
  } else {
    try { inRepo(['fetch', '--all', '--prune'], { inherit: true }); } catch { console.log('fetch failed or no remote; using local state'); }
    const current = inRepo(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    const base = baseBranch();
    if (current === base && isClean()) {
      inRepo(['merge', '--ff-only', `origin/${base}`], { inherit: true });
    } else {
      console.log(`On ${current} (base is ${base}); not fast-forwarding. Analysis uses the checked-out branch.`);
    }
  }
  console.log(`Repo ready: ${rel(repoPath) || "."} @ ${inRepo(['rev-parse', '--abbrev-ref', 'HEAD']).trim()} ${inRepo(['rev-parse', '--short', 'HEAD']).trim()}`);
} else if (cmd === 'branch') {
  const feature = positional(1);
  if (!feature) fail('usage: node scripts/repo.js branch <feature-slug>');
  const name = `${config.automation?.branch_prefix || 'qa-agent/'}${slugify(feature)}`;
  const exists = inRepo(['branch', '--list', name]).trim() !== '';
  if (!isClean()) fail(`Uncommitted changes in ${rel(repoPath)}. Commit or stash them first.`);
  if (exists) inRepo(['checkout', name], { inherit: true });
  else {
    const base = baseBranch();
    let start = base;
    try { inRepo(['rev-parse', '--verify', `origin/${base}`]); start = `origin/${base}`; } catch { /* local only */ }
    inRepo(['checkout', '-b', name, start], { inherit: true });
  }
  console.log(`On branch ${name}`);
} else if (cmd === 'install') {
  const ex = config.execution || {};
  for (const c of [ex.install_command || 'npm ci', ex.browsers_install_command || 'npx playwright install']) {
    console.log(`> ${c}`);
    execSync(c, { cwd: repoPath, stdio: 'inherit' });
  }
} else if (cmd === 'status') {
  if (!fs.existsSync(path.join(repoPath, '.git'))) fail(`No repo at ${rel(repoPath)}. Run: node scripts/repo.js sync`);
  console.log(`Path:   ${rel(repoPath) || '. (this folder)'}`);
  let remote = '(none)';
  try { remote = inRepo(['remote', 'get-url', 'origin']).trim(); } catch { /* local-only repo */ }
  console.log(`Remote: ${remote}`);
  console.log(`Branch: ${inRepo(['rev-parse', '--abbrev-ref', 'HEAD']).trim()} @ ${inRepo(['rev-parse', '--short', 'HEAD']).trim()} (base: ${baseBranch()})`);
  console.log(inRepo(['status', '--short']) || '(clean)');
} else {
  fail('usage: node scripts/repo.js <sync|branch <feature>|install|status>');
}
