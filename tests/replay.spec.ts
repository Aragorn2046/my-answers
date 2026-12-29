import { expect, test } from 'bun:test';
import { chmod, link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the replay CLI refuses --out and renders to the terminal on Windows', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'my-answers-replay-'));
  try {
    const source = join(dir, 'source.jsonl');
    const parent = join(dir, 'reports', 'daily');
    const report = join(parent, 'report.md');
    await writeFile(source, JSON.stringify({type:'user', message:{content:'Is the toy sailboat ready?'}}) + '\n');
    const run = (...args: string[]) => Bun.spawnSync([
      process.execPath, '--eval', `
        Object.defineProperty(process, 'platform', {value: 'win32'});
        process.argv.splice(1, 0, 'tools/replay.ts');
        await import('./tools/replay.ts');
      `, '--', ...args,
    ]);

    for (const args of [[source, '--out', report], [source, '--out'], [join(dir, 'missing.jsonl'), '--out', report]]) {
      const refused = run(...args);
      expect(refused.exitCode).toBe(1);
      expect(refused.stderr.toString()).toBe('On Windows, the report can only be shown in the terminal.\n');
      expect(refused.stdout.toString()).toBe('');
    }
    await expect(stat(report)).rejects.toHaveProperty('code', 'ENOENT');
    await expect(stat(parent)).rejects.toHaveProperty('code', 'ENOENT');

    const rendered = run(source);
    expect(rendered.exitCode).toBe(0);
    expect(rendered.stderr.toString()).toBe('');
    expect(rendered.stdout.toString()).toContain('Is the toy sailboat ready?');
  } finally { await rm(dir, {recursive:true, force:true}); }
});

test.skipIf(process.platform === 'win32')('the replay CLI rejects input aliases and writes a new report', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'my-answers-replay-'));
  try {
    const source = join(dir, 'source.jsonl');
    const symbolic = join(dir, 'symbolic.jsonl');
    const hard = join(dir, 'hard.jsonl');
    const report = join(dir, 'reports', 'daily', 'report.md');
    const transcript = JSON.stringify({type:'user', message:{content:'Is the delivery ready?'}}) + '\n';
    await writeFile(source, transcript);
    await symlink(source, symbolic);
    await link(source, hard);
    const run = (output: string) => Bun.spawnSync([process.execPath, 'tools/replay.ts', source, '--out', output]);
    for (const alias of [source, `${dir}/unused/../source.jsonl`, symbolic, hard]) {
      const result = run(alias);
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain('output file is an input transcript');
      expect(await readFile(source, 'utf8')).toBe(transcript);
    }
    expect(await readdir(dir)).not.toContain('unused');
    expect(run(report).exitCode).toBe(0);
    expect(await readFile(report, 'utf8')).toContain('Is the delivery ready?');
  } finally { await rm(dir, {recursive:true, force:true}); }
});

if (process.platform !== 'win32')
  test('the replay CLI creates private reports and refuses broad overwrites under umask 022', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'my-answers-replay-'));
    try {
      const source = join(dir, 'source.jsonl');
      const parent = join(dir, 'reports');
      const daily = join(parent, 'daily');
      const archive = join(daily, 'archive');
      const report = join(archive, 'report.md');
      const broadReport = join(parent, 'broad.md');
      const original = 'Previous report contents.\n';
      await writeFile(source, [
        {type:'user', message:{content:'Is the toy sailboat ready?'}},
        {type:'assistant', message:{content:'The toy sailboat is ready.'}},
      ].map(row => JSON.stringify(row)).join('\n'));
      await mkdir(parent);
      await chmod(parent, 0o755);
      await writeFile(broadReport, original);
      await chmod(broadReport, 0o644);
      const run = (output: string) => Bun.spawnSync([
        'sh', '-c', 'umask 022; exec "$@"', 'replay', process.execPath, 'tools/replay.ts', source, '--out', output,
      ]);
      const mode = async (path: string) => (await stat(path)).mode & 0o777;

      expect(run(report).exitCode).toBe(0);
      const contents = await readFile(report, 'utf8');
      expect(contents).toContain('Is the toy sailboat ready?');
      expect(contents).toContain('Reply: The toy sailboat is ready.');
      const refused = run(broadReport);
      expect({
        report: await mode(report),
        daily: await mode(daily),
        archive: await mode(archive),
        parent: await mode(parent),
        broadReport: {exitCode: refused.exitCode, mode: await mode(broadReport), contents: await readFile(broadReport, 'utf8')},
      }).toEqual({
        report: 0o600, daily: 0o700, archive: 0o700, parent: 0o755,
        broadReport: {exitCode: 1, mode: 0o644, contents: original},
      });

      await writeFile(report, original);
      expect(run(report).exitCode).toBe(0);
      expect(await readFile(report, 'utf8')).toBe(contents);
      expect(await mode(report)).toBe(0o600);
    } finally { await rm(dir, {recursive:true, force:true}); }
  });
