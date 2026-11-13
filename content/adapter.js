// Conclave site adapter. Injected into ChatGPT / Claude / Gemini tabs.
// It types a message into the page's composer, attaches files, presses send,
// and reports the latest assistant reply. Each site's DOM knowledge is in ADAPTERS below;
// every list is tried in order, so when a site changes its markup, add a selector at the front.
(() => {
  if (window.__conclaveAdapter) return;
  window.__conclaveAdapter = true;

  const ADAPTERS = {
    chatgpt: {
      composer: ['#prompt-textarea', 'div.ProseMirror[contenteditable="true"]', 'form textarea', 'textarea'],
      send: ['button[data-testid="send-button"]', '#composer-submit-button:not([data-testid="stop-button"])', 'button[aria-label="Send prompt"]', 'button[aria-label*="Send" i]'],
      stop: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop" i]'],
      responses: ['[data-message-author-role="assistant"]'],
      body: ['.markdown', '.prose'],
      fileInput: ['input[type="file"]:not([accept*="image"])', 'input[type="file"]'],
    },
    claude: {
      composer: ['div.ProseMirror[contenteditable="true"]', '[contenteditable="true"][aria-label*="prompt" i]', 'fieldset [contenteditable="true"]', 'textarea'],
      send: ['button[aria-label="Send message"]', 'button[aria-label*="Send" i]', 'fieldset button[type="submit"]'],
      stop: ['button[aria-label="Stop response"]', 'button[aria-label*="Stop" i]'],
      streaming: '[data-is-streaming="true"]',
      responses: ['[data-is-streaming]', '.font-claude-response', '.font-claude-message'],
      body: ['.font-claude-response', '.font-claude-message', '.standard-markdown', '.prose'],
      fileInput: ['input[data-testid="file-upload"]', 'input[type="file"]'],
    },
    gemini: {
      composer: ['rich-textarea .ql-editor[contenteditable="true"]', '.ql-editor[contenteditable="true"]', 'div[contenteditable="true"][role="textbox"]', 'textarea'],
      send: ['button.send-button:not(.stop)', 'button[aria-label="Send message"]', 'button[aria-label*="Send" i]'],
      stop: ['button.send-button.stop', 'button[aria-label="Stop response"]', 'button[aria-label*="Stop" i]'],
      responses: ['model-response', '.model-response-text'],
      body: ['message-content .markdown', 'message-content', '.model-response-text', '.markdown'],
      fileInput: ['input[type="file"]'],
    },
  };

  const host = location.hostname;
  const siteId = /chatgpt\.com|chat\.openai\.com/.test(host) ? 'chatgpt' : /claude\.ai/.test(host) ? 'claude' : /gemini\.google\.com/.test(host) ? 'gemini' : null;
  const A = ADAPTERS[siteId];
  if (!A) return;

  // No timers in this script: Chrome throttles timers in background tabs (to ~1/min after 5 min),
  // which is what made sends stall. The meeting page (foreground) does all waiting and polling.
  const settle = async () => { for (let i = 0; i < 3; i++) await Promise.resolve(); };
  const visible = (el) => !!el && (el.offsetParent !== null || el.getClientRects().length > 0);
  const q = (sels) => { for (const s of sels) { const els = [...document.querySelectorAll(s)].filter(visible); if (els.length) return els[els.length - 1]; } return null; };
  const qAll = (sels) => { for (const s of sels) { const els = document.querySelectorAll(s); if (els.length) return [...els]; } return []; };
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();

  function composerText(el) { return el.tagName === 'TEXTAREA' ? el.value : el.innerText; }

  function clearComposer(el) {
    el.focus();
    if (el.tagName === 'TEXTAREA') {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, '');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges(); sel.addRange(range);
    document.execCommand('delete', false);
  }

  async function insertText(el, text) {
    el.focus();
    if (el.tagName === 'TEXTAREA') {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    const probe = norm(text).slice(0, 60);
    const ok = () => norm(composerText(el)).includes(probe) || norm(composerText(el)).length >= norm(text).length * 0.9;
    clearComposer(el);
    // 1) execCommand: handled natively by ProseMirror and Quill editors, keeps the editor state in sync
    document.execCommand('insertText', false, text);
    await settle();
    if (ok()) return true;
    // 2) synthetic paste
    clearComposer(el);
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    await settle();
    if (ok() || document.querySelector('[data-testid*="pasted" i], [class*="pasted" i]')) return true;
    // 3) last resort: write paragraphs directly
    el.innerHTML = '';
    for (const line of text.split('\n')) { const p = document.createElement('p'); p.textContent = line; el.appendChild(p); }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    await settle();
    return ok();
  }

  async function dataUrlToFile(f) {
    const blob = await (await fetch(f.dataUrl)).blob();
    return new File([blob], f.name, { type: f.type || blob.type });
  }

  async function attachFiles(files, composer) {
    if (!files?.length) return { attached: 0 };
    const list = await Promise.all(files.map(dataUrlToFile));
    const dt = new DataTransfer();
    list.forEach((f) => dt.items.add(f));
    const input = qAll(A.fileInput)[0] || document.querySelector('input[type="file"]');
    let method = 'none';
    if (input) {
      try {
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        method = 'input';
      } catch { /* fall through */ }
    }
    if (method === 'none') {
      const target = composer.closest('form, fieldset') || composer;
      for (const type of ['dragenter', 'dragover', 'drop']) {
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
      }
      method = 'drop';
    }
    return { attached: list.length, method };
  }

  function sendReady() {
    const b = q(A.send);
    return b && !b.disabled && b.getAttribute('aria-disabled') !== 'true' ? b : null;
  }

  function isGenerating() {
    if (A.streaming && document.querySelector(A.streaming)) return true;
    return !!q(A.stop);
  }

  // Convert a rendered reply back into Markdown so formatting survives the relay.
  function toMarkdown(root) {
    const SKIP = new Set(['BUTTON', 'SVG', 'svg', 'STYLE', 'SCRIPT', 'NOSCRIPT', 'TEXTAREA', 'INPUT']);
    const walk = (node, ctx) => {
      if (node.nodeType === 3) return node.nodeValue;
      if (node.nodeType !== 1 || SKIP.has(node.tagName)) return '';
      if (node.getAttribute('aria-hidden') === 'true' || node.classList.contains('sr-only')) return '';
      const tag = node.tagName;
      const kids = () => [...node.childNodes].map((c) => walk(c, ctx)).join('');
      switch (tag) {
        case 'PRE': { const code = node.querySelector('code') || node; return `\n\`\`\`\n${code.innerText.replace(/\n$/, '')}\n\`\`\`\n`; }
        case 'CODE': return '`' + node.innerText + '`';
        case 'BR': return '\n';
        case 'STRONG': case 'B': return `**${kids()}**`;
        case 'EM': case 'I': return `*${kids()}*`;
        case 'A': { const href = node.getAttribute('href'); const t = kids(); return href && /^https?:/.test(href) && t !== href ? `[${t}](${href})` : t; }
        case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': return `\n${'#'.repeat(+tag[1])} ${kids().trim()}\n`;
        case 'LI': { const ol = node.parentElement?.tagName === 'OL'; const idx = [...node.parentElement.children].indexOf(node) + 1; return `${'  '.repeat(ctx.depth)}${ol ? idx + '.' : '-'} ${[...node.childNodes].map((c) => walk(c, { depth: ctx.depth + 1 })).join('').trim()}\n`; }
        case 'UL': case 'OL': return `\n${[...node.childNodes].map((c) => walk(c, ctx)).join('')}\n`;
        case 'BLOCKQUOTE': return `\n> ${kids().trim().replace(/\n/g, '\n> ')}\n`;
        case 'HR': return '\n---\n';
        case 'TR': return '| ' + [...node.children].map((c) => c.innerText.trim()).join(' | ') + ' |\n';
        case 'TABLE': { const rows = [...node.querySelectorAll('tr')]; if (!rows.length) return ''; const head = walk(rows[0], ctx); const sep = '|' + ' --- |'.repeat(rows[0].children.length) + '\n'; return '\n' + head + sep + rows.slice(1).map((r) => walk(r, ctx)).join('') + '\n'; }
        case 'P': case 'DIV': case 'SECTION': return `\n${kids()}\n`;
        default: return kids();
      }
    };
    return walk(root, { depth: 0 }).replace(/\n{3,}/g, '\n\n').trim();
  }

  function lastResponse() {
    const els = qAll(A.responses);
    const last = els[els.length - 1];
    if (!last) return { count: 0, text: '', el: null };
    let body = null;
    for (const s of A.body) { const found = last.matches(s) ? [last] : [...last.querySelectorAll(s)]; if (found.length) { body = found[found.length - 1]; break; } }
    body = body || last;
    return { count: els.length, text: toMarkdown(body), el: body };
  }

  function status() {
    const r = lastResponse();
    const imgs = r.el ? [...r.el.querySelectorAll('img')].filter((i) => (i.naturalWidth || i.width) > 96 && /^(https?:|blob:|data:)/.test(i.src)).map((i) => i.src) : [];
    return { ok: true, site: siteId, count: r.count, text: r.text, generating: isGenerating(), images: imgs.slice(0, 4), url: location.href, title: document.title, visibility: document.visibilityState, hasComposer: !!q(A.composer), stopShown: !!q(A.stop), sendShown: !!sendReady() };
  }

  // ---- Step-wise send protocol (each step returns immediately; the meeting page sequences them) ----
  function snapshot() {
    const c = q(A.composer);
    const r = lastResponse();
    return { ok: true, site: siteId, ready: !!c, generating: isGenerating(), count: r.count, text: r.text,
      composerLen: c ? norm(composerText(c)).length : -1, canSend: !!sendReady(), visibility: document.visibilityState };
  }

  async function typeText({ text }) {
    const composer = q(A.composer);
    if (!composer) return { ok: false, error: 'Chat input not found. Is the page loaded and are you signed in?' };
    if (isGenerating()) return { ok: false, busy: true, error: 'The chat is still writing a previous reply.' };
    const base = lastResponse();
    const typed = await insertText(composer, text);
    if (!typed) return { ok: false, error: 'Could not type into the chat input.' };
    return { ok: true, baseline: { count: base.count, text: base.text } };
  }

  function clickSend() {
    const b = sendReady();
    if (b) { b.click(); return { ok: true, how: 'click' }; }
    return { ok: false, reason: 'send-not-ready' };
  }

  function pressEnter() {
    const c = q(A.composer);
    if (!c) return { ok: false };
    c.focus();
    c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    return { ok: true, how: 'enter' };
  }

  async function attach({ files }) {
    const composer = q(A.composer);
    if (!composer) return { ok: false, error: 'Chat input not found' };
    return { ok: true, ...(await attachFiles(files, composer)) };
  }

  async function fetchImage(src) {
    try {
      const blob = await (await fetch(src, { credentials: 'include' })).blob();
      if (blob.size > 6 * 1024 * 1024) return { ok: false, error: 'Image too large' };
      const dataUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
      return { ok: true, dataUrl, type: blob.type, size: blob.size };
    } catch (e) { return { ok: false, error: String(e) }; }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    (async () => {
      switch (msg.type) {
        case 'ping': return { ok: true, site: siteId, ready: !!q(A.composer), title: document.title, url: location.href };
        case 'status': return status();
        case 'snapshot': return snapshot();
        case 'type': return typeText(msg);
        case 'attach': return attach(msg);
        case 'send': return clickSend();
        case 'enter': return pressEnter();
        case 'fetchImage': return fetchImage(msg.src);
        default: return { ok: false, error: 'unknown message' };
      }
    })().then(reply, (e) => reply({ ok: false, error: String(e?.message || e) }));
    return true;
  });
})();
