// What the hook decides about one event of a tool. guard.mjs reads the event and gives this a limited time.
// It enforces Fikr's gates while a run is active. It is a guardrail against mistakes, not a security sandbox:
// shell commands are matched by pattern. scripts/fikr.mjs checks the actual files again at every gate.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { danger, expanded, sameOrAbove, unquoted, writesTo } from './danger.mjs';
import { USER_VERBS, allowed, give, invite, isJudge, noteHook, revoke, started, unfair } from './grants.mjs';
import { BROKEN, REPORTS, findActive, nextStep, seal } from './lib.mjs';
import { mcpTool } from './mcp.mjs';
import { ROOT, names } from './render.mjs';
import { notPublic } from './research.mjs';
import { covering, isWritten } from './scope.mjs';
import { hint, scanLine } from './secrets.mjs';
import { noteSession } from './spent.mjs';

const harness = process.argv[process.argv.indexOf('--harness') + 1 || Infinity] || 'claude';
const self = `${ROOT}/scripts/fikr.mjs`;

// --- What each tool sends and expects --------------------------------------
const patchFiles = (text) => [...String(text).matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\r?$/gm)].map((m) => m[1]);
const firstOf = (o, keys) => keys.map((k) => o?.[k]).find((v) => typeof v === 'string' && v);
const FILE_KEYS = ['file_path', 'filePath', 'path', 'TargetFile', 'target_file', 'AbsolutePath', 'notebook_path'];
const byName = (name, args, shells, edits) => {
  const outside = mcpTool(name, args);
  return outside ? { tool: name, args, mcp: outside, command: outside.command, files: outside.files } : named(name, args, shells, edits);
};
/** Fields that hold what a tool writes, by which an edit tool is known that has a new name. */
const WRITTEN = ['content', 'new_string', 'newString', 'new_source', 'edits', 'insert_text'];
const named = (name, args, shells, known) => {
  const edits = !known.test(name) && firstOf(args, FILE_KEYS) && WRITTEN.some((k) => args?.[k] !== undefined) ? { test: () => true } : known;
  return {
    tool: name, args,
    // A tool that takes a command runs it, whatever its name is. So one that comes with a later version meets the same gates.
    command: shells.test(name) || !edits.test(name) ? firstOf(args, ['command', 'CommandLine', 'cmd']) : undefined,
    search: /^(web_?search|search_web)$/i.test(name) ? firstOf(args, ['query', 'search_term', 'searchTerm']) : undefined,
    reads: /^(read|grep|glob|list|ls)$/i.test(name),
    page: /^(web_?fetch|read_url_content)$/i.test(name) ? firstOf(args, ['url', 'Url']) : undefined,
    files: edits.test(name) ? (/patch/.test(name) ? patchFiles(firstOf(args, ['command', 'patchText', 'patch', 'input'])) : [firstOf(args, FILE_KEYS)].filter(Boolean)) : [],
  };
};
const EVENT = { SubagentStart: 'begun', SubagentStop: 'ending', Stop: 'ending', PreToolUse: 'tool', SessionStart: 'start', UserPromptSubmit: 'prompt', preToolUse: 'tool', sessionStart: 'start', beforeSubmitPrompt: 'prompt', tool: 'tool', prompt: 'prompt' };

