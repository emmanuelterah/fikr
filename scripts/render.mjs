// One source, many tools: turns Fikr's Claude Code texts into the wording another tool needs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');
export const HARNESSES = ['claude', 'codex', 'antigravity', 'cursor', 'grok', 'opencode', 'other'];
export const AGENTS = ['scout', 'investigator', 'builder', 'reviewer', 'ciso', 'auditor', 'spec-writer'];
export const SKILLS = ['feature', 'fix', 'audit', 'security', 'verified', 'new', 'approve', 'status', 'keep', 'resume', 'stop'];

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
    .replace(/^!`(.*?)( guide| status now| keep now| stop now)?`$/gm, (_, cmd, tail = '') => {
      const line = `${cmd}${tail.replace(' now', '')}${/--harness/.test(cmd) ? '' : ` --harness ${harness}`}`;
      return tail === ' guide'
        ? `Before anything else, run this command. It prints the pipeline rules; follow them exactly.\n\n    ${line}`
        : `Run this command:\n\n    ${line}`;
    })
    .replace(/`(node "[^"]+" guide)`/g, `\`$1 --harness ${harness}\``)
    .replace(/The result:/g, 'Get the result:')
    .replaceAll('$ARGUMENTS', args);
  return { name: `fikr-${name}`, description: names(description, harness), body: names(text, harness).trimEnd() + '\n' };
}

/** The code standards, which every agent that writes or judges code reads. */
export const standards = (harness) => names(fs.readFileSync(path.join(ROOT, 'reference/standards.md'), 'utf8').replace(/\r\n/g, '\n').trimEnd(), harness);

export function guide(harness) {
  const text = fs.readFileSync(path.join(ROOT, 'reference/pipeline.md'), 'utf8').replace(/\r\n/g, '\n');
  const cli = `node "${ROOT}/scripts/fikr.mjs"`;
  const own = harness === 'claude' ? '' : `
## In this tool

- The agents are named ${AGENTS.map((a) => `\`fikr-${a}\``).join(', ')}. Starting them is part of what the user asked for.
- Start the reviewer and the CISO fresh, without a copy of this conversation.
- If one cannot be started by name, start a general subagent and tell it to run \`${cli} role <name>\` first, for example \`role ciso\`, and to follow what that prints.
- If this tool has no subagents at all, take each role yourself, one at a time, starting from what \`role\` prints. Then say in the final message that the review and the attack were not independent.
- If a command is stopped by a sandbox, ask for permission to run that same command. Do not look for another way.
`;
  return names(text.trimEnd() + '\n' + own, harness)
    .replaceAll('{{FIKR}}', cli)
    .replaceAll('{{WHO}}', harness === 'claude' ? '--session <id>' : `--harness ${harness}`);
}
