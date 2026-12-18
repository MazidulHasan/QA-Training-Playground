// Dynamic Excel / CSV reader and non-destructive writer for manual test cases.
//
// Reading is fully dynamic:
//  - every workbook found under the configured paths (re-read on every run)
//  - every sheet in every workbook
//  - the header row is auto-detected (first N rows scanned)
//  - columns are mapped by header meaning, not position (overridable in config)
//  - multi-row test cases (one row per step, ID only on first row) are merged
//
// Writing never deletes or reorders rows. It only:
//  - adds lifecycle columns at the end of the header row if missing
//  - sets lifecycle status / reason / superseded-by on existing rows
//  - appends new rows after the last used row
// A timestamped backup is taken before any file is modified.

import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { BACKUP_DIR, abs, rel, walk, hash, slugify, timestampForPath, normalizeLifecycle, LIFECYCLE, ensureDir } from './common.js';

// ---------------------------------------------------------------------------
// Column recognition
// ---------------------------------------------------------------------------

/** Ordered: first matching rule wins for a header; each field is taken by the first column only. */
export const FIELD_RULES = [
  ['lifecycle_status', /^lifecycle( status)?$/],
  ['lifecycle_reason', /^lifecycle (reason|note)s?$/],
  ['superseded_by', /^superseded by$/],
  ['agent_updated_on', /^agent updated( on)?$/],
  ['serial', /^(s|sl|sr|serial) ?(no|nr|num|number)?$|^#$|^row$/],
  ['id', /^((test ?case|tc|test|case|scenario|script) ?)?(id|no|nr|num|number|key|ref)$|^tc$|^id$/],
  ['expected', /expected|^outcome$/],
  ['actual', /^actual/],
  ['automation', /automat|spec file|script (name|path|file)/],
  ['requirement', /requirement|\breq\b|reqs|user story|^story|jira|ticket|issue key|traceab|^ac( id)?$|acceptance|^reference|^ref$|^link(ed)? (issue|story)/],
  ['preconditions', /pre ?condition|pre ?requisite|prereq|^setup$/],
  ['steps', /^(test )?steps?( description| to (reproduce|execute|follow))?$|procedure|^actions?$|^test procedure|^step details$|^description of steps$/],
  ['test_data', /test data|^data$|input data|^inputs?$/],
  ['priority', /priority/],
  ['test_type', /(test |case )?type$|category|classification|^level$/],
  ['module', /module|component|^area$|functional area|section|^screen$|^page$|sub ?system/],
  ['feature', /feature|functionality|^epic$|capability/],
  ['execution_status', /^(status|result|execution status|test result|pass ?fail|execution result|run status|test status|last result)$/],
  ['description', /descr|objective|purpose/],
  ['title', /title|^test ?case( name)?$|^(test )?scenario( name)?$|^summary$|^name$|^test$|^test name$|^case name$|^check$|^verification$/],
  ['comments', /comment|remark|^notes?$/],
  ['owner', /owner|author|created by|tester|assignee|assigned/],
];

export function normalizeHeader(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[\r\n]+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function fieldForHeader(text) {
  const h = normalizeHeader(text);
  if (!h) return null;
  for (const [field, re] of FIELD_RULES) if (re.test(h)) return field;
  return null;
}

/** Map columns in one row. Returns { field: colIndex } (0-based). */
export function mapRow(cells) {
  const mapping = {};
  cells.forEach((c, i) => {
    const f = fieldForHeader(c);
    if (f && mapping[f] === undefined) mapping[f] = i;
  });
  // A serial-number column is only used as the ID when no real ID column exists.
  if (mapping.id === undefined && mapping.serial !== undefined) mapping.id = mapping.serial;
  delete mapping.serial;
  return mapping;
}

const CORE = ['id', 'title', 'steps', 'expected', 'description'];

export function detectHeader(rows, scanRows = 20, minMatches = 2) {
  let best = null;
  for (let r = 0; r < Math.min(rows.length, scanRows); r++) {
    const mapping = mapRow(rows[r]);
    const fields = Object.keys(mapping);
    const coreHits = fields.filter((f) => CORE.includes(f)).length;
    if (fields.length < minMatches || coreHits === 0) continue;
    if (!best || fields.length > best.count) best = { rowIndex: r, mapping, count: fields.length };
  }
  return best;
}

function applyOverrides(mapping, headers, overrides, fileName, sheetName) {
  const keys = [`${fileName}::${sheetName}`, `${fileName}::*`, `*::${sheetName}`, '*::*'];
  const notes = [];
  for (const k of keys) {
    const o = overrides?.[k];
    if (!o) continue;
    for (const [field, headerText] of Object.entries(o)) {
      if (headerText === null || headerText === '') {
        delete mapping[field];
        notes.push(`override ${k}: ${field} unmapped`);
        continue;
      }
      const idx = headers.findIndex((h) => normalizeHeader(h) === normalizeHeader(headerText));
      if (idx >= 0) {
        mapping[field] = idx;
        notes.push(`override ${k}: ${field} -> "${headerText}"`);
      } else {
        notes.push(`override ${k}: header "${headerText}" not found for ${field}`);
      }
    }
  }
  return notes;
}

// ---------------------------------------------------------------------------
// Low-level readers
// ---------------------------------------------------------------------------

function cellText(cell) {
  try {
    const v = cell.value;
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'object') {
      if (v.richText) return v.richText.map((t) => t.text).join('');
      if (v.text !== undefined) return typeof v.text === 'string' ? v.text : (v.text.richText || []).map((t) => t.text).join('');
      if (v.result !== undefined) return v.result instanceof Date ? v.result.toISOString().slice(0, 10) : String(v.result ?? '');
      if (v.error) return '';
    }
    return String(cell.text ?? v);
  } catch {
    return '';
  }
}

export function worksheetToRows(ws) {
  const rows = [];
  const colCount = ws.actualColumnCount ? Math.max(ws.columnCount, ws.actualColumnCount) : ws.columnCount;
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const cells = [];
    for (let c = 1; c <= colCount; c++) cells.push(cellText(row.getCell(c)).trim());
    rows.push(cells);
  }
  return rows;
}

