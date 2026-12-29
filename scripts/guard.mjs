#!/usr/bin/env node
// Hook for every supported tool: node guard.mjs [--harness codex|antigravity|cursor|grok|opencode]. Default: Claude Code.
// It enforces Fikr's gates while a run is active. It is a guardrail against mistakes, not a security sandbox:
// shell commands are matched by pattern. scripts/fikr.mjs checks the actual files again at every gate.
import fs from 'node:fs';
import path from 'node:path';
import { REPORTS, findActive, nextStep } from './lib.mjs';
import { ROOT, names } from './render.mjs';

const harness = process.argv[process.argv.indexOf('--harness') + 1 || Infinity] || 'claude';
const self = `${ROOT}/scripts/fikr.mjs`;

// --- What each tool sends and expects --------------------------------------
const patchFiles = (text) => [...String(text).matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\r?$/gm)].map((m) => m[1]);
const firstOf = (o, keys) => keys.map((k) => o?.[k]).find((v) => typeof v === 'string' && v);
const FILE_KEYS = ['file_path', 'filePath', 'path', 'TargetFile', 'target_file', 'AbsolutePath', 'notebook_path'];
const byName = (name, args, shells, edits) => ({
  command: shells.test(name) ? firstOf(args, ['command', 'CommandLine', 'cmd']) : undefined,
  files: edits.test(name) ? (/patch/.test(name) ? patchFiles(firstOf(args, ['command', 'patchText', 'patch', 'input'])) : [firstOf(args, FILE_KEYS)].filter(Boolean)) : [],
});
const EVENT = { PreToolUse: 'tool', SessionStart: 'start', UserPromptSubmit: 'prompt', preToolUse: 'tool', sessionStart: 'start', beforeSubmitPrompt: 'prompt', tool: 'tool', prompt: 'prompt' };

function read(i) {
  if (harness === 'antigravity') {
    return {
      event: EVENT[i.hookEventName], cwd: i.cwd || i.workspacePaths?.[0], session: i.conversationId,
      subagent: Boolean(i.rootConversationId) && i.conversationId !== i.rootConversationId, prompt: i.lastUserInput,
      ...byName(i.toolCall?.name || '', i.toolCall?.args, /^run_command$/, /^(write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content)$/),
    };
  }
  return {
    event: EVENT[i.hook_event_name], cwd: i.cwd || i.workspace_roots?.[0] || process.env.CLAUDE_PROJECT_DIR,
    session: i.session_id || i.conversation_id, role: i.agent_type?.replace(/^fikr[:-]/, 'fikr:'), prompt: i.prompt,
    ...byName(i.tool_name || '', i.tool_input, /^(Bash|PowerShell|Shell|bash|shell|run_terminal_command|run_terminal_cmd)$/, /^(Write|Edit|NotebookEdit|Delete|write|edit|patch|apply_patch|search_replace|hashline_edit)$/),
  };
}

function answer(decision, reason) {
  reason = names(`Fikr: ${reason}`, harness);
  if (harness === 'antigravity') return { decision, reason };
  if (harness === 'cursor') return { permission: decision, agent_message: reason, user_message: reason };
  if (harness === 'opencode') return { decision, reason };
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } };
}
const end = (out) => {
  // Antigravity and Cursor expect JSON even when there is nothing to say.
  if (out || harness === 'antigravity' || harness === 'cursor') process.stdout.write(typeof out === 'string' ? out : JSON.stringify(out || {}));
  process.exit(0);
};
const deny = (why) => end(answer('deny', why));

