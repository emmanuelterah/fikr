// Judges the tools of MCP servers, which reach GitHub, databases, clouds and files without a shell. The hook hears only their
// name and arguments, not whether they change something, so the words in the name decide. When in doubt it is a change.
import path from 'node:path';

/** What only looks. Judged first, since "list_deleted_files" deletes nothing. */
const LOOKS = /^(get|list|ls|search|read|fetch|find|query|describe|view|show|status|lookup|look|resolve|browse|count|check|validate|verify|analy[sz]e|diff|compare|explain|preview|inspect|summari[sz]e|ask|think|sequentialthinking|help|ping|whoami|tail|logs?|info|stat|head|tree|glob|grep|select|suggest|screenshot|snapshot|open|navigate|wait|estimate|calculate|convert|parse|render|test|examine|retrieve|scan|crawl|scrape|extract|download|export|watch|subscribe|notes?|docs?|documentation|guide|web)$/;
const CHANGES = /^(create|add|insert|update|upsert|set|edit|write|delete|remove|drop|destroy|purge|clear|truncate|reset|merge|push|commit|close|reopen|approve|reject|submit|request|assign|unassign|label|comment|reply|react|send|post|publish|unpublish|share|invite|deploy|redeploy|rollback|release|trigger|dispatch|run|rerun|execute|exec|apply|migrate|restore|import|upload|move|rename|copy|archive|unarchive|fork|transfer|enable|disable|start|stop|restart|pause|resume|cancel|scale|provision|install|uninstall|buy|pay|charge|refund|transition|link|unlink|grant|revoke|rotate|lock|unlock|star|follow|put|patch|save|new|make|generate|schedule|kill|terminate|branch|tag|sync|undo|redo|manage|toggle)$/;
/** Servers that drive a browser. The pages an agent looks at during a run are its own, on this computer. */
const BROWSERS = /playwright|puppeteer|chrome|browser|devtools|selenium/i;
/** Servers that work on the files of this computer. */
const LOCAL = /filesystem|desktop|serena|editor|local[-_]?files/i;
const SQL_CHANGES = /\b(insert\s+into|update\s+["`\w.]+\s+set|delete\s+from|drop\s+\w+|truncate|alter\s+\w+|create\s+\w+|grant|revoke|merge\s+into|replace\s+into|call|exec(ute)?|copy\s+\w+\s+from)\b/i;
const PATHS = ['path', 'file_path', 'filePath', 'filename', 'source', 'destination', 'target', 'relative_path', 'relativePath', 'uri'];

const words = (name) => name.replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase().replace(/^open(?=.*(pull|merge)_request)/, 'create').replace(/(pull|merge)_requests?/g, 'pr').split(/[^a-z]+/).filter(Boolean);

/**
 * What a tool of an MCP server would do: {server, action, changes, command, files}. `command` is what it would run in a
 * shell here, and `files` are the local files it would write. Null for a tool that is not from an MCP server.
 */
export function mcpTool(name, input = {}) {
  const [, server, action] = String(name).match(/^mcp__(.+?)__(.+)$/) || [];
  if (!action) return null;
  const w = words(action);
  const text = (keys) => keys.map((k) => input?.[k]).find((v) => typeof v === 'string' && v);
  const shell = /shell|terminal|bash|powershell|command/i.test(`${server} ${action}`) && text(['command', 'cmd', 'commandLine', 'script']);
  if (shell) return { server, action, changes: false, command: shell, files: [] };
  const sql = text(['sql', 'query', 'statement']);
  if (sql && /sql|query|statement|database|postgres|mysql|sqlite|supabase|neon|mongo/i.test(`${server} ${action}`)) return { server, action, changes: SQL_CHANGES.test(sql) || w.some((x) => /^(migration|migrate)$/.test(x)), files: [] };
  if (BROWSERS.test(server)) return { server, action, changes: false, files: [] };
  const verb = w.find((x) => LOOKS.test(x) || CHANGES.test(x));
  const changes = verb ? !LOOKS.test(verb) || (w.at(-1) !== verb && /^(write|update|delete|create)$/.test(w.at(-1))) : false;
  // A file here goes by the rules for edits. A path that is not absolute may just as well be one on GitHub or in a cloud drive.
  const here = LOCAL.test(server);
  const given = changes && (here || w.some((x) => /^(files?|dir|directory|folder|symbol|lines?|regex|notebook)$/.test(x))) ? [...PATHS.map((k) => input?.[k]), ...(Array.isArray(input?.paths) ? input.paths : [])] : [];
  const files = given.filter((v) => typeof v === 'string' && v).map((v) => v.replace(/^file:\/\/(?=\/)/, '')).filter((v) => here || path.isAbsolute(v));
  return { server, action, changes: changes && !files.length, files: files.map((f) => path.normalize(f)) };
}
