// Static analysis of an automation repository.
//  - Playwright JS/TS tests via Babel AST (no LLM): titles, describe path, steps,
//    assertions, actions, locators, test data, API calls, tags, Jira keys
//  - Page objects / helpers: classes and their methods (for reuse by the Automation Agent)
//  - Postman collections: requests and pm.test assertions
import fs from 'node:fs';
import path from 'node:path';
import { parse } from '@babel/parser';
import { walk, rel, hash, ROOT } from './common.js';

const CODE_EXT = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts']);
const TEST_FILE = /\.(spec|test|e2e)\.[cm]?[jt]sx?$/i;
const JIRA_KEY = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g;
const ACTIONS = new Set(['goto', 'click', 'dblclick', 'fill', 'type', 'pressSequentially', 'press', 'check', 'uncheck', 'selectOption', 'setInputFiles', 'hover', 'dragTo', 'tap', 'focus', 'clear', 'reload', 'goBack', 'waitForURL', 'setChecked']);
const LOCATORS = new Set(['getByRole', 'getByLabel', 'getByText', 'getByTestId', 'getByPlaceholder', 'getByAltText', 'getByTitle', 'locator', 'frameLocator']);
const HTTP = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'fetch']);
const TEST_FNS = new Set(['test', 'it']);

function parseCode(code, file) {
  const ts = /\.[cm]?tsx?$/i.test(file);
  return parse(code, {
    sourceType: 'unambiguous',
    errorRecovery: true,
    allowReturnOutsideFunction: true,
    plugins: [ts ? 'typescript' : 'flow', 'jsx', 'decorators-legacy', 'classProperties', 'topLevelAwait'].filter((p) => !(p === 'flow' && ts)),
  });
}

/** Generic child iteration over Babel nodes. */
function children(node) {
  const out = [];
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments' || key === 'extra') continue;
    const v = node[key];
    if (Array.isArray(v)) for (const c of v) { if (c && typeof c.type === 'string') out.push(c); }
    else if (v && typeof v.type === 'string') out.push(v);
  }
  return out;
}

function visit(node, fn, parents = []) {
  if (fn(node, parents) === false) return;
  const next = [...parents, node];
  for (const c of children(node)) visit(c, fn, next);
}

function snippet(code, node, max = 220) {
  return code.slice(node.start, node.end).replace(/\s+/g, ' ').trim().slice(0, max);
}

function strValue(node, code) {
  if (!node) return null;
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'TemplateLiteral') return node.quasis.map((q) => q.value.cooked).join('${…}');
  if (node.type === 'NumericLiteral') return String(node.value);
  return code ? snippet(code, node, 80) : null;
}

/** Return the call chain names, e.g. test.describe.only -> ['test','describe','only'] */
function calleeChain(callee) {
  const parts = [];
  let n = callee;
  while (n) {
    if (n.type === 'Identifier') { parts.unshift(n.name); break; }
    if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') {
      parts.unshift(n.property.type === 'Identifier' ? n.property.name : n.property.type === 'StringLiteral' ? n.property.value : '?');
      n = n.object;
    } else if (n.type === 'CallExpression' || n.type === 'OptionalCallExpression') {
      n = n.callee; // e.g. expect(x).not.toBe -> walk through the expect(...) call
      parts.unshift('()');
    } else if (n.type === 'AwaitExpression') n = n.argument;
    else if (n.type === 'ThisExpression') { parts.unshift('this'); break; }
    else break;
  }
  return parts;
}

