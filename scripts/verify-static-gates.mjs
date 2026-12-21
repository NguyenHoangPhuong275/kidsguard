#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export const BANNED_PARENT_JARGON = Object.freeze([
  'Phase 1',
  'Phase 2',
  'Top app',
  'foreground',
  'Calendar grid',
  'audit log',
  'redact',
  'target_package',
  'backend',
  'usage',
  'MVP',
  'dashboard',
  'OAuth',
  'base32',
  'Bearer',
  'POST /api/usage',
  'is_demo',
  'SSRF',
  'HMAC',
  'JSONB',
]);

const BANNED_JARGON_REGEXES = BANNED_PARENT_JARGON.map((term) => {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const left = /^[A-Za-z0-9]/.test(term) ? '(?<![A-Za-z0-9_-])' : '';
  const right = /[A-Za-z0-9]$/.test(term) ? '(?![A-Za-z0-9_-])' : '';
  return { term, regex: new RegExp(`${left}${escaped}${right}`, 'i') };
});

const USER_FACING_ATTR_RE =
  /(?:aria-label|aria-description|aria-roledescription|title|placeholder|alt|label|subtitle|description|hint|helperText|emptyTitle|emptyMessage|emptyDescription|confirmLabel|cancelLabel|copyLabel|badge|caption|heading|message|text|note|lead|body)\s*=\s*(?:\{\s*)?$/i;

const NON_UI_KEY_RE =
  /(?:className|id|htmlFor|name|key|role|type|field|icon|to|href|src|viewBox|d|fill|stroke|pattern|autoComplete|inputMode|data-[a-z0-9-]+|apiCode|code)\s*[:=]\s*(?:\{\s*)?$/i;

const NON_UI_CALL_RE =
  /(?:clearFieldError|setFieldError|querySelector|querySelectorAll|getElementById|getAttribute|setAttribute|removeAttribute|hasAttribute|closest|startsWith|endsWith|includes|indexOf|split|join|replace|match|addEventListener|removeEventListener|getItem|setItem|removeItem|navigate|searchParams\.get)\s*\(\s*$/;

const IMPORT_EXPORT_RE = /(?:\bfrom\s*$|\bimport\s*\(\s*$|\bimport\s+$)/;
const COMPARISON_RE = /(?:===|!==|==|!=|\bcase)\s*$/;
const CODE_ONLY_STRING_RE =
  /^(?:\.\.?\/|\/|https?:\/\/|kds-|#[0-9a-fA-F]{3,8}$|[a-z][a-z0-9]*(?:_[a-z0-9]+)+$)/;

function toPosixRel(repoRoot, absPath) {
  return path.relative(repoRoot, absPath).split(path.sep).join('/');
}

function walkFiles(dirPath, extensions) {
  if (!fs.existsSync(dirPath)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(path.join(entry.parentPath, entry.name));
    }
  }
  return results.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function stripCssComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

/**
 * Replaces JS line/block comments (and optionally string contents) with spaces
 * while preserving exact character offsets and newline positions.
 */
function stripJsComments(src, { blankStrings = false } = {}) {
  const out = [];
  const n = src.length;
  let i = 0;

  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];

    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        out.push(' ');
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out.push(src[i] === '\n' ? '\n' : ' ');
        i += 1;
      }
      if (i < n) {
        out.push(' ', ' ');
        i += 2;
      }
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      out.push(ch);
      i += 1;
      while (i < n && src[i] !== quote) {
        if (src[i] === '\\') {
          if (blankStrings) {
            out.push(' ');
            if (i + 1 < n) out.push(src[i + 1] === '\n' ? '\n' : ' ');
          } else {
            out.push(src[i]);
            if (i + 1 < n) out.push(src[i + 1]);
          }
          i += 2;
          continue;
        }
        if (quote === '`' && src[i] === '$' && src[i + 1] === '{') {
          out.push('$', '{');
          i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            const c = src[i];
            if (c === '{') depth += 1;
            else if (c === '}') depth -= 1;
            out.push(c);
            i += 1;
          }
          continue;
        }
        out.push(blankStrings ? (src[i] === '\n' ? '\n' : ' ') : src[i]);
        i += 1;
      }
      if (i < n) {
        out.push(src[i]);
        i += 1;
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join('');
}

/**
 * Finds opening JSX tags (<tagName ...>) with proper brace & string tracking so
 * arrow functions (=>) inside props do not prematurely terminate the tag scan.
 */
function findJsxOpeningTags(codeNoComments, tagName) {
  const tags = [];
  const pattern = new RegExp(`<${tagName}(?=[\\s/>])`, 'g');
  let match = pattern.exec(codeNoComments);

  while (match) {
    const start = match.index;
    const prevChar = start > 0 ? codeNoComments[start - 1] : '';
    // Skip closing tags or weird non-JSX tokens
    if (prevChar === '/' || /[A-Za-z0-9_$]/.test(prevChar)) {
      match = pattern.exec(codeNoComments);
      continue;
    }

    let i = start + tagName.length + 1;
    let braceDepth = 0;
    let quote = null;
    while (i < codeNoComments.length) {
      const ch = codeNoComments[i];
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === '{') {
        braceDepth += 1;
        i += 1;
        continue;
      }
      if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        i += 1;
        continue;
      }
      if (ch === '>' && braceDepth === 0) {
        tags.push({
          start,
          end: i + 1,
          line: lineNumberAt(codeNoComments, start),
          text: codeNoComments.slice(start, i + 1),
        });
        break;
      }
      i += 1;
    }

    match = pattern.exec(codeNoComments);
  }

  return tags;
}

/**
 * Extracts parent-facing text candidates from a JSX source file:
 * 1. JSX text nodes between opening/closing tags (outside `{...}` expressions).
 * 2. Non-code string literals (and user-facing JSX attribute string literals).
 */
function extractParentFacingJsxSegments(src) {
  const code = stripJsComments(src, { blankStrings: false });
  const segments = [];
  const n = code.length;

  // Pass 1: String literals with preceding context classification
  let i = 0;
  let line = 1;
  while (i < n) {
    const ch = code[i];
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      const startIdx = i;
      const startLine = line;
      const prevContext = code.slice(Math.max(0, startIdx - 100), startIdx);
      let val = '';
      i += 1;
      while (i < n && code[i] !== quote) {
        if (code[i] === '\\') {
          if (i + 1 < n && code[i + 1] === '\n') line += 1;
          i += 2;
          continue;
        }
        if (code[i] === '\n') line += 1;
        if (quote === '`' && code[i] === '$' && code[i + 1] === '{') {
          i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            if (code[i] === '\n') line += 1;
            if (code[i] === '{') depth += 1;
            else if (code[i] === '}') depth -= 1;
            i += 1;
          }
          val += ' ';
          continue;
        }
        val += code[i];
        i += 1;
      }
      if (i < n) i += 1; // closing quote

      const trimmed = val.trim();
      if (!trimmed) continue;

      const isUserFacingAttr = USER_FACING_ATTR_RE.test(prevContext);
      if (isUserFacingAttr) {
        segments.push({ line: startLine, text: trimmed, kind: 'jsx-attr' });
        continue;
      }

      if (
        IMPORT_EXPORT_RE.test(prevContext) ||
        NON_UI_KEY_RE.test(prevContext) ||
        NON_UI_CALL_RE.test(prevContext) ||
        COMPARISON_RE.test(prevContext) ||
        CODE_ONLY_STRING_RE.test(trimmed)
      ) {
        continue;
      }

      segments.push({ line: startLine, text: trimmed, kind: 'string' });
      continue;
    }
    i += 1;
  }

  // Pass 2: True JSX text nodes using tag-stack + expression-brace-stack tracking
  // Context stack entries: { type: 'jsx', tag: string } | { type: 'expr', braceDepth: number }
  const ctxStack = [];
  let pos = 0;
  let curLine = 1;
  let lastNonWs = '';

  function advance(count = 1) {
    for (let k = 0; k < count && pos < n; k += 1) {
      if (code[pos] === '\n') curLine += 1;
      if (!/\s/.test(code[pos])) lastNonWs = code[pos];
      pos += 1;
    }
  }

  function canStartJsxTag() {
    if (ctxStack.length > 0 && ctxStack[ctxStack.length - 1].type === 'jsx') return true;
    return (
      lastNonWs === '' ||
      '(=?:,&|!{[,;>'.includes(lastNonWs) ||
      /(?:\breturn|\bcase|\byield|\bawait|\bthrow)\s*$/.test(code.slice(Math.max(0, pos - 16), pos))
    );
  }

  while (pos < n) {
    const top = ctxStack[ctxStack.length - 1];

    if (top && top.type === 'jsx') {
      // Collect raw JSX text until `<` or `{`
      if (code[pos] === '{') {
        ctxStack.push({ type: 'expr', braceDepth: 1 });
        advance(1);
        continue;
      }

      if (code[pos] === '<') {
        if (code[pos + 1] === '/') {
          // Closing tag </Tag> or </>
          advance(2);
          while (pos < n && code[pos] !== '>') advance(1);
          if (pos < n) advance(1);
          ctxStack.pop();
          continue;
        }
        // Nested opening tag
        const tagMatch = /^<([A-Za-z][A-Za-z0-9._-]*|(?=>))/.exec(code.slice(pos));
        if (tagMatch) {
          const tag = tagMatch[1] || 'Fragment';
          advance(1 + tagMatch[1].length);
          let attrBrace = 0;
          let attrQuote = null;
          let selfClosing = false;
          while (pos < n) {
            const c = code[pos];
            if (attrQuote) {
              if (c === '\\') {
                advance(2);
                continue;
              }
              if (c === attrQuote) attrQuote = null;
              advance(1);
              continue;
            }
            if (c === '"' || c === "'" || c === '`') {
              attrQuote = c;
              advance(1);
              continue;
            }
            if (c === '{') {
              attrBrace += 1;
              advance(1);
              continue;
            }
            if (c === '}') {
              attrBrace = Math.max(0, attrBrace - 1);
              advance(1);
              continue;
            }
            if (c === '/' && code[pos + 1] === '>' && attrBrace === 0) {
              selfClosing = true;
              advance(2);
              break;
            }
            if (c === '>' && attrBrace === 0) {
              advance(1);
              break;
            }
            advance(1);
          }
          if (!selfClosing) {
            ctxStack.push({ type: 'jsx', tag });
          }
          continue;
        }
      }

      const textStartLine = curLine;
      let textBuf = '';
      while (pos < n && code[pos] !== '<' && code[pos] !== '{') {
        textBuf += code[pos];
        if (code[pos] === '\n') curLine += 1;
        pos += 1;
      }
      const cleaned = textBuf.replace(/\s+/g, ' ').trim();
      if (cleaned) {
        segments.push({ line: textStartLine, text: cleaned, kind: 'jsx-text' });
      }
      continue;
    }

    // JS / expression mode
    const ch = code[pos];
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      advance(1);
      while (pos < n && code[pos] !== q) {
        if (code[pos] === '\\') {
          advance(2);
          continue;
        }
        if (q === '`' && code[pos] === '$' && code[pos + 1] === '{') {
          advance(2);
          let depth = 1;
          while (pos < n && depth > 0) {
            if (code[pos] === '{') depth += 1;
            else if (code[pos] === '}') depth -= 1;
            advance(1);
          }
          continue;
        }
        advance(1);
      }
      if (pos < n) advance(1);
      continue;
    }

    if (top && top.type === 'expr') {
      if (ch === '{') {
        top.braceDepth += 1;
        advance(1);
        continue;
      }
      if (ch === '}') {
        top.braceDepth -= 1;
        advance(1);
        if (top.braceDepth === 0) ctxStack.pop();
        continue;
      }
    }

    if (ch === '/' && code[pos + 1] !== '/' && code[pos + 1] !== '*' && canStartJsxTag()) {
      // Skip JS regex literals like /<tag>/i so `<` inside regex never opens a fake JSX tag
      advance(1);
      let inClass = false;
      while (pos < n && code[pos] !== '\n') {
        const rc = code[pos];
        if (rc === '\\') {
          advance(2);
          continue;
        }
        if (rc === '[') {
          inClass = true;
          advance(1);
          continue;
        }
        if (rc === ']') {
          inClass = false;
          advance(1);
          continue;
        }
        if (rc === '/' && !inClass) {
          advance(1);
          while (pos < n && /[a-z]/i.test(code[pos])) advance(1);
          break;
        }
        advance(1);
      }
      continue;
    }

    if (ch === '<' && canStartJsxTag()) {
      const tagMatch = /^<([A-Za-z][A-Za-z0-9._-]*|(?=>))/.exec(code.slice(pos));
      if (tagMatch) {
        const tag = tagMatch[1] || 'Fragment';
        const afterNamePos = pos + 1 + tagMatch[1].length;
        const afterNameChar = code[afterNamePos] || '';
        if (tag === 'Fragment' || /[\s/>]/.test(afterNameChar)) {
          advance(1 + tagMatch[1].length);
          let attrBrace = 0;
          let attrQuote = null;
          let selfClosing = false;
          while (pos < n) {
            const c = code[pos];
            if (attrQuote) {
              if (c === '\\') {
                advance(2);
                continue;
              }
              if (c === attrQuote) attrQuote = null;
              advance(1);
              continue;
            }
            if (c === '"' || c === "'" || c === '`') {
              attrQuote = c;
              advance(1);
              continue;
            }
            if (c === '{') {
              attrBrace += 1;
              advance(1);
              continue;
            }
            if (c === '}') {
              attrBrace = Math.max(0, attrBrace - 1);
              advance(1);
              continue;
            }
            if (c === '/' && code[pos + 1] === '>' && attrBrace === 0) {
              selfClosing = true;
              advance(2);
              break;
            }
            if (c === '>' && attrBrace === 0) {
              advance(1);
              break;
            }
            advance(1);
          }
          if (!selfClosing) {
            ctxStack.push({ type: 'jsx', tag });
          }
          continue;
        }
      }
    }

    advance(1);
  }

  return segments;
}

