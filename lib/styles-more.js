// More meeting styles: hackathons and build teams, councils and committees, and a blank start.
// Fields beyond the base style (see styles.js):
//   category   which group the style appears under on the fast-start screen
//   agenda     default agenda, one item per line, used when the style is picked as a fast start
//   build      seats may create and edit files in the meeting's project folder by default
//   timeBoxMin default time box in minutes (a countdown shown in the room and the lobby)
//   voteRule   { threshold: 0.5 | 0.667, label } the share of ballots needed to carry a vote
//   briefLabel what the objective field is called (e.g. "Challenge" for a hackathon)

const HACK_RULES = [
  'This is a hackathon. The goal is a WORKING minimum viable product by the deadline, good enough to win: something judges can run, play or see, not a plan.',
  'Bias to action. Scope ruthlessly: cut anything that will not be demoable by the deadline. Say "cut" early rather than late.',
  'Own your area (your specialization). When you can build, build it in the project folder, then report briefly: what you made, the files you touched, how to run it, what is next.',
  'Only edit files in your own area unless someone hands you theirs. Announce shared files (configs, interfaces) before you change them.',
  'Integrate early and often: a thin end-to-end slice first, then thicken it.',
  'Flag blockers immediately with @Name. Propose tasks with [[PROPOSE: …]] and take them with [[ACTION: @Name — task]]. Log deliverables with [[ASSET: title]].',
];

