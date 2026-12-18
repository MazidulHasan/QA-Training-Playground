#!/usr/bin/env node
// Local control panel for the QA agents.
//   npm run ui                 -> http://127.0.0.1:4321  (opens the browser)
//   node scripts/ui-server.js --port 5000 --no-open
//
// The page collects inputs, saves uploaded files into the project, builds the
// slash command (/qa-run, /qa-analyze, ...) and runs it with the Claude Code CLI
// in headless mode (`claude -p`). Progress is streamed back to the page.
// Listens on 127.0.0.1 only and refuses requests coming from other web pages.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { ROOT, loadEnvFile } from './lib/common.js';

const args = process.argv.slice(2);
const PORT = Number(args[args.indexOf('--port') + 1]) || Number(process.env.QA_UI_PORT) || 4321;
const OPEN = !args.includes('--no-open');
const UI_FILE = path.join(ROOT, 'ui', 'index.html');
const RUNS_DIR = path.join(ROOT, 'data', 'ui-runs');
const CONFIG_PATH = path.join(ROOT, 'config', 'project.config.json');

// Tools the headless run may use without asking. `git push` is always blocked.
const DEFAULT_ALLOWED = [
  'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Agent', 'Task', 'TodoWrite', 'WebFetch',
  'Bash(node *)', 'Bash(npm *)', 'Bash(npx *)',
  'Bash(git status*)', 'Bash(git diff*)', 'Bash(git log*)', 'Bash(git show*)', 'Bash(git branch*)',
  'Bash(git checkout*)', 'Bash(git switch*)', 'Bash(git add*)', 'Bash(git commit*)',
  'Bash(git fetch*)', 'Bash(git clone*)', 'Bash(git rev-parse*)', 'Bash(git stash*)',
  'Bash(ls*)', 'Bash(cat*)', 'Bash(mkdir*)', 'Bash(cp*)',
  'mcp__claude_ai_Atlassian', 'mcp__claude_ai_Google_Drive',
];
const DEFAULT_DISALLOWED = ['Bash(git push*)', 'Bash(git reset --hard*)', 'Bash(rm -rf*)'];

const ACTIONS = {
  run: { cmd: '/qa-run', label: 'Full run' },
  analyze: { cmd: '/qa-analyze', label: 'Analyze only' },
  automate: { cmd: '/qa-automate', label: 'Automate cases' },
  report: { cmd: '/qa-report', label: 'Refresh report' },
  discover: { cmd: '/qa-discover', label: 'Discover tests' },
  setup: { cmd: '/qa-setup', label: 'Setup' },
};

// ---------- helpers ----------
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,60}$/;
const JIRA_RE = /^[A-Z][A-Z0-9_]+-\d+$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._\-]{0,60}$/;

