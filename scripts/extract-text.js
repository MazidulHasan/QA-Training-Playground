#!/usr/bin/env node
// Extract plain text from requirement documents the Read tool cannot open directly.
//   node scripts/extract-text.js <file> [--out file.txt]
// Supports .docx (mammoth), .xlsx/.xlsm/.csv (every sheet as TSV), .html/.htm, .txt/.md/.json.
// PDFs and images: use the Read tool directly (it reads PDF pages and images natively).
import fs from 'node:fs';
import path from 'node:path';
import { positional, arg, fail } from './lib/common.js';
import { readSheets } from './lib/excel.js';

const file = positional(0);
if (!file || !fs.existsSync(file)) fail('usage: node scripts/extract-text.js <file> [--out file.txt]');
const ext = path.extname(file).toLowerCase();
let text;
if (ext === '.docx') {
  const mammoth = (await import('mammoth')).default;
  text = (await mammoth.extractRawText({ path: file })).value;
} else if (['.xlsx', '.xlsm', '.csv'].includes(ext)) {
  text = (await readSheets(file)).map((s) => `## Sheet: ${s.name}\n${s.rows.filter((r) => r.some(Boolean)).map((r) => r.join('\t')).join('\n')}`).join('\n\n');
} else if (['.html', '.htm'].includes(ext)) {
  text = fs.readFileSync(file, 'utf8').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n');
} else if (['.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext)) {
  fail(`${ext} files: open them with the Read tool instead (it reads PDFs and images natively).`);
} else {
  text = fs.readFileSync(file, 'utf8');
}
if (arg('out')) { fs.writeFileSync(String(arg('out')), text); console.log(`Wrote ${arg('out')} (${text.length} chars)`); }
else console.log(text);
