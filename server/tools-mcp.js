// Gives Claude Code the tools it lacks here. It starts this as an MCP server, with the attached folder as the argument.
// Commands go back to ButWhy through the socket, because the learner approves them there.
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import { COMMAND_TOOL } from './command.js';
import { PDF_TOOLS, runPdf } from './pdf.js';

const [root, socket] = process.argv.slice(2);

const askApp = (args) => new Promise((resolve, reject) => {
  const conn = createConnection(socket, () => conn.write(`${JSON.stringify(args)}\n`));
  let answer = '';
  conn.setEncoding('utf8').on('data', (d) => { answer += d; });
  conn.on('end', () => { try { resolve(JSON.parse(answer).text); } catch { reject(new Error('The command was stopped')); } });
  conn.on('error', () => reject(new Error('The command could not be run')));
});

const tools = socket ? [...PDF_TOOLS, COMMAND_TOOL] : PDF_TOOLS;
const methods = {
  initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'butwhy', version: '1' } }),
  ping: () => ({}),
  'tools/list': () => ({ tools: tools.map((tool) => ({ ...tool, _meta: { 'anthropic/alwaysLoad': true } })) }),
  async 'tools/call'({ name, arguments: args }) {
    try {
      if (!tools.some((t) => t.name === name)) throw new Error(`Unknown tool ${name}`);
      if (name === COMMAND_TOOL.name) return { content: [{ type: 'text', text: await askApp(args ?? {}) }] };
      return { content: [(await runPdf[name](root, args ?? {})).result] };
    } catch (err) { return { content: [{ type: 'text', text: err.message }], isError: true }; }
  },
};

createInterface({ input: process.stdin }).on('line', async (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === undefined || !msg.method) return;
  const reply = Object.hasOwn(methods, msg.method)
    ? { result: await methods[msg.method](msg.params ?? {}) }
    : { error: { code: -32601, message: 'Method not found' } };
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...reply })}\n`);
});