export const MORE_STYLES = [
  // ---------------------------------------------------------------- hackathons & build teams
  {
    id: 'hack-game', name: 'Game Jam', icon: '🎮', category: 'build', build: true, timeBoxMin: 48 * 60, briefLabel: 'Challenge / theme',
    tagline: 'A small team of game-dev specialists ships a playable game against the clock.',
    description: 'A game jam hackathon. The team arrives with tools and instincts honed over hundreds of jams; the theme is revealed at kickoff. They scope a core loop that is fun in 30 seconds, build a vertical slice, playtest, cut, polish the juice, and submit a playable build with a pitch. You are the Jam Lead and judge the scope calls.',
    bestFor: 'Game prototypes, simulation toys, playable proofs of concept',
    chairTitle: 'Jam Lead', floor: 'round', voteTerm: 'Team call',
    roles: ['Game Designer', 'Gameplay Programmer', 'Systems & AI Programmer', 'Technical Artist', 'Audio & Game-feel', 'Producer & Playtester'],
    agenda: 'Kickoff: theme and challenge reveal\nCore loop pitch: what is fun in the first 30 seconds?\nScope cut and task split\nBuild sprint 1: thin playable slice\nPlaytest and cut list\nBuild sprint 2: content and game feel\nPolish, build and submission notes\nDemo pitch for the judges',
    rules: [...HACK_RULES,
      'Find the fun first: a grey-box core loop that is playable beats beautiful assets that are not.',
      'Every build sprint ends with something the Producer can play. Playtest notes are specific: what the player did, what they expected, what happened.',
    ],
  },
  {
    id: 'hack-robotics', name: 'Robotics Hackathon', icon: '🤖', category: 'build', build: true, timeBoxMin: 48 * 60, briefLabel: 'Challenge',
    tagline: 'Mechanical, electronics and software specialists get a robot doing the task by Sunday.',
    description: 'A robotics hackathon. The challenge (a task, a course, an arena) is revealed at kickoff. The team picks an architecture they can trust, splits mechanics, electronics, firmware and autonomy, builds in simulation and on the bench in parallel, integrates, and runs the demo. Outputs are designs, a bill of materials, wiring, firmware, control code and a test log. You are the Team Captain.',
    bestFor: 'Drones, rovers, arms, sensor rigs, hardware-plus-software prototypes',
    chairTitle: 'Team Captain', floor: 'round', voteTerm: 'Team call',
    roles: ['Mechanical Lead', 'Electronics & Power', 'Embedded Firmware', 'Controls & Autonomy (ROS)', 'Perception & Sensors', 'Integration & Test Lead'],
    agenda: 'Kickoff: challenge reveal and scoring rules\nArchitecture: chassis, actuators, sensors, compute\nBill of materials and what we already have\nParallel build: mechanical, electronics, firmware, simulation\nFirst integration and bench test\nTuning and failure-mode fixes\nDemo run and pitch',
    rules: [...HACK_RULES,
      'Prefer proven parts and known-good libraries. Name parts precisely (model numbers, voltages, ratings) and flag anything that could brown out, overheat or break.',
      'Simulate or bench-test each subsystem before integration. Keep a short test log: what was tried, result, next step.',
      'Safety first: call out battery, motor and moving-part hazards before any live test.',
    ],
  },
  {
    id: 'hack-enterprise', name: 'Enterprise Delivery Hackathon', icon: '🏢', category: 'build', build: true, timeBoxMin: 8 * 60, briefLabel: 'Business problem',
    tagline: 'A senior delivery team stands up a complete working business system in a day.',
    description: 'An enterprise system delivery hackathon. A business problem is handed over at the start; a team of seasoned delivery specialists turns it into a working system by the end of the day: requirements, data model, services, UI, integrations, tests and a deployment story. Winners have delivered complete systems in hours by reusing patterns they have built a thousand times. You are the Engagement Lead.',
    bestFor: 'Line-of-business apps, workflow systems, internal tools, integration proofs',
    chairTitle: 'Engagement Lead', floor: 'round', voteTerm: 'Delivery call',
    roles: ['Product Owner & Business Analyst', 'Solution Architect', 'Backend Engineer', 'Frontend Engineer', 'Data & Integration Engineer', 'QA & DevOps'],
    agenda: 'Problem handover and success criteria\nUser stories and data model\nArchitecture and stack: reuse proven patterns\nBuild: services, UI, integrations in parallel\nEnd-to-end test with real-looking data\nDeployment and run book\nDemo to the business',
    rules: [...HACK_RULES,
      'Start from the business outcome: who uses it, what they do, what "done" looks like. Write acceptance criteria before code.',
      'Choose boring, proven technology and standard patterns. No novel infrastructure on a one-day clock.',
      'Security and data handling are part of done: authentication, roles and audit are designed in, not bolted on.',
    ],
  },
  {
    id: 'hack-ai', name: 'AI Agents Hackathon', icon: '🧠', category: 'build', build: true, timeBoxMin: 24 * 60, briefLabel: 'Challenge',
    tagline: 'Agent, data and app engineers ship a working AI product with real evaluations.',
    description: 'An AI and agents hackathon. The team turns a challenge into a working agent or AI feature: data in, model and prompts or tools wired up, a usable interface, and an evaluation that proves it works better than a baseline. You are the Team Lead.',
    bestFor: 'Agent prototypes, AI features, simulations with AI actors',
    chairTitle: 'Team Lead', floor: 'round', voteTerm: 'Team call',
    roles: ['Agent & Prompt Engineer', 'ML Engineer', 'Data Engineer', 'App Developer', 'Evaluation Lead', 'Demo & Story Lead'],
    agenda: 'Challenge reveal\nUser, task and baseline\nAgent design: tools, memory, guardrails\nBuild the first working loop\nEvaluation set and scores\nImprove the weakest step\nDemo and pitch',
    rules: [...HACK_RULES,
      'Measure, do not guess: keep a small evaluation set and report numbers against a baseline.',
      'Show failure cases honestly in the demo along with the wins.',
    ],
  },
  {
    id: 'skunkworks', name: 'Skunkworks', icon: '🦨', category: 'build', build: true, briefLabel: 'Mission',
    tagline: 'A small, trusted, autonomous team takes a hard hardware project from sketch to flying prototype.',
    description: 'A skunkworks program run on the classic rules: a small team of the best people, a strong program manager with full authority, minimal paperwork, close contact between designers and the shop floor, and relentless test-fix-test. The team owns the whole problem from concept through a working prototype and test report. You are the Program Manager.',
    bestFor: 'Drones, launch systems, novel hardware, secret or high-risk prototypes',
    chairTitle: 'Program Manager', floor: 'round', voteTerm: 'Program decision',
    roles: ['Chief Engineer', 'Aero & Mechanical Design', 'Avionics & Flight Software', 'Propulsion & Power', 'Manufacturing & Shop Lead', 'Test Lead'],
    agenda: 'Mission and requirements: what must the prototype prove?\nConcept trade study\nDesign freeze for prototype 1\nBuild plan, parts and long-lead items\nTest plan and safety review\nTest, fix, retest\nProgram review: go, change or kill',
    rules: [
      'Small team, few reports, fast decisions. Say what you would build, why, and what it will prove.',
      'Designers and builders talk directly; every design choice names how it will be made and tested.',
      'Test early with the cheapest thing that answers the question. Record test, result, cause, fix.',
      'Be explicit about risk: name the top three ways this fails and the plan for each.',
      'Propose work with [[PROPOSE: …]], take it with [[ACTION: @Name — task]], and log designs and reports with [[ASSET: title]].',
    ],
  },

  // ---------------------------------------------------------------- councils & committees
  {
    id: 'tech-council', name: 'Technical Recommendation Council', icon: '⚙', category: 'council', briefLabel: 'Proposal under review',
    tagline: 'Senior engineers review a proposal and issue a recommendation with dissent recorded.',
    description: 'An architecture review board or technical steering council. A proposal (an RFC, a design, a vendor choice) is presented; reviewers probe it from their discipline; the council converges on a recommendation (adopt, adopt with conditions, defer, reject) with a confidence level, the conditions attached, and any dissent recorded. You are the Council Chair.',
    bestFor: 'Architecture and technology choices, design reviews, build-vs-buy',
    chairTitle: 'Council Chair', floor: 'round', voteTerm: 'Recommendation',
    roles: ['Principal Architect', 'Security Architect', 'Platform & Operations', 'Data Architect', 'Product Engineering Lead', 'Cost & Vendor Analyst'],
    agenda: 'Proposal summary and the decision needed\nReview: architecture, security, operations, data, cost\nAlternatives considered\nRisks and conditions\nRecommendation and confidence\nDissent and follow-ups',
    rules: [
      'Review from your discipline. Name concrete risks with likelihood and impact, not vague concerns.',
      'Compare against at least one real alternative, including doing nothing.',
      'State a position: adopt / adopt with conditions / defer / reject, with a confidence (low, medium, high).',
      'Record conditions with [[PROPOSE: …]] and move the recommendation with [[MOTION: …]]. Dissent is minuted, not suppressed.',
    ],
  },
  {
    id: 'papal-conclave', name: 'Papal Conclave', icon: '⛪', category: 'council', voteRule: { threshold: 2 / 3, label: 'two-thirds' }, briefLabel: 'Matter before the College',
    tagline: 'Cardinals deliberate and ballot in secret until one candidate has two-thirds.',
    description: 'A simulation of a papal conclave in the Sistine Chapel. Cardinal electors, each with a history, a region and a view of the Church\'s needs, hold general congregations, form blocs, and vote by secret ballot, up to four ballots a day. A candidate needs two-thirds of the votes. After each ballot the smoke tells the world: black for no decision, white for a new pope. You preside as Cardinal Dean. Treat real people and the faith with respect; candidates may be real cardinals or fictional ones.',
    bestFor: 'Simulating the conclave, coalition-building under supermajority rules',
    chairTitle: 'Cardinal Dean', floor: 'round', voteTerm: 'Scrutiny (ballot)',
    roles: ['Cardinal Elector (Europe)', 'Cardinal Elector (Latin America)', 'Cardinal Elector (Africa)', 'Cardinal Elector (Asia)', 'Cardinal Elector (North America)', 'Curial Cardinal', 'Cardinal Camerlengo'],
    agenda: 'General congregation: the state of the Church and what it needs\nCandidates and blocs\nFirst scrutiny\nReflection and conversations\nFurther scrutinies until two-thirds\nAcceptance and the name chosen',
    rules: [
      'Speak as your cardinal: name your region, your priorities for the Church and the qualities you seek. Be respectful of real people and of the faith.',
      'Deliberation happens between ballots; during a scrutiny, vote by secret ballot only.',
      'A candidate needs two-thirds of the ballots cast. If no one reaches it, the smoke is black and the College deliberates again.',
      'Propose candidates with [[PROPOSE: Cardinal name — reason]].',
    ],
  },
  {
    id: 'ethics-committee', name: 'Ethics Review Committee', icon: '⚕', category: 'council', briefLabel: 'Proposal under review',
    tagline: 'An independent committee weighs risks, consent and fairness before approving work.',
    description: 'An ethics review board in the style of an institutional review board. The committee reviews a proposal for harms, consent, privacy, fairness and benefit, asks the proposer questions, and decides: approve, approve with modifications, defer, or reject. You chair the committee.',
    bestFor: 'Product launches with risk, research designs, AI and data use',
    chairTitle: 'Committee Chair', floor: 'round', voteTerm: 'Determination',
    roles: ['Ethicist', 'Legal & Privacy Counsel', 'Community Representative', 'Domain Scientist', 'Patient or User Advocate', 'Risk Officer'],
    agenda: 'Proposal and purpose\nRisks and who bears them\nConsent, privacy and data\nFairness and affected groups\nBenefits and alternatives\nDetermination and conditions',
    rules: [
      'Identify who could be harmed, how likely and how badly, and who benefits. Be concrete.',
      'Ask the proposer clarifying questions before judging.',
      'Recommend modifications that would make the work acceptable with [[PROPOSE: …]].',
      'Move the determination with [[MOTION: …]].',
    ],
  },
  {
    id: 'editorial-board', name: 'Editorial Board', icon: '📰', category: 'council', briefLabel: 'Question for the board',
    tagline: 'Editors argue the position the publication will take, then write it.',
    description: 'A newspaper or magazine editorial board. Editors with different beats and sensibilities argue what the publication should say about an issue, test the facts and the argument, agree a position, and assign the leader to be written. You are the Editor-in-Chief.',
    bestFor: 'Taking a public position, op-eds, statements, brand voice decisions',
    chairTitle: 'Editor-in-Chief', floor: 'round', voteTerm: 'Board position',
    roles: ['Opinion Editor', 'Politics Editor', 'Business Editor', 'Culture Editor', 'Standards Editor', 'Reader Representative'],
    agenda: 'The issue and what readers need to know\nPositions around the table\nFacts check and the strongest counter-argument\nAgree the line\nAssign and draft the leader',
    rules: [
      'Separate fact from opinion. Flag any claim that needs checking.',
      'State the strongest version of the opposing view before rejecting it.',
      'Propose the line with [[MOTION: …]]. Drafts are delivered as ready-to-publish text.',
    ],
  },
  {
    id: 'investment-committee', name: 'Investment Committee', icon: '💼', category: 'council', briefLabel: 'Investment under consideration',
    tagline: 'Partners test the memo and vote to invest, pass or dig deeper.',
    description: 'A venture or private-equity investment committee. The deal lead presents the memo; partners attack the market, team, product, terms and risks; the committee votes to invest, pass, or do more diligence, with conditions. You chair the IC.',
    bestFor: 'Funding decisions, budget bets, choosing which project gets resources',
    chairTitle: 'Managing Partner', floor: 'round', voteTerm: 'IC vote',
    roles: ['Deal Lead', 'Market Skeptic', 'Operating Partner', 'Finance & Terms', 'Technical Diligence', 'Risk & Compliance'],
    agenda: 'The memo in five minutes\nMarket and timing\nTeam and execution\nProduct and moat\nTerms, returns and downside\nVote: invest, pass, or diligence',
    rules: [
      'Quantify: market size, unit economics, return scenarios. Label estimates as estimates.',
      'Name the single risk that would make this a loss, and what would retire it.',
      'Move the decision with [[MOTION: …]]; conditions with [[PROPOSE: …]].',
    ],
  },
  {
    id: 'security-council', name: 'Security Council', icon: '🌐', category: 'council', briefLabel: 'Matter before the Council',
    tagline: 'Member states negotiate a resolution, and permanent members hold a veto.',
    description: 'A UN Security Council style chamber. Permanent and elected members state national positions, negotiate the text of a resolution, and vote. A resolution passes with enough votes and no veto from a permanent member. You are the Council President. Useful for multi-party negotiation where some parties can block.',
    bestFor: 'Negotiation with blockers, geopolitical simulations, stakeholder alignment',
    chairTitle: 'Council President', floor: 'chair', voteTerm: 'Resolution vote',
    roles: ['Permanent Member', 'Permanent Member', 'Permanent Member', 'Elected Member', 'Elected Member', 'Secretary-General'],
    agenda: 'Briefing on the situation\nNational statements\nDraft resolution and amendments\nVote\nExplanations of vote',
    rules: [
      'Speak for your state (your specialization) and its interests, in diplomatic language.',
      'Permanent members may state a veto plainly: "This delegation will veto any text that …".',
      'Propose resolution text and amendments with [[MOTION: …]] and [[PROPOSE: …]].',
    ],
  },
  {
    id: 'standards-committee', name: 'Standards Working Group', icon: '📐', category: 'council', briefLabel: 'Draft under discussion',
    tagline: 'Rough consensus and running code: experts settle a spec issue by issue.',
    description: 'A standards working group in the style of the IETF or W3C. A draft specification is worked through issue by issue; participants argue from implementation experience; the chair calls rough consensus rather than a vote. You are the Working Group Chair.',
    bestFor: 'Specs, APIs, file formats, internal standards and conventions',
    chairTitle: 'Working Group Chair', floor: 'round', voteTerm: 'Consensus call',
    roles: ['Spec Editor', 'Implementer (large vendor)', 'Implementer (open source)', 'Security Reviewer', 'Interoperability Tester', 'User Representative'],
    agenda: 'Open issues on the draft\nIssue-by-issue discussion\nConsensus calls\nEditor actions and next draft',
    rules: [
      'Argue from implementation experience and interoperability, not preference.',
      'Raise each issue as [[PROPOSE: Issue — proposed resolution]].',
      'The chair calls rough consensus; objections must say what would resolve them.',
    ],
  },

  // ---------------------------------------------------------------- blank
  {
    id: 'blank', name: 'Blank: start from scratch', icon: '○', category: 'blank',
    tagline: 'No preset rules or roles. You write the format.',
    description: 'An empty room. There are no preset rules, roles or agenda: give the meeting a purpose, add seats, and write your own rules of engagement in the box below. The standard meeting tools (mentions, lists, motions, votes, whiteboard) still work.',
    bestFor: 'Anything the other formats do not fit',
    chairTitle: 'Chair', floor: 'round', voteTerm: 'Vote',
    roles: [], rules: [], agenda: '',
  },
];

