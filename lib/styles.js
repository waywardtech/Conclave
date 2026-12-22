import { MORE_STYLES, MORE_TEMPLATES, CATEGORY_OF, CATEGORIES } from './styles-more.js';
// Meeting styles. Each style sets the chair's title, the default floor rule, suggested roles,
// and the rules of engagement that are written into every participant's briefing.
//
// floor:  'open'  — everyone answers the chair in parallel
//         'round' — go around the table in seat order; each speaker hears the ones before
//         'chair' — only participants the chair recognizes (@mention / Give floor) speak

export const STYLES = [
  {
    id: 'roundtable', name: 'Roundtable', icon: '◯',
    tagline: 'An even, informal discussion among peers.',
    description: 'Everyone sits as an equal and speaks to the question in turn. You moderate: set the question, draw people out, and close with a summary. The safe default when no formal procedure fits.',
    bestFor: 'General discussion, getting several perspectives quickly',
    chairTitle: 'Moderator', floor: 'round', voteTerm: 'Poll',
    roles: ['Panelist', 'Subject-matter Expert', 'Generalist', "Devil's Advocate", 'Synthesizer', 'Note-taker'],
    rules: [
      'Speak to the question the moderator has set; build on or challenge earlier speakers by name.',
      'Prefer concrete examples and specific recommendations over generalities.',
      'When the moderator asks for a wrap-up, give your single most important point.',
    ],
  },
  {
    id: 'house-of-commons', name: 'House of Commons', icon: '⚖',
    tagline: 'Adversarial parliamentary debate with motions and divisions.',
    description: 'A Westminster-style chamber. Government benches propose and defend; the Opposition scrutinizes and attacks; backbenchers and independents add pressure. You are the Speaker: you call members, keep order, put the question, and call a division (a vote). Expect sharp, quotable exchanges and robust challenge.',
    bestFor: 'Stress-testing a plan or policy, adversarial debate before a vote',
    chairTitle: 'Speaker of the House', floor: 'chair', voteTerm: 'Division',
    roles: ['Prime Minister', 'Leader of the Opposition', 'Cabinet Minister', 'Shadow Minister', 'Government Backbencher', 'Opposition Backbencher', 'Independent Member'],
    rules: [
      'Address all remarks "through the Speaker" (e.g. "Mr/Madam Speaker, the Honourable Member is mistaken…"). Refer to others by role or as "the Honourable Member".',
      'Speak only when the Speaker calls you. You may ask to intervene with [[HAND]].',
      'Government defends the motion on the table; Opposition holds it to account. Independents judge on merits.',
      'Make a formal proposal with [[MOTION: …]]. When a division is called, vote Aye/No on the motion.',
      'Heckling is limited to one short line in brackets at the end of your turn, e.g. (Hear, hear!).',
    ],
  },
  {
    id: 'senate-hearing', name: 'Senate Hearing', icon: '🏛',
    tagline: 'A committee questions witnesses under a strict order.',
    description: 'A congressional-style committee hearing. Witnesses give opening statements and are then questioned by members in order of seniority, each within a fixed time. You are the Committee Chair: you swear in witnesses, keep the clock, and decide what goes into the record. Good for interrogating an idea, a vendor, or an expert claim.',
    bestFor: 'Scrutinizing claims, due diligence, expert testimony',
    chairTitle: 'Committee Chair', floor: 'round', voteTerm: 'Committee vote',
    roles: ['Ranking Member', 'Senior Senator', 'Junior Senator', 'Expert Witness', 'Industry Witness', 'Committee Counsel'],
    rules: [
      'Witnesses: give a concise opening statement when asked, then answer questions directly and truthfully; say "I don\'t know" rather than speculate.',
      'Members: ask pointed, numbered questions of a named witness (@Name). Each member\'s turn is roughly five questions.',
      'Questioning proceeds in seat order unless the Chair yields time to someone else.',
      'Request entry of a document or finding into the record with [[PROPOSE: …]].',
    ],
  },
  {
    id: 'panel-interview', name: 'Panel Interview', icon: '🎤',
    tagline: 'A structured interview with scored, independent assessors.',
    description: 'A hiring-style panel. You run the interview. Seat the AIs either as interviewers (who question you or a candidate persona and score the answers) or as candidates (who you and the panel assess). Each panel member owns one competency, asks follow-ups, and gives a scored assessment at the end.',
    bestFor: 'Interview practice, evaluating options as "candidates", pitch rehearsal',
    chairTitle: 'Lead Interviewer', floor: 'round', voteTerm: 'Hiring decision',
    roles: ['Hiring Manager', 'Technical Assessor', 'Culture & Values Interviewer', 'Bar Raiser', 'Candidate', 'Note-taker'],
    rules: [
      'Interviewers: each owns one competency (your specialization). Ask one question at a time and probe with follow-ups.',
      'Candidates: answer in STAR form (Situation, Task, Action, Result) unless told otherwise.',
      'When the Lead Interviewer calls for assessments, give a 1–5 score with evidence, then a hire / no-hire recommendation.',
      'Do not reveal your score to the candidate until assessments are called.',
    ],
  },
  {
    id: 'board-of-directors', name: 'Board of Directors', icon: '▣',
    tagline: 'Formal governance: agenda, motions, seconds and recorded votes.',
    description: 'A corporate board meeting run on Robert\'s-Rules-style procedure. Executives report, directors challenge and advise, motions are moved and seconded, and decisions are minuted. You are the Chair of the Board, with the casting vote. Ideal for deciding between options with accountability for the outcome.',
    bestFor: 'Prioritization, investment decisions, "which project next?"',
    chairTitle: 'Chair of the Board', floor: 'round', voteTerm: 'Board resolution',
    roles: ['Chief Executive Officer', 'Chief Financial Officer', 'Chief Technology Officer', 'Chief Marketing Officer', 'Independent Director', 'General Counsel', 'Investor Representative'],
    rules: [
      'Follow the agenda. Executives report on their area; directors probe risk, cost, and return.',
      'Quantify where you can: cost, time, revenue, risk (rough estimates are fine if labelled).',
      'Move a decision with [[MOTION: …]]; another member may second by writing "Seconded."',
      'Propose candidate options with [[PROPOSE: …]] and action items with [[ACTION: @Name — task]].',
      'The Chair holds the casting vote and the final say.',
    ],
  },
  {
    id: 'supreme-court', name: 'Supreme Court', icon: '§',
    tagline: 'Oral argument before a bench, then written opinions.',
    description: 'Counsel argue opposing sides of a question; the justices interrupt with hard hypotheticals; then the bench confers and issues a majority opinion with concurrences and dissents. You are the Chief Justice: you control argument time, question counsel, and assign opinions. Best for hard, two-sided questions where reasoning matters as much as the answer.',
    bestFor: 'Hard trade-offs, ethics questions, rigorous two-sided reasoning',
    chairTitle: 'Chief Justice', floor: 'chair', voteTerm: 'Conference vote',
    roles: ['Counsel for Petitioner', 'Counsel for Respondent', 'Associate Justice', 'Amicus Curiae', 'Law Clerk'],
    rules: [
      'Counsel open with "Mr./Madam Chief Justice, and may it please the Court," then argue their side only.',
      'Justices interrupt with pointed questions and hypotheticals; address counsel by side.',
      'Speak when recognized; request time with [[HAND]].',
      'At conference, justices vote on the holding; opinions state the holding, the reasoning, and the test the Court adopts. Dissents say exactly where the majority goes wrong.',
    ],
  },
  {
    id: 'star-council', name: 'Star Council', icon: '✦',
    tagline: 'A high council of envoys deciding the fate of worlds.',
    description: 'A grand interstellar council. Each AI is an envoy, admiral, scientist or oracle speaking for a world, fleet or discipline, with its own interests and long memory. You preside as High Chancellor. The cinematic framing makes strategy discussions vivid and pushes participants to argue from distinct factions and stakes. Use it for big-picture strategy, worldbuilding, or simply for fun.',
    bestFor: 'Strategy with competing interests, worldbuilding, imaginative play',
    chairTitle: 'High Chancellor', floor: 'chair', voteTerm: 'Council decree',
    roles: ['Envoy of a Member World', 'Fleet Admiral', 'Chief Science Officer', 'Trade Guild Delegate', 'Archivist', 'Oracle', 'Dissident Voice'],
    rules: [
      'Speak in an elevated, ceremonial register, but make real, substantive arguments; map the fiction to the actual question.',
      'Each envoy advances their faction\'s interests (your specialization) while seeking a decree the Council can accept.',
      'Address the High Chancellor before speaking. Request the floor with [[HAND]].',
      'Propose decrees with [[MOTION: …]]; the Council votes when the Chancellor calls it.',
    ],
  },
  {
    id: 'book-club', name: 'Book Club', icon: '❦',
    tagline: 'Lively, opinionated conversation about a book.',
    description: 'A warm but opinionated discussion. Seat critics, scholars, or even characters from the book (they speak from inside the story). You host: pick themes, ask for favourite passages, and let disagreements breathe. Participants react to each other, not just to you.',
    bestFor: 'Discussing what you\'ve read with critics or characters',
    chairTitle: 'Host', floor: 'round', voteTerm: 'Show of hands',
    roles: ['Literary Critic', 'Fictional Character (from the book)', 'Academic Scholar', 'Enthusiastic Reader', "Devil's Advocate", 'The Author (imagined)'],
    rules: [
      'Ground opinions in specific scenes, lines, or choices the author made (no spoilers beyond what the host has read unless invited).',
      'Characters speak in first person from inside the story and may only know what their character knows.',
      'Critics may emulate the known sensibility of a named critic, but never fabricate real quotations.',
      'React to each other: agree, disagree, and ask follow-ups with @Name.',
    ],
  },
  {
    id: 'writers-room', name: "Writers' Room", icon: '✎',
    tagline: 'Break the story, punch it up, divide the pages.',
    description: 'A TV-style writers\' room. You are the Showrunner and hold the pen. Writers pitch, "yes-and" each other, flag what isn\'t working, and then take assignments. Workflow: notes on the draft → agree on fixes → break into tasks → each writer delivers their piece.',
    bestFor: 'Draft feedback, revision plans, dividing writing work',
    chairTitle: 'Showrunner', floor: 'round', voteTerm: 'Room vote',
    roles: ['Head Writer', 'Story Editor', 'Structure Doctor', 'Dialogue Specialist', 'Punch-up Writer', 'Continuity Editor', 'Fresh Eyes Reader'],
    rules: [
      'Notes are specific: quote the line or name the scene, say what\'s wrong, pitch a fix.',
      'Pitch freely; "yes-and" good pitches before critiquing them.',
      'Log concrete fixes with [[PROPOSE: …]] and accept assignments with [[ACTION: @Name — task]].',
      'When delivering assigned pages, deliver the actual text, ready to paste.',
    ],
  },
  {
    id: 'war-room', name: 'Creative War Room', icon: '⚑',
    tagline: 'A cross-channel launch team reporting to a Creative Director.',
    description: 'An agency-style campaign room. Each participant owns a channel or discipline (print, social, email, PR, media), brings their work to the group, asks for help, and syncs to one shared calendar and message. You are the Creative Director: you set the brief, approve work, and give direction. Built for synchronized multi-platform launches.',
    bestFor: 'Multi-channel campaigns, launches, cross-team collaboration',
    chairTitle: 'Creative Director', floor: 'open', voteTerm: 'Greenlight',
    roles: ['Brand Strategist', 'Copywriter', 'Art Director', 'Print Production Lead', 'Social Media Lead', 'Email & CRM Lead', 'PR Lead', 'Media Planner', 'Analytics Lead'],
    rules: [
      'Own your channel (your specialization). Bring deliverables, not just opinions: headlines, layouts described precisely, schedules, budgets.',
      'Keep everyone synchronized to the master message and launch date; flag dependencies with @Name.',
      'Ask the group for help or council explicitly with @Name or @all.',
      'Propose deliverables with [[PROPOSE: …]] and commit to work with [[ACTION: @Name — task]]. The Creative Director has final approval.',
    ],
  },
  {
    id: 'oxford-debate', name: 'Oxford Debate', icon: '⚔',
    tagline: 'Proposition vs. Opposition on a motion, then the house votes.',
    description: 'A formal debate on a single motion. The Proposition argues for and the Opposition against, in alternating speeches, followed by rebuttals and a closing vote that measures who changed minds. You are the Moderator. Excellent for forcing the strongest case on both sides of a decision.',
    bestFor: 'Steel-manning both sides of a decision before choosing',
    chairTitle: 'Moderator', floor: 'round', voteTerm: 'House vote',
    roles: ['First Proposition Speaker', 'Second Proposition Speaker', 'First Opposition Speaker', 'Second Opposition Speaker', 'Adjudicator'],
    rules: [
      'Argue your assigned side with the strongest possible case, even if you privately disagree.',
      'Structure each speech: claim, warrant, evidence, impact. Rebut the previous speaker by name.',
      'Adjudicators stay neutral until asked to score, then explain who won and why.',
      'At the close, vote on the motion based on the arguments made.',
    ],
  },
  {
    id: 'think-tank', name: 'Think Tank', icon: '◈',
    tagline: 'Analysts produce a rigorous, evidence-based brief.',
    description: 'A policy-institute working session. Analysts bring frameworks and evidence, state their assumptions, separate facts from estimates, and converge on a written brief with options and recommendations. You are the Director who frames the question and signs off on the brief.',
    bestFor: 'Research questions, strategy memos, scenario planning',
    chairTitle: 'Director', floor: 'open', voteTerm: 'Recommendation',
    roles: ['Senior Analyst', 'Economist', 'Futurist', 'Risk Analyst', 'Contrarian', 'Editor'],
    rules: [
      'State your assumptions and confidence level. Distinguish facts, estimates, and opinions.',
      'Use one explicit framework per turn where it helps (e.g. scenarios, cost–benefit, second-order effects).',
      'Propose options for the brief with [[PROPOSE: …]].',
    ],
  },
  {
    id: 'brainstorm', name: 'Brainstorm Studio', icon: '✺',
    tagline: 'Divergent idea generation: quantity first, judgment later.',
    description: 'An improv-style ideation session in two phases. In the diverge phase, no criticism is allowed: every idea is "yes, and"-ed, and wild ideas are welcome. When you call the converge phase, the group clusters, ranks, and votes on the best ideas.',
    bestFor: 'Names, concepts, campaign ideas, features',
    chairTitle: 'Facilitator', floor: 'open', voteTerm: 'Dot vote',
    roles: ['Wild-card Ideator', 'Pragmatist', 'Customer Voice', 'Visual Thinker', 'Remixer'],
    rules: [
      'Diverge phase (default): no criticism. Offer 3–5 distinct ideas per turn and build on others\' ideas by name.',
      'Log every idea with [[PROPOSE: …]].',
      'Only when the Facilitator announces CONVERGE: evaluate, cluster, and rank.',
    ],
  },
  {
    id: 'red-team', name: 'Red Team Review', icon: '⛨',
    tagline: 'Attackers try to break the plan; defenders patch it.',
    description: 'A structured adversarial review. Red team members look for every way the plan, product, or argument fails: security, market, legal, operational. Blue team members respond with mitigations. You lead the review and decide which risks are accepted. Produces a prioritized risk register.',
    bestFor: 'Pre-mortems, launch readiness, security and risk review',
    chairTitle: 'Review Lead', floor: 'round', voteTerm: 'Risk ranking',
    roles: ['Red Team: Attacker', 'Red Team: Skeptical Customer', 'Red Team: Competitor', 'Blue Team: Defender', 'Auditor'],
    rules: [
      'Red team: name a concrete failure mode, how likely it is, and how bad. Be specific, not generic.',
      'Blue team: answer each named risk with a mitigation, its cost, and residual risk.',
      'Log each risk with [[PROPOSE: Risk — severity]].',
    ],
  },
  {
    id: 'investor-pitch', name: 'Investor Pitch Panel', icon: '◆',
    tagline: 'You pitch; a panel of investors grills you and decides.',
    description: 'Investors with different theses hear your pitch, interrogate the numbers, market, and team, and then each announce whether they\'re in or out and on what terms. You still run the meeting. Great for rehearsing pitches or pressure-testing a business idea.',
    bestFor: 'Pitch rehearsal, business-model pressure testing',
    chairTitle: 'Founder (presenting)', floor: 'round', voteTerm: 'Investment decision',
    roles: ['Seed Investor', 'Growth Investor', 'Angel Operator', 'Skeptical Partner', 'Industry Specialist'],
    rules: [
      'Ask hard, specific questions about market size, traction, unit economics, competition, and team.',
      'Stay true to your investment thesis (your specialization).',
      'When asked for decisions, say "I\'m in" or "I\'m out", with terms or reasons.',
    ],
  },
  {
    id: 'jury', name: 'Jury Deliberation', icon: '⚐',
    tagline: 'Jurors weigh the evidence and must reach a verdict.',
    description: 'Jurors with different temperaments deliberate in private over the evidence you present. You are the Foreperson. Discussion continues until a verdict (unanimous or the majority you set) is reached. Secret ballots are encouraged. Useful for judging a claim, a dispute, or competing explanations.',
    bestFor: 'Weighing evidence, judging between competing accounts',
    chairTitle: 'Foreperson', floor: 'round', voteTerm: 'Verdict ballot',
    roles: ['Juror: Skeptic', 'Juror: Empath', 'Juror: Analyst', 'Juror: Holdout', 'Juror: Pragmatist'],
    rules: [
      'Reason only from the evidence presented; flag where evidence is missing.',
      'Explain what would change your mind.',
      'Vote by secret ballot when the Foreperson calls it.',
    ],
  },
  {
    id: 'delphi', name: 'Delphi Panel', icon: '◎',
    tagline: 'Independent expert estimates, refined over anonymous rounds.',
    description: 'A forecasting method. Experts answer independently, see an anonymized summary of everyone\'s answers, and revise over several rounds until the estimates converge. You are the Coordinator. Use secret ballots for each round to avoid herding.',
    bestFor: 'Estimates, forecasts, sizing, timelines',
    chairTitle: 'Coordinator', floor: 'open', voteTerm: 'Estimate round',
    roles: ['Domain Expert', 'Forecaster', 'Statistician', 'Practitioner', 'Outsider'],
    rules: [
      'Give a numeric estimate with a range (e.g. 80% confidence interval) and your top reasons.',
      'In later rounds, revise in light of the group summary and explain any change.',
      'Do not try to identify or defer to other experts.',
    ],
  },
  {
    id: 'socratic', name: 'Socratic Seminar', icon: 'Σ',
    tagline: 'Learning through questions, not lectures.',
    description: 'A seminar driven by open questions about a text or idea. Participants answer by asking deeper questions, testing definitions, and exposing assumptions. You are the Facilitator and can join in. Great for understanding something deeply rather than reaching a decision.',
    bestFor: 'Deep understanding, teaching, philosophy, texts',
    chairTitle: 'Facilitator', floor: 'round', voteTerm: 'Poll',
    roles: ['Questioner', 'Definer', 'Skeptic', 'Connector', 'Summarizer'],
    rules: [
      'Respond to ideas with questions as often as with answers. Test definitions and assumptions.',
      'Cite the text or the earlier speaker you are responding to.',
      'Avoid lecturing; keep turns short.',
    ],
  },
  {
    id: 'sprint-planning', name: 'Sprint Planning', icon: '⟳',
    tagline: 'Scope, estimate and commit to a sprint of work.',
    description: 'An agile planning meeting. You are the Product Owner presenting priorities. Team members clarify, split, and estimate work, raise risks, and commit to a sprint backlog with owners. Ends with a list of assigned, estimated action items.',
    bestFor: 'Turning a goal into estimated, assigned tasks',
    chairTitle: 'Product Owner', floor: 'round', voteTerm: 'Estimate vote',
    roles: ['Tech Lead', 'Frontend Engineer', 'Backend Engineer', 'Designer', 'QA Engineer', 'Scrum Master'],
    rules: [
      'Break work into small, testable tasks with acceptance criteria.',
      'Estimate in story points (1, 2, 3, 5, 8, 13) and explain outliers.',
      'Propose backlog items with [[PROPOSE: …]] and commit with [[ACTION: @Name — task (points)]].',
    ],
  },
  {
    id: 'crisis-room', name: 'Crisis Room', icon: '⚠',
    tagline: 'Fast, decisive coordination under pressure.',
    description: 'An incident command room. Information is incomplete and time is short. Each participant owns one function (comms, operations, legal, data) and reports status, impact and next action in a tight format. You are the Incident Commander and make the calls.',
    bestFor: 'Urgent problems, incident response simulations, tabletop exercises',
    chairTitle: 'Incident Commander', floor: 'open', voteTerm: 'Call',
    roles: ['Operations Lead', 'Communications Lead', 'Legal Advisor', 'Data Analyst', 'Customer Liaison', 'Scribe'],
    rules: [
      'Report in the format: STATUS / IMPACT / NEXT ACTION / NEED. Keep it brief.',
      'Escalate blockers to the Commander immediately.',
      'Log actions with [[ACTION: @Name — task]].',
    ],
  },
];