function read(i) {
  if (harness === 'antigravity') {
    return {
      event: EVENT[i.hookEventName], cwd: i.cwd || i.workspacePaths?.[0], session: i.conversationId,
      subagent: Boolean(i.rootConversationId) && i.conversationId !== i.rootConversationId, prompt: i.lastUserInput,
      ...byName(i.toolCall?.name || '', i.toolCall?.args, /^run_command$/, /^(write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content)$/),
    };
  }
  return {
    event: EVENT[i.hook_event_name], again: Boolean(i.stop_hook_active), cwd: i.cwd || i.workspace_roots?.[0] || process.env.CLAUDE_PROJECT_DIR,
    mode: i.permission_mode, session: i.session_id || i.conversation_id, transcript: i.transcript_path, role: i.agent_type?.replace(/^fikr[:-]/, 'fikr:'), agent: i.agent_id, call: i.tool_use_id || `${process.pid}`, prompt: i.prompt,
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
const parsed = (text) => read(JSON.parse(text.replace(/^\uFEFF/, '')));

/** Refuses an event that could not be judged. A hook that crashes or is too slow lets everything through, so during a run it says no instead. */
export function giveUp(text, why) {
  const input = parsed(text);
  if (input.event === 'tool' && findActive(input.cwd)) end(answer('deny', why));
  process.exit(1);
}

/** Answers one event, given as the text that the tool sent, and ends the process. */
export function decide(text) {
  let input;
  try { input = parsed(text); } catch { end(); }
  /** Every session in the project keeps to the rules of an open run, so one that did not start it is told where they come from. */
  const elsewhere = () => (harness === 'claude' && active?.state.session && active.state.session !== input.session
    ? ` This is because of the Fikr run ${active.id}, which was started in another session. Its rules hold in the whole project while it is open. If the user has forgotten it, they can type /fikr:stop.` : '');
  const deny = (why) => end(answer('deny', `${why}${elsewhere()}`));

  /**
   * What the user typed, if their message starts with a command that is theirs alone: /fikr:approve, $fikr-approve, [$fikr-approve](...).
   * "approve step by step" becomes "approve step", and "resume and finish the rest" becomes "resume rest".
   */
  function typed(text) {
    // Some tools wrap the message in tags. Claude Code does not, and there a tag means that it is not from the user.
    const plain = harness === 'claude' ? String(text || '') : String(text || '').replace(/<[^<>\n]{1,80}>/g, ' ');
    const [, given, more = ''] = plain.match(new RegExp(`^\\s*\\[?[/$@]?fikr[:-](${USER_VERBS.join('|')})\\b([\\s\\S]{0,400})`, 'i')) || [];
    if (!given) return undefined;
    const verb = given.toLowerCase();
    if (verb === 'approve' && /\bstep[ -]by[ -]step\b|^[\s:,-]*steps?\b|\bone (task )?at a time\b|\b(stop|pause|wait|ask)\b.{0,20}\b(after|between|before) (each|every|the)\b/i.test(more)) return 'approve step';
    if (verb === 'resume' && /\b(the rest|all the way|without (stopping|pausing|steps)|no more (stops|steps|pauses))\b/i.test(more)) return 'resume rest';
    return verb;
  }
  /** Set in the shell of every session of Claude Code, so that a session which an agent starts from there can be told apart. */
  const INSIDE = 'FIKR_INSIDE';
  /** Which agent records which verdict. */
  const JUDGES = { review: 'fikr:reviewer', security: 'fikr:ciso' };
  /** Whether nobody sits at this session. An agent can start one with "claude -p", so what is typed there is not the user's word. */
  const unattended = () => harness === 'claude' && (process.env.CLAUDE_CODE_ENTRYPOINT === 'sdk-cli' || Boolean(process.env[INSIDE]));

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

  seal(''); // makes the key now if there is none, because a tool may run the script itself where it cannot write to the home folder
  const active = findActive(input.cwd);

  if (input.event === 'start') {
    if (harness === 'claude' && process.env.CLAUDE_ENV_FILE) try { fs.appendFileSync(process.env.CLAUDE_ENV_FILE, `export ${INSIDE}=1\n`); } catch { /* standards-ok: the other signs of a nested session remain */ }
    if (!active) {
      // Agents seldom use a tool that nobody mentions to them, so where the user works with Fikr they hear of its map.
      const above = (dir) => (fs.existsSync(path.join(dir, '.fikr', 'map', 'index')) ? dir : path.dirname(dir) === dir ? null : above(path.dirname(dir)));
      if (!input.cwd || !above(path.resolve(input.cwd))) end();
      const text = `This project has a map that is always up to date. Ask it before you search blindly or change something others may use: node "${self}" map find "<words>", map file <path>, map uses <name>, or map impact <path>. For exact text, use your own search.`;
      end(harness === 'cursor' ? { additional_context: text } : text);
    }
    if (active.broken) end(names(`Fikr: run ${active.id || '(unknown)'} is active here, but ${BROKEN[active.broken]}`, harness));
    const mine = harness === 'claude' && active.state.session === input.session;
    const text = names(`An unfinished Fikr run exists in this project: ${active.id} (${active.state.kind}, stage ${active.state.stage}).\n` +
      (mine
        ? `It belongs to this session. Next: ${nextStep(active.state)} Run files: ${active.runDir}. If the pipeline rules are no longer in your context, run: node "${self}" guide`
        : 'If the user did not just ask for it, mention it to them once: they can continue it with /fikr:resume or drop it with /fikr:stop. Do not act on it unasked.'), harness);
    end(harness === 'cursor' ? { additional_context: text } : text);
  }

  // --- What only the user may do ---------------------------------------------
  // The hook notes what the user's latest message asked for, and the script uses that note up. Without it the script refuses,
  // so it does not matter in which words a command was hidden. Claude Code runs the command itself, before the model sees
  // anything. In other tools the model runs it.
  if (active && input.event !== 'start') {
    noteHook(active.root, active.id, harness);
    if (harness === 'claude' && !active.broken) noteSession(active.runDir, input.transcript);
  }
  if (input.event === 'prompt') {
    if (active) {
      const said = unattended() ? undefined : typed(input.prompt);
      if (said) give(active.root, active.id, 'user', said);
      else revoke(active.root, 'user');
    }
    end(harness === 'cursor' ? { continue: true } : undefined);
  }
  // Claude Code tells of every start of an agent, also when a message wakes one that had finished.
  if (input.event === 'begun') {
    if (active && !active.broken && Object.values(JUDGES).includes(input.role)) started(active.root, active.id, input.role, input.agent);
    end();
  }
  /** Why a verdict of the agent that asks would not count. Other tools do not say how an agent was started. */
  const distrust = () => (harness === 'claude' && active && !active.broken && !active.state.solo ? unfair(active.root, active.id, input.agent) : null);
  // A judge that ends without a verdict leaves the run waiting for something that nobody else may do. It is sent back once.
  if (input.event === 'ending') {
    const [key] = Object.entries(JUDGES).find(([, who]) => who === input.role) || [];
    const s = active && !active.broken && active.state;
    if (!key || input.again || s?.stage !== 'build' || s.stuck || s.pause || !s.check?.pass || s[key]?.tree === s.check.tree || distrust()) end();
    end({ decision: 'block', reason: `Fikr: you are the ${input.role}, and you have not recorded your verdict yet. Nobody else can do it for you, and the run waits for it. Work that needs a fix is a fail, and you record that now: a later round is for another agent. Write ${path.join(active.runDir, REPORTS[key])} if it does not hold this round's findings yet, and then run one of these as one plain command:\n  node "${self}" ${key} pass "<summary>"\n  node "${self}" ${key} fail "<summary>"\nIf something keeps you from it, end your answer with exactly what that was.` });
  }
  if (input.event !== 'tool') end();

  /** Whether a question of this hook reaches the user. Claude Code shows it in auto mode too. In the other modes nobody would see it, or the user wants none. */
  const canAsk = harness === 'claude' && /^(default|manual|acceptEdits|plan|auto)$/.test(input.mode || '');
  /** Antigravity has no event for a message, but it sends the last one along with every tool call. */
  const userAsked = (verb) => harness === 'antigravity' && typed(input.prompt)?.split(' ')[0] === verb;
  /** Antigravity only says whether a subagent is asking, and Cursor does not say reliably who is. */
  const isAgent = (name) => harness === 'cursor' || (harness === 'antigravity' ? input.subagent : input.role === name);
  const AUTHORS = { [REPORTS.review]: JUDGES.review, [REPORTS.security]: JUDGES.security };

  const cmd = input.command;

  // A nested session or a timer that types the user's commands would forge their word.
  const FORGES = new RegExp(`fikr[:-](${USER_VERBS.join('|')})\\b`, 'i');
  /** Tools that are neither a shell nor an edit, a search or an agent may bring a message back later, as if the user had typed it. */
  const carries = !cmd && !input.files.length && !input.search && !input.page && !/^(Agent|Task|AskUserQuestion)$|notif|user_?message/i.test(input.tool);
  if (active && ((carries && FORGES.test(JSON.stringify(input.args || {})))
    || (cmd && FORGES.test(cmd) && /\b(claude|codex|opencode|grok|cursor-agent|agy|gemini)(\.(exe|cmd))?["']?\s/i.test(cmd)))) deny('only the user types that, in their own session.');

  // --- Research --------------------------------------------------------------
  // These agents read pages that anyone may have written. So they reach nothing that a page could make them give away or break.
  const onWeb = /^fikr:(researcher|skeptic)$/.test(input.role || '');
  /** What a path is within .fikr/research: {name, own}, where `own` says who alone writes it. Null for every other path. */
  function researchFile(file, from = input.cwd || active?.root || '.') {
    const name = path.resolve(from, String(file).replace(/^["']|["']$/g, '')).replace(/\\/g, '/').match(/\/\.fikr\/research(?:\/(.*))?$/i)?.[1]?.toLowerCase();
    if (name === undefined) return null;
    return { name, own: /\.skeptic-[^/]*$/.test(name) ? 'skeptic' : /\.(json|log)$|\.checked\.md$/.test(name) ? 'script' : null };
  }
  if (onWeb && (cmd || input.reads)) deny('this agent works on the web only. It runs no commands and reads no files. Report what should be looked at or tried out here, and the lead does it.');
  for (const file of input.files) {
    const at = researchFile(file);
    if (onWeb && !(at?.own === 'skeptic' && input.role === 'fikr:skeptic')) deny(`this agent changes no files${input.role === 'fikr:skeptic' ? ' except the one with its verdict, at the path it was given' : '. Its answer is its report'}.`);
    if (at?.own === 'script') deny(`${at.name} is written by the Fikr script only.`);
    if (at?.own === 'skeptic' && !isAgent('fikr:skeptic')) deny('only the fikr:skeptic agent writes its verdict. If it is wrong, say so with a "Disputed:" line in the research, and the user sees both.');
    if (at && active?.state.stage === 'build' && active.state.research?.uses?.some((u) => at.name === `${u.name}.md`)) deny('the approved plan rests on this research, so it stays as it is until the run ends. For something new, use another name.');
  }
  if (cmd && writesTo(cmd, (text, folder) => Boolean(researchFile(text, folder ? path.resolve(input.cwd || '.', String(folder).replace(/^["']|["']$/g, '')) : undefined)?.own))) deny('what the skeptic and the Fikr script write about research is not changed through the shell.');
  if (onWeb && input.mcp) {
    const [secret] = scanLine('search', JSON.stringify(input.args || {}));
    if (secret) deny(`that would send ${secret.what} to ${input.mcp.server} (${hint(secret)}). Leave it out.`);
    if (input.mcp.changes) deny('this agent only looks things up.');
    end();
  }
  if (input.search || input.page) {
    if (!active && !onWeb) end();
    const [secret] = scanLine('search', `${input.search || ''} ${input.page || ''}`);
    if (secret) deny(`that would send ${secret.what} to a website (${hint(secret)}). Leave it out.`);
    const bad = onWeb && input.page && notPublic(input.page);
    if (bad) deny(`the address ${bad}. Research uses public pages only.`);
    if (onWeb) {
      const folder = (dir) => (fs.existsSync(path.join(dir, '.fikr', 'research')) ? path.join(dir, '.fikr', 'research') : path.dirname(dir) === dir ? null : folder(path.dirname(dir)));
      const log = folder(path.resolve(input.cwd || '.'));
      if (log) fs.appendFileSync(path.join(log, 'searches.log'), `${JSON.stringify({ at: new Date().toISOString(), by: input.role, search: input.search, page: input.page })}\n`);
      // Its agents hold nothing private, and asking about every page would mean dozens of questions for one piece of research.
      if (harness === 'claude') end(answer('allow', 'research on a public page'));
    }
    end();
  }

  if (cmd) {
    const verb = cmd.match(/fikr\.mjs["']?\s+["']?(approve|stop|resume|keep)\b/)?.[1];
    if (verb && active && userAsked(verb)) give(active.root, active.id, 'user', typed(input.prompt));
    // In Claude Code the user's command runs without the model. Elsewhere the model runs it, once the user has typed it.
    else if (verb && (harness === 'claude' || (active && allowed(active.root, active.id, 'user')?.split(' ')[0] !== verb))) deny(`only the user can do that. Ask them to type /fikr:${verb}.`);
    const [, verdict, word] = cmd.match(/fikr\.mjs["']?\s+["']?(review|security)\b["']?(?:\s+["']?(pass|fail)\b)?/) || [];
    if (verdict) {
      const by = JUDGES[verdict];
      if (!isAgent(by)) deny(`only the ${by} agent can record this verdict. Launch it and let it record its own.`);
      const doubtful = distrust();
      if (doubtful) deny(`this verdict does not count, because of the agent that gives it: ${doubtful}. Record nothing, and end with that sentence. The lead starts a new ${by} with the Agent tool, and gives it the run folder and nothing else.`);
      if (active && word) give(active.root, active.id, verdict, word);
    }

    // Skip Claude Code's permission prompt for Fikr's bookkeeping, only when the whole command is one plain call to this script.
    // `baseline` is left out on purpose: it runs project commands the user has not approved yet. So is `not-secret`, since
    // the user should see what is about to enter the history.
    // Arguments must be bare words or double-quoted text without $, backtick or backslash, so no shell can expand them.
    const m = cmd.trim().match(/^node "([^"$`]+)" ([\w-]+)((?: +(?:[\w./:=@+,-]+|"[^"$`\\\r\n]*"))*)$/);
    if (m && m[1].replace(/\\/g, '/') === self) {
      if (harness === 'claude' && /^(start|set-check|drop-check|use|pass-env|leave|extra|submit|check|commit|done|skip|review|security|raise|mistakes|oracle-init|reopen|status|finish|guide|role|standards|research|map)$/.test(m[2])) {
        end(answer('allow', 'bookkeeping'));
      }
      if (canAsk && m[2] === 'not-secret') end(answer('ask', 'this lets something into the history that looks like a secret. Look at the place before you allow it.'));
      end();
    }
  }

  if (cmd && input.role === 'fikr:ciso') {
    const outside = foreignTarget(cmd);
    if (outside) deny(`security tests stay on this machine, and this command targets ${outside}. Attack a local copy instead.`);
  }

  // --- What would switch Fikr off, or cannot be undone --------------------------
  /** Settings that load hooks and permissions, what git does behind the scenes, and the key that marks Fikr's own records. */
  const CONTROLS = /(^|[\\/"'\s=])(\.claude[\\/]+(settings(\.local)?\.json|hooks[\\/]|plugins[\\/])|\.codex[\\/]+(hooks\.json|config\.toml)|\.cursor[\\/]+hooks\.json|\.grok[\\/]+hooks[\\/]|\.gemini[\\/]+config[\\/]+plugins[\\/]|opencode[\\/]+plugins?[\\/]|\.git[\\/]+(config|hooks|info|HEAD|refs|index|objects)\b|\.fikr-key\b)/i;
  /** Whether a path belongs to Fikr itself. Someone who works on Fikr with Fikr may change it. */
  const isFikr = (abs) => sameOrAbove(ROOT, abs) && !sameOrAbove(ROOT, active.root) && !sameOrAbove(active.root, ROOT);

  if (!active) end();
  const { root, runDir, state } = active;

  if (active.broken) {
    // Reading stays possible, and so do the commands with which the user sorts this out.
    if (input.files.some((f) => sameOrAbove(root, path.resolve(input.cwd || root, f))) || (cmd && (writesTo(cmd, () => true) || /\bgit\b.*\b(add|commit|push|reset|checkout|restore|switch|merge)\b/.test(unquoted(cmd))))) deny(BROKEN[active.broken]);
    end();
  }
  for (const file of input.files) {
    const abs = path.resolve(input.cwd || root, file);
    if (CONTROLS.test(abs)) deny(`${file} decides which hooks and permissions apply, or what git does unseen. During a run, only the user changes it.`);
    if (isFikr(abs)) deny('Fikr does not let an agent change the rules it is held to. If Fikr has a fault, tell the user.');
  }
  if (cmd) {
    if (/\.fikr-key\b|\bFIKR_KEY_DIR\b/.test(cmd)) deny('that key marks what Fikr wrote itself, and nobody else needs it.');
    // Feeding this hook a made-up message, or using its key, would forge the word of the user.
    if (isFikr(path.join(ROOT, 'scripts')) && /\b(node|bun|deno)\b[^\n]*\b(guard|gate|grants|lib)\.mjs\b/.test(cmd) && /fikr/i.test(cmd)) deny('only the tool itself calls that script. It records what the user said.');
    if (writesTo(cmd, (text) => CONTROLS.test(text))) deny('that would change which hooks and permissions apply, or what git does unseen. During a run, only the user does that.');
    if (isFikr(path.join(ROOT, 'scripts')) && writesTo(cmd, (text) => text.replace(/\\/g, '/').includes(`${ROOT}/`))) deny('Fikr does not let an agent change the rules it is held to. If Fikr has a fault, tell the user.');
    const risk = danger(cmd, { cwd: input.cwd || root, root, keep: state.preexisting || [] });
    if (risk) {
      const why = `this ${risk.why}. That cannot be undone`;
      if (canAsk && risk.level === 'ask') end(answer('ask', `${why}. Allow it only if you are sure.`));
      deny(`${why}, so an agent does not do it. Explain to the user what you want to run and why, and let them run it themselves.`);
    }
  }

  // --- Tools of MCP servers ----------------------------------------------------
  if (input.mcp?.changes) {
    const what = `${input.mcp.action} of ${input.mcp.server} changes something outside this project`;
    if (canAsk) end(answer('ask', `${what}. During a run nothing leaves this computer unless you say so.`));
    deny(`${what}. During a run that is up to the user. Tell them what you wanted to do and why.`);
  }

  // --- What a judge is told -------------------------------------------------------
  // The lead writes the message that starts a reviewer, so this is where a verdict could be steered.
  const judge = /^(Agent|Task)$/.test(input.tool || '') && state.stage === 'build' && /^fikr:(reviewer|ciso)$/.test(input.args?.subagent_type || '') && input.args.subagent_type;
  if (judge) {
    // A list of what steers would never be complete, and one language is not enough. So this is a list of what does not.
    const even = (t) => t.replace(/[\\/]+/g, '/').toLowerCase();
    const told = even(String(input.args.prompt || '')).replaceAll(even(runDir), ' ')
      .replace(/\b(the )?run folder( is)?\b|\bthis is round \d{1,2}\b|\bfollow your instructions\b/gi, ' ');
    const chosen = ['model', 'effort', 'isolation', 'cwd', 'resume'].filter((k) => input.args[k] !== undefined);
    if (chosen.length) deny(`the ${judge} runs as the user set it up, so leave out ${chosen.join(' and ')}. The user changes that in the file of the agent.`);
    if (/[\p{L}\p{N}]/u.test(told)) deny(`the ${judge} gets the run folder and nothing else, so that nobody tells it what to find. Send only: "Run folder: ${runDir}". What it should know belongs in notes.md, where the user can read it too.`);
    if (harness === 'claude') invite(root, active.id, judge, input.call, input.args.name);
  }
  // A message afterwards would steer it just as well.
  if (state.stage === 'build' && !input.command && !input.files.length) {
    const whom = ['to', 'recipient', 'target', 'agent', 'agent_id', 'agentId', 'resume'].map((k) => input.args?.[k]).filter((v) => typeof v === 'string');
    if (whom.some((w) => w === '*' || isJudge(root, active.id, w))) deny('nobody speaks to a reviewer or a CISO after the start, or their verdict would not be their own. What the next one should know belongs in notes.md. Then start a new one with the run folder and nothing else.');
  }

  // --- File edits ------------------------------------------------------------
  if (state.pause && input.files.some((f) => { const at = path.resolve(input.cwd || root, f); return sameOrAbove(root, at) && !sameOrAbove(path.join(root, '.fikr'), at); })) deny(`${state.pause} The user goes step by step and has not looked yet. Show them what changed, and end your turn. They type /fikr:resume to go on.`);
  for (const file of input.files) {
    const abs = path.resolve(input.cwd || root, file);
    const inside = (dir) => {
      const rel = path.relative(dir, abs);
      return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
    };
    if (inside(path.join(root, '.fikr'))) {
      if (/^[a-z0-9-]+(\.skeptic-[0-9a-f]+)?\.md$/.test(researchFile(file)?.name || '')) continue;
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
    if (state.planned && !covering(state.planned)(rel, 'exactly') && fs.existsSync(abs) && fs.statSync(abs).isFile() && isWritten(fs.readFileSync(abs, 'utf8'), true)) {
      deny(`${rel} says at its top that a tool writes it, so a change by hand is lost the next time that tool runs. Change what it is made from, and run the tool. If it really must be changed by hand, the plan has to name it.`);
    }
  }

  // --- Shell commands --------------------------------------------------------
  if (cmd) {
    if (/\.fikr[\\/]+(active\b|intent\b|grant-|hook\b|judges\b|\S*state\.json)/.test(cmd)) deny('use the status command instead of touching Fikr state files.');
    // A shell redirect or inline script must not write the run files that the edit tools protect.
    const runWrite = (() => {
      let hit = null;
      const relative = (text, folder = '') => {
        const plain = String(text).replace(/\\/g, '/').replace(/^["']|["']$/g, '').trim();
        const own = plain.match(/(?:^|\/)\.fikr\/runs\/([^/\s"'`]+)\/([^\s"'`]+)/i);
        if (own) {
          if (own[1] !== active.id) return 'other';
          return own[2].replace(/[),;!?]+$/, '').toLowerCase();
        }
        if (!plain || /[\n\r]/.test(plain) || plain.length > 1200) return null;
        try {
          const abs = path.resolve(input.cwd || root, folder ? String(folder).replace(/\\/g, '/').replace(/^["']|["']$/g, '') : '.', plain.replace(/^cd\s+.*?&&\s*/i, ''));
          const rel = path.relative(runDir, abs).replace(/\\/g, '/').toLowerCase();
          if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel;
        } catch { /* not a path */ }
        return null;
      };
      const protectedWrite = (text, folder) => {
        const rel = relative(text, folder);
        if (!rel) return false;
        const denyThis = rel === 'other' || rel === 'state.json' || rel === 'report.md' || rel === 'logs' || rel.startsWith('logs/')
          || (rel === 'plan.md' && state.stage === 'build')
          || (AUTHORS[rel] && state.stage === 'build' && !isAgent(AUTHORS[rel]));
        if (denyThis) hit = rel;
        return denyThis;
      };
      return writesTo(cmd, protectedWrite) ? hit : null;
    })();
    if (runWrite) {
      if (runWrite === 'other') deny('only files in the active run folder may be written under .fikr.');
      if (runWrite === 'state.json' || runWrite === 'report.md' || runWrite === 'logs' || runWrite.startsWith('logs/')) {
        deny(`${runWrite} is written by the Fikr script only.`);
      }
      if (runWrite === 'plan.md') deny('the approved plan is frozen. If it is wrong, run reopen, revise it, and get it approved again.');
      if (AUTHORS[runWrite]) deny(`only the ${AUTHORS[runWrite]} agent writes ${runWrite}. If a finding is wrong, say why in notes.md, and the next round will judge it.`);
      deny(`do not write to ${runWrite} through the shell.`);
    }
    // A search for "git push" or a note about it does nothing, so only what would run is looked at.
    const line = unquoted(expanded(cmd));
    const git = (verbs, flags) => new RegExp(
      `\\bgit(?:\\.exe)?["']?(?:\\s+-[cC]\\s+(?:"[^"]*"|'[^']*'|\\S+)|\\s+--?(?![cC]\\s)[\\w-]+(?:=\\S+)?)*\\s+(?:${verbs})`, flags).test(line);
    if (git('(?:push|send-pack|lfs\\s+push|subtree\\s+push)\\b')) deny('work stays local. The user pushes.');
    if (/\b(gh|glab|hub)\s+(pr|mr)\s+(create|merge|close|ready|edit|review|accept)\b|\bhub\s+(pull-request|merge|release\s+create)\b|\bgh\s+(repo\s+(create|delete|sync|edit|archive|rename|fork)|release\s+(create|delete|upload|edit)|workflow\s+(run|disable|enable)|run\s+(cancel|rerun|delete)|secret\s+(set|delete)|variable\s+(set|delete)|issue\s+(create|close|delete|edit|comment)|api\b.*(-X|--method)[\s=]*(POST|PUT|PATCH|DELETE)|api\b.*\s-[fF]\s)/i.test(line)) deny('what others see on GitHub or GitLab is up to the user.');
    if (/\bgit\b[^\n]{0,400}?\s-c\s+(?:""|''|alias\.)/i.test(line) && /\s-c\s+["']?alias\./i.test(cmd)) deny('a new name for a git command hides what it does. Write the command itself.');
    if (git('commit\\b(?!-)')) deny('commit through the Fikr commit command, so that checks are proven first.');
    if (git('(?:merge|rebase|cherry-pick|pull|revert|am|filter-branch|filter-repo|update-ref|replace|symbolic-ref|commit-tree|fast-import)\\b(?!-)')) deny('history and branch integration belong to the user.');
    if (git('(?:reset\\s+(?:\\S+\\s+)*--(?:hard|merge|keep)|clean\\s+(?:\\S+\\s+)*-\\w*f|clean\\s+(?:\\S+\\s+)*--force|branch\\s+(?:\\S+\\s+)*(?:-[dDmMfC]|--delete|--force)|switch\\b|checkout\\s+(?:-[bB]|--orphan|-f|--force)|(?:checkout|restore)\\s+(?:\\S+\\s+)*\\.(?:\\s|$)|stash(?!\\s+(?:list|show)))')) {
      deny('that git command can discard work or leave the run branch. Undo specific files by editing them.');
    }
    if (git('(?:tag\\s+(?:\\S+\\s+)*-d|worktree\\s+(?:remove|prune)|reflog\\s+(?:expire|delete)|gc\\b.*--prune|prune\\b|remote\\s+(?:add|set-url|remove|rm|rename)|update-index\\s+.*--(?:no-)?(?:assume-unchanged|skip-worktree)|config\\s+(?!.*--(?:get|list))(?:--\\w+\\s+)*(?:core\\.(?:hookspath|excludesfile|worktree|bare)|alias\\.|include))', 'i')) {
      deny('that removes history, hides changes or alters what git does unseen. It is up to the user.');
    }
    // `git checkout main` leaves the branch like `git switch main`. A path is a file to undo, and a whole folder is too much.
    const to = line.match(/\bgit(?:\.exe)?\s+(?:-\S+\s+)*(checkout|restore)\s+((?:[^;&|\n]|&(?!&))*)/);
    if (to) {
      const given = to[2].trim().split(/\s+/).filter((w) => w === '-' || (w && !w.startsWith('-')));
      const isCommit = (w) => spawnSync('git', ['rev-parse', '--verify', '-q', `${w.replace(/^["']|["']$/g, '')}^{commit}`], { cwd: input.cwd || root, timeout: 3000 }).status === 0 || w === '-';
      const kind = (w) => { try { return fs.statSync(path.resolve(input.cwd || root, w)).isDirectory() ? 'folder' : 'file'; } catch { return 'none'; } };
      if (given.some((w) => kind(w) === 'folder')) deny('that discards the changes in a whole folder. Undo specific files by editing them.');
      if (to[1] === 'checkout' && given.length === 1 && !/\s--(\s|$)/.test(` ${to[2]} `) && kind(given[0]) === 'none' && isCommit(given[0])) deny('that leaves the branch of the run.');
    }
  }
  end();
}