export function parseCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const delim = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim()));
}

export async function readSheets(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.csv') {
    return [{ name: path.basename(file, ext), hidden: false, rows: parseCsv(fs.readFileSync(file, 'utf8')) }];
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  return wb.worksheets.map((ws) => ({ name: ws.name, hidden: ws.state !== 'visible', rows: worksheetToRows(ws) }));
}

// ---------------------------------------------------------------------------
// Test case parsing
// ---------------------------------------------------------------------------

const JIRA_KEY = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g;

function splitNumbered(text) {
  if (!text) return [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const items = [];
  for (const line of lines) {
    const m = line.match(/^(?:step\s*)?(\d+)\s*[.):\-]\s*(.*)$/i);
    if (m) items.push(m[2]);
    else if (items.length) items[items.length - 1] += ' ' + line;
    else items.push(line);
  }
  return items;
}

function buildSteps(stepsText, expectedText) {
  const s = splitNumbered(stepsText);
  const e = splitNumbered(expectedText);
  if (!s.length && !e.length) return [];
  if (s.length > 1 && s.length === e.length) return s.map((a, i) => ({ action: a, expected_result: e[i] }));
  if (s.length > 1 && e.length <= 1) {
    return s.map((a, i) => ({ action: a, expected_result: i === s.length - 1 ? (expectedText || '') : '' }));
  }
  return [{ action: stepsText || '', expected_result: expectedText || '' }];
}

function listify(text) {
  if (!text) return [];
  return splitNumbered(text).flatMap((t) => t.split(/\s*;\s*|\s*•\s*/)).map((t) => t.replace(/^[-*]\s*/, '').trim()).filter(Boolean);
}

function automationStatus(raw) {
  const s = (raw || '').toLowerCase();
  if (!s) return 'unknown';
  if (/^(no|n|manual|not automated|not_automated|none|-|na|n\/a|false|0)$/.test(s) || /not ?automat|manual only/.test(s)) return 'not_automated';
  if (/progress|wip|planned|candidate|todo|to do|pending/.test(s)) return 'planned';
  return 'automated_claimed';
}