function rootCall(node) {
  // expect(x).not.toBeVisible() -> find the innermost call (expect(x))
  let n = node.callee;
  while (n) {
    if (n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') n = n.object;
    else if (n.type === 'CallExpression' || n.type === 'OptionalCallExpression') {
      const inner = n.callee;
      if (inner.type === 'Identifier' || (inner.type === 'MemberExpression' && inner.object.type === 'Identifier' && inner.object.name === 'expect')) return n;
      n = inner;
    } else return null;
  }
  return null;
}

function fnBody(args) {
  return args.find((a) => a && (a.type === 'ArrowFunctionExpression' || a.type === 'FunctionExpression'));
}

function detailsObject(args, code) {
  const obj = args.find((a) => a && a.type === 'ObjectExpression');
  const out = { tags: [], annotations: [] };
  if (!obj) return out;
  for (const p of obj.properties) {
    const k = p.key?.name || p.key?.value;
    if (k === 'tag') {
      if (p.value.type === 'ArrayExpression') out.tags.push(...p.value.elements.map((e) => strValue(e, code)).filter(Boolean));
      else out.tags.push(strValue(p.value, code));
    }
    if (k === 'annotation') out.annotations.push(snippet(code, p.value, 200));
  }
  return out;
}

function analyzeTestBody(body, code) {
  const r = { steps: [], assertions: [], actions: [], locators: [], api_calls: [], helper_calls: [], test_data: [], navigations: [] };
  if (!body) return r;
  const seenHelpers = new Set();
  visit(body.body || body, (node) => {
    if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') return;
    const chain = calleeChain(node.callee);
    const last = chain[chain.length - 1];
    const first = chain[0];

    // test.step('title', ...)
    if (TEST_FNS.has(first) && chain.includes('step')) {
      r.steps.push(strValue(node.arguments[0], code));
      return;
    }
    // expect(...)...matcher()
    if (first === 'expect') {
      const isMatcherCall = chain.length > 1 && last !== 'expect' && last !== '()';
      if (isMatcherCall && !['soft', 'poll', 'configure', 'extend'].includes(last)) {
        const root = rootCall(node);
        r.assertions.push({
          matcher: last,
          negated: chain.includes('not'),
          soft: chain.includes('soft'),
          poll: chain.includes('poll'),
          subject: root ? snippet(code, root.arguments[0] || root, 140) : null,
          expected: node.arguments.length ? node.arguments.map((a) => strValue(a, code)).join(', ').slice(0, 140) : null,
          code: snippet(code, node),
          line: node.loc?.start.line,
        });
        return false;
      }
      return;
    }
    if (ACTIONS.has(last)) {
      const entry = { action: last, code: snippet(code, node, 180), line: node.loc?.start.line };
      r.actions.push(entry);
      if (last === 'goto') r.navigations.push(strValue(node.arguments[0], code));
      if (['fill', 'type', 'pressSequentially', 'selectOption'].includes(last) && node.arguments[0]) {
        r.test_data.push(strValue(node.arguments[0], code));
      }
    }
    if (LOCATORS.has(last)) r.locators.push(snippet(code, node, 140));
    if (HTTP.has(last) && (first === 'request' || first === 'apiContext' || /request|api/i.test(first || ''))) {
      r.api_calls.push({ method: last.toUpperCase(), url: strValue(node.arguments[0], code), code: snippet(code, node, 180) });
    }
    // Page-object / helper calls: obj.method(...) where obj is not page/expect/request/test
    if (chain.length >= 2 && !['page', 'expect', 'request', 'test', 'console', 'Promise', 'Math', 'JSON', 'Object', 'Array', 'context', 'browser', 'this', '()'].includes(first)
      && !ACTIONS.has(last) && !LOCATORS.has(last) && !['then', 'catch', 'map', 'filter', 'forEach', 'push', 'toString', 'trim', 'includes', 'replace', 'split', 'join', 'first', 'last', 'nth', 'all', 'count', 'textContent', 'innerText', 'getAttribute', 'isVisible', 'json', 'text', 'status', 'ok'].includes(last)) {
      const name = chain.filter((c) => c !== '()').join('.');
      if (!seenHelpers.has(name)) { seenHelpers.add(name); r.helper_calls.push(name); }
    }
  });
  r.locators = [...new Set(r.locators)].slice(0, 40);
  r.test_data = [...new Set(r.test_data.filter(Boolean))];
  return r;
}

function commentsBefore(node) {
  return (node.leadingComments || []).map((c) => c.value.trim()).join('\n');
}

export function scanPlaywrightFile(file, repoRoot) {
  const code = fs.readFileSync(file, 'utf8');
  let ast;
  try {
    ast = parseCode(code, file);
  } catch (e) {
    return { tests: [], error: e.message };
  }
  const relFile = path.relative(repoRoot, file).split(path.sep).join('/');
  const tests = [];
  const describeStack = [];
  const hooks = [];

  const walkNode = (node, ancestors = []) => {
    if (node.type === 'ExpressionStatement' || node.type === 'AwaitExpression') {
      // fallthrough to children
    }
    if ((node.type === 'CallExpression') && node.callee) {
      const chain = calleeChain(node.callee);
      const first = chain[0];
      if (TEST_FNS.has(first) || first === 'describe') {
        const isDescribe = chain.includes('describe') || first === 'describe';
        const isHook = ['beforeEach', 'afterEach', 'beforeAll', 'afterAll'].some((h) => chain.includes(h));
        const isStep = chain.includes('step');
        const modifiers = chain.filter((c) => ['only', 'skip', 'fixme', 'fail', 'slow', 'serial', 'parallel'].includes(c));
        const title = strValue(node.arguments[0], code);
        const body = fnBody(node.arguments);
        if (isHook) {
          hooks.push({ type: chain.find((c) => /each|all/i.test(c)), describe: describeStack.join(' > '), ...analyzeTestBody(body, code) });
          return;
        }
        if (isDescribe && title !== null && !['configure'].includes(chain[chain.length - 1])) {
          describeStack.push(title);
          if (body) for (const c of children(body)) walkNode(c, [...ancestors, node]);
          describeStack.pop();
          return;
        }
        if (!isDescribe && !isStep && (node.arguments[0]?.type === 'StringLiteral' || node.arguments[0]?.type === 'TemplateLiteral') && body) {
          const details = detailsObject(node.arguments, code);
          const titleTags = (title.match(/@[\w-]+/g) || []);
          const describePath = describeStack.join(' > ');
          const stmt = ancestors.slice().reverse().find((a) => a.type === 'ExpressionStatement') || node;
          const comments = commentsBefore(stmt);
          const fullTitle = describePath ? `${describePath} > ${title}` : title;
          const analysis = analyzeTestBody(body, code);
          tests.push({
            asset_id: `${relFile}::${fullTitle}`,
            kind: analysis.api_calls.length && !analysis.actions.length ? 'api' : 'ui',
            framework: 'playwright',
            file: relFile,
            line: node.loc?.start.line,
            title,
            describe_path: describePath,
            full_title: fullTitle,
            modifiers,
            tags: [...new Set([...titleTags, ...details.tags])],
            annotations: details.annotations,
            jira_keys: [...new Set([...(fullTitle.match(JIRA_KEY) || []), ...(comments.match(JIRA_KEY) || []), ...details.annotations.join(' ').match(JIRA_KEY) || []])],
            comments: comments.slice(0, 400),
            fixtures: (body.params?.[0]?.properties || []).map((p) => p.key?.name).filter(Boolean),
            ...analysis,
            assertion_count: analysis.assertions.length,
            weak: analysis.assertions.length === 0,
            fingerprint: hash(relFile + fullTitle + analysis.assertions.map((a) => a.code).join('|')),
          });
          return;
        }
      }
    }
    for (const c of children(node)) walkNode(c, [...ancestors, node]);
  };
  walkNode(ast.program);
  return { tests, hooks, error: null };
}

export function scanSupportFile(file, repoRoot) {
  const code = fs.readFileSync(file, 'utf8');
  let ast;
  try { ast = parseCode(code, file); } catch { return null; }
  const relFile = path.relative(repoRoot, file).split(path.sep).join('/');
  const classes = [];
  const functions = [];
  visit(ast.program, (node) => {
    if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
      const methods = [];
      const locators = [];
      for (const m of node.body.body) {
        if ((m.type === 'ClassMethod' || m.type === 'ClassPrivateMethod') && m.kind !== 'constructor') {
          methods.push({ name: m.key?.name || m.key?.id?.name, params: m.params.map((p) => snippet(code, p, 40)), line: m.loc?.start.line });
        }
        if (m.type === 'ClassMethod' && m.kind === 'constructor') {
          visit(m.body, (n) => {
            if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && n.left.object.type === 'ThisExpression') {
              locators.push(`${n.left.property.name} = ${snippet(code, n.right, 120)}`);
            }
          });
        }
        if (m.type === 'ClassProperty' && m.value) locators.push(`${m.key?.name} = ${snippet(code, m.value, 120)}`);
      }
      classes.push({ name: node.id?.name || '(anonymous)', methods, locators: locators.slice(0, 60), line: node.loc?.start.line });
      return false;
    }
    if (node.type === 'ExportNamedDeclaration' && node.declaration?.type === 'FunctionDeclaration') {
      functions.push(node.declaration.id?.name);
    }
    if (node.type === 'ExportNamedDeclaration' && node.declaration?.type === 'VariableDeclaration') {
      for (const d of node.declaration.declarations) functions.push(d.id?.name);
    }
  });
  if (!classes.length && !functions.length) return null;
  const isFixture = /base\.extend|test\.extend/.test(code);
  return { file: relFile, kind: isFixture ? 'fixture' : /page/i.test(relFile) ? 'page_object' : 'helper', classes, exports: functions.filter(Boolean) };
}

