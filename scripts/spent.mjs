// How long a run took and how many tokens it used. The tokens come from the transcripts that Claude Code keeps, whose form
// may change without notice, so what cannot be read is reported as not known and never guessed.
import fs from 'node:fs';
import path from 'node:path';

const quietly = (work, otherwise) => { try { return work(); } catch { return otherwise; } };
const file = (runDir) => path.join(runDir, 'logs', 'sessions.log');
const known = (runDir) => quietly(() => fs.readFileSync(file(runDir), 'utf8').split('\n').filter(Boolean), []);

/** Notes the transcript of a session that worked on this run. The hook calls it, so it does little when nothing is new. */
export function noteSession(runDir, transcript) {
  if (typeof transcript !== 'string' || !transcript.endsWith('.jsonl') || known(runDir).includes(transcript)) return;
  quietly(() => { fs.mkdirSync(path.dirname(file(runDir)), { recursive: true }); fs.appendFileSync(file(runDir), `${transcript}\n`); });
}

const SORTS = { input_tokens: 'input', cache_creation_input_tokens: 'stored', cache_read_input_tokens: 'reread', output_tokens: 'output' };
/** The tokens of the sessions of a run, by model, between its start and its end. Null when nothing could be read. */
export function effort(runDir, { started, ended }) {
  const until = ended ? Date.parse(ended) : Infinity;
  const answers = new Map();
  for (const main of known(runDir)) {
    const agents = path.join(main.slice(0, -'.jsonl'.length), 'subagents');
    const all = [main, ...quietly(() => fs.readdirSync(agents).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(agents, f)), [])];
    for (const f of all) {
      for (const line of quietly(() => fs.readFileSync(f, 'utf8').split('\n'), [])) {
        if (!line.includes('"usage"')) continue;
        const row = quietly(() => JSON.parse(line), null);
        const { id, usage, model } = row?.message || {};
        const at = Date.parse(row?.timestamp);
        // One answer is written once for each of its parts, every time with the same numbers.
        if (id && usage && at >= Date.parse(started) && at <= until) answers.set(id, { model: model || 'unknown', usage, agent: f !== main });
      }
    }
  }
  if (!answers.size) return null;
  const models = {};
  for (const { model, usage, agent } of answers.values()) {
    const m = (models[model] ??= { input: 0, stored: 0, reread: 0, output: 0, answers: 0, byAgents: 0 });
    for (const [key, sort] of Object.entries(SORTS)) m[sort] += Number(usage[key]) || 0;
    m.answers++;
    if (agent) m.byAgents++;
  }
  return models;
}

const span = (ms) => (ms < 90000 ? `${Math.round(ms / 1000)} seconds` : ms < 5400000 ? `${Math.round(ms / 60000)} minutes` : `${(ms / 3600000).toFixed(1)} hours`);
const big = (n) => (n < 10000 ? String(n) : n < 1000000 ? `${Math.round(n / 1000)}k` : `${(n / 1000000).toFixed(1)}M`);
/** Time and tokens as lines for a report. */
export function spentLines(state, models, now = Date.now()) {
  const end = state.ended ? Date.parse(state.ended) : now;
  const approved = state.approved && Date.parse(state.approved);
  return [
    `- From the start to the end: ${span(end - Date.parse(state.started))}${approved ? `, ${span(end - approved)} of it since the plan was last approved` : ''}. This includes the time spent waiting for you.`,
    ...(state.tries?.ms ? [`- Running the checks: ${span(state.tries.ms)}, over ${state.tries.passed + state.tries.failed} time(s)`] : []),
    ...(models ? Object.entries(models).map(([model, m]) => `- ${model}: ${big(m.output)} tokens written, ${big(m.input + m.stored)} read for the first time, ${big(m.reread)} read again from the cache, in ${m.answers} answers, ${m.byAgents} of them by the agents`)
      : ['- Tokens: not known in this tool']),
  ];
}