function checkBackendNoPreHandler(repoRoot) {
  const routesDir = path.join(repoRoot, 'server', 'src', 'routes');
  const files = walkFiles(routesDir, ['.js']);
  const violations = [];

  if (files.length === 0) {
    violations.push({
      file: toPosixRel(repoRoot, routesDir),
      detail: 'No route files found under server/src/routes',
    });
  }

  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8');
    const code = stripJsComments(raw, { blankStrings: true });
    const re = /\bpreHandler\b/g;
    let m = re.exec(code);
    while (m) {
      violations.push({
        file: toPosixRel(repoRoot, file),
        line: lineNumberAt(code, m.index),
        detail: 'Forbidden preHandler route guard found (all protected routes must use onRequest)',
      });
      m = re.exec(code);
    }
  }

  return {
    id: 'backend.no-prehandler-guards',
    category: 'backend',
    description: '0 preHandler route guards across server/src/routes/*.js (use onRequest)',
    ok: violations.length === 0,
    stats: { filesScanned: files.length },
    violations,
  };
}

function checkBackendNoBridgeShellExec(repoRoot) {
  const scriptsDir = path.join(repoRoot, 'server', 'src', 'scripts');
  const libDir = path.join(scriptsDir, 'lib');
  const bridgeFiles = [];

  if (fs.existsSync(scriptsDir)) {
    for (const entry of fs.readdirSync(scriptsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('-bridge.js')) {
        bridgeFiles.push(path.join(scriptsDir, entry.name));
      }
    }
  }
  bridgeFiles.push(...walkFiles(libDir, ['.js']));
  bridgeFiles.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const violations = [];
  if (bridgeFiles.length === 0) {
    violations.push({
      file: toPosixRel(repoRoot, scriptsDir),
      detail: 'No bridge scripts found under server/src/scripts',
    });
  }

  for (const file of bridgeFiles) {
    const rel = toPosixRel(repoRoot, file);
    const raw = fs.readFileSync(file, 'utf8');
    const noComments = stripJsComments(raw, { blankStrings: false });
    const codeOnly = stripJsComments(raw, { blankStrings: true });

    // 1. Disallow importing exec / execSync from node:child_process or child_process
    const importRe =
      /import\s*\{([^}]*)\}\s*from\s*['"](?:node:)?child_process['"]/gs;
    let m = importRe.exec(noComments);
    while (m) {
      if (/\bexec(?:Sync)?\b/.test(m[1])) {
        violations.push({
          file: rel,
          line: lineNumberAt(noComments, m.index),
          detail: 'Forbidden child_process exec/execSync import in bridge script (use execFile)',
        });
      }
      m = importRe.exec(noComments);
    }

    // Also track any default or namespace child_process import names (e.g. `import cp from 'node:child_process'`)
    const cpAliases = new Set(['child_process', 'childProcess', 'cp']);
    const nsImportRe =
      /import\s+(?:\*\s+as\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s*['"](?:node:)?child_process['"]/g;
    m = nsImportRe.exec(noComments);
    while (m) {
      cpAliases.add(m[1]);
      m = nsImportRe.exec(noComments);
    }

    // 2. Disallow standalone exec(...) calls (not .exec(...) on RegExp) or any execSync(...)
    const aliasPattern = [...cpAliases]
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|');
    const execCallRe = new RegExp(
      `(?<![.\\w$])exec\\s*\\(|\\bexecSync\\s*\\(|\\b(?:${aliasPattern})\\s*\\.\\s*exec\\s*\\(`,
      'g'
    );
    m = execCallRe.exec(codeOnly);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(codeOnly, m.index),
        detail: `Forbidden shell execution call "${m[0].trim()}" (use execFile with argument arrays)`,
      });
      m = execCallRe.exec(codeOnly);
    }

    // 3. Disallow shell: true
    const shellTrueRe = /\bshell\s*:\s*true\b/g;
    m = shellTrueRe.exec(codeOnly);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(codeOnly, m.index),
        detail: 'Forbidden "shell: true" option in bridge script',
      });
      m = shellTrueRe.exec(codeOnly);
    }
  }

  return {
    id: 'backend.no-bridge-shell-exec',
    category: 'backend',
    description: '0 exec/execSync/shell: true across server/src/scripts/*-bridge.js and lib/*.js',
    ok: violations.length === 0,
    stats: { filesScanned: bridgeFiles.length },
    violations,
  };
}

