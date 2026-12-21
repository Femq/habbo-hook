(() => {
  const esc = s => String(s).replace(/[&<>]/g, c => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
  const span = (cls, text) => '<span class="' + cls + '">' + esc(text) + '</span>';

  const KEYWORDS = new Set([
    'const', 'let', 'var', 'function', 'async', 'await', 'return',
    'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue',
    'try', 'catch', 'finally', 'throw', 'new', 'class', 'extends', 'super', 'this',
    'typeof', 'instanceof', 'in', 'of', 'default', 'export', 'import', 'from', 'as',
    'void', 'delete', 'yield', 'static', 'get', 'set', 'debugger'
  ]);
  const LITERALS = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity']);
  const APIS = new Set([
    'api', 'hook', 'console', 'Math', 'JSON', 'Array', 'Object', 'Promise',
    'Set', 'Map', 'WeakMap', 'WeakSet', 'Uint8Array', 'Int32Array', 'DataView',
    'Number', 'String', 'Boolean', 'Date', 'RegExp', 'Error', 'TypeError',
    'SyntaxError', 'RangeError', 'URL', 'document', 'window', 'globalThis',
    'localStorage', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'
  ]);
  const REGEX_PREV_KW = new Set(['return', 'case', 'throw', 'in', 'of', 'typeof', 'void', 'delete', 'yield', 'await', 'new', 'else', 'do']);
  const REGEX_PREV_CH = new Set(['(', '[', '{', ',', ';', ':', '=', '!', '?', '&', '|', '^', '~', '+', '-', '*', '%', '<', '>']);
  const ID_RE = /^[A-Za-z_$][\w$]*/;
  const NUM_RE = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)n?/;
  const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{1,62}$/;
  const currentApiVersion = () => (globalThis.__habboPlugins && globalThis.__habboPlugins.API_VERSION) || 8;
  const HIGHLIGHT_MAX = 150000;

  function canStartRegex(prevKind, prevVal) {
    if (!prevKind) return true;
    if (prevKind === 'kw') return REGEX_PREV_KW.has(prevVal);
    if (prevKind === 'punc') return REGEX_PREV_CH.has(prevVal);
    return false;
  }

  function highlightRange(src, start, end, stopOnBrace) {
    let out = '';
    let i = start;
    let braceDepth = 0;
    let prevKind = '';
    let prevVal = '';

    while (i < end) {
      const ch = src[i];

      if (stopOnBrace) {
        if (ch === '{') braceDepth++;
        else if (ch === '}') {
          if (braceDepth === 0) return { html: out, end: i };
          braceDepth--;
        }
      }

      // Whitespace
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        let j = i + 1;
        while (j < end && (src[j] === ' ' || src[j] === '\t' || src[j] === '\r' || src[j] === '\n')) j++;
        out += src.slice(i, j);
        i = j;
        continue;
      }

      // Line comment or plugin header directive
      if (ch === '/' && src[i + 1] === '/') {
        let j = src.indexOf('\n', i + 2);
        if (j < 0 || j > end) j = end;
        const raw = src.slice(i, j);
        if (/^\/\/[ \t]*==\/?HabboPlugin==[ \t]*$/.test(raw)) {
          out += span('js-meta', raw);
        } else {
          const dm = /^(\/\/[ \t]*)(@[A-Za-z]+)([ \t]+.*)?$/.exec(raw);
          if (dm) {
            out += span('js-cm', dm[1]) + span('js-meta', dm[2]) + (dm[3] ? span('js-mval', dm[3]) : '');
          } else {
            out += span('js-cm', raw);
          }
        }
        i = j;
        continue;
      }

      // Block comment
      if (ch === '/' && src[i + 1] === '*') {
        let j = src.indexOf('*/', i + 2);
        j = (j < 0 || j + 2 > end) ? end : j + 2;
        out += span('js-cm', src.slice(i, j));
        i = j;
        continue;
      }

      // Single or double-quoted string
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < end) {
          const c = src[j];
          if (c === '\\') { j += 2; continue; }
          if (c === ch) { j++; break; }
          if (c === '\n') break;
          j++;
        }
        if (j > end) j = end;
        out += span('js-str', src.slice(i, j));
        prevKind = 'val'; prevVal = ch;
        i = j;
        continue;
      }

      // Template literal with ${...} expression highlighting
      if (ch === '`') {
        let segStart = i;
        let j = i + 1;
        while (j < end) {
          const c = src[j];
          if (c === '\\') { j += 2; continue; }
          if (c === '`') {
            j++;
            out += span('js-str', src.slice(segStart, j));
            segStart = j;
            break;
          }
          if (c === '$' && src[j + 1] === '{') {
            if (j > segStart) out += span('js-str', src.slice(segStart, j));
            out += span('js-punc', '${');
            const inner = highlightRange(src, j + 2, end, true);
            out += inner.html;
            j = inner.end;
            if (j < end && src[j] === '}') {
              out += span('js-punc', '}');
              j++;
            }
            segStart = j;
            continue;
          }
          j++;
        }
        if (j > end) j = end;
        if (segStart < j) out += span('js-str', src.slice(segStart, j));
        prevKind = 'val'; prevVal = '`';
        i = j;
        continue;
      }

      // Regex literal
      if (ch === '/' && canStartRegex(prevKind, prevVal)) {
        let j = i + 1, inClass = false, closed = false;
        while (j < end) {
          const c = src[j];
          if (c === '\\') { j += 2; continue; }
          if (c === '\n') break;
          if (c === '[') inClass = true;
          else if (c === ']') inClass = false;
          else if (c === '/' && !inClass) { j++; closed = true; break; }
          j++;
        }
        if (closed) {
          while (j < end && /[a-z]/i.test(src[j])) j++;
          out += span('js-re', src.slice(i, j));
          prevKind = 'val'; prevVal = '/';
          i = j;
          continue;
        }
      }

      // Number
      if ((ch >= '0' && ch <= '9') || (ch === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
        const m = NUM_RE.exec(src.slice(i, Math.min(end, i + 64)));
        if (m) {
          out += span('js-num', m[0]);
          prevKind = 'val'; prevVal = m[0];
          i += m[0].length;
          continue;
        }
      }

      // Identifier / keyword / literal / API / function call
      if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_' || ch === '$') {
        const m = ID_RE.exec(src.slice(i, Math.min(end, i + 128)));
        const word = m[0];
        const nextIdx = i + word.length;
        let k = nextIdx;
        while (k < end && (src[k] === ' ' || src[k] === '\t')) k++;
        const isCall = k < end && src[k] === '(';
        if (KEYWORDS.has(word)) {
          out += span('js-kw', word);
          prevKind = 'kw'; prevVal = word;
        } else if (LITERALS.has(word)) {
          out += span('js-lit', word);
          prevKind = 'val'; prevVal = word;
        } else if (APIS.has(word)) {
          out += span('js-api', word);
          prevKind = 'id'; prevVal = word;
        } else if (isCall) {
          out += span('js-fn', word);
          prevKind = 'id'; prevVal = word;
        } else {
          out += esc(word);
          prevKind = 'id'; prevVal = word;
        }
        i = nextIdx;
        continue;
      }

      // Punctuation / operators
      out += esc(ch);
      prevKind = 'punc'; prevVal = ch;
      i++;
    }

    return { html: out, end: i };
  }

  function highlightJs(src) {
    const text = String(src == null ? '' : src);
    if (text.length > HIGHLIGHT_MAX) return esc(text) + (text.endsWith('\n') ? ' ' : '');
    const html = highlightRange(text, 0, text.length, false).html;
    return text.endsWith('\n') ? html + ' ' : html;
  }

  // ---- Lexical & bracket balance scanner (exact line/col) ----
  const OPEN_TO_CLOSE = { '(': ')', '[': ']', '{': '}' };
  const CLOSE_CHARS = new Set([')', ']', '}']);

  function scanLexical(src) {
    const n = src.length;
    const stack = []; // { ch, close, line, col, kind: 'bracket' | 'tpl' }
    let i = 0, line = 1, col = 1;
    let prevKind = '', prevVal = '';

    const adv = (cnt) => {
      for (let k = 0; k < cnt && i < n; k++, i++) {
        if (src[i] === '\n') { line++; col = 1; } else { col++; }
      }
    };

    while (i < n) {
      const ch = src[i];

      // Inside template literal body? Handled inline when entering ` or resuming after }
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { adv(1); continue; }

      // Line comment
      if (ch === '/' && src[i + 1] === '/') {
        while (i < n && src[i] !== '\n') adv(1);
        continue;
      }

      // Block comment
      if (ch === '/' && src[i + 1] === '*') {
        const sLine = line, sCol = col;
        adv(2);
        let closed = false;
        while (i < n) {
          if (src[i] === '*' && src[i + 1] === '/') { adv(2); closed = true; break; }
          adv(1);
        }
        if (!closed) return { error: { line: sLine, col: sCol, message: 'Unterminated block comment' }, stack };
        continue;
      }

      // String literal
      if (ch === '"' || ch === "'") {
        const quote = ch, sLine = line, sCol = col;
        adv(1);
        let closed = false;
        while (i < n) {
          const c = src[i];
          if (c === '\\') { adv(2); continue; }
          if (c === quote) { adv(1); closed = true; break; }
          if (c === '\n') break;
          adv(1);
        }
        if (!closed) return { error: { line: sLine, col: sCol, message: 'Unterminated string literal' }, stack };
        prevKind = 'val'; prevVal = quote;
        continue;
      }

      // Template literal start
      if (ch === '`') {
        const sLine = line, sCol = col;
        adv(1);
        let closed = false;
        while (i < n) {
          const c = src[i];
          if (c === '\\') { adv(2); continue; }
          if (c === '`') { adv(1); closed = true; break; }
          if (c === '$' && src[i + 1] === '{') {
            stack.push({ ch: '`', close: '`', line: sLine, col: sCol, kind: 'tpl' });
            stack.push({ ch: '{', close: '}', line, col, kind: 'tplExpr' });
            adv(2);
            prevKind = 'punc'; prevVal = '{';
            closed = true;
            break;
          }
          adv(1);
        }
        if (!closed) return { error: { line: sLine, col: sCol, message: 'Unterminated template literal' }, stack };
        if (!stack.length || stack[stack.length - 1].kind !== 'tplExpr') { prevKind = 'val'; prevVal = '`'; }
        continue;
      }

      // Regex literal
      if (ch === '/' && canStartRegex(prevKind, prevVal)) {
        let j = i + 1, inClass = false, closed = false;
        while (j < n) {
          const c = src[j];
          if (c === '\\') { j += 2; continue; }
          if (c === '\n') break;
          if (c === '[') inClass = true;
          else if (c === ']') inClass = false;
          else if (c === '/' && !inClass) { j++; closed = true; break; }
          j++;
        }
        if (closed) {
          while (j < n && /[a-z]/i.test(src[j])) j++;
          adv(j - i);
          prevKind = 'val'; prevVal = '/';
          continue;
        }
      }

      // Opening brackets
      if (OPEN_TO_CLOSE[ch]) {
        stack.push({ ch, close: OPEN_TO_CLOSE[ch], line, col, kind: 'bracket' });
        prevKind = 'punc'; prevVal = ch;
        adv(1);
        continue;
      }

      // Closing brackets
      if (CLOSE_CHARS.has(ch)) {
        if (!stack.length) {
          return { error: { line, col, message: "Unexpected token '" + ch + "'" }, stack };
        }
        const top = stack[stack.length - 1];
        if (top.close !== ch) {
          return { error: { line, col, message: "Expected '" + top.close + "' before '" + ch + "'" }, stack };
        }
        stack.pop();
        adv(1);
        // If this '}' closed a template expression ${...}, resume scanning the template literal!
        if (top.kind === 'tplExpr' && stack.length && stack[stack.length - 1].kind === 'tpl') {
          const tpl = stack.pop();
          let closed = false;
          while (i < n) {
            const c = src[i];
            if (c === '\\') { adv(2); continue; }
            if (c === '`') { adv(1); closed = true; break; }
            if (c === '$' && src[i + 1] === '{') {
              stack.push(tpl);
              stack.push({ ch: '{', close: '}', line, col, kind: 'tplExpr' });
              adv(2);
              prevKind = 'punc'; prevVal = '{';
              closed = true;
              break;
            }
            adv(1);
          }
          if (!closed) return { error: { line: tpl.line, col: tpl.col, message: 'Unterminated template literal' }, stack };
          if (!stack.length || stack[stack.length - 1].kind !== 'tplExpr') { prevKind = 'val'; prevVal = '`'; }
          continue;
        }
        prevKind = 'val'; prevVal = ch;
        continue;
      }

      // Identifier
      if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_' || ch === '$') {
        let j = i + 1;
        while (j < n && /[\w$]/.test(src[j])) j++;
        const word = src.slice(i, j);
        prevKind = KEYWORDS.has(word) ? 'kw' : 'id';
        prevVal = word;
        adv(j - i);
        continue;
      }

      // Number
      if (ch >= '0' && ch <= '9') {
        let j = i + 1;
        while (j < n && /[\w.]/.test(src[j])) j++;
        prevKind = 'val'; prevVal = '0';
        adv(j - i);
        continue;
      }

      prevKind = 'punc'; prevVal = ch;
      adv(1);
    }

    if (stack.length) {
      const top = stack[stack.length - 1];
      return { error: { line: top.line, col: top.col, message: "Unclosed '" + top.ch + "'" }, stack };
    }
    return { error: null, stack };
  }

  function closeOpenDelimiters(prefix) {
    const res = scanLexical(prefix);
    let suffix = '';
    for (let k = res.stack.length - 1; k >= 0; k--) {
      suffix += res.stack[k].close;
    }
    return prefix + suffix;
  }

  function tryCompile(code) {
    try {
      new Function('api', 'console', '"use strict";\n' + code);
      return null;
    } catch (e) {
      return e;
    }
  }

  function isEofSyntaxError(msg) {
    return /Unexpected end of input|Missing catch or finally|Unterminated/i.test(msg);
  }

  function findSyntaxErrorLine(src, err) {
    const lines = src.split('\n');
    const fullMsg = String(err && err.message || err || 'Syntax error');
    // Binary search for the first prefix [0..mid] that fails to compile with a non-EOF syntax error
    let lo = 1, hi = lines.length, found = lines.length;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const candidate = closeOpenDelimiters(lines.slice(0, mid).join('\n'));
      const e = tryCompile(candidate);
      if (e && !isEofSyntaxError(e.message || '')) {
        found = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    // Trim blank/comment-only line if binary search landed past one
    while (found > 1 && /^\s*(?:\/\/.*)?$/.test(lines[found - 1])) found--;
    return { line: Math.max(1, found), col: 1, message: fullMsg };
  }

  function checkHeader(src) {
    const text = String(src || '').replace(/^\uFEFF/, '');
    if (!text.trim()) return null;
    const m = /^[ \t]*\/\/[ \t]*==HabboPlugin==[ \t]*\r?\n([\s\S]*?)^[ \t]*\/\/[ \t]*==\/HabboPlugin==[ \t]*$/m.exec(text);
    if (!m) {
      return { line: 1, col: 1, message: 'Warn: missing // @id header' };
    }
    const headerStartLine = (text.slice(0, m.index).match(/\n/g) || []).length + 1;
    const meta = {};
    const metaLines = {};
    const hLines = m[1].split(/\r?\n/);
    for (let idx = 0; idx < hLines.length; idx++) {
      const x = /^[ \t]*\/\/[ \t]*@([A-Za-z]+)[ \t]+(.*?)[ \t]*$/.exec(hLines[idx]);
      if (!x) continue;
      const key = x[1].toLowerCase();
      meta[key] = x[2];
      metaLines[key] = headerStartLine + 1 + idx;
    }
    if (!meta.id) return { line: headerStartLine, col: 1, message: 'Warn: missing // @id' };
    if (!PLUGIN_ID_RE.test(meta.id)) return { line: metaLines.id || headerStartLine, col: 1, message: 'Warn: invalid // @id' };
    if (!meta.name) return { line: headerStartLine, col: 1, message: 'Warn: missing // @name' };
    if (!meta.version) return { line: headerStartLine, col: 1, message: 'Warn: missing // @version' };
    const apiVer = currentApiVersion();
    if (meta.api && (Number.isNaN(Number(meta.api)) || Number(meta.api) > apiVer)) {
      return { line: metaLines.api || headerStartLine, col: 1, message: 'Warn: @api ' + meta.api + ' > ' + apiVer };
    }
    return null;
  }

  function validateJs(src) {
    const text = String(src == null ? '' : src);
    const warning = checkHeader(text);
    if (!text.trim()) return { ok: true, error: null, warning: null };
    const lex = scanLexical(text);
    if (lex.error) return { ok: false, error: lex.error, warning };
    const compErr = tryCompile(text);
    if (compErr) {
      return { ok: false, error: findSyntaxErrorLine(text, compErr), warning };
    }
    return { ok: true, error: null, warning };
  }

  // ---- Layered Editor Component ----

  /* Keep the syntax-mode textarea transparent above Habbo theme / window-style textarea rules
     (.panel.habbo textarea, .panel.habbo:not(#ws) textarea), which otherwise paint it white with black text. */
  const SYNTAX_CSS = [
    '.st-ed:not(.st-plain) .st-code-wrap>textarea.st-ta,.panel .st-ed:not(.st-plain) .st-code-wrap>textarea.st-ta,.panel.habbo .st-ed:not(.st-plain) .st-code-wrap>textarea.st-ta,.panel.habbo:not(#ws) .st-ed:not(.st-plain) .st-code-wrap>textarea.st-ta{',
    'background:transparent!important;background-color:transparent!important;color:transparent!important;-webkit-text-fill-color:transparent!important;caret-color:#f8fafc!important;',
    'border:0!important;border-radius:0!important;outline:0!important;box-shadow:none!important;margin:0!important;padding:8px 10px!important;',
    'height:100%!important;min-height:0!important;width:100%!important;',
    'font-family:"IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace!important;font-size:12px!important;font-weight:400!important;font-style:normal!important;line-height:18px!important;letter-spacing:normal!important;',
    'white-space:pre!important;overflow-wrap:normal!important;word-break:normal!important;tab-size:2!important;-moz-tab-size:2!important;font-variant-ligatures:none!important}',
    '.st-ed:not(.st-plain) .st-code-wrap>textarea.st-ta::selection,.panel.habbo .st-ed:not(.st-plain) .st-code-wrap>textarea.st-ta::selection,.panel.habbo:not(#ws) .st-ed:not(.st-plain) .st-code-wrap>textarea.st-ta::selection{background:rgba(96,165,250,.38)!important;color:transparent!important;-webkit-text-fill-color:transparent!important}',
    '.st-ed:not(.st-plain) .st-code-wrap>textarea.st-ta::placeholder,.panel.habbo .st-ed:not(.st-plain) .st-code-wrap>textarea.st-ta::placeholder{color:#5c677d!important;-webkit-text-fill-color:#5c677d!important}',
    '.st-ed:not(.st-plain) .st-hl,.panel.habbo .st-ed:not(.st-plain) .st-hl{max-height:none!important;margin:0!important;border:0!important;background:none!important;overflow:hidden!important;white-space:pre!important;word-break:normal!important;padding:8px 10px!important;font-family:"IBM Plex Mono","Ubuntu Mono",ui-monospace,Menlo,Consolas,monospace!important;font-size:12px!important;line-height:18px!important;letter-spacing:normal!important;tab-size:2!important}',
  ].join('');
  function ensureSyntaxCss(node) {
    try {
      const rn = node && node.getRootNode ? node.getRootNode() : null;
      const hostEl = rn && (rn.head || rn);
      if (!hostEl || typeof hostEl.appendChild !== 'function') return;
      let st = rn.getElementById ? rn.getElementById('hh-studio-editor-css') : null;
      if (!st) {
        st = document.createElement('style');
        st.id = 'hh-studio-editor-css';
        st.textContent = SYNTAX_CSS;
      }
      // Re-append so it stays after theme / window-style <style> tags added later.
      hostEl.appendChild(st);
    } catch {}
  }

  function mount(opts) {
    const codeEl = opts.textarea;
    ensureSyntaxCss(codeEl);
    const gutEl = opts.gutter;
    const hlEl = opts.highlight;
    const activeBand = opts.activeBand;
    const errBand = opts.errorBand;
    const statusBar = opts.statusBar;
    const statusMsg = opts.statusMsg;
    const statusPos = opts.statusPos;
    const onRun = typeof opts.onRun === 'function' ? opts.onRun : null;
    const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;

    const LINE_H = 18;
    const PAD_TOP = 8;

    let lineCount = 0;
    let activeLine = 1;
    let syntaxErr = null;
    let runtimeErr = null;
    let headerWarn = null;
    let checkTimer = 0;
    let syntaxOn = opts.syntax !== false;
    const edWrap = codeEl.closest('.st-ed') || codeEl.parentElement;

    function activeError() { return syntaxErr || runtimeErr; }

    function cursorInfo() {
      const pos = codeEl.selectionStart || 0;
      const before = codeEl.value.slice(0, pos);
      const nl = before.lastIndexOf('\n');
      const ln = (before.match(/\n/g) || []).length + 1;
      const col = pos - nl;
      return { line: ln, col };
    }

    function renderGutter() {
      if (!syntaxOn) return;
      const lines = codeEl.value.split('\n').length;
      const err = activeError();
      const errLine = err && err.line ? err.line : 0;
      lineCount = lines;
      let html = '';
      for (let i = 1; i <= lines; i++) {
        const cls = i === errLine ? 'st-ln err' : (i === activeLine ? 'st-ln act' : 'st-ln');
        html += '<div class="' + cls + '">' + i + '</div>';
      }
      gutEl.innerHTML = html;
      syncScroll();
    }

    function renderBands() {
      if (!syntaxOn) return;
      const st = codeEl.scrollTop;
      if (activeBand) {
        activeBand.style.transform = 'translateY(' + (PAD_TOP + (activeLine - 1) * LINE_H - st) + 'px)';
      }
      const err = activeError();
      if (errBand) {
        if (err && err.line >= 1) {
          errBand.style.display = 'block';
          errBand.style.transform = 'translateY(' + (PAD_TOP + (err.line - 1) * LINE_H - st) + 'px)';
        } else {
          errBand.style.display = 'none';
        }
      }
    }

    function syncScroll() {
      const st = codeEl.scrollTop, sl = codeEl.scrollLeft;
      if (hlEl) hlEl.style.transform = 'translate3d(' + (-sl) + 'px,' + (-st) + 'px,0)';
      if (gutEl) gutEl.style.transform = 'translateY(' + (-st) + 'px)';
      renderBands();
    }

    function renderHighlight() {
      if (!syntaxOn) return;
      if (hlEl) hlEl.innerHTML = highlightJs(codeEl.value);
    }

    function renderStatus() {
      if (!syntaxOn) return;
      const c = cursorInfo();
      activeLine = c.line;
      if (statusPos) statusPos.textContent = 'Ln ' + c.line + ', Col ' + c.col;
      const err = activeError();
      if (statusBar && statusMsg) {
        statusBar.classList.remove('ok', 'warn', 'err');
        if (err) {
          statusBar.classList.add('err');
          const prefix = err.runtime ? 'Runtime' : 'Line';
          const loc = err.line ? (prefix === 'Runtime' ? 'Runtime Ln ' + err.line : 'Line ' + err.line + (err.col > 1 ? ', Col ' + err.col : '')) + ': ' : (err.runtime ? 'Runtime: ' : '');
          statusMsg.textContent = loc + err.message;
          statusMsg.dataset.line = err.line ? String(err.line) : '';
          statusMsg.dataset.col = err.col ? String(err.col) : '1';
          statusMsg.classList.toggle('jump', !!err.line);
        } else if (headerWarn) {
          statusBar.classList.add('warn');
          statusMsg.textContent = headerWarn.message;
          statusMsg.dataset.line = String(headerWarn.line || 1);
          statusMsg.dataset.col = '1';
          statusMsg.classList.add('jump');
        } else {
          statusBar.classList.add('ok');
          statusMsg.textContent = 'JS OK';
          statusMsg.dataset.line = '';
          statusMsg.dataset.col = '';
          statusMsg.classList.remove('jump');
        }
      }
      renderGutter();
    }

    function runCheck() {
      clearTimeout(checkTimer);
      if (!syntaxOn) return { ok: true, error: null, warning: null, skipped: true };
      const res = validateJs(codeEl.value);
      syntaxErr = res.error;
      headerWarn = res.warning;
      renderStatus();
      return res;
    }

    function scheduleCheck() {
      clearTimeout(checkTimer);
      if (!syntaxOn) return;
      checkTimer = setTimeout(runCheck, 200);
    }

    function gotoLine(line, col) {
      const ln = Math.max(1, Number(line) || 1);
      const cl = Math.max(1, Number(col) || 1);
      const lines = codeEl.value.split('\n');
      const clampedLn = Math.min(ln, lines.length);
      let idx = 0;
      for (let i = 0; i < clampedLn - 1; i++) idx += lines[i].length + 1;
      const lineLen = lines[clampedLn - 1].length;
      const pos = idx + Math.min(cl - 1, lineLen);
      codeEl.focus();
      codeEl.selectionStart = pos;
      codeEl.selectionEnd = pos;
      const targetTop = Math.max(0, (clampedLn - 1) * LINE_H - Math.floor(codeEl.clientHeight / 3));
      codeEl.scrollTop = targetTop;
      syncScroll();
      renderStatus();
    }

    function setRuntimeError(err) {
      if (!err) { runtimeErr = null; renderStatus(); return; }
      runtimeErr = {
        line: err.line || 0,
        col: err.col || 1,
        message: String(err.message || err),
        runtime: true
      };
      renderStatus();
    }

    function refresh(immediateCheck) {
      if (!syntaxOn) return;
      renderHighlight();
      if (immediateCheck) runCheck();
      else { renderStatus(); scheduleCheck(); }
      syncScroll();
    }

    function applyEdit(newVal, selStart, selEnd) {
      codeEl.value = newVal;
      codeEl.selectionStart = selStart;
      codeEl.selectionEnd = selEnd;
      runtimeErr = null;
      refresh(false);
      if (onChange) onChange();
    }

    codeEl.addEventListener('scroll', syncScroll);
    codeEl.addEventListener('input', () => {
      runtimeErr = null;
      refresh(false);
      if (onChange) onChange();
    });
    for (const ev of ['keyup', 'click', 'mouseup']) {
      codeEl.addEventListener(ev, () => {
        const c = cursorInfo();
        if (!syntaxOn) return;
        if (c.line !== activeLine) { activeLine = c.line; renderStatus(); }
        else if (statusPos) statusPos.textContent = 'Ln ' + c.line + ', Col ' + c.col;
      });
    }

    codeEl.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S' || e.key === 'Enter')) {
        e.preventDefault();
        if (onRun) onRun();
        return;
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        const val = codeEl.value;
        const s = codeEl.selectionStart, en = codeEl.selectionEnd;
        if (!e.shiftKey && s === en) {
          applyEdit(val.slice(0, s) + '  ' + val.slice(en), s + 2, s + 2);
          return;
        }
        const lineStart = val.lastIndexOf('\n', s - 1) + 1;
        const block = val.slice(lineStart, en);
        const lines = block.split('\n');
        let deltaStart = 0, deltaEnd = 0;
        const out = lines.map((ln, idx) => {
          if (e.shiftKey) {
            const rm = ln.startsWith('  ') ? 2 : (ln.startsWith(' ') || ln.startsWith('\t') ? 1 : 0);
            if (idx === 0) deltaStart = -Math.min(rm, Math.max(0, s - lineStart));
            deltaEnd -= rm;
            return ln.slice(rm);
          } else {
            if (idx === 0) deltaStart = 2;
            deltaEnd += 2;
            return '  ' + ln;
          }
        });
        applyEdit(val.slice(0, lineStart) + out.join('\n') + val.slice(en), Math.max(lineStart, s + deltaStart), Math.max(lineStart, en + deltaEnd));
        return;
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        const val = codeEl.value;
        const s = codeEl.selectionStart, en = codeEl.selectionEnd;
        const lineStart = val.lastIndexOf('\n', s - 1) + 1;
        const beforeOnLine = val.slice(lineStart, s);
        const indent = (/^[ \t]*/.exec(beforeOnLine) || [''])[0];
        const extra = /[{\[]\s*$/.test(beforeOnLine) ? '  ' : '';
        const ins = '\n' + indent + extra;
        applyEdit(val.slice(0, s) + ins + val.slice(en), s + ins.length, s + ins.length);
      }
    });

    if (statusMsg) {
      statusMsg.addEventListener('click', () => {
        const ln = Number(statusMsg.dataset.line);
        const col = Number(statusMsg.dataset.col || '1');
        if (ln >= 1) gotoLine(ln, col);
      });
    }

    function setSyntaxEnabled(on) {
      syntaxOn = !!on;
      if (edWrap) edWrap.classList.toggle('st-plain', !syntaxOn);
      if (syntaxOn) ensureSyntaxCss(codeEl);
      if (syntaxOn) {
        refresh(true);
        syncScroll();
      } else {
        clearTimeout(checkTimer);
        if (hlEl) hlEl.textContent = '';
      }
    }

    if (edWrap) edWrap.classList.toggle('st-plain', !syntaxOn);
    refresh(true);

    return {
      refresh,
      validate: runCheck,
      setRuntimeError,
      clearRuntimeError: () => setRuntimeError(null),
      gotoLine,
      syncScroll,
      setSyntaxEnabled,
      isSyntaxEnabled: () => syntaxOn,
    };
  }

  const api = Object.freeze({ highlightJs, validateJs, checkHeader, findSyntaxErrorLine, mount });
  globalThis.__habboStudioEditor = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
