// Every agent Standout can use. To add one: list it here, and say how it's run in RUNS_AS in both.mjs.
// `usual` ones build unless you choose otherwise. In `models`, the use comes from each maker's own guidance;
// Sol's is from a search summary of an OpenAI page, not the page itself. Update these as new models come out.
const mac = process.platform === 'darwin'
export const AGENTS = {
  claude: {
    name: 'Claude', usual: true,
    models: { best: { id: 'claude-opus-5-6', name: 'Opus 5.6', use: 'Complex coding and large refactors' }, fast: { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', use: 'Bug fixes and well-defined changes' } },
    extension: 'anthropic.claude-code-', inside: 'resources/native-binary/claude', signIn: 'auth login', // the VS Code extension that brings its program along
  },
  codex: {
    name: 'Codex', usual: true,
    models: { best: { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', use: 'Complex coding' }, fast: { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', use: 'Everyday coding' } },
    extension: 'openai.chatgpt-', inside: `bin/${mac ? 'macos' : 'linux'}-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}/codex`, signIn: 'login',
  },
  antigravity: {
    name: 'Antigravity',
    models: { best: { id: 'gemini-4-neon', name: 'Gemini Neon', use: 'Hard problems that need deep reasoning' }, fast: { id: 'gemini-helium', name: 'Gemini Helium', use: 'Everyday coding and maintenance' } },
    command: 'agy', home: '.gemini/bin/agy', signIn: '', // it asks you to sign in when it opens
  },
}
// A pretend one for the tests, which costs nobody anything.
if (process.env.EXTRA_BIN) AGENTS.extra = { name: 'Extra', runsAs: 'claude', models: { best: { id: 'extra-best', name: 'Extra Best', use: 'Testing' }, fast: { id: 'extra-fast', name: 'Extra Fast', use: 'Quick testing' } }, signIn: 'login' }

export const ALL = Object.keys(AGENTS)
export const NAMES = Object.fromEntries(ALL.map((n) => [n, AGENTS[n].name]))
export const USUAL = ALL.filter((n) => AGENTS[n].usual)
// Who builds, always as a list in the same order. Conversations from before there was a choice say 'all', or name one agent.
export const agentsOf = (who) => (!who || who === 'all' ? USUAL : ALL.filter((n) => [who].flat().includes(n)))
// What the page may know.
export const forPage = () => `export const AGENTS = ${JSON.stringify(Object.fromEntries(ALL.map((n) => [n, { name: AGENTS[n].name, models: AGENTS[n].models }])))}\n`
