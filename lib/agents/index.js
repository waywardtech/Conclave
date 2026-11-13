// Agent registry. Every participant in a meeting is an agent. A tab-based agent is a chat site
// (lib/sites.js definition) driven by the content adapter (content/adapter.js). To add a new agent:
//   1. Add a definition (name, colour, glyph, where to open it, capabilities) in lib/sites.js,
//      or call registerAgent() with a definition of your own.
//   2. If it's a site, add its selectors to ADAPTERS in content/adapter.js and its host to manifest.json.
//   3. If it's an API agent, implement the same send/status contract the turn engine uses (see README).
// The meeting, setup and personas only read agents through agentOf(), so new agents need no other changes.
import { SITES } from '../sites.js';

const AGENTS = {};

export function registerAgent(def) {
  AGENTS[def.id] = { kind: 'tab', capabilities: ['text'], ...def };
  return AGENTS[def.id];
}

export const agentOf = (id) => AGENTS[id] || null;
export const listAgents = () => Object.values(AGENTS);

for (const s of Object.values(SITES)) {
  registerAgent({
    id: s.id, name: s.name, vendor: s.vendor, kind: 'tab',
    color: s.color, glyph: s.glyph, newChatUrl: s.newChatUrl, test: s.test,
    capabilities: ['text', 'files', 'images'],
  });
}