function checkFrontendNoNativeSelect(repoRoot) {
  const clientSrc = path.join(repoRoot, 'client', 'src');
  const files = walkFiles(clientSrc, ['.js', '.jsx', '.html']);
  const violations = [];

  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8');
    const code = file.endsWith('.html')
      ? raw.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
      : stripJsComments(raw, { blankStrings: true });
    for (const tag of findJsxOpeningTags(code, 'select')) {
      violations.push({
        file: toPosixRel(repoRoot, file),
        line: tag.line,
        detail: 'Forbidden native <select> element (use portaled SelectMenu/ChildMenu/TimezoneSelect)',
      });
    }
  }

  return {
    id: 'frontend.no-native-select',
    category: 'frontend',
    description: '0 native <select> elements across client/src/**',
    ok: violations.length === 0,
    stats: { filesScanned: files.length },
    violations,
  };
}

function checkFrontendKdsTokens(repoRoot) {
  const clientSrc = path.join(repoRoot, 'client', 'src');
  const tokensPath = path.join(clientSrc, 'styles', 'tokens.css');
  const violations = [];

  if (!fs.existsSync(tokensPath)) {
    return {
      id: 'frontend.kds-tokens-live',
      category: 'frontend',
      description: '0 unused and 0 undefined --kds-* tokens vs client/src/styles/tokens.css',
      ok: false,
      violations: [{ file: toPosixRel(repoRoot, tokensPath), detail: 'tokens.css not found' }],
    };
  }

  const tokensCss = stripCssComments(fs.readFileSync(tokensPath, 'utf8'));
  const defined = new Set();
  for (const m of tokensCss.matchAll(/(--kds-[a-z0-9-]+)\s*:/g)) {
    defined.add(m[1]);
  }

  const cssFiles = walkFiles(clientSrc, ['.css']);
  const jsFiles = walkFiles(clientSrc, ['.js', '.jsx']);
  const used = new Set();
  const usedLocations = new Map();
  const runtimeDefined = new Set();

  function recordUse(token, relFile, line) {
    used.add(token);
    if (!usedLocations.has(token)) {
      usedLocations.set(token, { file: relFile, line });
    }
  }

  for (const file of cssFiles) {
    const rel = toPosixRel(repoRoot, file);
    const css = stripCssComments(fs.readFileSync(file, 'utf8'));
    for (const m of css.matchAll(/var\(\s*(--kds-[a-z0-9-]+)/g)) {
      recordUse(m[1], rel, lineNumberAt(css, m.index));
    }
    if (path.resolve(file) !== path.resolve(tokensPath)) {
      for (const m of css.matchAll(/(--kds-[a-z0-9-]+)\s*:/g)) {
        runtimeDefined.add(m[1]);
      }
    }
  }

  for (const file of jsFiles) {
    const rel = toPosixRel(repoRoot, file);
    const js = stripJsComments(fs.readFileSync(file, 'utf8'), { blankStrings: false });

    for (const m of js.matchAll(/setProperty\(\s*['"`](--kds-[a-z0-9-]+)['"`]/g)) {
      runtimeDefined.add(m[1]);
    }
    for (const m of js.matchAll(/var\(\s*(--kds-[a-z0-9-]+)/g)) {
      recordUse(m[1], rel, lineNumberAt(js, m.index));
    }
    for (const m of js.matchAll(/['"`](--kds-[a-z0-9-]+)['"`]/g)) {
      recordUse(m[1], rel, lineNumberAt(js, m.index));
    }
    for (const m of js.matchAll(/--kds-avatar-\$\{[^}]+\}-(bg|ink|bd)/g)) {
      const line = lineNumberAt(js, m.index);
      for (let idx = 0; idx <= 5; idx += 1) {
        recordUse(`--kds-avatar-${idx}-${m[1]}`, rel, line);
      }
    }
    for (const m of js.matchAll(/--kds-heat-\$\{[^}]+\}/g)) {
      const line = lineNumberAt(js, m.index);
      for (let idx = 0; idx <= 4; idx += 1) {
        recordUse(`--kds-heat-${idx}`, rel, line);
      }
    }
  }

  const unused = [...defined].filter((tok) => !used.has(tok)).sort();
  const undefinedTokens = [...used]
    .filter((tok) => !defined.has(tok) && !runtimeDefined.has(tok))
    .sort();

  for (const tok of unused) {
    violations.push({
      file: toPosixRel(repoRoot, tokensPath),
      detail: `Unused token "${tok}" declared in tokens.css`,
    });
  }
  for (const tok of undefinedTokens) {
    const loc = usedLocations.get(tok);
    violations.push({
      file: loc?.file || 'client/src',
      line: loc?.line,
      detail: `Undefined token "${tok}" referenced but not declared in tokens.css`,
    });
  }

  return {
    id: 'frontend.kds-tokens-live',
    category: 'frontend',
    description: '0 unused and 0 undefined --kds-* tokens vs client/src/styles/tokens.css',
    ok: violations.length === 0,
    stats: {
      definedTokens: defined.size,
      runtimeTokens: runtimeDefined.size,
      unusedCount: unused.length,
      undefinedCount: undefinedTokens.length,
    },
    violations,
  };
}

function checkFrontendGuardedHover(repoRoot) {
  const cssFiles = walkFiles(path.join(repoRoot, 'client', 'src'), ['.css']);
  const violations = [];
  let guardedHoverCount = 0;

  for (const file of cssFiles) {
    const rel = toPosixRel(repoRoot, file);
    const src = stripCssComments(fs.readFileSync(file, 'utf8'));
    const stack = [];
    let buf = '';
    let bufStartLine = 1;
    let line = 1;
    let inStr = null;

    for (let i = 0; i < src.length; i += 1) {
      const ch = src[i];
      if (ch === '\n') line += 1;

      if (inStr) {
        buf += ch;
        if (ch === '\\') {
          i += 1;
          if (i < src.length) {
            if (src[i] === '\n') line += 1;
            buf += src[i];
          }
          continue;
        }
        if (ch === inStr) inStr = null;
        continue;
      }

      if (ch === '"' || ch === "'") {
        inStr = ch;
        buf += ch;
        continue;
      }

      if (ch === '{') {
        const prelude = buf.trim();
        const isHoverMedia =
          /^@media\b/i.test(prelude) &&
          prelude
            .slice(6)
            .split(',')
            .every(
              (branch) =>
                /\(\s*hover\s*:\s*hover\s*\)/i.test(branch) &&
                /\(\s*pointer\s*:\s*fine\s*\)/i.test(branch)
            );
        const insideHoverMedia = stack.some((frame) => frame.isHoverMedia);

        if (/:hover\b/.test(prelude)) {
          if (insideHoverMedia) {
            guardedHoverCount += 1;
          } else {
            violations.push({
              file: rel,
              line: bufStartLine,
              detail: `Unguarded :hover selector outside "@media (hover: hover) and (pointer: fine)": ${prelude.replace(/\s+/g, ' ').slice(0, 90)}`,
            });
          }
        }

        stack.push({ isHoverMedia });
        buf = '';
        bufStartLine = line;
      } else if (ch === '}') {
        stack.pop();
        buf = '';
        bufStartLine = line;
      } else if (ch === ';') {
        buf = '';
        bufStartLine = line;
      } else {
        if (buf.trim() === '' && ch.trim() !== '') bufStartLine = line;
        buf += ch;
      }
    }
  }

  return {
    id: 'frontend.guarded-hover-rules',
    category: 'frontend',
    description: '0 unguarded :hover rules (every :hover nested in @media (hover: hover) and (pointer: fine))',
    ok: violations.length === 0,
    stats: { filesScanned: cssFiles.length, guardedHoverRules: guardedHoverCount },
    violations,
  };
}

function checkFrontendFontWeightCeiling(repoRoot) {
  const clientSrc = path.join(repoRoot, 'client', 'src');
  const fontsCssPath = path.resolve(clientSrc, 'styles', 'fonts.css');
  const cssFiles = walkFiles(clientSrc, ['.css']).filter(
    (f) => path.resolve(f) !== fontsCssPath
  );
  const jsFiles = walkFiles(clientSrc, ['.js', '.jsx']);
  const violations = [];

  for (const file of cssFiles) {
    const rel = toPosixRel(repoRoot, file);
    const css = stripCssComments(fs.readFileSync(file, 'utf8'));
    const re = /font-weight\s*:\s*([^;}\n]+)/gi;
    let m = re.exec(css);
    while (m) {
      const val = m[1].trim();
      const numMatch = /^(\d+)/.exec(val);
      const num = numMatch ? Number.parseInt(numMatch[1], 10) : null;
      if (/\b(?:bold|bolder)\b/i.test(val) || (num !== null && num >= 700)) {
        violations.push({
          file: rel,
          line: lineNumberAt(css, m.index),
          detail: `font-weight "${val}" exceeds ceiling 600 outside fonts.css`,
        });
      }
      m = re.exec(css);
    }

    const shorthandRe = /\bfont\s*:\s*([^;}\n]+)/gi;
    let sm = shorthandRe.exec(css);
    while (sm) {
      if (/\b(?:bold|bolder|[7-9]\d{2})\b/i.test(sm[1])) {
        violations.push({
          file: rel,
          line: lineNumberAt(css, sm.index),
          detail: `font shorthand "${sm[1].trim()}" exceeds font-weight ceiling 600 outside fonts.css`,
        });
      }
      sm = shorthandRe.exec(css);
    }
  }

  for (const file of jsFiles) {
    const rel = toPosixRel(repoRoot, file);
    const js = stripJsComments(fs.readFileSync(file, 'utf8'), { blankStrings: false });
    const re = /\bfontWeight\s*[:=]\s*(?:["'`]?\s*(bold|bolder|[7-9]\d{2})\s*["'`]?|\{\s*["'`]?(bold|bolder|[7-9]\d{2})["'`]?\s*\})/gi;
    let m = re.exec(js);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(js, m.index),
        detail: `Inline fontWeight "${m[1] || m[2]}" exceeds ceiling 600`,
      });
      m = re.exec(js);
    }
  }

  return {
    id: 'frontend.font-weight-ceiling',
    category: 'frontend',
    description: '0 font-weight >= 700 or bold outside client/src/styles/fonts.css',
    ok: violations.length === 0,
    stats: { cssFilesScanned: cssFiles.length, jsFilesScanned: jsFiles.length },
    violations,
  };
}

