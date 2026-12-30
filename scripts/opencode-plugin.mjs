// OpenCode plugin. install.mjs copies this to OpenCode's plugin folder and fills in the path below.
import { spawnSync } from 'node:child_process';

const GUARD = '{{GUARD}}';

export const Fikr = async ({ directory }) => {
  const agents = new Map(); // session id -> agent, from the latest message in that session
  const ask = (payload) => {
    const r = spawnSync('node', [GUARD, '--harness', 'opencode'], { input: JSON.stringify({ cwd: directory, ...payload }), encoding: 'utf8', timeout: 10000 });
    try { return JSON.parse(r.stdout); } catch { return {}; }
  };
  return {
    'chat.message': async ({ sessionID, agent }, { parts }) => {
      if (agent) agents.set(sessionID, agent);
      if (/^fikr-/.test(agent || '')) return; // a message to a subagent does not come from the user
      if (agents.get(`command:${sessionID}`)) { agents.delete(`command:${sessionID}`); return; }
      ask({ hook_event_name: 'prompt', session_id: sessionID, prompt: parts.find((p) => p.type === 'text' && !p.synthetic)?.text || '' });
    },
    'command.execute.before': async ({ command, sessionID }) => {
      agents.set(`command:${sessionID}`, true); // the message that follows is the command's own text
      ask({ hook_event_name: 'prompt', session_id: sessionID, prompt: `/${command}` });
    },
    'tool.execute.before': async ({ tool, sessionID }, { args }) => {
      const onWeb = /^fikr-(researcher|skeptic)$/.test(agents.get(sessionID) || '');
      if (!/^(bash|shell|edit|write|patch|apply_patch|websearch|webfetch)$/.test(tool) && !(onWeb && /^(read|grep|glob|list)$/.test(tool))) return;
      const r = ask({ hook_event_name: 'tool', session_id: sessionID, agent_type: agents.get(sessionID), tool_name: tool, tool_input: args });
      if (r.decision === 'deny') throw new Error(r.reason);
    },
  };
};