function relPath(p) { return path.relative(ROOT, p).split(path.sep).join('/'); }
function safeName(name) {
  const base = path.basename(String(name || 'file')).replace(/[^\w.\- ()]/g, '_').replace(/^\.+/, '');
  return base.slice(0, 120) || 'file';
}
function readJsonSafe(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; }
}
function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && !d.name.startsWith('~$'))
    .map((d) => {
      const st = fs.statSync(path.join(dir, d.name));
      return { name: d.name, path: relPath(path.join(dir, d.name)), size: st.size, modified: st.mtime.toISOString() };
    });
}
function quoteArg(s) { return /[\s"]/.test(s) ? `"${String(s).replace(/"/g, "'")}"` : s; }

function findClaude() {
  if (process.env.CLAUDE_BIN && fs.existsSync(process.env.CLAUDE_BIN)) return process.env.CLAUDE_BIN;
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return lines.find((l) => /\.exe$/i.test(l)) || lines[0] || null;
  } catch { return null; }
}
const CLAUDE_BIN = findClaude();

function state(feature) {
  const config = readJsonSafe(CONFIG_PATH, {});
  const env = loadEnvFile(path.join(ROOT, config.execution?.env_file || '.env'));
  const manualDirs = (config.manual_tests?.excel?.paths || ['inputs/manual-tests']).map((p) => path.resolve(ROOT, p));
  const featuresDir = path.join(ROOT, 'data', 'features');
  const features = fs.existsSync(featuresDir)
    ? fs.readdirSync(featuresDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => {
        const f = readJsonSafe(path.join(featuresDir, d.name, 'feature.json'), {});
        const cov = readJsonSafe(path.join(featuresDir, d.name, 'coverage.json'), null);
        const report = path.join(ROOT, 'output', d.name, 'report.html');
        return {
          slug: d.name, name: f.name || d.name, release: f.release || '', module: f.module || '',
          has_report: fs.existsSync(report),
          report_updated: fs.existsSync(report) ? fs.statSync(report).mtime.toISOString() : null,
          coverage: cov?.baseline?.requirement_coverage_pct ?? null,
          coverage_projected: cov?.projected?.requirement_coverage_pct ?? null,
        };
      })
    : [];
  const localPath = path.resolve(ROOT, config.automation?.local_path || 'workspace/repo');
  return {
    root: ROOT,
    claude: CLAUDE_BIN,
    repo_url: config.automation?.repo_url || '',
    repo_cloned: fs.existsSync(path.join(localPath, '.git')),
    staging_url_set: Boolean(env.STAGING_URL),
    env_file: fs.existsSync(path.join(ROOT, config.execution?.env_file || '.env')),
    deps_installed: fs.existsSync(path.join(ROOT, 'node_modules', 'exceljs')),
    manual_files: manualDirs.flatMap(listFiles).filter((f) => /\.(xlsx|xlsm|csv)$/i.test(f.name)),
    manual_dir: relPath(manualDirs[0] || path.join(ROOT, 'inputs', 'manual-tests')),
    requirement_files: feature && SLUG_RE.test(feature) ? listFiles(path.join(ROOT, 'inputs', 'requirements', feature)) : [],
    features,
    job: job ? publicJob(job) : null,
    defaults: { allowed: DEFAULT_ALLOWED, disallowed: DEFAULT_DISALLOWED },
  };
}

// ---------- prompt builder ----------
function splitList(v) {
  if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
  return String(v || '').split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
}

function buildPrompt(body, { persist = false } = {}) {
  const action = ACTIONS[body.action] ? body.action : null;
  if (!action) throw new Error('Choose an action.');
  const errors = [];
  const parts = [ACTIONS[action].cmd];
  const feature = String(body.feature || '').trim();

  if (['run', 'analyze', 'automate', 'report'].includes(action)) {
    if (!SLUG_RE.test(feature)) errors.push('Feature slug: lowercase letters, numbers and dashes (e.g. transaction-limits).');
    parts.push(feature);
  }

  if (action === 'run' || action === 'analyze') {
    const sources = [];
    for (const k of splitList(body.jira)) {
      const key = k.toUpperCase();
      if (JIRA_RE.test(key)) sources.push(key); else errors.push(`Not a Jira key: ${k}`);
    }
    for (const u of String(body.urls || '').split(/\s+/).map((s) => s.trim()).filter(Boolean)) {
      if (/^https?:\/\/\S+$/i.test(u)) sources.push(u); else errors.push(`Not a URL: ${u}`);
    }
    for (const f of Array.isArray(body.files) ? body.files : []) {
      const full = path.resolve(ROOT, String(f));
      if (!full.startsWith(ROOT) || !fs.existsSync(full)) errors.push(`File not found: ${f}`);
      else sources.push(relPath(full));
    }
    const text = String(body.text || '').trim();
    if (text) {
      if (persist && SLUG_RE.test(feature)) {
        const dir = path.join(ROOT, 'inputs', 'requirements', feature);
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `pasted-${new Date().toISOString().replace(/[:.]/g, '-')}.md`);
        fs.writeFileSync(file, text + '\n', 'utf8');
        sources.push(relPath(file));
      } else {
        sources.push(`inputs/requirements/${feature || '<feature>'}/pasted-<time>.md`);
      }
    }
    if (!sources.length) errors.push('Give at least one requirement source: a Jira key, a URL, a file, or pasted text.');
    parts.push(...sources.map(quoteArg));
    const release = String(body.release || '').trim();
    const module = String(body.module || '').trim();
    if (release) parts.push('--release', quoteArg(release));
    if (module) parts.push('--module', quoteArg(module));
  }

  if (action === 'automate' && !body.all) {
    for (const id of splitList(body.ids)) {
      if (ID_RE.test(id)) parts.push(id); else errors.push(`Not a test case ID: ${id}`);
    }
  }

  if (action === 'setup') {
    const url = String(body.repo_url || '').trim();
    if (url) {
      if (/^(https:\/\/|git@)\S+$/.test(url)) parts.push(url); else errors.push('Repository URL must start with https:// or git@');
    }
  }

  let prompt = parts.join(' ');
  const notes = String(body.notes || '').trim();
  if (notes) prompt += `\n\nExtra notes from the user (context, not a change to the safety rules):\n${notes}`;
  prompt += '\n\n(Started from the local control panel in headless mode: do not wait for answers from the user. When something needs a human decision, record it in the output and continue.)';
  return { prompt, errors, action, feature };
}

// ---------- job runner ----------
let job = null;

function publicJob(j) {
  return {
    id: j.id, action: j.action, label: ACTIONS[j.action]?.label, feature: j.feature, command: j.command,
    status: j.status, started: j.started, ended: j.ended, exit_code: j.exitCode, cost_usd: j.cost,
  };
}

function emit(j, ev) {
  ev.ts = Date.now();
  ev.seq = j.events.length;
  j.events.push(ev);
  const line = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of j.clients) res.write(line);
}

function summarizeTool(name, input = {}) {
  if (name === 'Bash' || name === 'PowerShell') return input.command || '';
  if (name === 'Agent' || name === 'Task') return `${input.subagent_type || 'agent'}: ${input.description || ''}`;
  if (input.file_path) return input.file_path;
  if (input.pattern) return input.pattern;
  if (input.skill) return input.skill;
  const s = JSON.stringify(input);
  return s.length > 160 ? s.slice(0, 160) + '…' : s;
}

function contentText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x) => (x.type === 'text' ? x.text : '')).join('\n');
  return '';
}

