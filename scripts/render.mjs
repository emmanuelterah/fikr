// One source, many tools: turns Fikr's Claude Code texts into the wording another tool needs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');
export const HARNESSES = ['claude', 'codex', 'antigravity', 'cursor', 'grok', 'opencode', 'other'];
export const AGENTS = ['scout', 'investigator', 'builder', 'reviewer', 'ciso', 'auditor', 'spec-writer', 'researcher', 'skeptic'];
export const SKILLS = ['feature', 'fix', 'refactor', 'audit', 'security', 'verified', 'new', 'research', 'map', 'approve', 'status', 'keep', 'resume', 'stop'];

/** Command and agent names as this tool spells them. */
export function names(text, harness) {
  if (harness === 'claude') return text;
  return text
    .replace(/\/fikr:([a-z]+)/g, `${harness === 'codex' ? '$' : '/'}fikr-$1`)
    .replace(new RegExp(`\\bfikr:(${AGENTS.join('|')})\\b`, 'g'), 'fikr-$1');
}

function split(file) {
  const [, front, body] = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  return { description: front.match(/^description: (.*)$/m)[1], body: body.trim() + '\n' };
}
const root = (text) => text.replaceAll('${CLAUDE_PLUGIN_ROOT}', ROOT);

export function agent(name, harness) {
  const { description, body } = split(`agents/${name}.md`);
  return { name: `fikr-${name}`, description: names(description, harness), body: names(root(body), harness) };
}

export function skill(name, harness, args = 'the text the user wrote along with this command') {
  const { description, body } = split(`skills/${name}/SKILL.md`);
  const text = root(body)
    .replace(/ --session \$\{CLAUDE_SESSION_ID\}/g, ` --harness ${harness}`)
    .replace(/^Session id for `start`:.*\n?/m, '')
    .replace(/^!`(.*?)( guide research| guide| map| status now| keep now| stop now)?`$/gm, (_, cmd, tail = '') => {
      const line = `${cmd}${tail.replace(' now', '')}${/--harness/.test(cmd) ? '' : ` --harness ${harness}`}`;
      return tail.startsWith(' guide')
        ? `Before anything else, run this command. It prints the ${tail === ' guide' ? 'pipeline' : 'research'} rules; follow them exactly.\n\n    ${line}`
        : `Run this command:\n\n    ${line}`;
    })
    .replace(/`(node "[^"]+" guide)`/g, `\`$1 --harness ${harness}\``)
    .replace(/The result:/g, 'Get the result:')
    .replaceAll('$ARGUMENTS', args);
  return { name: `fikr-${name}`, description: names(description, harness), body: names(text, harness).trimEnd() + '\n' };
}

/** The code standards, which every agent that writes or judges code reads. */
export const standards = (harness) => names(fs.readFileSync(path.join(ROOT, 'reference/standards.md'), 'utf8').replace(/\r\n/g, '\n').trimEnd(), harness);

/** What the research guide adds for tools whose web search works differently. */
const WEB = {
  codex: '- Codex may search a stored copy of the web. When dates matter and results look old, tell the user that `codex --search` searches the live web.\n',
  opencode: '- If there is no `websearch` tool, tell the user: OpenCode has it with its own provider, or with the environment variable `OPENCODE_ENABLE_EXA=1`.\n',
};

/** The rules for the lead: of the pipeline, or of research. */
export function guide(harness, topic = 'pipeline') {
  const text = fs.readFileSync(path.join(ROOT, `reference/${topic}.md`), 'utf8').replace(/\r\n/g, '\n');
  const cli = `node "${ROOT}/scripts/fikr.mjs"`;
  const own = harness === 'claude' ? '' : `
## In this tool

- The agents are named ${AGENTS.map((a) => `\`fikr-${a}\``).join(', ')}. Starting them is part of what the user asked for.
- Start ${topic === 'research' ? 'the skeptic' : 'the reviewer and the CISO'} fresh, without a copy of this conversation.
- If one cannot be started by name, start a general subagent and tell it to run \`${cli} role <name>\` first, for example \`role ${topic === 'research' ? 'skeptic' : 'ciso'}\`, and to follow what that prints.
- If this tool has no subagents at all, take each role yourself, one at a time, starting from what \`role\` prints. Then say in the final message that ${topic === 'research' ? 'the skeptic was' : 'the review and the attack were'} not independent.
- If a command is stopped by a sandbox, ask for permission to run that same command. Do not look for another way.
${topic === 'research' ? WEB[harness] || '' : ''}`;
  return names(text.trimEnd() + '\n' + own, harness)
    .replaceAll('{{FIKR}}', cli)
    .replaceAll('{{WHO}}', harness === 'claude' ? '--session <id>' : `--harness ${harness}`);
}
