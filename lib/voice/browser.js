// Voice provider: the browser's built-in Web Speech API. Free, no account, works offline for local voices.
// Provider contract (any voice service implements this, see lib/voice/index.js):
//   id, name, available(), listVoices() -> [{id, name, lang}]
//   speak({text, voiceId, rate, pitch, onWord(tokenIndex), onEnd(), onError(err)}) -> {cancel()}
// Word timing: uses boundary events when the voice sends them. Some network voices don't, so after
// a short wait the provider falls back to an estimate based on word length and speaking rate.

const CHUNK_CHARS = 160; // Chrome stops long utterances, so speak in chunks

/** Split text into words with their character offsets. */
export function tokenize(text = '') {
  const out = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(text))) out.push({ word: m[0], start: m.index });
  return out;
}

/** Group token indexes into chunks of roughly CHUNK_CHARS characters. */
function groupTokens(tokens) {
  const groups = [];
  let cur = [];
  let len = 0;
  tokens.forEach((t, i) => {
    if (cur.length && len + t.word.length + 1 > CHUNK_CHARS) { groups.push(cur); cur = []; len = 0; }
    cur.push(i);
    len += t.word.length + 1;
  });
  if (cur.length) groups.push(cur);
  return groups;
}

export const browserVoice = {
  id: 'browser',
  name: 'Browser voices (built in)',

  available() {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance !== 'undefined';
  },

  async listVoices() {
    const synth = window.speechSynthesis;
    let voices = synth.getVoices();
    if (!voices.length) {
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 1500);
        synth.onvoiceschanged = () => { clearTimeout(t); resolve(); };
      });
      voices = synth.getVoices();
    }
    return voices.map((v) => ({ id: v.voiceURI, name: v.name, lang: v.lang, local: !!v.localService }));
  },

  speak({ text, voiceId, rate = 1, pitch = 1, onWord, onEnd, onError }) {
    const synth = window.speechSynthesis;
    const tokens = tokenize(text);
    const voice = synth.getVoices().find((v) => v.voiceURI === voiceId) || null;
    const groups = groupTokens(tokens);
    let cancelled = false;
    let done = false;
    let sawBoundary = false;
    const timers = [];
    const finish = () => { if (!done && !cancelled) { done = true; onEnd?.(); } };

    // Fallback timing for voices that never send word boundaries.
    const estimate = (group) => {
      let at = 0;
      const perCharMs = 1000 / (13 * rate); // ~13 characters per second at rate 1
      group.forEach((ti) => {
        const delay = at;
        timers.push(setTimeout(() => { if (!sawBoundary && !cancelled) onWord?.(ti); }, delay));
        at += (tokens[ti].word.length + 1) * perCharMs;
      });
    };

    groups.forEach((group, gi) => {
      const offsets = [];
      let o = 0;
      group.forEach((ti) => { offsets.push(o); o += tokens[ti].word.length + 1; });
      const u = new window.SpeechSynthesisUtterance(group.map((ti) => tokens[ti].word).join(' '));
      u.rate = rate;
      u.pitch = pitch;
      u.lang = voice?.lang || 'en-US';
      if (voice) u.voice = voice;
      u.onstart = () => { timers.push(setTimeout(() => { if (!sawBoundary) estimate(group); }, 1200)); };
      u.onboundary = (ev) => {
        if (ev.name && ev.name !== 'word') return;
        sawBoundary = true;
        let k = offsets.length - 1;
        while (k > 0 && offsets[k] > ev.charIndex) k--;
        if (!cancelled) onWord?.(group[k]);
      };
      u.onend = () => { if (gi === groups.length - 1) finish(); };
      u.onerror = (ev) => {
        if (ev.error === 'interrupted' || ev.error === 'canceled') return;
        if (!cancelled) onError?.(ev.error);
        if (gi === groups.length - 1) finish();
      };
      synth.speak(u);
    });

    if (!groups.length) setTimeout(finish, 0);

    return {
      cancel() {
        cancelled = true;
        timers.forEach(clearTimeout);
        synth.cancel();
      },
    };
  },
};
