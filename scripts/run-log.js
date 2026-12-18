#!/usr/bin/env node
// Append a pipeline step to data/features/<feature>/run-log.json (shown in the report).
//   node scripts/run-log.js <feature> "<step>" <ok|failed|skipped|warning> ["note"]
//   node scripts/run-log.js <feature> --reset
import { featureFile, readJson, writeJson, positional, arg, fail, nowIso } from './lib/common.js';

const feature = positional(0);
if (!feature) fail('usage: node scripts/run-log.js <feature> "<step>" <status> ["note"]');
const file = featureFile(feature, 'run-log.json');
if (arg('reset')) {
  writeJson(file, { started_at: nowIso(), steps: [] });
  console.log('run log reset');
} else {
  const log = readJson(file, { started_at: nowIso(), steps: [] });
  log.steps.push({ at: nowIso(), step: positional(1), status: positional(2) || 'ok', note: positional(3) || '' });
  writeJson(file, log);
  console.log(`logged: ${positional(1)} = ${positional(2) || 'ok'}`);
}