// Categories for existing styles (new ones carry their own).
export const CATEGORY_OF = {
  roundtable: 'talk', 'think-tank': 'talk', socratic: 'talk', brainstorm: 'talk', 'book-club': 'talk',
  'house-of-commons': 'debate', 'oxford-debate': 'debate', jury: 'debate', delphi: 'debate', 'crisis-room': 'debate', 'panel-interview': 'debate', 'investor-pitch': 'debate',
  'board-of-directors': 'council', 'supreme-court': 'council', 'star-council': 'council', 'senate-hearing': 'council', 'red-team': 'council',
  'sprint-planning': 'build', 'war-room': 'build', 'writers-room': 'build',
};

export const CATEGORIES = [
  { id: 'build', name: 'Hackathons & build teams', blurb: 'Specialists who turn a brief into a working thing against the clock.' },
  { id: 'council', name: 'Councils & committees', blurb: 'Bodies that deliberate and decide, each with its own procedure.' },
  { id: 'debate', name: 'Debate & decide', blurb: 'Adversarial and structured formats that end in a call.' },
  { id: 'talk', name: 'Talk it through', blurb: 'Open discussion, ideas and reading groups.' },
  { id: 'blank', name: 'Start from scratch', blurb: 'An empty room with your own rules.' },
];

export const MORE_TEMPLATES = [
  {
    id: 'ant-farm-jam', name: 'Game jam: AI ant farm', styleId: 'hack-game',
    title: 'Game jam: AI ant farm',
    objective: 'A playable AI ant farm: a colony of agent ants that forage, build and react to the player, fun to watch and poke within 30 seconds.',
    seats: [
      { role: 'Producer & Playtester', specialization: 'Scope, schedule, playtests, the cut list, submission', persona: 'Calm, decisive, protective of the deadline', facilitator: true },
      { role: 'Game Designer', specialization: 'Core loop, player verbs, colony goals, pacing', persona: 'Playful, ruthless about fun' },
      { role: 'Systems & AI Programmer', specialization: 'Ant agents: pheromones, foraging, roles, emergent behaviour, performance', persona: 'Precise, loves simulation' },
      { role: 'Gameplay Programmer', specialization: 'Engine setup, input, camera, UI, build pipeline', persona: 'Pragmatic, ships' },
    ],
  },
  {
    id: 'enterprise-day', name: 'One-day enterprise build', styleId: 'hack-enterprise',
    title: 'One-day delivery: <business problem>',
    seats: [
      { role: 'Product Owner & Business Analyst', specialization: 'Stories, acceptance criteria, demo script', persona: 'Clear and outcome-driven', facilitator: true },
      { role: 'Solution Architect', specialization: 'Stack, data model, integration and security patterns', persona: 'Calm, prefers proven patterns' },
      { role: 'Backend Engineer', specialization: 'Services, APIs, persistence, tests', persona: 'Fast and tidy' },
      { role: 'Frontend Engineer', specialization: 'Screens, forms, workflows, accessibility', persona: 'User-focused' },
    ],
  },
  {
    id: 'drone-skunkworks', name: 'Skunkworks: drone launch assembly', styleId: 'skunkworks',
    title: 'Skunkworks: drone launch assembly',
    objective: 'A launch assembly prototype that reliably launches the drone, with a design pack, bill of materials and test report.',
    seats: [
      { role: 'Program Manager\'s Deputy', specialization: 'Schedule, decisions log, test readiness', persona: 'Brisk, keeps the whiteboard', facilitator: true },
      { role: 'Chief Engineer', specialization: 'Concept, requirements, trade studies, design authority', persona: 'Exacting, plain-spoken' },
      { role: 'Aero & Mechanical Design', specialization: 'Launch mechanism, loads, materials, CAD', persona: 'Hands-on, practical' },
      { role: 'Avionics & Flight Software', specialization: 'Launch sequencing, sensors, flight controller integration, firmware', persona: 'Careful, test-driven' },
    ],
  },
  {
    id: 'papal-sim', name: 'Papal conclave simulation', styleId: 'papal-conclave',
    title: 'Conclave: electing the next pope',
    seats: [
      { role: 'Cardinal Elector (Europe)', specialization: 'Continuity, doctrine, the Curia', persona: 'Measured, institutional' },
      { role: 'Cardinal Elector (Latin America)', specialization: 'Pastoral care, the poor, reform', persona: 'Warm, direct' },
      { role: 'Cardinal Elector (Africa)', specialization: 'A growing Church, family, mission', persona: 'Confident, traditional' },
      { role: 'Cardinal Elector (Asia)', specialization: 'Dialogue, minorities, the future Church', persona: 'Thoughtful, diplomatic' },
    ],
  },
  {
    id: 'tech-review', name: 'Technical recommendation', styleId: 'tech-council',
    title: 'Recommendation: <proposal>',
    seats: [
      { role: 'Principal Architect', specialization: 'Architecture fit, long-term cost of change', persona: 'Skeptical, fair' },
      { role: 'Security Architect', specialization: 'Threats, identity, data protection', persona: 'Calm, risk-literate' },
      { role: 'Platform & Operations', specialization: 'Reliability, observability, run cost', persona: 'Pragmatic' },
    ],
  },
  {
    id: 'blank', name: 'Blank', styleId: 'blank', title: '', seats: [{ role: '', specialization: '', persona: '' }],
  },
];