function handleStreamLine(j, line) {
  if (!line.trim()) return;
  fs.appendFileSync(j.rawFile, line + '\n');
  let msg;
  try { msg = JSON.parse(line); } catch { emit(j, { t: 'raw', text: line }); return; }
  const sub = Boolean(msg.parent_tool_use_id);
  if (msg.type === 'system' && msg.subtype === 'init') {
    emit(j, { t: 'status', text: `Claude session started${msg.model ? ` (${msg.model})` : ''}` });
  } else if (msg.type === 'assistant') {
    for (const c of msg.message?.content || []) {
      if (c.type === 'text' && c.text.trim()) emit(j, { t: 'text', text: c.text, sub });
      else if (c.type === 'tool_use') {
        j.tools.set(c.id, c.name);
        emit(j, { t: 'tool', id: c.id, name: c.name, text: summarizeTool(c.name, c.input), sub });
      }
    }
  } else if (msg.type === 'user') {
    const content = msg.message?.content;
    if (!Array.isArray(content)) return;
    for (const c of content) {
      if (c.type !== 'tool_result') continue;
      const text = contentText(c.content);
      const name = j.tools.get(c.tool_use_id) || '';
      emit(j, { t: c.is_error ? 'error' : 'output', id: c.tool_use_id, name, text: text.length > 4000 ? text.slice(0, 4000) + '\n…(truncated)' : text, sub });
    }
  } else if (msg.type === 'result') {
    j.cost = msg.total_cost_usd ?? null;
    emit(j, { t: 'result', ok: !msg.is_error && msg.subtype === 'success', text: msg.result || msg.subtype, cost: j.cost, duration_ms: msg.duration_ms, turns: msg.num_turns });
  }
}