function checkFrontendIntegerPxFontSizes(repoRoot) {
  const clientSrc = path.join(repoRoot, 'client', 'src');
  const cssFiles = walkFiles(clientSrc, ['.css']);
  const jsFiles = walkFiles(clientSrc, ['.js', '.jsx']);
  const violations = [];

  for (const file of cssFiles) {
    const rel = toPosixRel(repoRoot, file);
    const css = stripCssComments(fs.readFileSync(file, 'utf8'));
    const re = /\bfont(?:-size)?\s*:\s*([^;}\n]+)/gi;
    let m = re.exec(css);
    while (m) {
      if (/\d+\.\d+px\b/i.test(m[1])) {
        violations.push({
          file: rel,
          line: lineNumberAt(css, m.index),
          detail: `Fractional px font size found: "${m[0].trim()}"`,
        });
      }
      m = re.exec(css);
    }
  }

  for (const file of jsFiles) {
    const rel = toPosixRel(repoRoot, file);
    const js = stripJsComments(fs.readFileSync(file, 'utf8'), { blankStrings: false });
    const re = /\bfontSize\s*[:=]\s*["'`{][^"'`}\n]*\d+\.\d+px/gi;
    let m = re.exec(js);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(js, m.index),
        detail: `Fractional px inline fontSize found: "${m[0].trim()}"`,
      });
      m = re.exec(js);
    }
  }

  return {
    id: 'frontend.integer-px-font-sizes',
    category: 'frontend',
    description: '0 fractional px font sizes across client/src/**',
    ok: violations.length === 0,
    stats: { cssFilesScanned: cssFiles.length, jsFilesScanned: jsFiles.length },
    violations,
  };
}

