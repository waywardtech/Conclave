import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { mockHtml } from './mock.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const EXT = path.resolve(import.meta.dirname, '..');
const ctx = await chromium.launchPersistentContext(fs.mkdtempSync('/tmp/claude-0/conclave-ins-'), { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
await ctx.route('https://claude.ai/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: mockHtml('claude') }));
const p = await ctx.newPage(); p.on('pageerror', (e) => console.log('PAGE ERR', e.message)); p.on('console', (m) => console.log('PAGE', m.type(), m.text())); await p.goto('https://claude.ai/new'); console.log('manual input ->', await p.evaluate(() => { const ed = document.querySelector('[contenteditable]'); ed.textContent = 'hi'; ed.dispatchEvent(new Event('input')); return document.querySelector('#btnSlot button').disabled; }));
for (const n of [10, 300, 3000]) {
  const r = await p.evaluate((n) => {
    const ed = document.querySelector('[contenteditable]'); ed.focus();
    ed.innerHTML = ''; const txt = ('line of text here. ').repeat(n / 20) + '\n- bullet';
    const ok1 = document.execCommand('insertText', false, txt);
    const btn = document.querySelector('#btnSlot button');
    return { n, ok1, len: ed.innerText.length, disabled: btn.disabled };
  }, n);
  console.log(JSON.stringify(r));
}
await ctx.close();
