#!/usr/bin/env node
// Versioned requirement registry: the "previous behavior" used for old-vs-new comparison.
//   node scripts/knowledge.js show [filter]      list registry requirements (filter on module/feature/text)
//   node scripts/knowledge.js commit <feature>   merge the feature's atomic requirements into the registry
//
// Commit rules (never deletes):
//   NEW        -> added with version 1
//   MODIFIED   -> version + 1; previous text kept in history
//   REMOVED    -> status "removed"; history kept
//   UNCHANGED / DEPENDENCY -> last_confirmed updated
//   UNKNOWN    -> not committed
import path from 'node:path';
import { featureFile, readJson, writeJson, positional, fail, nowIso, KNOWLEDGE_DIR } from './lib/common.js';

const registryFile = path.join(KNOWLEDGE_DIR, 'requirements-registry.json');
const registry = readJson(registryFile, { requirements: {} });
const cmd = positional(0);

if (cmd === 'show') {
  const f = String(positional(1) || '').toLowerCase();
  const list = Object.values(registry.requirements).filter((r) => !f || `${r.module} ${r.feature} ${r.text} ${r.id}`.toLowerCase().includes(f));
  console.log(JSON.stringify(list, null, 2));
  if (!list.length) console.error(`(no registry entries${f ? ` matching "${f}"` : ''} - previous behavior is unknown; do not invent it)`);
} else if (cmd === 'commit') {
  const feature = positional(1);
  if (!feature) fail('usage: node scripts/knowledge.js commit <feature>');
  const doc = readJson(featureFile(feature, 'requirements.json'));
  const now = nowIso();
  const release = doc.feature?.release || null;
  const counts = { added: 0, modified: 0, removed: 0, confirmed: 0, skipped: 0 };
  for (const r of doc.atomic_requirements) {
    const id = r.registry_id || r.id;
    const cur = registry.requirements[id];
    const entry = { id, module: doc.feature?.module || '', feature: doc.feature?.name || feature, feature_slug: feature };
    if (r.change_type === 'UNKNOWN') { counts.skipped++; continue; }
    if (!cur) {
      if (r.change_type === 'REMOVED') { counts.skipped++; continue; }
      registry.requirements[id] = { ...entry, text: r.text, status: 'active', version: 1, priority: r.priority, source: r.source, release, created_at: now, last_confirmed: now, history: [] };
      counts.added++;
    } else if (r.change_type === 'REMOVED') {
      cur.history.push({ version: cur.version, text: cur.text, status: cur.status, release: cur.release, until: now });
      cur.status = 'removed';
      cur.removed_at = now;
      cur.removed_in_release = release;
      cur.version += 1;
      counts.removed++;
    } else if (r.change_type === 'MODIFIED' || cur.text !== r.text) {
      cur.history.push({ version: cur.version, text: cur.text, status: cur.status, release: cur.release, until: now });
      Object.assign(cur, { text: r.new_text || r.text, status: 'active', version: cur.version + 1, source: r.source, release, last_confirmed: now, priority: r.priority || cur.priority });
      counts.modified++;
    } else {
      cur.last_confirmed = now;
      counts.confirmed++;
    }
  }
  registry.updated_at = now;
  writeJson(registryFile, registry);
  console.log(`Registry updated: ${JSON.stringify(counts)}`);
} else {
  fail('usage: node scripts/knowledge.js <show [filter]|commit <feature>>');
}