function checkFrontendNoCssAtImport(repoRoot) {
  const cssFiles = walkFiles(path.join(repoRoot, 'client', 'src'), ['.css']);
  const violations = [];

  for (const file of cssFiles) {
    const rel = toPosixRel(repoRoot, file);
    const css = stripCssComments(fs.readFileSync(file, 'utf8'));
    const re = /@import\b/gi;
    let m = re.exec(css);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(css, m.index),
        detail: 'Forbidden CSS @import statement (import shared CSS from JS modules instead)',
      });
      m = re.exec(css);
    }
  }

  return {
    id: 'frontend.no-css-at-import',
    category: 'frontend',
    description: '0 CSS @import statements across client/src/**/*.css',
    ok: violations.length === 0,
    stats: { filesScanned: cssFiles.length },
    violations,
  };
}

function checkFrontendNo100vw(repoRoot) {
  const files = walkFiles(path.join(repoRoot, 'client', 'src'), ['.css', '.js', '.jsx']);
  const violations = [];

  for (const file of files) {
    const rel = toPosixRel(repoRoot, file);
    const raw = fs.readFileSync(file, 'utf8');
    const clean = file.endsWith('.css')
      ? stripCssComments(raw)
      : stripJsComments(raw, { blankStrings: false });
    const re = /\b100vw\b/gi;
    let m = re.exec(clean);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(clean, m.index),
        detail: 'Forbidden 100vw unit (causes horizontal scrollbar overflow; use 100% or 100dvh)',
      });
      m = re.exec(clean);
    }
  }

  return {
    id: 'frontend.no-100vw',
    category: 'frontend',
    description: '0 occurrences of 100vw across client/src/**',
    ok: violations.length === 0,
    stats: { filesScanned: files.length },
    violations,
  };
}