// ---------------------------------------------------------------------------
// Postman
// ---------------------------------------------------------------------------

function postmanItems(items, folder = []) {
  const out = [];
  for (const it of items || []) {
    if (it.item) out.push(...postmanItems(it.item, [...folder, it.name]));
    else out.push({ ...it, _folder: folder });
  }
  return out;
}

export function scanPostmanCollection(file, repoRoot) {
  let json;
  try { json = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return { tests: [], error: e.message }; }
  const relFile = path.relative(repoRoot, file).split(path.sep).join('/');
  const collection = json.info?.name || path.basename(file);
  const tests = postmanItems(json.item).map((it) => {
    const exec = (it.event || []).filter((e) => e.listen === 'test').flatMap((e) => e.script?.exec || []).join('\n');
    const names = [...exec.matchAll(/pm\.test\(\s*["'`](.+?)["'`]/g)].map((m) => m[1]);
    const expects = [...exec.matchAll(/pm\.(?:expect|response\.to)[^;\n]*/g)].map((m) => m[0].slice(0, 160));
    const req = it.request || {};
    const url = typeof req.url === 'string' ? req.url : req.url?.raw;
    const fullTitle = [...it._folder, it.name].join(' > ');
    return {
      asset_id: `${relFile}::${fullTitle}`,
      kind: 'api',
      framework: 'postman',
      file: relFile,
      collection,
      title: it.name,
      full_title: fullTitle,
      describe_path: it._folder.join(' > '),
      api_calls: [{ method: req.method || 'GET', url }],
      assertions: names.map((n, i) => ({ matcher: 'pm.test', expected: n, code: expects[i] || '' })),
      assertion_count: names.length,
      test_data: req.body?.raw ? [req.body.raw.slice(0, 300)] : [],
      jira_keys: [...new Set((`${fullTitle} ${it.request?.description || ''}`).match(JIRA_KEY) || [])],
      tags: [],
      steps: [], actions: [], locators: [], helper_calls: [], navigations: [],
      weak: names.length === 0,
      fingerprint: hash(relFile + fullTitle + exec),
    };
  });
  return { tests, error: null };
}

// ---------------------------------------------------------------------------
// Repository scan
// ---------------------------------------------------------------------------

export function detectRepoConventions(repoRoot) {
  const out = { language: 'unknown', playwright_config: null, test_dir: null, package_manager: null, base_url_env: null };
  const pkgFile = path.join(repoRoot, 'package.json');
  if (fs.existsSync(pkgFile)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
      out.scripts = pkg.scripts || {};
      out.playwright_version = pkg.devDependencies?.['@playwright/test'] || pkg.dependencies?.['@playwright/test'] || null;
      out.module_type = pkg.type || 'commonjs';
    } catch { /* ignore */ }
  }
  out.package_manager = fs.existsSync(path.join(repoRoot, 'pnpm-lock.yaml')) ? 'pnpm' : fs.existsSync(path.join(repoRoot, 'yarn.lock')) ? 'yarn' : fs.existsSync(path.join(repoRoot, 'package-lock.json')) ? 'npm' : null;
  for (const name of ['playwright.config.ts', 'playwright.config.js', 'playwright.config.mjs', 'playwright.config.cjs', 'playwright.config.mts']) {
    const f = path.join(repoRoot, name);
    if (fs.existsSync(f)) {
      out.playwright_config = name;
      out.language = name.endsWith('ts') ? 'typescript' : 'javascript';
      const c = fs.readFileSync(f, 'utf8');
      const td = c.match(/testDir\s*:\s*['"`]([^'"`]+)['"`]/);
      if (td) out.test_dir = td[1];
      const env = c.match(/process\.env\.([A-Z0-9_]+)/g);
      if (env) out.env_vars_used = [...new Set(env.map((e) => e.replace('process.env.', '')))];
      const bu = c.match(/baseURL\s*:\s*process\.env\.([A-Z0-9_]+)/);
      if (bu) out.base_url_env = bu[1];
      break;
    }
  }
  if (fs.existsSync(path.join(repoRoot, 'tsconfig.json')) && out.language === 'unknown') out.language = 'typescript';
  return out;
}

export function scanRepository(repoRoot, config) {
  const exclude = config.automation?.exclude_dirs || ['node_modules', '.git'];
  const postmanSuffixes = config.automation?.postman_globs || ['.postman_collection.json'];
  let files = walk(repoRoot, { excludeDirs: exclude });
  // Agent installed inside the test repo itself (automation.local_path = "."): skip the agent's own folders.
  if (path.resolve(repoRoot) === path.resolve(ROOT)) {
    const own = ['data/', 'output/', 'workspace/', 'inputs/', 'ui/', '.claude/', 'scripts/'];
    files = files.filter((file) => {
      const r = path.relative(ROOT, file).split(path.sep).join('/');
      return !own.some((d) => r.startsWith(d));
    });
  }
  const assets = [];
  const support = [];
  const errors = [];
  const hooks = [];
  for (const f of files) {
    const ext = path.extname(f).toLowerCase();
    const base = path.basename(f);
    if (postmanSuffixes.some((s) => base.endsWith(s))) {
      const r = scanPostmanCollection(f, repoRoot);
      if (r.error) errors.push({ file: rel(f), error: r.error });
      assets.push(...r.tests);
      continue;
    }
    if (!CODE_EXT.has(ext) || base.startsWith('playwright.config')) continue;
    const code = fs.readFileSync(f, 'utf8');
    const looksLikeTest = TEST_FILE.test(base) || (/@playwright\/test|['"]\.\.?\/.*fixtures?['"]/.test(code) && /\b(test|it)\s*\(\s*['"`]/.test(code));
    if (looksLikeTest) {
      const r = scanPlaywrightFile(f, repoRoot);
      if (r.error) errors.push({ file: path.relative(repoRoot, f), error: r.error });
      assets.push(...r.tests);
      if (r.hooks?.length) hooks.push({ file: path.relative(repoRoot, f).split(path.sep).join('/'), hooks: r.hooks.map((h) => ({ type: h.type, describe: h.describe, actions: h.actions.length, navigations: h.navigations })) });
    } else {
      const s = scanSupportFile(f, repoRoot);
      if (s) support.push(s);
    }
  }
  return { assets, support, hooks, errors, conventions: detectRepoConventions(repoRoot) };
}
