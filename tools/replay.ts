import { constants, type BigIntStats } from 'node:fs';
import { mkdir, open, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { extract, isHuman, isQuestion, type Message } from '../hooks/core';
const args = process.argv.slice(2);
const misses = args.includes('--misses');
const summary = args.includes('--summary');
const outIndex = args.indexOf('--out');
if (outIndex >= 0 && process.platform === 'win32') {
  console.error('On Windows, the report can only be shown in the terminal.');
  process.exit(1);
}
const out = outIndex >= 0 ? args[outIndex + 1] : undefined;
const files = args.filter((arg, index) => !['--misses', '--summary', '--out'].includes(arg) && !(outIndex >= 0 && index === outIndex + 1));
if (!files.length || (outIndex >= 0 && !out)) {
  console.error('Usage: bun tools/replay.ts <transcript.jsonl>... [--out report.md] [--summary] [--misses]');
  process.exit(1);
}
const sameOutputMessage = 'The output file is an input transcript. Choose a different path.';
if (out && files.some(file => resolve(file) === resolve(out))) {
  console.error(sameOutputMessage);
  process.exit(1);
}
type Identity = {dev: bigint; ino: bigint};
const sameFile = (a: Identity, b: Identity) => a.dev === b.dev && a.ino === b.ino;
const reports: string[] = [];
const sources: {file: string; identity: BigIntStats}[] = [];
async function inputsUnchanged() {
  for (const {file, identity} of sources) {
    const current = await stat(file, {bigint: true}).catch(() => undefined);
    if (!current || !sameFile(current, identity) || current.birthtimeNs !== identity.birthtimeNs) {
      console.error(`The input transcript changed while replaying: ${file}`);
      return false;
    }
  }
  return true;
}
for (const file of files) {
  const source = await open(file, 'r');
  let transcript: string;
  try {
    sources.push({file, identity: await source.stat({bigint: true})});
    transcript = await source.readFile('utf8');
  } finally { await source.close(); }
  const rows: Message[] = [];
  for (const line of transcript.split('\n')) {
    try {
      const row = JSON.parse(line);
      if ((row.type !== 'user' && row.type !== 'assistant') || row.isSidechain || row.isMeta || row.isCompactSummary || row.isVisibleInTranscriptOnly)
        continue;
      const content = row.message?.content;
      const blocks = Array.isArray(content) ? content : [];
      const text = typeof content === 'string' ? content : blocks.filter((block: any) => block.type === 'text').map((block: any) => block.text).join('\n');
      rows.push({ role: row.type, text, origin: row.origin, toolResults: blocks.filter((block: any) => block.type === 'tool_result'), toolUses: blocks.filter((block: any) => block.type === 'tool_use').map((block: any) =>
        ({tool_use_id: block.id, tool: block.name, input: block.input})) });
    }
    catch {
      // Invalid or incomplete JSONL rows are not transcript messages.
    }
  }
  const humans = rows.filter(isHuman);
  const items = extract(rows);
  if (summary) {
    reports.push(`${file}: prompts=${humans.length} questions=${humans.filter(row => isQuestion(row.text)).length} answered=${items.filter(item => item.state === 'answered').length} waiting=${items.filter(item => item.state === 'waiting').length} interrupted=${items.filter(item => item.state === 'interrupted').length}`);
    continue;
  }
  const lines = [`# ${file}`, `Human prompts: ${humans.length}`, `Questions detected: ${humans.filter(row => isQuestion(row.text)).length}`, ''];
  if (misses) {
    for (const message of humans.filter(row => !isQuestion(row.text)))
      lines.push(`- ${message.text.replace(/\s+/g, ' ').trim().slice(0, 160)}`);
  }
  else {
    for (const item of items)
      lines.push(`## #${item.id} ${item.question}`, `State: ${item.state}`, ...(item.replies.find(r => r.kind === 'answer')?.gist ?? []).map(gist => `- ${gist}`), `Reply: ${(item.replies.find(r => r.kind === 'answer')?.text ?? '').replace(/\s+/g, ' ').slice(0, 200)}`, '');
  }
  reports.push(lines.join('\n'));
}
const report = reports.join(summary ? '\n' : '\n\n');
if (!await inputsUnchanged()) process.exit(1);
if (out) {
  await mkdir(dirname(out), {recursive: true, mode: 0o700});
  const output = await open(out, constants.O_WRONLY | constants.O_CREAT, 0o600);
  try {
    const identity = await output.stat({bigint: true});
    if (sources.some(source => sameFile(source.identity, identity))) {
      console.error(sameOutputMessage);
      process.exitCode = 1;
    } else if ((identity.mode & 0o077n) !== 0n) {
      console.error('The output report gives access to group or other users. Choose a private output file.');
      process.exitCode = 1;
    } else if (await inputsUnchanged()) {
      await output.truncate();
      await output.writeFile(report);
    } else process.exitCode = 1;
  } finally { await output.close(); }
} else
  console.log(report);