/**
 * Parse one sheet's rows into universal test cases.
 * @returns {{cases: object[], info: object}}
 */
export function parseSheet(rows, { file, sheet, sourceType, header, overrides, idPrefix }) {
  const fileName = path.basename(file);
  const headers = rows[header.rowIndex];
  const mapping = { ...header.mapping };
  const overrideNotes = applyOverrides(mapping, headers, overrides, fileName, sheet);
  if (mapping.title === undefined && mapping.description !== undefined) {
    mapping.title = mapping.description;
  }
  const get = (row, f) => (mapping[f] === undefined ? '' : (row[mapping[f]] ?? '').trim());

  const cases = [];
  let cur = null;
  let multiRow = false;
  const sheetSlug = slugify(`${path.basename(file, path.extname(file))}-${sheet}`);

  const finish = () => {
    if (!cur) return;
    const stepsText = cur._steps.join('\n');
    const expText = cur._expected.join('\n');
    cur.steps = cur._multi
      ? cur._pairs.filter((p) => p.action || p.expected_result)
      : buildSteps(stepsText, expText);
    delete cur._steps; delete cur._expected; delete cur._pairs; delete cur._multi;
    const allText = [cur.title, cur.description, cur.requirement_raw, cur.comments].join(' ');
    cur.requirement_refs = [...new Set([...(cur.requirement_raw.match(JIRA_KEY) || []), ...(cur.requirement_raw ? cur.requirement_raw.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean) : []), ...(allText.match(JIRA_KEY) || [])])];
    cur.fingerprint = hash(normalizeHeader(cur.title) + '|' + cur.steps.map((s) => normalizeHeader(s.action) + '>' + normalizeHeader(s.expected_result)).join('|'));
    cases.push(cur);
    cur = null;
  };

  for (let r = header.rowIndex + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => !c)) continue;
    const rowNumber = r + 1; // 1-based like Excel
    const id = get(row, 'id');
    const title = get(row, 'title');
    const stepCell = get(row, 'steps');
    const expCell = get(row, 'expected');

    const sameIdContinuation = cur && id && id === cur.test_case_id && cur.id_source === 'sheet';
    const blankIdContinuation = cur && !id && (!title || title === cur.title) && (stepCell || expCell);

    if (sameIdContinuation || blankIdContinuation) {
      multiRow = true;
      cur._multi = true;
      cur._pairs.push({ action: stepCell, expected_result: expCell });
      cur._steps.push(stepCell);
      cur._expected.push(expCell);
      cur.source.last_row = rowNumber;
      continue;
    }

    if (!id && !title && !stepCell) continue; // stray note / total row

    finish();
    const idFromSheet = Boolean(id);
    const testCaseId = idFromSheet ? id : `${idPrefix || sheetSlug}-R${rowNumber}`;
    const raw = {};
    headers.forEach((h, i) => { if (h && row[i]) raw[h] = row[i]; });
    cur = {
      test_case_id: testCaseId,
      id_source: idFromSheet ? 'sheet' : 'generated_from_row',
      uid: `${rel(file)}::${sheet}::${testCaseId}`,
      source: { type: sourceType, file: rel(file), sheet, row: rowNumber, last_row: rowNumber },
      title: title || stepCell.split(/\r?\n/)[0].slice(0, 120),
      description: mapping.description !== mapping.title ? get(row, 'description') : '',
      module: get(row, 'module'),
      feature: get(row, 'feature'),
      requirement_raw: get(row, 'requirement'),
      preconditions: listify(get(row, 'preconditions')),
      test_data: get(row, 'test_data'),
      priority: get(row, 'priority'),
      test_type: get(row, 'test_type'),
      execution_status: get(row, 'execution_status'),
      comments: get(row, 'comments'),
      owner: get(row, 'owner'),
      automation: { status: automationStatus(get(row, 'automation')), raw: get(row, 'automation'), asset_ids: [] },
      lifecycle_status: normalizeLifecycle(get(row, 'lifecycle_status')),
      lifecycle_reason: get(row, 'lifecycle_reason'),
      superseded_by: get(row, 'superseded_by'),
      raw,
      _steps: [stepCell],
      _expected: [expCell],
      _pairs: [{ action: stepCell, expected_result: expCell }],
      _multi: false,
    };
  }
  finish();

  const columnMap = {};
  for (const [f, i] of Object.entries(mapping)) columnMap[f] = headers[i];
  const unmapped = headers.filter((h, i) => h && !Object.values(mapping).includes(i));

  return {
    cases,
    info: {
      file: rel(file),
      sheet,
      status: 'parsed',
      header_row: header.rowIndex + 1,
      layout: multiRow ? 'multi_row' : 'single_row',
      column_map: columnMap,
      unmapped_headers: unmapped,
      override_notes: overrideNotes,
      case_count: cases.length,
      has_id_column: mapping.id !== undefined,
    },
  };
}

