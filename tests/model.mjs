// A stand-in for the model on this computer, so that the real Claude Code can be tested without an account and without cost.
// Run as: node model.mjs <script.json>. It answers each request with the next turn, and prints the port it listens on.
// In a turn, {{RUN}} stands for the run folder that the request names.
import fs from 'node:fs';
import http from 'node:http';

const turns = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50 };
let n = 0;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    const plain = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (!/\/v1\/messages(\?|$)/.test(req.url)) { plain(req.url.includes('count_tokens') ? { input_tokens: 10 } : {}); return; }
    const asked = JSON.parse(body || '{}');
    const run = body.match(/Run folder: ([^\s"\\]+)/)?.[1];
    // Side questions, such as a title for the conversation, come without tools and are not part of the script.
    const turn = asked.tools?.length ? JSON.parse(JSON.stringify(turns[n++] || { text: 'Done.' }).replaceAll('{{RUN}}', run)) : { text: 'ok' };
    const content = [...(turn.text ? [{ type: 'text', text: turn.text }] : []), ...(turn.tools || []).map(([name, input], i) => ({ type: 'tool_use', id: `toolu_${n}_${i}_${process.pid}`, name, input }))];
    const message = { id: `msg_${n}_${Date.now()}`, type: 'message', role: 'assistant', model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage };
    const stop_reason = turn.tools ? 'tool_use' : 'end_turn';
    if (!asked.stream) { plain({ ...message, content, stop_reason }); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send('message_start', { message });
    content.forEach((c, index) => {
      send('content_block_start', { index, content_block: c.type === 'text' ? { type: 'text', text: '' } : { ...c, input: {} } });
      send('content_block_delta', { index, delta: c.type === 'text' ? { type: 'text_delta', text: c.text } : { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } });
      send('content_block_stop', { index });
    });
    send('message_delta', { delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 20 } });
    send('message_stop', {});
    res.end();
  });
});
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
