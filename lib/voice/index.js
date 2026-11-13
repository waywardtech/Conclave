// Voice registry. Each voice service is one module that implements the provider contract in browser.js.
// To add a service (for example a hosted TTS API or a local Piper server), create lib/voice/<name>.js,
// then call registerVoiceProvider() below. Seats store {providerId, voiceId, rate, pitch}, so the
// meeting never needs to know which service is speaking.
import { browserVoice, tokenize } from './browser.js';

const PROVIDERS = { browser: browserVoice };

export function registerVoiceProvider(p) { PROVIDERS[p.id] = p; }
export function voiceProvider(id) { return PROVIDERS[id] || PROVIDERS.browser; }
export function listProviders() { return Object.values(PROVIDERS).filter((p) => p.available()); }
export { tokenize };

/** Plain text for speaking and for word-by-word highlighting. Markdown symbols are removed. */
export function stripMarkdown(s = '') {
  return s
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/\|/g, ' ')
    .replace(/[*_~]{1,3}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Default voice for a seat. Spreads seats across the available voices so neighbours sound different.
 * A persona can ask for an accent with voice.hint (for example 'en-GB').
 */
export function defaultVoiceFor(index, persona, voices) {
  const base = persona?.voice || {};
  if (!voices?.length) return { providerId: 'browser', voiceId: null, rate: base.rate ?? 1, pitch: base.pitch ?? 1 };
  let pool = base.hint ? voices.filter((v) => (v.lang || '').toLowerCase().startsWith(base.hint.toLowerCase())) : [];
  if (!pool.length) pool = voices.filter((v) => /^en/i.test(v.lang || ''));
  if (!pool.length) pool = voices;
  const pick = pool[index % pool.length];
  return { providerId: 'browser', voiceId: pick.id, rate: base.rate ?? 1, pitch: base.pitch ?? 1 };
}
