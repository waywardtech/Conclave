// Supported AI chat sites. Page-level DOM details live in content/adapter.js.
export const SITES = {
  chatgpt: {
    id: 'chatgpt', name: 'ChatGPT', vendor: 'OpenAI', color: '#10a37f', glyph: 'G',
    patterns: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
    test: (u) => /^https:\/\/(chatgpt\.com|chat\.openai\.com)\//.test(u),
    newChatUrl: 'https://chatgpt.com/',
  },
  claude: {
    id: 'claude', name: 'Claude', vendor: 'Anthropic', color: '#d97757', glyph: 'C',
    patterns: ['https://claude.ai/*'],
    test: (u) => /^https:\/\/claude\.ai\//.test(u),
    newChatUrl: 'https://claude.ai/new',
  },
  gemini: {
    id: 'gemini', name: 'Gemini', vendor: 'Google', color: '#4c8df6', glyph: 'G',
    patterns: ['https://gemini.google.com/*'],
    test: (u) => /^https:\/\/gemini\.google\.com\//.test(u),
    newChatUrl: 'https://gemini.google.com/app',
  },
};

export const ALL_PATTERNS = Object.values(SITES).flatMap((s) => s.patterns);

export function siteForUrl(url = '') {
  return Object.values(SITES).find((s) => s.test(url)) || null;
}

export const SEAT_COLORS = ['#7c6cff', '#f59e0b', '#10b981', '#ef4444', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#8b5cf6', '#14b8a6'];
