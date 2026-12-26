import fs from 'node:fs';
import path from 'node:path';

// Generate a Node entry point per test double. Windows follows the same npm
// shim resolution path as installed providers. No shell handles prompt text.
export function fakeBin(tmp, kind) {
  const entry = path.join(tmp, `fake-${kind}.mjs`);
  const target = new URL('./fake-ai.mjs', import.meta.url).href;
  fs.writeFileSync(entry, [
    '#!/usr/bin/env node',
    `process.env.FAKE_KIND = ${JSON.stringify(kind)};`,
    `await import(${JSON.stringify(target)});`,
    '',
  ].join('\n'), { mode: 0o755 });
  if (process.platform !== 'win32') return entry;
  const shim = path.join(tmp, `fake-${kind}.cmd`);
  fs.writeFileSync(shim, `@node "%~dp0${path.basename(entry)}" %*\r\n`);
  return shim;
}

export const browserOptions = process.env.CONCLAVE_TEST_CHANNEL
  ? { channel: process.env.CONCLAVE_TEST_CHANNEL }
  : {};
