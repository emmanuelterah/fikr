#!/usr/bin/env node
// Installs Fikr into coding tools other than Claude Code. Run it again after you move or edit this folder.
//   node install.mjs                       install into every supported tool found on this computer
//   node install.mjs codex cursor          install into these
//   node install.mjs --skills <folder>     any other tool that reads SKILL.md folders
//   node install.mjs --remove [tools]      take it out again
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENTS, ROOT, SKILLS, agent, skill } from './scripts/render.mjs';

const home = os.homedir();
const args = process.argv.slice(2);
const remove = args.includes('--remove');
const at = args.indexOf('--skills');
const skillsDir = at >= 0 ? args[at + 1] : null;
const asked = args.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const drop = (p) => fs.rmSync(p, { recursive: true, force: true });
const yaml = (o) => `---\n${Object.entries(o).map(([k, v]) => `${k}: ${typeof v === 'string' ? JSON.stringify(v) : Array.isArray(v) ? `[${v.join(', ')}]` : v}`).join('\n')}\n---\n\n`;
const guard = (harness) => `node "${ROOT}/scripts/guard.mjs" --harness ${harness}`;
const isOurs = (x) => /scripts\/guard\.mjs" --harness /.test(JSON.stringify(x).replaceAll('\\"', '"'));

function skills(dir, harness, extra = {}) {
  for (const s of SKILLS) {
    const target = path.join(dir, `fikr-${s}`);
    drop(target);
    if (remove) continue;
    const { name, description, body } = skill(s, harness);
    write(path.join(target, 'SKILL.md'), yaml({ name, description: `${description} Only when the user asks for Fikr.`, ...extra }) + body);
    if (harness === 'codex') write(path.join(target, 'agents', 'openai.yaml'), 'policy:\n  allow_implicit_invocation: false\n');
  }
}

function agents(dir, harness, ext, render) {
  for (const a of AGENTS) {
    const file = path.join(dir, `fikr-${a}.${ext}`);
    if (remove) drop(file);
    else write(file, render(agent(a, harness), a));
  }
}

/** Adds our entries to a hooks.json that may hold the user's own hooks, and leaves those alone. */
function mergeHooks(file, entries, base = {}) {
  const had = fs.existsSync(file);
  if (!had && remove) return;
  let config = { ...base };
  if (had) {
    const text = fs.readFileSync(file, 'utf8');
    try { config = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error(`${file} is not valid JSON. Fix it, then run this again.`); }
    if (!fs.existsSync(`${file}.before-fikr`) && !text.includes('guard.mjs')) fs.writeFileSync(`${file}.before-fikr`, text);
  }
  config.hooks ??= {};
  for (const event of new Set([...Object.keys(config.hooks), ...Object.keys(entries)])) {
    const kept = (config.hooks[event] || []).filter((h) => !isOurs(h));
    if (!remove && entries[event]) kept.push(entries[event]);
    if (kept.length) config.hooks[event] = kept;
    else delete config.hooks[event];
  }
  write(file, JSON.stringify(config, null, 2) + '\n');
}

const codexHome = process.env.CODEX_HOME || path.join(home, '.codex');
const openHome = path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode');