/** Find every manual-test spreadsheet and parse it. */
export async function readAllManualTests(config, extraDirs = []) {
  const ex = config.manual_tests?.excel || {};
  const exts = (ex.extensions || ['.xlsx', '.xlsm', '.csv']).map((e) => e.toLowerCase());
  const skipSheets = new Set((ex.skip_sheets || []).map((s) => s.toLowerCase()));
  const files = [];
  for (const p of [...(ex.paths || []), ...extraDirs]) {
    const full = abs(p);
    if (!fs.existsSync(full)) continue;
    if (fs.statSync(full).isFile()) files.push(full);
    else files.push(...walk(full, { filter: (f) => exts.includes(path.extname(f).toLowerCase()) && !path.basename(f).startsWith('~$') }));
  }

  const cases = [];
  const sheets = [];
  const errors = [];
  for (const file of [...new Set(files)]) {
    const sourceType = file.includes(`${path.sep}external${path.sep}`) ? 'google_sheet_export' : path.extname(file).toLowerCase() === '.csv' ? 'csv' : 'excel';
    let wbSheets;
    try {
      wbSheets = await readSheets(file);
    } catch (e) {
      errors.push({ file: rel(file), error: e.message.includes('EBUSY') ? 'File is locked (open in Excel?)' : e.message });
      continue;
    }
    for (const s of wbSheets) {
      if (skipSheets.has(s.name.toLowerCase())) {
        sheets.push({ file: rel(file), sheet: s.name, status: 'skipped', reason: 'listed in skip_sheets' });
        continue;
      }
      const header = detectHeader(s.rows, ex.header_scan_rows || 20, ex.min_header_matches || 2);
      if (!header) {
        sheets.push({ file: rel(file), sheet: s.name, status: 'skipped', reason: 'no test-case header row detected', rows: s.rows.length });
        continue;
      }
      const { cases: c, info } = parseSheet(s.rows, {
        file, sheet: s.name, sourceType, header, overrides: ex.column_mapping_overrides || {},
      });
      info.hidden = s.hidden;
      sheets.push(info);
      cases.push(...c);
    }
  }
  return { cases, sheets, errors, files: files.map(rel) };
}

// ---------------------------------------------------------------------------
// Writing (non-destructive)
// ---------------------------------------------------------------------------

export const AGENT_COLUMNS = {
  lifecycle_status: 'Lifecycle Status',
  lifecycle_reason: 'Lifecycle Reason',
  superseded_by: 'Superseded By',
  agent_updated_on: 'Agent Updated On',
};

export function backupFile(file) {
  const dir = ensureDir(path.join(BACKUP_DIR, timestampForPath()));
  const dest = path.join(dir, path.basename(file));
  fs.copyFileSync(file, dest);
  return dest;
}

function lastUsedRow(ws) {
  for (let r = ws.rowCount; r >= 1; r--) {
    const row = ws.getRow(r);
    let has = false;
    row.eachCell({ includeEmpty: false }, (c) => { if (cellText(c).trim()) has = true; });
    if (has) return r;
  }
  return 0;
}