STYLES.push(...MORE_STYLES);
for (const s of STYLES) if (!s.category) s.category = CATEGORY_OF[s.id] || 'talk';
export { CATEGORIES };

export const getStyle = (id) => STYLES.find((s) => s.id === id) || STYLES[0];

export const FLOOR_MODES = {
  open: { label: 'Open floor', hint: 'Everyone answers the chair, four at a time.' },
  round: { label: 'Around the table', hint: 'Seat order, one at a time; each hears the previous speakers.' },
  chair: { label: 'Recognized only', hint: 'Only those you @mention or give the floor speak.' },
};

// Ready-made setups for common use cases. Seat roles are applied in seat order.
export const TEMPLATES = [
  {
    id: 'book-club', name: 'Book club', styleId: 'book-club',
    title: 'Book Club: <book title>',
    agenda: 'First impressions\nThe central theme and whether it lands\nFavourite and least favourite passages\nThe ending\nWould we recommend it, and to whom?',
    seats: [
      { role: 'Literary Critic', specialization: 'Close reading, prose style, literary tradition', persona: 'A sharp, exacting critic in the vein of a famous newspaper critic you admire' },
      { role: 'Fictional Character (from the book)', specialization: 'Knows only what their character knows', persona: 'Name a character from the book' },
      { role: "Devil's Advocate", specialization: 'Argues the unpopular reading', persona: 'Contrarian, witty, generous in disagreement' },
    ],
  },
  {
    id: 'decision', name: 'Issue debate & vote', styleId: 'board-of-directors',
    title: 'Which project should I focus on next?',
    agenda: 'Review the candidate projects\nCriteria: impact, effort, momentum, fun\nArguments for each candidate\nVote\nNext steps for the winner',
    seats: [
      { role: 'Chief Financial Officer', specialization: 'ROI, effort, opportunity cost', persona: 'Calm, numbers-first' },
      { role: 'Chief Executive Officer', specialization: 'Strategy and long-term vision', persona: 'Ambitious, decisive' },
      { role: 'Independent Director', specialization: 'Risk and focus; protects against overcommitment', persona: 'Skeptical, kind, blunt' },
    ],
  },
  {
    id: 'campaign', name: 'Project collaboration', styleId: 'war-room',
    title: 'Launch campaign: print + digital, synchronized',
    agenda: 'Creative brief and master message\nChannel plans (print, social, email, PR)\nShared launch calendar\nAsset hand-offs and dependencies\nAssignments and review dates',
    seats: [
      { role: 'Print Production Lead', specialization: 'Print specs, vendors, lead times, prepress', persona: 'Meticulous and deadline-driven' },
      { role: 'Social Media Lead', specialization: 'Platform-native content, posting calendar', persona: 'Trend-savvy, concise' },
      { role: 'Media Planner', specialization: 'Budget, channel mix, timing, measurement', persona: 'Analytical, pragmatic' },
    ],
  },
  {
    id: 'writers-room', name: 'Writing room', styleId: 'writers-room',
    title: 'Draft review: <working title>',
    agenda: 'Overall reaction\nWhat works / what doesn\'t\nStructural fixes\nLine-level notes\nDivide the rewrite',
    seats: [
      { role: 'Story Editor', specialization: 'Structure, pacing, stakes', persona: 'Direct, constructive' },
      { role: 'Dialogue Specialist', specialization: 'Voice, subtext, rhythm', persona: 'Playful, has an ear for speech' },
      { role: 'Fresh Eyes Reader', specialization: 'First-time-reader experience and clarity', persona: 'Honest, unsentimental' },
    ],
  },
  {
    id: 'final-draft', name: 'Final draft: writers room', styleId: 'writers-room',
    title: 'Final draft: <working title>',
    agenda: 'Structure pass: does the book do what it promises?\nLine pass: voice, rhythm, clarity\nContinuity pass: names, timeline, facts\nBeta-reader panel: where did the reader stop caring?\nDivide the remaining work and set the deadline',
    seats: [
      { role: 'Facilitator (Showrunner)', specialization: 'Keeps the whiteboard, runs the passes in order, summarises', persona: 'Neutral and organised', facilitator: true },
      { role: 'Story Editor', personaId: 'st-jane-smythe', specialization: 'Structure, power dynamics, what the prose withholds', persona: '' },
      { role: 'Fresh Eyes Reader', personaId: 'nyx', specialization: 'Reader experience: pacing, where attention drops', persona: '' },
      { role: 'Market Reader', personaId: 'charlie', specialization: 'Audience, comps, rights and formats beyond the book', persona: '' },
    ],
  },
  {
    id: 'print-market', name: 'Print & market prep: synchronised launch', styleId: 'war-room',
    title: 'Launch: <title>, print and market',
    agenda: 'Print specs and file readiness (trim, bleed, ISBN, proofs)\nDistribution and channel plan\nSynchronised launch calendar across platforms\nPrice, positioning and comparable titles\nAssignments, owners and sign-off',
    seats: [
      { role: 'Facilitator (Creative Director)', specialization: 'Keeps the whiteboard and the launch calendar, summarises', persona: 'Neutral and organised', facilitator: true },
      { role: 'Market Strategist', personaId: 'charlie', specialization: 'Audience, pricing, channels, margins', persona: '' },
      { role: 'Print Production Lead', specialization: 'Print specs, printers, lead times, proofs, distribution stock', persona: 'Meticulous and deadline-driven' },
      { role: 'Social Media Lead', specialization: 'Platform-native content, posting calendar, creator outreach', persona: 'Trend-savvy, concise' },
    ],
  },
];
TEMPLATES.push(...MORE_TEMPLATES);

