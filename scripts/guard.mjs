#!/usr/bin/env node
// Hook for every supported tool: node guard.mjs [--harness codex|antigravity|cursor|grok|opencode]. Default: Claude Code.
// It reads the event and lets gate.mjs decide. A tool stops waiting for its hook after ten seconds and then goes ahead, so
// the decision gets less time than that, and one that takes longer is a no.
import fs from 'node:fs';
import vm from 'node:vm';
import { decide, giveUp } from './gate.mjs';

const LIMIT_MS = 5000;
const text = fs.readFileSync(0, 'utf8');
globalThis.fikrDecides = () => decide(text);
try {
  vm.runInThisContext('fikrDecides()', { timeout: LIMIT_MS });
} catch (e) { // standards-ok: whatever went wrong in here, a run must not go on unguarded
  giveUp(text, e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT'
    ? 'this took too long to judge, so nothing shows that it is allowed. Write it shorter and plainer, one command at a time.'
    : `its hook failed (${e.message}), so it cannot tell whether this is allowed. Stop, and tell the user.`);
}