/** The command the user typed, if their message starts with one: /fikr:approve, $fikr-approve, [$fikr-approve](...). */
const typed = (text) => String(text || '').replace(/<[^<>\n]{1,80}>/g, ' ').match(/^\s*\[?[/$@]?fikr[:-](approve|stop|resume)\b/i)?.[1].toLowerCase();

/** Returns the first target in a command that is not this machine. Reserved test names such as evil.example are fine. */
function foreignTarget(cmd) {
  const local = (h) => /^(localhost|0\.0\.0\.0|127(\.\d+){3}|\[?::1\]?|host\.docker\.internal|(.*\.)?(localhost|test|invalid|example|example\.(com|org|net)))$/i.test(h);
  for (const [, host] of cmd.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/(?:[^\s/@'"]*@)?(\[[^\]]+\]|[^\s/:'"?#)]+)/gi)) {
    if (!local(host)) return host;
  }
  const tool = cmd.match(/(?:^|[;&|(\s])(curl|wget|nmap|masscan|sqlmap|nikto|hydra|ffuf|gobuster|nuclei|nc|ncat|telnet|ssh|psql|mysql|mongosh|redis-cli)(?:\.exe)?\s+\S/i);
  if (tool && !/localhost|127\.\d+\.\d+\.\d+|::1|host\.docker\.internal|(^|\s)--?(version|help)\b/i.test(cmd)) return `an unnamed host through ${tool[1]}`;
  return null;
}

let input;
try { input = read(JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''))); } catch { end(); }
const active = findActive(input.cwd);

if (input.event === 'start') {
  if (!active) end();
  const mine = harness === 'claude' && active.state.session === input.session;
  const text = names(`An unfinished Fikr run exists in this project: ${active.id} (${active.state.kind}, stage ${active.state.stage}).\n` +
    (mine
      ? `It belongs to this session. Next: ${nextStep(active.state)} Run files: ${active.runDir}. If the pipeline rules are no longer in your context, run: node "${self}" guide`
      : 'If the user did not just ask for it, mention it to them once: they can continue it with /fikr:resume or drop it with /fikr:stop. Do not act on it unasked.'), harness);
  end(harness === 'cursor' ? { additional_context: text } : text);
}

// --- What only the user may do ---------------------------------------------
// Claude Code runs these when the user types them, before the model sees anything. In other tools the model runs the
// command, so the hook notes what the user's latest message asked for, and the script uses that note up.
const intent = active && path.join(active.root, '.fikr', 'intent');
if (input.event === 'prompt') {
  if (active) {
    const verb = typed(input.prompt);
    if (verb) fs.writeFileSync(intent, verb);
    else fs.rmSync(intent, { force: true });
  }
  end(harness === 'cursor' ? { continue: true } : undefined);
}
if (input.event !== 'tool') end();

function userAsked(verb) {
  if (harness === 'claude') return false;
  if (harness === 'antigravity') return typed(input.prompt) === verb;
  try {
    return fs.readFileSync(intent, 'utf8') === verb; // fikr.mjs removes it once used
  } catch {
    return false;
  }
}

/** Antigravity only says whether a subagent is asking, and Cursor does not say reliably who is. */
const isAgent = (name) => harness === 'cursor' || (harness === 'antigravity' ? input.subagent : input.role === name);
const AUTHORS = { [REPORTS.review]: 'fikr:reviewer', [REPORTS.security]: 'fikr:ciso' };

const cmd = input.command;
if (cmd) {
  const verb = cmd.match(/fikr\.mjs["']?\s+["']?(approve|stop|resume)\b/)?.[1];
  if (verb && (active || harness === 'claude') && !userAsked(verb)) {
    deny(`only the user can do that. Ask them to type /fikr:${verb}.`);
  }
  const verdict = cmd.match(/fikr\.mjs["']?\s+["']?(review|security)\b/)?.[1];
  if (verdict) {
    const by = verdict === 'review' ? 'fikr:reviewer' : 'fikr:ciso';
    if (!isAgent(by)) deny(`only the ${by} agent can record this verdict. Launch it and let it record its own.`);
  }
  if (active && /fikr\.mjs["']?\s+submit\b/.test(cmd)) fs.writeFileSync(path.join(active.root, '.fikr', 'hook'), harness);

  // Skip Claude Code's permission prompt for Fikr's bookkeeping, only when the whole command is one plain call to this script.
  // `baseline` is left out on purpose: it runs project commands the user has not approved yet. So is `not-secret`, since
  // the user should see what is about to enter the history.
  // Arguments must be bare words or double-quoted text without $, backtick or backslash, so no shell can expand them.
  const m = cmd.trim().match(/^node "([^"$`]+)" ([\w-]+)((?: +(?:[\w./:=@+,-]+|"[^"$`\\\r\n]*"))*)$/);
  if (m && m[1].replace(/\\/g, '/') === self) {
    if (harness === 'claude' && /^(start|set-check|drop-check|use|leave|submit|check|commit|skip|review|security|raise|mistakes|oracle-init|reopen|status|finish|guide|role|standards)$/.test(m[2])) {
      end(answer('allow', 'bookkeeping'));
    }
    end();
  }
}

if (cmd && input.role === 'fikr:ciso') {
  const outside = foreignTarget(cmd);
  if (outside) deny(`security tests stay on this machine, and this command targets ${outside}. Attack a local copy instead.`);
}

if (!active || (active.state.session && active.state.session !== input.session)) end();
const { root, runDir, state } = active;

// --- File edits ------------------------------------------------------------
for (const file of input.files) {
  const abs = path.resolve(input.cwd || root, file);
  const inside = (dir) => {
    const rel = path.relative(dir, abs);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  if (inside(path.join(root, '.fikr'))) {
    if (!inside(runDir)) deny(`only files in ${runDir} may be written under .fikr.`);
    const rel = path.relative(runDir, abs).replace(/\\/g, '/').toLowerCase();
    if (rel === 'state.json' || rel === 'report.md' || rel.startsWith('logs/')) deny(`${rel} is written by the Fikr script only.`);
    if (AUTHORS[rel] && state.stage === 'build' && !isAgent(AUTHORS[rel])) {
      deny(`only the ${AUTHORS[rel]} agent writes ${rel}. If a finding is wrong, say why in notes.md, and the next round will judge it.`);
    }
    if (rel === 'plan.md' && state.stage === 'build') {
      deny('the approved plan is frozen. If it is wrong, run reopen, revise it, and get it approved again.');
    }
    continue;
  }
  if (!inside(root)) continue;
  if (/^fikr:(scout|investigator|reviewer|ciso|auditor|spec-writer)$/.test(input.role)) {
    deny(`this agent reports problems and does not change project files. Write to ${runDir} instead.`);
  }
  const rel = path.relative(root, abs).replace(/\\/g, '/');
  if (state.oracle && (state.oracle.files[rel] || /^spec\//i.test(rel))) {
    deny(`${rel} is part of the spec the user approved, and is locked. Fix the code in ${state.oracle.covers.join(', ')} instead. ` +
      'If the spec itself is wrong, stop and report it, so that the lead can reopen the plan.');
  }
  if (state.stage === 'plan') {
    deny('no project files change before the user approves the plan. Put notes and repro scripts in ' +
      `${path.join(runDir, 'scratch')}. If the user wants an edit unrelated to this run, they can type /fikr:stop first.`);
  }
}

// --- Shell commands --------------------------------------------------------
if (cmd) {
  if (/\.fikr[\\/]+(active\b|intent\b|hook\b|\S*state\.json)/.test(cmd)) deny('use the status command instead of touching Fikr state files.');
  const git = (verbs) => new RegExp(
    `\\bgit(?:\\.exe)?(?:\\s+-[cC]\\s+(?:"[^"]*"|'[^']*'|\\S+)|\\s+--?[\\w-]+(?:=\\S+)?)*\\s+(?:${verbs})`).test(cmd);
  if (git('push\\b')) deny('work stays local. The user pushes.');
  if (git('commit\\b(?!-)')) deny('commit through the Fikr commit command, so that checks are proven first.');
  if (git('(?:merge|rebase|cherry-pick|pull|filter-branch|filter-repo|update-ref)\\b(?!-)')) deny('history and branch integration belong to the user.');
  if (git('(?:reset\\s+(?:\\S+\\s+)*--(?:hard|merge|keep)|clean\\s+(?:\\S+\\s+)*-\\w*f|clean\\s+(?:\\S+\\s+)*--force|branch\\s+(?:\\S+\\s+)*(?:-[dDmMfC]|--delete|--force)|switch\\b|checkout\\s+(?:-[bB]|--orphan|-f|--force)|(?:checkout|restore)\\s+(?:\\S+\\s+)*\\.(?:\\s|$)|stash(?!\\s+(?:list|show)))')) {
    deny('that git command can discard work or leave the run branch. Undo specific files by editing them.');
  }
}
end();