function checkFrontendNo600pxBreakpoints(repoRoot) {
  const clientSrc = path.join(repoRoot, 'client', 'src');
  const cssFiles = walkFiles(clientSrc, ['.css']);
  const jsFiles = walkFiles(clientSrc, ['.js', '.jsx']);
  const violations = [];

  for (const file of cssFiles) {
    const rel = toPosixRel(repoRoot, file);
    const css = stripCssComments(fs.readFileSync(file, 'utf8'));
    const re = /@media[^{]*\b600px\b/gi;
    let m = re.exec(css);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(css, m.index),
        detail: `Forbidden 600px breakpoint (standardize on 480/640/1040/1120/1200/1600px): ${m[0].trim()}`,
      });
      m = re.exec(css);
    }
  }

  for (const file of jsFiles) {
    const rel = toPosixRel(repoRoot, file);
    const js = stripJsComments(fs.readFileSync(file, 'utf8'), { blankStrings: false });
    const re = /matchMedia\([^)]*\b600px\b/gi;
    let m = re.exec(js);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(js, m.index),
        detail: `Forbidden 600px matchMedia breakpoint: ${m[0].trim()}`,
      });
      m = re.exec(js);
    }
  }

  return {
    id: 'frontend.no-600px-breakpoints',
    category: 'frontend',
    description: '0 600px media-query breakpoints across client/src/**',
    ok: violations.length === 0,
    stats: { cssFilesScanned: cssFiles.length, jsFilesScanned: jsFiles.length },
    violations,
  };
}