function nextIdGenerator(existingIds) {
  const groups = {};
  for (const id of existingIds) {
    const m = String(id).match(/^(.*?)(\d+)$/);
    if (!m) continue;
    const g = (groups[m[1]] ||= { count: 0, max: 0, width: 0 });
    g.count++;
    g.max = Math.max(g.max, parseInt(m[2], 10));
    g.width = Math.max(g.width, m[2].length);
  }
  const best = Object.entries(groups).sort((a, b) => b[1].count - a[1].count)[0];
  if (!best) {
    let n = 0;
    return () => `AI-TC-${String(++n).padStart(3, '0')}`;
  }
  const [prefix, g] = best;
  let n = g.max;
  const taken = new Set(existingIds.map(String));
  return () => {
    let id;
    do { id = `${prefix}${String(++n).padStart(g.width, '0')}`; } while (taken.has(id));
    taken.add(id);
    return id;
  };
}

/**
 * Apply lifecycle updates and append new cases to one sheet.
 * changes = { statusUpdates: [{test_case_id, row, status, reason, superseded_by}], newCases: [universal case] }
 * Returns a result summary. Never removes rows or cells.
 */
export async function applySheetChanges({ file, sheet, changes, config, outputFile = null, dryRun = false }) {
  const ext = path.extname(file).toLowerCase();
  const ex = config.manual_tests?.excel || {};
  const wb = new ExcelJS.Workbook();
  let ws;
  if (ext === '.csv') {
    // CSV (e.g. Google Sheet export) -> build an xlsx copy; the source CSV is left untouched.
    if (!outputFile) throw new Error('CSV sources need an outputFile (xlsx) for write-back.');
    if (fs.existsSync(outputFile)) {
      await wb.xlsx.readFile(outputFile); // continue from changes already written in this run
      ws = wb.worksheets[0];
    } else {
      ws = wb.addWorksheet(sheet.slice(0, 31) || 'Sheet1');
      parseCsv(fs.readFileSync(file, 'utf8')).forEach((r) => ws.addRow(r));
    }
  } else {
    await wb.xlsx.readFile(file);
    ws = wb.getWorksheet(sheet);
    if (!ws) throw new Error(`Sheet "${sheet}" not found in ${rel(file)}`);
  }

  const rows = worksheetToRows(ws);
  const header = detectHeader(rows, ex.header_scan_rows || 20, ex.min_header_matches || 2);
  if (!header) throw new Error(`Could not detect header row in ${rel(file)} / ${sheet}`);
  const headers = rows[header.rowIndex];
  const mapping = { ...header.mapping };
  applyOverrides(mapping, headers, ex.column_mapping_overrides || {}, path.basename(file), sheet);
  if (mapping.title === undefined && mapping.description !== undefined) mapping.title = mapping.description;
  const headerRowNum = header.rowIndex + 1;
  const headerRow = ws.getRow(headerRowNum);

  // Ensure agent columns exist (appended at the end, never inserted in the middle).
  const result = { file: rel(file), sheet, columns_added: [], status_updated: [], status_skipped: [], appended: [], backup: null, output: null };
  let lastCol = headers.reduce((acc, h, i) => (h ? i + 1 : acc), 0);
  const styleSource = lastCol ? headerRow.getCell(lastCol) : null;
  for (const [field, label] of Object.entries(AGENT_COLUMNS)) {
    if (mapping[field] === undefined) {
      lastCol += 1;
      const cell = headerRow.getCell(lastCol);
      cell.value = label;
      if (styleSource?.style) cell.style = JSON.parse(JSON.stringify(styleSource.style));
      mapping[field] = lastCol - 1;
      result.columns_added.push(label);
    }
  }
  const colOf = (f) => (mapping[f] === undefined ? null : mapping[f] + 1);
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');

  // Status updates: locate the row by ID (preferred) or by the recorded row number.
  const idCol = colOf('id');
  for (const u of changes.statusUpdates || []) {
    let rowNum = null;
    if (idCol) {
      for (let r = headerRowNum + 1; r <= ws.rowCount; r++) {
        if (cellText(ws.getRow(r).getCell(idCol)).trim() === String(u.test_case_id)) { rowNum = r; break; }
      }
    }
    if (!rowNum && u.row && (!idCol || String(u.test_case_id).includes('-R'))) rowNum = u.row;
    if (!rowNum) { result.status_skipped.push({ test_case_id: u.test_case_id, reason: 'row not found' }); continue; }
    const row = ws.getRow(rowNum);
    row.getCell(colOf('lifecycle_status')).value = u.status;
    if (u.reason) row.getCell(colOf('lifecycle_reason')).value = u.reason;
    if (u.superseded_by) row.getCell(colOf('superseded_by')).value = u.superseded_by;
    row.getCell(colOf('agent_updated_on')).value = stamp;
    row.commit?.();
    result.status_updated.push({ test_case_id: u.test_case_id, row: rowNum, status: u.status });
  }

  // Append new cases.
  const existingIds = idCol ? rows.slice(header.rowIndex + 1).map((r) => r[idCol - 1]).filter(Boolean) : [];
  const nextId = nextIdGenerator(existingIds);
  const multiRow = changes.layout === 'multi_row';
  let at = lastUsedRow(ws);
  const templateRow = at > headerRowNum ? ws.getRow(at) : null;
  const copyStyle = (row) => {
    if (!templateRow) return;
    for (let c = 1; c <= lastCol; c++) {
      const st = templateRow.getCell(c).style;
      if (st) row.getCell(c).style = JSON.parse(JSON.stringify(st));
    }
  };
  for (const tc of changes.newCases || []) {
    const assignedId = idCol ? (tc.assigned_id || nextId()) : null;
    const steps = tc.steps || [];
    const numbered = (arr) => arr.map((x, i) => `${i + 1}. ${x}`).join('\n');
    const lines = multiRow && steps.length > 1 ? steps.length : 1;
    const firstRow = at + 1;
    for (let k = 0; k < lines; k++) {
      at += 1;
      const row = ws.getRow(at);
      copyStyle(row);
      const set = (f, v) => { const c = colOf(f); if (c && v !== undefined && v !== null && v !== '') row.getCell(c).value = v; };
      if (k === 0) {
        set('id', assignedId);
        set('title', tc.title || tc.scenario);
        if (mapping.description !== mapping.title) set('description', tc.description);
        set('module', tc.module);
        set('feature', tc.feature);
        set('requirement', (tc.requirement_refs || tc.requirement_ids || []).join(', '));
        set('preconditions', numbered(tc.preconditions || []));
        set('test_data', tc.test_data);
        set('priority', tc.priority);
        set('test_type', tc.test_type);
        set('automation', tc.automation_hint || 'Not Automated');
        set('lifecycle_status', LIFECYCLE.DRAFT_AI);
        set('lifecycle_reason', tc.lifecycle_reason || `Generated by QA agent for ${tc.feature || 'feature'}`);
        set('agent_updated_on', stamp);
      }
      if (lines > 1) {
        if (multiRow && idCol && k > 0) set('id', assignedId); // keep ID on every step row if sheet does so
        set('steps', steps[k].action);
        set('expected', steps[k].expected_result);
      } else {
        set('steps', numbered(steps.map((s) => s.action)));
        set('expected', numbered(steps.map((s) => s.expected_result)));
      }
      row.commit?.();
    }
    result.appended.push({ temp_id: tc.temp_id, assigned_id: assignedId ?? `${slugify(`${path.basename(file, ext)}-${sheet}`)}-R${firstRow}`, row: firstRow });
  }

  if (dryRun) return result;
  const target = outputFile || file;
  if (!outputFile) result.backup = rel(backupFile(file));
  ensureDir(path.dirname(target));
  try {
    await wb.xlsx.writeFile(target);
  } catch (e) {
    if (/EBUSY|EPERM/.test(e.message)) throw new Error(`${rel(target)} is locked. Close it in Excel and re-run.`);
    throw e;
  }
  result.output = rel(target);
  return result;
}