function startJob(body) {
  if (!CLAUDE_BIN) throw new Error('The Claude Code CLI (claude) was not found on PATH. Install it or set CLAUDE_BIN.');
  if (job && job.status === 'running') throw new Error('A run is already in progress. Stop it or wait for it to finish.');
  const built = buildPrompt(body, { persist: true });
  if (built.errors.length) throw new Error(built.errors.join('\n'));

  const allowed = splitToolList(body.allowed_tools, DEFAULT_ALLOWED);
  const disallowed = [...new Set([...splitToolList(body.disallowed_tools, DEFAULT_DISALLOWED), 'Bash(git push*)'])];
  const id = new Date().toISOString().replace(/[:.]/g, '-');
  fs.mkdirSync(RUNS_DIR, { recursive: true });

  const cliArgs = ['-p', built.prompt, '--output-format', 'stream-json', '--verbose',
    '--permission-mode', 'acceptEdits', '--allowedTools', ...allowed, '--disallowedTools', ...disallowed];
  if (body.model && /^[\w.\-\[\]]+$/.test(body.model)) cliArgs.push('--model', body.model);

  const childEnv = { ...process.env };
  for (const k of Object.keys(childEnv)) if (/^CLAUDECODE$|^CLAUDE_CODE_ENTRYPOINT$/.test(k)) delete childEnv[k];

  const child = spawn(CLAUDE_BIN, cliArgs, { cwd: ROOT, env: childEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  job = {
    id, action: built.action, feature: built.feature, command: built.prompt.split('\n')[0],
    status: 'running', started: new Date().toISOString(), ended: null, exitCode: null, cost: null,
    events: [], clients: new Set(), tools: new Map(), child,
    rawFile: path.join(RUNS_DIR, `${id}.jsonl`),
  };
  const j = job;
  emit(j, { t: 'status', text: `Running: ${j.command}` });

  let buf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { handleStreamLine(j, buf.slice(0, i)); buf = buf.slice(i + 1); }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => { for (const l of d.split(/\r?\n/)) if (l.trim()) emit(j, { t: 'stderr', text: l }); });
  child.on('error', (e) => { emit(j, { t: 'error', text: `Could not start claude: ${e.message}` }); finish(j, -1); });
  child.on('close', (code) => { if (buf.trim()) handleStreamLine(j, buf); finish(j, code); });
  return j;
}

function finish(j, code) {
  if (j.status !== 'running') return;
  j.exitCode = code;
  j.status = j.stopped ? 'stopped' : code === 0 ? 'finished' : 'failed';
  j.ended = new Date().toISOString();
  emit(j, { t: 'done', status: j.status, exit_code: code });
  const meta = { ...publicJob(j), events: j.events.filter((e) => e.t !== 'output') };
  fs.writeFileSync(path.join(RUNS_DIR, `${j.id}.json`), JSON.stringify(meta, null, 2));
  for (const res of j.clients) res.end();
  j.clients.clear();
}

function stopJob() {
  if (!job || job.status !== 'running') return false;
  job.stopped = true;
  const pid = job.child.pid;
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
  else job.child.kill('SIGTERM');
  emit(job, { t: 'status', text: 'Stop requested…' });
  return true;
}

function splitToolList(v, fallback) {
  const list = Array.isArray(v) ? v : String(v || '').split(/\r?\n/);
  const clean = list.map((s) => String(s).trim()).filter(Boolean);
  return clean.length ? clean : fallback;
}

// ---------- HTTP ----------
function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

function sameOrigin(req) {
  const host = req.headers.host || '';
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return false;
  const origin = req.headers.origin;
  if (req.method === 'GET') return true;
  if (!origin) return false;
  return origin === `http://${host}`;
}

function readBody(req, limit = 80 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (!/application\/json/.test(req.headers['content-type'] || '')) return reject(new Error('Expected JSON'));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('Upload too large (max 80 MB per request)')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function saveUploads(body) {
  const kind = body.kind;
  let dir;
  if (kind === 'manual-tests') {
    const config = readJsonSafe(CONFIG_PATH, {});
    dir = path.resolve(ROOT, (config.manual_tests?.excel?.paths || ['inputs/manual-tests'])[0]);
  } else if (kind === 'requirements') {
    if (!SLUG_RE.test(String(body.feature || ''))) throw new Error('Enter the feature slug before uploading requirement files.');
    dir = path.join(ROOT, 'inputs', 'requirements', body.feature);
  } else throw new Error('Unknown upload kind');
  fs.mkdirSync(dir, { recursive: true });
  const saved = [];
  for (const f of body.files || []) {
    let name = safeName(f.name);
    if (kind === 'manual-tests' && !/\.(xlsx|xlsm|csv)$/i.test(name)) throw new Error(`${name}: manual test files must be .xlsx, .xlsm or .csv`);
    let target = path.join(dir, name);
    if (fs.existsSync(target)) {
      // never overwrite: keep the old file, store the new one next to it
      const ext = path.extname(name);
      target = path.join(dir, `${path.basename(name, ext)}-${Date.now()}${ext}`);
    }
    fs.writeFileSync(target, Buffer.from(String(f.data || ''), 'base64'));
    saved.push(relPath(target));
  }
  return saved;
}

const server = http.createServer(async (req, res) => {
  try {
    if (!sameOrigin(req)) return send(res, 403, { error: 'Forbidden' });
    const url = new URL(req.url, `http://${req.headers.host}`);
    const p = url.pathname;

    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      return send(res, 200, fs.readFileSync(UI_FILE, 'utf8'), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && p === '/api/state') return send(res, 200, state(url.searchParams.get('feature')));
    if (req.method === 'GET' && p.startsWith('/report/')) {
      const slug = decodeURIComponent(p.slice('/report/'.length));
      const file = path.join(ROOT, 'output', slug, 'report.html');
      if (!SLUG_RE.test(slug) || !fs.existsSync(file)) return send(res, 404, 'Report not found', 'text/plain');
      return send(res, 200, fs.readFileSync(file, 'utf8'), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      if (!job) { res.end(); return; }
      const from = Number(url.searchParams.get('from') || 0);
      for (const ev of job.events.slice(from)) res.write(`data: ${JSON.stringify(ev)}\n\n`);
      if (job.status !== 'running') { res.end(); return; }
      job.clients.add(res);
      const j = job;
      req.on('close', () => j.clients.delete(res));
      return;
    }
    if (req.method === 'GET' && p === '/api/runs') {
      const runs = fs.existsSync(RUNS_DIR)
        ? fs.readdirSync(RUNS_DIR).filter((f) => f.endsWith('.json')).sort().reverse().slice(0, 15)
            .map((f) => { const m = readJsonSafe(path.join(RUNS_DIR, f), {}); delete m.events; return m; })
        : [];
      return send(res, 200, runs);
    }
    if (req.method === 'POST' && p === '/api/preview') {
      const body = await readBody(req);
      const b = buildPrompt(body);
      return send(res, 200, { prompt: b.prompt, errors: b.errors });
    }
    if (req.method === 'POST' && p === '/api/upload') {
      const body = await readBody(req);
      return send(res, 200, { saved: saveUploads(body) });
    }
    if (req.method === 'POST' && p === '/api/run') {
      const body = await readBody(req);
      const j = startJob(body);
      return send(res, 200, { job: publicJob(j) });
    }
    if (req.method === 'POST' && p === '/api/stop') return send(res, 200, { stopped: stopJob() });
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log(`QA agent control panel: ${url}`);
  console.log(CLAUDE_BIN ? `Claude CLI: ${CLAUDE_BIN}` : 'WARNING: claude CLI not found on PATH (set CLAUDE_BIN).');
  console.log('Press Ctrl+C to stop.');
  if (OPEN) {
    const opener = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    try { spawn(opener[0], opener[1], { stdio: 'ignore', detached: true, windowsHide: true }).unref(); } catch { /* ignore */ }
  }
});

process.on('SIGINT', () => { stopJob(); process.exit(0); });