function checkFrontendNoSvgHeightAuto(repoRoot) {
  const files = walkFiles(path.join(repoRoot, 'client', 'src'), ['.js', '.jsx']);
  const violations = [];

  for (const file of files) {
    const rel = toPosixRel(repoRoot, file);
    const code = stripJsComments(fs.readFileSync(file, 'utf8'), { blankStrings: false });
    for (const tag of findJsxOpeningTags(code, 'svg')) {
      if (/\bheight\s*=\s*(?:"auto"|'auto'|\{\s*["'`]auto["'`]\s*\})/i.test(tag.text)) {
        violations.push({
          file: rel,
          line: tag.line,
          detail: 'Forbidden <svg ... height="auto"> (SVG height attribute does not accept "auto")',
        });
      }
    }
  }

  return {
    id: 'frontend.no-svg-height-auto',
    category: 'frontend',
    description: '0 <svg ... height="auto"> across client/src/**',
    ok: violations.length === 0,
    stats: { filesScanned: files.length },
    violations,
  };
}

function checkFrontendFormsNoValidate(repoRoot) {
  const files = walkFiles(path.join(repoRoot, 'client', 'src'), ['.js', '.jsx']);
  const violations = [];
  let formCount = 0;

  for (const file of files) {
    const rel = toPosixRel(repoRoot, file);
    const code = stripJsComments(fs.readFileSync(file, 'utf8'), { blankStrings: false });
    for (const tag of findJsxOpeningTags(code, 'form')) {
      formCount += 1;
      const hasNoValidate =
        /\bnoValidate\b(?:\s*=\s*\{\s*true\s*\})?(?!\s*=\s*\{\s*false\s*\})/.test(tag.text);
      if (!hasNoValidate) {
        violations.push({
          file: rel,
          line: tag.line,
          detail: '<form> is missing required noValidate attribute',
        });
      }
    }
  }

  return {
    id: 'frontend.forms-require-novalidate',
    category: 'frontend',
    description: '0 <form> elements without noValidate across client/src/**',
    ok: violations.length === 0,
    stats: { filesScanned: files.length, formsChecked: formCount },
    violations,
  };
}

function checkFrontendNoBannedJargon(repoRoot) {
  const files = walkFiles(path.join(repoRoot, 'client', 'src'), ['.jsx']);
  const violations = [];

  for (const file of files) {
    const rel = toPosixRel(repoRoot, file);
    const src = fs.readFileSync(file, 'utf8');
    const segments = extractParentFacingJsxSegments(src);
    const seen = new Set();

    for (const seg of segments) {
      for (const { term, regex } of BANNED_JARGON_REGEXES) {
        if (regex.test(seg.text)) {
          const dedupeKey = `${seg.line}:${term}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          violations.push({
            file: rel,
            line: seg.line,
            detail: `Banned jargon "${term}" in parent-facing JSX (${seg.kind}): "${seg.text.slice(0, 90)}"`,
          });
        }
      }
    }
  }

  return {
    id: 'frontend.no-banned-jargon',
    category: 'frontend',
    description: '0 banned developer/roadmap jargon terms in parent-facing JSX',
    ok: violations.length === 0,
    stats: { filesScanned: files.length, bannedTermsCount: BANNED_PARENT_JARGON.length },
    violations,
  };
}

function validatePngIcon(filePath, expectedSize = null) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 33) {
    return `PNG file too small (${buf.length} bytes)`;
  }
  if (!buf.subarray(0, 8).equals(PNG_MAGIC)) {
    return 'Invalid PNG magic header (expected 89 50 4E 47 0D 0A 1A 0A)';
  }

  let offset = 8;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;
  let width = 0;
  let height = 0;
  let colorType = -1;

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    if (offset + 12 + length > buf.length) {
      return `Truncated PNG chunk at offset ${offset}`;
    }
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = buf.readUInt32BE(offset + 8 + length);
    const actualCrc = crc32(buf.subarray(offset + 4, offset + 8 + length));
    if (actualCrc !== expectedCrc) {
      return `PNG CRC-32 mismatch in ${type} chunk`;
    }

    if (type === 'IHDR') {
      if (length < 13) return 'Malformed IHDR chunk';
      sawIhdr = true;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      sawIdat = true;
    } else if (type === 'IEND') {
      sawIend = true;
    }

    offset += 12 + length;
  }

  if (!sawIhdr) return 'Missing PNG IHDR chunk';
  if (!sawIdat) return 'Missing PNG IDAT chunk';
  if (!sawIend) return 'Missing PNG IEND chunk';
  if (colorType !== 2) {
    return `PNG colorType is ${colorType}, expected opaque RGB colorType=2`;
  }
  if (expectedSize !== null && (width !== expectedSize || height !== expectedSize)) {
    return `PNG dimensions ${width}x${height} do not match manifest size ${expectedSize}x${expectedSize}`;
  }
  return null;
}

function checkExtensionManifestAndIcons(repoRoot) {
  const extDir = path.join(repoRoot, 'extensions', 'browser-tracker');
  const manifestPath = path.join(extDir, 'manifest.json');
  const manifestRel = toPosixRel(repoRoot, manifestPath);
  const violations = [];

  if (!fs.existsSync(manifestPath)) {
    return {
      id: 'extension.mv3-manifest-and-icons',
      category: 'extension',
      description: 'Valid MV3 manifest.json, all referenced files exist, opaque RGB PNG icons',
      ok: false,
      violations: [{ file: manifestRel, detail: 'manifest.json not found' }],
    };
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    return {
      id: 'extension.mv3-manifest-and-icons',
      category: 'extension',
      description: 'Valid MV3 manifest.json, all referenced files exist, opaque RGB PNG icons',
      ok: false,
      violations: [{ file: manifestRel, detail: `Invalid JSON: ${err.message}` }],
    };
  }

  if (manifest.manifest_version !== 3) {
    violations.push({
      file: manifestRel,
      detail: `manifest_version must be 3 (got ${String(manifest.manifest_version)})`,
    });
  }
  if (typeof manifest.name !== 'string' || !manifest.name.trim()) {
    violations.push({ file: manifestRel, detail: 'manifest.name must be a non-empty string' });
  }
  if (typeof manifest.version !== 'string' || !/^\d+(?:\.\d+){1,3}$/.test(manifest.version)) {
    violations.push({
      file: manifestRel,
      detail: `manifest.version "${String(manifest.version)}" is not a valid extension version`,
    });
  }

  const referencedFiles = new Set();
  const iconEntries = new Map(); // relPath -> expected numeric size or null

  if (typeof manifest.background?.service_worker === 'string') {
    referencedFiles.add(manifest.background.service_worker);
  } else {
    violations.push({ file: manifestRel, detail: 'Missing background.service_worker' });
  }

  if (typeof manifest.action?.default_popup === 'string') {
    referencedFiles.add(manifest.action.default_popup);
  } else {
    violations.push({ file: manifestRel, detail: 'Missing action.default_popup' });
  }

  const collectIcons = (iconMap, fieldName) => {
    if (!iconMap || typeof iconMap !== 'object' || Object.keys(iconMap).length === 0) {
      violations.push({ file: manifestRel, detail: `Missing ${fieldName} entries` });
      return;
    }
    for (const [sizeKey, relPath] of Object.entries(iconMap)) {
      if (typeof relPath !== 'string' || !relPath.trim()) {
        violations.push({ file: manifestRel, detail: `Invalid icon path for ${fieldName}[${sizeKey}]` });
        continue;
      }
      referencedFiles.add(relPath);
      const parsedSize = /^\d+$/.test(sizeKey) ? Number.parseInt(sizeKey, 10) : null;
      iconEntries.set(relPath, parsedSize);
    }
  };

  collectIcons(manifest.icons, 'icons');
  collectIcons(manifest.action?.default_icon, 'action.default_icon');

  // Check popup.html local <script src> and <link href> references too
  const popupRel = manifest.action?.default_popup;
  if (typeof popupRel === 'string') {
    const popupAbs = path.join(extDir, popupRel);
    if (fs.existsSync(popupAbs)) {
      const html = fs.readFileSync(popupAbs, 'utf8');
      for (const m of html.matchAll(/<(?:script\b[^>]*\bsrc|link\b[^>]*\bhref|img\b[^>]*\bsrc)\s*=\s*["']([^"']+)["']/gi)) {
        const ref = m[1].trim();
        if (!/^(?:https?:|data:|chrome:)/i.test(ref)) {
          referencedFiles.add(ref);
        }
      }
    }
  }

  for (const rel of referencedFiles) {
    const abs = path.resolve(extDir, rel);
    if (!abs.startsWith(extDir + path.sep) && abs !== extDir) {
      violations.push({ file: manifestRel, detail: `Path escapes extension directory: ${rel}` });
      continue;
    }
    if (!fs.existsSync(abs)) {
      violations.push({
        file: toPosixRel(repoRoot, abs),
        detail: `Referenced extension file does not exist: ${rel}`,
      });
    }
  }

  let iconsValidated = 0;
  for (const [rel, expectedSize] of iconEntries.entries()) {
    const abs = path.resolve(extDir, rel);
    if (!fs.existsSync(abs)) continue;
    iconsValidated += 1;
    const err = validatePngIcon(abs, expectedSize);
    if (err) {
      violations.push({ file: toPosixRel(repoRoot, abs), detail: err });
    }
  }

  return {
    id: 'extension.mv3-manifest-and-icons',
    category: 'extension',
    description: 'Valid MV3 manifest.json, all referenced files exist, opaque RGB PNG icons',
    ok: violations.length === 0,
    stats: { referencedFiles: referencedFiles.size, iconsValidated },
    violations,
  };
}

function checkExtensionCspAndXss(repoRoot) {
  const extDir = path.join(repoRoot, 'extensions', 'browser-tracker');
  const popupHtmlPath = path.join(extDir, 'popup.html');
  const jsTargets = [
    path.join(extDir, 'popup.js'),
    path.join(extDir, 'background.js'),
    path.join(extDir, 'lib', 'tracker.js'),
  ];
  const violations = [];

  if (!fs.existsSync(popupHtmlPath)) {
    violations.push({
      file: toPosixRel(repoRoot, popupHtmlPath),
      detail: 'popup.html not found',
    });
  } else {
    const rel = toPosixRel(repoRoot, popupHtmlPath);
    const html = fs.readFileSync(popupHtmlPath, 'utf8');
    const htmlNoComments = html.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));

    // Every <script> tag must have an external src="..." and an empty body
    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let m = scriptRe.exec(htmlNoComments);
    while (m) {
      const attrs = m[1];
      const body = m[2].trim();
      const hasSrc = /\bsrc\s*=\s*["'][^"']+["']/i.test(attrs);
      if (!hasSrc || body.length > 0) {
        violations.push({
          file: rel,
          line: lineNumberAt(htmlNoComments, m.index),
          detail: 'Inline <script> is forbidden by Manifest V3 CSP in popup.html',
        });
      }
      m = scriptRe.exec(htmlNoComments);
    }

    // Disallow inline on*= event handler attributes
    const inlineHandlerRe = /\son[a-z]+\s*=/gi;
    m = inlineHandlerRe.exec(htmlNoComments);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(htmlNoComments, m.index),
        detail: `Inline event handler "${m[0].trim()}" is forbidden in popup.html`,
      });
      m = inlineHandlerRe.exec(htmlNoComments);
    }

    // Disallow javascript: URLs
    const jsUrlRe = /javascript\s*:/gi;
    m = jsUrlRe.exec(htmlNoComments);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(htmlNoComments, m.index),
        detail: 'Forbidden javascript: URL in popup.html',
      });
      m = jsUrlRe.exec(htmlNoComments);
    }
  }

  for (const file of jsTargets) {
    const rel = toPosixRel(repoRoot, file);
    if (!fs.existsSync(file)) {
      violations.push({ file: rel, detail: 'Extension JS file not found' });
      continue;
    }
    const rawJs = fs.readFileSync(file, 'utf8');
    const code = stripJsComments(rawJs, { blankStrings: true });
    const noCommentsJs = stripJsComments(rawJs, { blankStrings: false });
    const sinkRe =
      /\.(?:innerHTML|outerHTML|insertAdjacentHTML)\b|\bdocument\.write\s*\(|\beval\s*\(|\bnew\s+Function\b/g;
    let m = sinkRe.exec(code);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(code, m.index),
        detail: `Forbidden DOM XSS/eval sink "${m[0].trim()}" in extension script`,
      });
      m = sinkRe.exec(code);
    }
    const bracketSinkRe = /\[\s*['"`](?:innerHTML|outerHTML|insertAdjacentHTML)['"`]\s*\]/g;
    m = bracketSinkRe.exec(noCommentsJs);
    while (m) {
      violations.push({
        file: rel,
        line: lineNumberAt(noCommentsJs, m.index),
        detail: `Forbidden bracket DOM XSS sink "${m[0].trim()}" in extension script`,
      });
      m = bracketSinkRe.exec(noCommentsJs);
    }
  }

  return {
    id: 'extension.mv3-csp-and-xss-hygiene',
    category: 'extension',
    description: '0 inline <script>/on*= in popup.html and 0 innerHTML/eval in popup.js/background.js',
    ok: violations.length === 0,
    stats: { jsFilesScanned: jsTargets.length },
    violations,
  };
}

export function runStaticGates({ repoRoot = DEFAULT_REPO_ROOT } = {}) {
  const resolvedRoot = path.resolve(repoRoot);
  const gates = [
    checkBackendNoPreHandler(resolvedRoot),
    checkBackendNoBridgeShellExec(resolvedRoot),
    checkFrontendNoNativeSelect(resolvedRoot),
    checkFrontendKdsTokens(resolvedRoot),
    checkFrontendGuardedHover(resolvedRoot),
    checkFrontendFontWeightCeiling(resolvedRoot),
    checkFrontendIntegerPxFontSizes(resolvedRoot),
    checkFrontendNoCssAtImport(resolvedRoot),
    checkFrontendNo100vw(resolvedRoot),
    checkFrontendNo600pxBreakpoints(resolvedRoot),
    checkFrontendNoSvgHeightAuto(resolvedRoot),
    checkFrontendFormsNoValidate(resolvedRoot),
    checkFrontendNoBannedJargon(resolvedRoot),
    checkExtensionManifestAndIcons(resolvedRoot),
    checkExtensionCspAndXss(resolvedRoot),
  ];

  const failedGates = gates.filter((g) => !g.ok).length;
  const totalViolations = gates.reduce((sum, g) => sum + g.violations.length, 0);

  return {
    ok: failedGates === 0,
    repoRoot: resolvedRoot,
    summary: {
      totalGates: gates.length,
      passedGates: gates.length - failedGates,
      failedGates,
      totalViolations,
    },
    gates,
  };
}

function parseCliArgs(argv) {
  let json = false;
  let help = false;
  let repoRoot = DEFAULT_REPO_ROOT;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') {
      json = true;
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--root') {
      if (!argv[i + 1]) throw new Error('Missing value for --root');
      repoRoot = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--root=')) {
      repoRoot = path.resolve(arg.slice('--root='.length));
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { json, help, repoRoot };
}

function printHumanReport(report) {
  console.log('KidsGuard Static Quality & Security Gates');
  console.log('=========================================');
  for (const gate of report.gates) {
    const badge = gate.ok ? 'PASS' : 'FAIL';
    console.log(`[${badge}] ${gate.id} — ${gate.description}`);
    if (!gate.ok) {
      for (const v of gate.violations) {
        const loc = v.line ? `${v.file}:${v.line}` : v.file;
        console.log(`       - ${loc}: ${v.detail}`);
      }
    }
  }
  console.log('-----------------------------------------');
  console.log(
    `Result: ${report.summary.passedGates}/${report.summary.totalGates} gates passed, ` +
      `${report.summary.totalViolations} violation(s).`
  );
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help) {
      console.log('Usage: node scripts/verify-static-gates.mjs [--json] [--root <dir>]');
      process.exit(0);
    }
    const report = runStaticGates({ repoRoot: args.repoRoot });
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printHumanReport(report);
    }
    process.exit(report.ok ? 0 : 1);
  } catch (err) {
    console.error(`verify-static-gates error: ${err.message}`);
    process.exit(1);
  }
}