const tools = {
  codex: {
    found: () => fs.existsSync(codexHome),
    run() {
      skills(path.join(home, '.agents', 'skills'), 'codex');
      agents(path.join(codexHome, 'agents'), 'codex', 'toml', ({ name, description, body }) =>
        `name = ${JSON.stringify(name)}\ndescription = ${JSON.stringify(description)}\ndeveloper_instructions = '''\n${body}'''\n`);
      const hook = { type: 'command', command: guard('codex'), timeout: 10 };
      mergeHooks(path.join(codexHome, 'hooks.json'), {
        PreToolUse: { matcher: '^(Bash|apply_patch)$', hooks: [hook] },
        UserPromptSubmit: { hooks: [hook] },
        SessionStart: { hooks: [hook] },
      });
      return 'Start Codex, open /hooks and trust the Fikr hooks. Then type $fikr-feature and your request.';
    },
  },
  antigravity: {
    found: () => ['config', 'antigravity', 'antigravity-cli', 'antigravity-ide'].some((d) => fs.existsSync(path.join(home, '.gemini', d))),
    run() {
      const dir = path.join(home, '.gemini', 'config', 'plugins', 'fikr');
      drop(dir);
      if (remove) return '';
      const { version, description } = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
      write(path.join(dir, 'plugin.json'), JSON.stringify({ name: 'fikr', displayName: 'Fikr', version, description }, null, 2) + '\n');
      skills(path.join(dir, 'skills'), 'antigravity');
      const may = { builder: ['write_file', 'edit_file'], investigator: ['write_file'], reviewer: ['write_file'], ciso: ['write_file', 'search_web'], 'spec-writer': ['write_file', 'edit_file'] };
      const web = { researcher: ['search_web', 'read_url_content'], skeptic: ['search_web', 'read_url_content', 'write_file'] };
      agents(path.join(dir, 'agents'), 'antigravity', 'md', ({ name, description, body }, a) =>
        yaml({ name, description, mainAgent: false, tools: web[a] || ['read_file', 'run_command', ...(may[a] || [])] }) + body);
      write(path.join(dir, 'hooks.json'), JSON.stringify({
        fikr: { PreToolUse: [{ matcher: 'run_command|write_file|edit_file|search_web|read_url_content', hooks: [{ type: 'command', command: guard('antigravity'), timeout: 10 }] }] },
      }, null, 2) + '\n');
      return 'Restart Antigravity and check that the plugin "fikr" is listed. Then type /fikr-feature and your request.';
    },
  },
  cursor: {
    found: () => fs.existsSync(path.join(home, '.cursor')),
    run() {
      const dir = path.join(home, '.cursor');
      skills(path.join(dir, 'skills'), 'cursor', { 'disable-model-invocation': true });
      agents(path.join(dir, 'agents'), 'cursor', 'md', ({ name, description, body }, a) =>
        yaml({ name, description, ...(['scout', 'auditor', 'researcher'].includes(a) ? { readonly: true } : {}) }) + body);
      const hook = { command: guard('cursor'), timeout: 10 };
      mergeHooks(path.join(dir, 'hooks.json'), {
        preToolUse: { ...hook, matcher: 'Shell|Write|Delete|WebSearch|WebFetch' }, beforeSubmitPrompt: hook, sessionStart: hook,
      }, { version: 1 });
      return 'Restart the editor. Then type /fikr-feature and your request.';
    },
  },
  grok: {
    found: () => fs.existsSync(path.join(home, '.grok')),
    run() {
      const dir = path.join(home, '.grok');
      skills(path.join(dir, 'skills'), 'grok', { 'disable-model-invocation': true });
      agents(path.join(dir, 'agents'), 'grok', 'md', ({ name, description, body }) => yaml({ name, description }) + body);
      const hook = { type: 'command', command: guard('grok'), timeout: 10 };
      const file = path.join(dir, 'hooks', 'fikr.json');
      if (remove) drop(file);
      else {
        write(file, JSON.stringify({ hooks: {
          PreToolUse: [{ matcher: 'Bash|Edit|Write|WebSearch|WebFetch', hooks: [hook] }], UserPromptSubmit: [{ hooks: [hook] }], SessionStart: [{ hooks: [hook] }],
        } }, null, 2) + '\n');
      }
      return 'Start Grok in your project and trust the folder with /hooks-trust. Then type /fikr-feature and your request.';
    },
  },
  opencode: {
    found: () => fs.existsSync(openHome),
    run() {
      for (const s of SKILLS) {
        const file = path.join(openHome, 'commands', `fikr-${s}.md`);
        if (remove) { drop(file); continue; }
        const { description, body } = skill(s, 'opencode', '$ARGUMENTS');
        write(file, yaml({ description }) + body);
      }
      agents(path.join(openHome, 'agents'), 'opencode', 'md', ({ description, body }) => yaml({ description, mode: 'subagent' }) + body);
      const plugin = path.join(openHome, 'plugins', 'fikr.js');
      if (remove) drop(plugin);
      else write(plugin, fs.readFileSync(path.join(ROOT, 'scripts', 'opencode-plugin.mjs'), 'utf8').replace('{{GUARD}}', `${ROOT}/scripts/guard.mjs`));
      return 'Restart OpenCode. Then type /fikr-feature and your request.';
    },
  },
};

const unknown = asked.filter((a) => !tools[a]);
if (unknown.length || (at >= 0 && !skillsDir)) {
  console.error(unknown.includes('claude') ? 'Claude Code installs Fikr as a plugin. See the README.'
    : unknown.some((u) => /^t3/i.test(u)) ? 'T3 Code runs other tools. Install Fikr into the tool you use inside it, for example: node install.mjs codex'
      : `Usage: node install.mjs [--remove] [${Object.keys(tools).join(' | ')}] [--skills <folder>]`);
  process.exit(1);
}
const chosen = asked.length ? asked : skillsDir ? [] : Object.keys(tools).filter((t) => tools[t].found());
let failed = false;
for (const t of chosen) {
  try {
    const next = tools[t].run();
    console.log(remove ? `${t}: removed.` : `${t}: installed. ${next}`);
  } catch (e) {
    failed = true;
    console.error(`${t}: not changed completely. ${e.message}`);
  }
}
if (skillsDir) {
  skills(path.resolve(skillsDir), 'other');
  console.log(remove ? `Removed from ${skillsDir}.` : `Skills written to ${skillsDir}. This tool gets no hook, so the gates that need one rest on instructions.`);
} else if (!chosen.length) {
  console.log(`None of these tools were found: ${Object.keys(tools).join(', ')}. Name one to install it anyway.`);
}
process.exitCode = failed ? 1 : 0;
