// Shared helpers: paths, config, JSON I/O, file walking.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CONFIG_PATH = path.join(ROOT, 'config', 'project.config.json');
export const DATA = path.join(ROOT, 'data');
export const INVENTORY_DIR = path.join(DATA, 'inventory');
export const EXTERNAL_DIR = path.join(INVENTORY_DIR, 'external');
export const FEATURES_DIR = path.join(DATA, 'features');
export const KNOWLEDGE_DIR = path.join(DATA, 'knowledge');
export const EXECUTIONS_DIR = path.join(DATA, 'executions');
export const BACKUP_DIR = path.join(DATA, 'backups');

export function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error(`Missing ${CONFIG_PATH}. Run /qa-setup first.`);
  }
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

export function abs(p) {
  return path.isAbsolute(p) ? p : path.join(ROOT, p);
}

export function rel(p) {
  return path.relative(ROOT, p).split(path.sep).join('/');
}

export function readJson(file, fallback = undefined) {
  if (!fs.existsSync(file)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`File not found: ${file}`);
  }
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`Invalid JSON in ${file}: ${e.message}`);
  }
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function featureDir(slug) {
  if (!slug) throw new Error('Feature slug is required (e.g. transaction-limits).');
  return path.join(FEATURES_DIR, slug);
}

export function featureFile(slug, name) {
  return path.join(featureDir(slug), name);
}

export function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

export function hash(s, len = 12) {
  return crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, len);
}

export function nowIso() {
  return new Date().toISOString();
}

export function timestampForPath() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/** Recursively list files under dir, skipping excluded directory names. */
export function walk(dir, { excludeDirs = [], filter = () => true } = {}) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const stack = [dir];
  const skip = new Set(excludeDirs);
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) {
        if (!skip.has(e.name)) stack.push(full);
      } else if (e.isFile() && filter(full)) {
        out.push(full);
      }
    }
  }
  return out.sort();
}

export function loadEnvFile(file) {
  const vars = {};
  if (!fs.existsSync(file)) return vars;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    vars[m[1]] = v;
  }
  return vars;
}

// Flags that never take a value. Every other --flag consumes the next argument.
const BOOLEAN_FLAGS = new Set(['--dry-run', '--json', '--all', '--force', '--list-only', '--quiet', '--reset']);

export function arg(name, fallback = undefined) {
  const flag = `--${name}`;
  const i = process.argv.indexOf(flag);
  if (i === -1) return fallback;
  if (BOOLEAN_FLAGS.has(flag)) return true;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
}

export function positional(index = 0) {
  const argv = process.argv.slice(2);
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      if (!BOOLEAN_FLAGS.has(a)) i++; // skip its value
      continue;
    }
    out.push(a);
  }
  return out[index];
}

export function fail(msg) {
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

/** Lifecycle statuses written to the Excel "Lifecycle Status" column. */
export const LIFECYCLE = {
  ACTIVE: 'Active',
  MODIFIED: 'Modified',
  DEPRECATED: 'Deprecated',
  SUPERSEDED: 'Superseded',
  ARCHIVED: 'Archived',
  PENDING_REVIEW: 'Pending Review',
  DRAFT_AI: 'Draft - AI Generated',
};

export function normalizeLifecycle(v) {
  if (!v) return LIFECYCLE.ACTIVE;
  const s = String(v).trim().toLowerCase();
  for (const val of Object.values(LIFECYCLE)) if (val.toLowerCase() === s) return val;
  if (/deprecat|obsolete|retired/.test(s)) return LIFECYCLE.DEPRECATED;
  if (/supersed|replaced/.test(s)) return LIFECYCLE.SUPERSEDED;
  if (/archiv/.test(s)) return LIFECYCLE.ARCHIVED;
  if (/review/.test(s)) return LIFECYCLE.PENDING_REVIEW;
  if (/draft|ai.?gen/.test(s)) return LIFECYCLE.DRAFT_AI;
  if (/modif|updated/.test(s)) return LIFECYCLE.MODIFIED;
  return LIFECYCLE.ACTIVE;
}
