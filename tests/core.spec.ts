import { test, expect } from 'bun:test';
import { cardUpdate, cleanReply, extract, extractState, compact, gistOf, initial, migrate, isHuman, isHumanOrigin, isQuestion, reconcileAnswers, markAutoSeen, markSeen, pruneToolItems, digest, uniqueText, restoreItem, recoveryCursor, reduce as reduceActual, type Event } from '../hooks/core';

const sampleUuid = ['a'.repeat(8), 'b'.repeat(4), '4ccc', '8ddd', 'e'.repeat(12)].join('-');
const sampleHome = ['', 'home', 'fixture-user'].join('/');

test('gist keeps useful inline code and drops dangling fragments', () => {
  expect(gistOf('Saving a draft: type `/draft` to keep a copy.')).toEqual(['Saving a draft: type /draft to keep a copy.']);
  expect(gistOf('Yes, `/save-draft` now saves the title too.')).toEqual(['Yes, /save-draft now saves the title too.']);
  expect(gistOf('The command uses `short phrase` for the label.')).toEqual(['The command uses short phrase for the label.']);
  expect(gistOf('The command `/plugin:install` is now available.')).toEqual(['The command /plugin:install is now available.']);
  expect(gistOf('The identifier `abc123456` is no longer included.')).toEqual(['The identifier is no longer included.']);
  expect(gistOf(`The identifier \`${sampleUuid}\` is no longer included.`))
    .toEqual(['The identifier is no longer included.']);
  expect(gistOf('Saving a draft: type `/some/path`. The next sentence is complete.')).toEqual(['The next sentence is complete.']);
  expect(gistOf('Run the command via `x=y`.')).toEqual(['Reply available: press e to read it.']);
});
import { counts, rowsFor, title, type View } from '../hooks/view';
import { ago, cellsOf, displaySafe, printable } from '../hooks/text';

test('display sanitization removes controls and preserves layout', () => {
  const text = '  first\u202E\u200B\tpart\nnext\u2028line\u2029last\u001B\r';
  expect(displaySafe(text)).toBe('  first part\nnext\nline\nlast');
  expect(displaySafe('a\tb\tX\n界\tZ\n1234\tY')).toBe('a   b   X\n界  Z\n1234    Y');
  expect(printable('a\u202Eb\u200Bc')).toBe('abc');
});

test('tab expansion matches the original and handles long lines quickly', () => {
  const original = (line: string) => {
    let expanded = '';
    for (const [index, part] of line.split('\t').entries()) {
      if (index) expanded += ' '.repeat(4 - cellsOf(expanded) % 4);
      expanded += part;
    }
    return expanded;
  };
  for (const line of ['a\tb\tX', '\t界\t☀️\t', 'a\t\u20E3\tX', 'a\t\u0301\u20E3\tX', '1️⃣\t👍🏽\tZ'])
    expect(displaySafe(line)).toBe(original(line));

  const line = '\t'.repeat(20_000);
  const start = performance.now();
  const expanded = displaySafe(line);
  const elapsed = performance.now() - start;
  expect(expanded).toBe(' '.repeat(80_000));
  expect(elapsed).toBeLessThan(500);
});

test('relative times use now or a single ago suffix', () => {
  expect([ago(10_000), ago(240_000), ago(10_800_000), ago(172_800_000)])
    .toEqual(['now', '4m ago', '3h ago', '2d ago']);
});

test('reply cleaning preserves indentation and ordinary blank lines', () => {
  expect(cleanReply('The tea is ready.  \n\n  Pour it slowly.\t \n \t&NBSP; \n\t'))
    .toBe('The tea is ready.  \n\n  Pour it slowly.');
  expect(cleanReply('The tea is ready. &nbsp;  ')).toBe('The tea is ready. &nbsp;');
  expect(cleanReply('<!-- Draft note --><voice>Pour the tea.</voice>')).toBe('Pour the tea.');
});

test('reply cleaning keeps markup in code and restores older fingerprints', () => {
  const sample = 'Use `<!-- keep -->` and ``<voice>Sample</voice>``.\n\n' +
    '```html\n<!-- Keep this comment -->\n<voice>Keep this tag</voice>\n````\n\n' +
    '~~~html\n<!-- Another sample -->\n~~~\n';
  const raw = sample + '<!-- Draft note -->\n<voice>Spoken summary</voice>';
  expect(cleanReply(raw)).toBe(sample.trimEnd());
  expect(cleanReply('Example:\n```html\n<!-- Keep this as well -->')).toBe('Example:\n```html\n<!-- Keep this as well -->');
  const legacy = 'Use `` and ````.\n\n```html\n\n\n````\n\n~~~html\n\n~~~';
  const item = initial('legacy-code', [{id:1, question:'How do these tags work?', askedMs:1,
    state:'answered', rev:1, seenRev:0, replies:[{kind:'answer', gist:['Use these tags.'], atMs:1,
      head:legacy.slice(0,160), digest:digest(legacy), length:legacy.length}]}]).items[0]!;
  restoreItem(item, [{role:'assistant', text:raw}]);
  expect(item.replies[0]!.text).toBe(sample.trimEnd());
});

test('a line of inline code leaves surrounding reply markup removable', () => {
  const raw = '```<voice>Sample</voice>``` is an example.\n<voice>Spoken summary</voice>\n\nPour the tea slowly.';
  expect(cleanReply(raw)).toBe('```<voice>Sample</voice>``` is an example.\n\n\nPour the tea slowly.');
  expect(gistOf(raw)).toContain('Pour the tea slowly.');
});

test('an unmatched backtick stays on its own line', () => {
  const raw = 'A stray ` here.\n\n<!-- Draft note -->\n<voice>Spoken summary</voice>\n' +
    'Use `<voice>Sample</voice>` in this line.\n\n```html\n<!-- Keep this example -->\n```';
  expect(cleanReply(raw)).toBe('A stray ` here.\n\n\n\nUse `<voice>Sample</voice>` in this line.\n\n' +
    '```html\n<!-- Keep this example -->\n```');
});

test('persisted gist of an unpunctuated reply fits the serialized budget', () => {
  const answer = 'The ' + '👍🏽'.repeat(750);
  const reply = {kind:'answer' as const, text:answer, gist:gistOf(answer), atMs:2};
  const input = initial('gist-budget', [{id:1, question:'How is the cat?', askedMs:1,
    state:'answered', rev:1, seenRev:0, replies:[reply]}]);
  const before = structuredClone(input);
  const saved = compact(input, 2_000);
  const kept = saved.items[0]!.replies[0]!;
  expect(kept.gist[0]).toMatch(/^The (?:👍🏽)+…$/u);
  expect(kept).toMatchObject({digest:digest(answer), length:answer.length});
  expect(new TextEncoder().encode(JSON.stringify(saved)).length).toBeLessThanOrEqual(2_000);
  expect(input).toEqual(before);
});

test('expanded reply row estimates use sanitized line breaks', () => {
  const item = { id: 1, question: 'Ready?', askedMs: 0, state: 'answered' as const, rev: 1, seenRev: 0,
    replies: [{ kind: 'answer' as const, gist: ['Ready.'], text: '  one\u202Etwo\u200B\u2028three', atMs: 0 }] };
  const view: View = { ...initial('safe', [item]), selectedId: 1, expandedId: 1,
    nowMs: 0, isFocused: true, notSaved: false };
  const clean: View = { ...view, items: [{ ...item, replies: [{ ...item.replies[0]!, text: '  onetwo\nthree' }] }] };
  expect(rowsFor(view, 38)).toBe(rowsFor(clean, 38));
  const single: View = { ...view, items: [{ ...item, replies: [{ ...item.replies[0]!, text: '  onetwothree' }] }] };
  expect(rowsFor(view, 38)).toBe(rowsFor(single, 38) + 1);
});
// Existing scenarios model the engine sending the submitted text on turn.start.
const reduce: typeof reduceActual = (state, event) => reduceActual(state,
  event.type === 'start' && event.text === undefined && state.pendingStarts.length
    ? { ...event, text: state.pendingStarts.at(-1)!.text } : event);

const positives = ['what is this', 'what\'s the status of the deploy', 'whats happening', 'why is it slow', 'how does it work', 'how\'s the render', 'when is it ready', 'where is the file', 'who wrote it', 'whom did you ask', 'whose is it', 'which one is best', 'is it done yet', 'are we ready', 'was it running', 'were they there', 'do we have it', 'does it work', 'did it finish', 'can you check whether the sample backup ran', 'could this fail', 'would it help', 'should we stop', 'will it run', 'shall we continue', 'have we finished', 'has it started', 'had it ended', 'am I right', 'isn\'t it done', 'aren\'t we ready', 'don\'t we know', 'doesn\'t it work', 'didn\'t it run', 'can\'t we see', 'won\'t it break', 'please tell me the status', 'please let me know the result', 'I wonder about this', 'I\'m wondering about the render', 'please explain the issue', 'please find out the reason', 'any idea on this', 'status of the deployment', 'what happened to it', 'wat is er gebeurd', 'waarom werkt de speler niet meer', 'hoe staat het met de render', 'wanneer komt het', 'waar is het', 'waarvoor dient dit', 'waarmee werkt dit', 'waardoor komt het', 'wie is daar', 'welke versie werkt', 'welk bestand is dit', 'zijn we klaar', 'waren ze klaar', 'kan je kijken', 'kun je checken', 'kunt u dat zien', 'kunnen we verder', 'mag dit doorgaan', 'mogen wij dat', 'moet dit weg', 'moeten we wachten', 'zou dit helpen', 'zouden we dat doen', 'heb je dit', 'hebt u dit', 'heeft het gewerkt', 'hebben we bewijs', 'ben ik klaar', 'bent u klaar', 'wordt dit gedaan', 'worden ze getest', 'weet je dit', 'hoeveel tijd is er', 'hoezo duurt dit', 'check even de backup', 'zoek uit wat fout ging', 'vertel me de uitkomst', 'leg uit hoe dit werkt', 'ik vraag me af wat dit doet', 'is this finished?'];
const negatives = ['build the panel', 'go', 'yosh', 'ok', 'yes', 'ja', 'doe maar', 'thanks', 'dank', '/sample-list', '/my-answers', 'hello there', 'continue work', 'please run the build', 'ship this feature', 'the code is ready', '`is it done?`', '> what happened?', 'https://example.org/question?x=y', 'You are a tour guide ' + 'details '.repeat(60)];
test('dictated questions in English and Dutch', () => {
  for (const x of positives)
    expect([x, isQuestion(x)]).toEqual([x, true]);
  for (const x of negatives)
    expect([x, isQuestion(x)]).toEqual([x, false]);
});
test('reply cleaning and deterministic gists', () => {
  expect(cleanReply('Hello.\n<voice lang="en" kind="done">Spoken result here.</voice>\n&nbsp;')).toBe('Hello.');
  expect(gistOf('Preface here.\n**Result:** The backup completed successfully. Next action is ready. Third sentence works well.')).toEqual(['The backup completed successfully.', 'Next action is ready.', 'Third sentence works well.']);
  expect(gistOf('First sentence is complete. Second sentence is complete.')).toEqual(['First sentence is complete.', 'Second sentence is complete.']);
  expect(gistOf('<voice lang="en">The job completed successfully.</voice>')).toEqual(['The job completed successfully.']);
  expect(gistOf('```\nconst x = 1\n```')).toEqual(['Reply available: press e to read it.']);
  expect(gistOf('**Resultaat:** De backup is vandaag succesvol voltooid.')[0]).toBe('De backup is vandaag succesvol voltooid.');
  const x = gistOf(`The build passed in ${sampleHome}/project and https://example.org with id abc123456.`);
  expect(x[0]).not.toMatch(/\/home|https:|abc123456/);
  expect(x[0]!.endsWith('.')).toBe(true);
});
test('live threads and continuation revisions', () => {
  let s = initial('s');
  const run = (e: Event) => s = reduce(s, e);
  run({ type: 'prompt', text: 'Is it ready?', now: 1 });
  run({ type: 'start', turnId: 'a' });
  run({ type: 'prompt', text: 'Why is it slow?', now: 2, turnId: 'a' });
  run({ type: 'complete', turnId: 'a', answer: 'The build completed successfully.', now: 3 });
  expect(s.items.map(i => i.state)).toEqual(['answered', 'answered']);
  run({ type: 'start', turnId: 'b' });
  run({ type: 'complete', turnId: 'b', answer: 'The build completed even faster.', now: 4 });
  expect(s.items.map(i => i.rev)).toEqual([1, 1]);
  run({ type: 'prompt', text: 'Can it run?', now: 5 });
  run({ type: 'start', turnId: 'c' });
  run({ type: 'complete', turnId: 'c', answer: '', now: 6, aborted: true });
  expect(s.items[2]!.state).toBe('interrupted');
  run({ type: 'prompt', text: 'continue', now: 6 });
  run({ type: 'start', turnId: 'd' });
  run({ type: 'complete', turnId: 'd', answer: 'It can run successfully right now.', now: 7 });
  expect(s.items[2]!.state).toBe('answered');
  run({ type: 'prompt', text: 'Is old work waiting?', now: 8 });
  run({ type: 'start', turnId: 'e' });
  run({ type: 'complete', turnId: 'e', answer: '', now: 9, aborted: true });
  run({ type: 'prompt', text: 'Build the panel', now: 10 });
  run({ type: 'start', turnId: 'f' });
  run({ type: 'complete', turnId: 'f', answer: 'The panel is built.', now: 11 });
  expect(s.items[3]!.state).toBe('interrupted');
});
test('recovery keeps the final answer, continuation and interruption', () => {
  const u = (text: string) => ({ role: 'user' as const, text });
  const a = (text: string) => ({ role: 'assistant' as const, text });
  const items = extract([u('What happened?'), a('Progress is ongoing.'), u('<task-notification>done</task-notification>'), a('The work finished successfully.'), u('Is it ready?'), u('[Request interrupted by user]')]);
  expect(items[0]!.replies.map(r => r.gist)).toEqual([['Progress is ongoing.']]);
  expect(items[0]!.seenRev).toBe(0);
  expect(items[1]!.state).toBe('interrupted');
});
test('rows use wrapped content for three widths', () => {
  const v: View = { sessionId: 'x', items: [{ id: 1, question: 'Is this question wrapped over multiple lines in a narrow panel?', askedMs: 0, state: 'answered', replies: [{ kind: 'answer', gist: ['The answer is complete and covers all the relevant information.'], atMs: 0 }], rev: 1, seenRev: 0 }], selectedId: null, expandedId: null, pendingStarts: [], thread: [], nowMs: 0, isFocused: true, notSaved: false };
  expect([38, 60, 100].map(w => rowsFor(v, w))).toEqual([14, 13, 10]);
});
test('folded prompts recover against the same final reply', () => {
  const items = extract([{ role: 'user', text: 'Is the render complete?' }, { role: 'user', text: 'Why did it take so long?' }, { role: 'assistant', text: 'The render finished after a long queue.' }]);
  expect(items.map(i => i.state)).toEqual(['answered', 'answered']);
  expect(items.map(i => i.replies[0]?.gist[0])).toEqual(['The render finished after a long queue.', 'The render finished after a long queue.']);
});
test('interruption preserves substantive text beside a tool', () => {
  const items = extract([{ role: 'user', text: 'Is it complete?' }, { role: 'assistant', text: 'The work is still running.', toolUses: [{}] }, { role: 'user', text: '[Request interrupted by user]' }]);
  expect(items[0]!.state).toBe('interrupted');
  expect(items[0]!.replies[0]!.kind).toBe('partial');
});
test('identifiers, links and paths do not survive a gist', () => {
  const g = gistOf(`The report at ${sampleHome}/report.md and docs/file.ts:32 is ready with ${sampleUuid} and abc123456.`).join(' ');
  expect(g).not.toMatch(/\/home|abc123456/);
  for (const part of sampleUuid.split('-')) expect(g).not.toContain(part);
});
test('synthetic assistant messages do not answer live or recovered questions', () => {
  for (const answer of ['', 'No response requested.', 'API Error: unavailable', 'Prompt is too long for this model', '[Request interrupted by user]', 'Request interrupted by user']) {
    let state = initial('synthetic');
    state = reduce(state, { type: 'prompt', text: 'Is it done?', now: 1 });
    state = reduce(state, { type: 'start', turnId: 'one' });
    state = reduce(state, { type: 'complete', turnId: 'one', answer, now: 2 });
    expect(state.items[0]?.state).toBe('waiting');
    const failed = /^(?:API Error|Prompt is too long|\[Request interrupted|Request interrupted by user)/.test(answer);
    expect(extract([{role:'user', text:'Is it done?'}, {role:'assistant', text:answer}])[0]?.state)
      .toBe(failed ? 'interrupted' : 'waiting');
  }
});
test('recovery ignores injected user rows', () => {
  const injected = [
    'This session is being continued from a previous conversation. What happened?',
    'Base directory for this skill: /tmp. What now?',
    '<command-name>What is this?</command-name>',
    '<local-command>What is this?</local-command>',
    'Caveat: What happened?',
    '# Brief\n' + 'What is this? '.repeat(200),
  ];
  for (const text of injected)
    expect(extract([{ role: 'user', text }])).toEqual([]);
});
test('side agent notes do not create questions or interrupt the active thread', () => {
  const notes = [
    'Here is a note offered by a side agent: Why did it fail?',
    '  hErE Is A NoTe OfFeReD By A SiDe AgEnT: Is this ready?',
  ];
  for (const text of notes) {
    let state = initial('side-note');
    state = reduce(state, { type: 'prompt', text: 'Is the original task ready?', origin: 'composer', now: 1 });
    state = reduce(state, { type: 'start', turnId: 'one' });
    state = reduce(state, { type: 'complete', turnId: 'one', answer: 'The original task is ready.', now: 2 });
    const before = state;
    state = reduce(state, { type: 'prompt', text, origin: 'composer', now: 3 });
    expect(state).toEqual(before);
    state = reduce(state, { type: 'start', turnId: 'two' });
    state = reduce(state, { type: 'complete', turnId: 'two', answer: 'The background update is complete.', now: 4 });
    expect(state.items).toHaveLength(1);
    expect(state.items[0]!.replies).toHaveLength(1);
    const recovered = extract([
      { role: 'user', text: 'Is the original task ready?' },
      { role: 'assistant', text: 'The original task is ready.' },
      { role: 'user', text, origin: 'task-notification' },
      { role: 'assistant', text: 'The background update is complete.' },
    ]);
    expect(recovered).toHaveLength(1);
    expect(recovered[0]!.question).toBe('Is the original task ready?');
  }
});
test('imperative clauses do not masquerade as questions', () => {
  const imperatives = ['Do the puzzle, then turn the page.', 'do not fold the card.', "don't fold the card.", 'When done open a new document.', 'When the timer chimes, remove the tray.', 'Where needed, fix it.', 'Do the task.'];
  for (const text of imperatives)
    expect([text, isQuestion(text)]).toEqual([text, false]);
  const questions = ['Is deployment complete.', 'Can automation run the task.', 'is it ready', 'can you check', 'do we know', 'does automation work', 'did deployment finish', "don't we know", "can't you check", 'when is it ready', 'where can I find it', 'kun je kijken', 'heb je bewijs', 'is het klaar', 'werkt het', 'zijn er problemen', 'weet je dit', 'kan het', 'moet ik wachten'];
  for (const text of questions)
    expect([text, isQuestion(text)]).toEqual([text, true]);
});
test('long excerpts remove code, quotations, list markers and pasted briefs', () => {
  const prompt = 'Context '.repeat(90) + '\n> Why is quoted text visible?\n```\nWhat is code?\n```\n`Where is inline code?`\n"' + 'What is quoted material? '.repeat(4) + '"\n- Why is the backup slow?\n1. What is the status?';
  expect(isQuestion(prompt)).toBe(true);
  expect(isQuestion('# Brief\n' + 'Please build the panel. '.repeat(100))).toBe(false);
});
test('gist handles list labels and Result variants', () => {
  expect(gistOf('Introduction to the following list:\n**1. Ferns (sample plot 21)**\n1. the first useful sentence.\n2. the second useful sentence.')).toEqual(['The first useful sentence.', 'The second useful sentence.']);
  expect(gistOf('**Result: the first sentence works. the second sentence works.**')).toEqual(['The first sentence works.', 'The second sentence works.']);
  expect(gistOf('**Result:**\nthe first sentence works. The second sentence works.')).toEqual(['The first sentence works.', 'The second sentence works.']);
});
test('gist omits short bold labels after the lead while retaining substantive lines', () => {
  expect(gistOf('The setup is ready.\n**Sample Layout (current)**\n- **TABS vs SPACES.**\nThe next step is available.'))
    .toEqual(['The setup is ready.', 'The next step is available.']);
  expect(gistOf('The setup is ready.\n1. __Three word label.__\nA useful update remains here.'))
    .toEqual(['The setup is ready.', 'A useful update remains here.']);
  expect(gistOf('**A complete result.**\nAnother useful sentence follows.'))
    .toEqual(['A complete result.', 'Another useful sentence follows.']);
  expect(gistOf('The setup is ready.\nSample Typeface (current).'))
    .toEqual(['The setup is ready.', 'Sample Typeface (current).']);
});

test('numbers, abbreviations and short result leads survive gists', () => {
  const values = ['The paper moon spun 2.5 times while the Lantern Moth simulator ran version 3.8.1.', 'Use e.g. the cache. Use i.e. the backup.', 'The fee is €3.50 per ticket.', 'It finished at 10:30 this morning without errors.', 'The import loaded 1500000 rows.', 'The A/B test is running.', 'The appointment is at 10.30 uur today.'];
  for (const value of values) expect(gistOf(value).join(' ')).toBe(value);
  expect(gistOf('**Result:** No.')).toEqual(['No.']);
  expect(gistOf('**Resultaat:** Nee, nog niet.')).toEqual(['Nee, nog niet.']);
});
test('queued starts match text and folded questions join the running turn', () => {
  let s = initial('s'); const run = (e: Event) => { s = reduce(s, e); };
  run({type:'prompt', text:'Is the first ready?', now:1});
  run({type:'prompt', text:'<task-notification>done</task-notification>', origin:'task-notification', now:2});
  run({type:'start', turnId:'a', text:'Is the first ready?', now:3});
  run({type:'prompt', text:'Why is it slow?', turnId:'a', now:4});
  run({type:'complete', turnId:'a', answer:'The first task is ready.', now:5});
  expect(s.items.map(i => i.state)).toEqual(['answered', 'answered']);
});
test('recovery folds tool progress and records notification update', () => {
  const items = extract([{role:'user',text:'Is it ready?'},{role:'assistant',text:'Checking now.',toolUses:[{}]},{role:'user',text:'Why is it slow?'},{role:'assistant',text:'The final result is ready for the complete review.'},{role:'user',text:'<task-notification>done</task-notification>'},{role:'assistant',text:'The background check also finished successfully for the review.'}]);
  expect(items.map(i => i.replies.map(r => r.kind))).toEqual([['answer'],['answer']]);
  expect(items[1]!.replies[0]!.text).toContain('final result');
});
test('acknowledgment after interruption resumes the old question', () => {
  let s = initial('s'); const run = (e: Event) => { s = reduce(s,e); };
  run({type:'prompt',text:'Is it ready?',now:1}); run({type:'start',turnId:'a'}); run({type:'complete',turnId:'a',answer:'',now:2,aborted:true});
  run({type:'prompt',text:'ga verder',now:3}); run({type:'start',turnId:'b'}); run({type:'complete',turnId:'b',answer:'The work is now fully complete.',now:4});
  expect(s.items[0]!.state).toBe('answered');
});
test('long dictated clauses use the same detection and excerpt rules', () => {
  const text = 'Context and background information. '.repeat(60) + 'Does the backup still run. More background follows.';
  expect(isQuestion(text)).toBe(true);
  for (const text of ['Have a look at this', 'Have fun today', 'Zijn laptop is kapot', 'Might be worth trying', 'May be worth trying']) expect(isQuestion(text)).toBe(false);
});
test('reply retention keeps the original answer and five newest updates', () => {
  let s = initial('history');
  s = reduce(s,{type:'prompt',text:'Is it ready?',now:1});
  s = reduce(s,{type:'start',turnId:'a'});
  s = reduce(s,{type:'tool',tool:'Agent', toolId:'updates'});
  s = reduce(s,{type:'complete',turnId:'a',answer:'The original answer is ready and the work has finished.',now:2});
  for (let n = 0; n < 8; n++) {
    s = reduce(s,{type:'prompt',text:'<tool-use-id>updates</tool-use-id>',origin:'task-notification',now:n+3});
    s = reduce(s,{type:'start',turnId:`update-${n}`});
    s = reduce(s,{type:'complete',turnId:`update-${n}`,answer:`Update ${n}: the complete background verification has finished successfully.`,now:n+3});
  }
  expect(s.items[0]!.replies.map(r => r.atMs)).toEqual([2,3,4,5,6,7,8,9,10]);
  expect(compact(s).items[0]!.replies.map(r => r.atMs)).toEqual([2,6,7,8,9,10]);
});
test('full question is stored without a cap', () => {
  const text = 'Context '.repeat(800) + 'Is it ready?';
  const s = reduce(initial('q'),{type:'prompt',text,now:1});
  expect(s.items[0]!.question).toBe(text.trim());
});

test('short updates stay hidden after their text is discarded', () => {
  let s = initial('s');
  s = reduce(s,{type:'prompt',text:'Is it ready?',now:1});
  s = reduce(s,{type:'start',turnId:'a'});
  s = reduce(s,{type:'tool',tool:'Agent', toolId:'updates'});
  s = reduce(s,{type:'complete',turnId:'a',answer:'The original work is complete.',now:2});
  s = reduce(s,{type:'prompt',text:'<tool-use-id>updates</tool-use-id>',origin:'task-notification',now:3});
  s = reduce(s,{type:'start',turnId:'b'});
  s = reduce(s,{type:'complete',turnId:'b',answer:'OK.',now:3});
  delete s.items[0]!.replies[1]!.text;
  expect(cardUpdate(s.items[0]!)).toBeUndefined();
});

test('spoken prefaces, short answers, quoted phrases and paths', () => {
  for (const text of ['Okay why did it fail', 'may I proceed', 'may we proceed', 'might I proceed'])
    expect(isQuestion(text)).toBe(true);
  for (const text of ['Build a page with an Explain button.', 'Use "explain this" as a label.',
    'The text says `leg uit`.', 'We should explain the result.']) expect(isQuestion(text)).toBe(false);
  for (const text of ['Yes.', 'No.', 'Not yet.', 'Klaar.']) expect(gistOf(text)).toEqual([text]);
  const windowsHome = ['C:', 'Users', 'fixture-user'].join('\\');
  const networkPath = ['', '', 'fixture-server', 'sample-share', 'fixture.txt'].join('\\');
  const gist = gistOf(`The files \`/tmp\` and \`${sampleHome}\` and ${windowsHome} and ${networkPath} are removed.`).join(' ');
  expect(gist).not.toMatch(/\/tmp|\/home|Users|server/);
});
test('recovery chooses the last substantive reply before a new question', () => {
  const items = extract([{ role:'user', text:'Why did it fail?' },
    { role:'assistant', text:'I will check the logs.' },
    { role:'assistant', text:'Checking.', toolUses:[{id:'toolu_1', tool:'Agent'}] },
    { role:'assistant', text:'The service failed because the disk was full.' }]);
  expect(items[0]!.replies[0]!.text).toBe('The service failed because the disk was full.');
});
test('notification provenance survives interleaved turns', () => {
  let s = initial('s');
  const run = (e: Event) => { s = reduce(s, e); };
  run({type:'prompt', text:'Is Q1 ready?', now:1, origin:'bridge'});
  run({type:'start', turnId:'one'});
  run({type:'tool', tool:'Agent', toolId:'toolu_1'});
  run({type:'complete', turnId:'one', answer:'The first task has started successfully.', now:2});
  run({type:'prompt', text:'Is Q2 ready?', now:3, origin:'composer'});
  run({type:'start', turnId:'two'});
  run({type:'complete', turnId:'two', answer:'The second task is complete successfully.', now:4});
  run({type:'prompt', text:'/my-answers', command:true, origin:'composer', now:5});
  run({type:'prompt', text:'<tool-use-id>toolu_1</tool-use-id>', origin:'task-notification', now:105});
  run({type:'start', turnId:'three', text:'<tool-use-id>toolu_1</tool-use-id>'});
  run({type:'complete', turnId:'three', answer:'The first background task has completed successfully.', now:106});
  expect(s.items.map(item => item.replies.length)).toEqual([2,1]);
});
test('recovered tool IDs point to the originating question across intervening turns', () => {
  const items = extract([
    {role:'user',text:'Is the first task ready?',origin:{kind:'composer'}},
    {role:'assistant',text:'The first task has started.',toolUses:[{id:'toolu_1', tool:'Agent'}]},
    {role:'assistant',text:'The first task is running.'},
    {role:'user',text:'Is the second task ready?',origin:{kind:'composer'}},
    {role:'assistant',text:'The second task is complete.'},
    {role:'user',text:'<task-notification><tool-use-id>toolu_1</tool-use-id></task-notification>',
      origin:{kind:'task-notification'}},
    {role:'assistant',text:'The first background task is now complete and verified.'},
  ]);
  expect(items.map(item => item.replies.length)).toEqual([2,1]);
  expect(items[0]!.replies[1]!.text).toContain('first background');
});
test('folded notifications add their originating questions to the running turn', () => {
  let s = initial('folded-notification');
  const run = (e: Event) => { s = reduce(s,e); };
  run({type:'prompt',text:'Is Q1 ready?',origin:'composer',now:1});
  run({type:'start',turnId:'one'});
  run({type:'tool',tool:'Agent', toolId:'toolu_1'});
  run({type:'complete',turnId:'one',answer:'The first task is running.',now:2});
  run({type:'prompt',text:'Is Q2 ready?',origin:'composer',now:3});
  run({type:'start',turnId:'two'});
  run({type:'prompt',text:'<tool-use-id>toolu_1</tool-use-id>',origin:'task-notification',turnId:'two',now:4});
  run({type:'complete',turnId:'two',answer:'Both tasks are complete and verified successfully.',now:5});
  expect(s.items.map(item => item.replies.map(reply => reply.kind))).toEqual([['answer','other-turn'],['answer']]);
  expect([s.items[0]!.state, s.items[0]!.rev]).toEqual(['answered', 2]);
  expect(s.items[1]!.replies[0]!.gist).toEqual(['Both tasks are complete and verified successfully.']);
});

test('storage budgets compact long texts and evict whole questions', () => {
  const question = 'x'.repeat(6000);
  const items = Array.from({length:300}, (_, n) => ({
    id:n + 1, question:question + n, askedMs:n, state:'answered' as const,
    replies:[], rev:0, seenRev:0,
  }));
  const session = initial('budget', items);
  const before = JSON.stringify(session);
  const compacted = compact(session, 20_000);
  expect(JSON.stringify(session)).toBe(before);
  expect(compacted.items.length < session.items.length).toBe(true);
  expect(compacted.olderDropped).toBe(true);
  expect(compacted.items[0]!.question).toBe(question.slice(0, 160));
  expect(new TextEncoder().encode(JSON.stringify(compacted)).length <= 1_000_000).toBe(true);
  const history = initial('history', [{id:1,question:'Is it ready?',askedMs:1,
    state:'answered',rev:2,seenRev:2,replies:[
      {kind:'answer',text:'Answer '.repeat(40_000),gist:['Answer.'],atMs:1},
      {kind:'update',text:'Update '.repeat(200_000),gist:['Update.'],atMs:2},
    ]}]);
  const compactedHistory = compact(history);
  expect(compactedHistory.items[0]!.replies[0]!.text).toBeUndefined();
  expect(compactedHistory.items[0]!.replies[1]!.text).toBeUndefined();
  expect(history.items[0]!.replies[1]!.text).toBeDefined();
});


test('commands never target questions, regardless of delay', () => {
  for (const delay of [0, 1500, 90000]) {
    let s = reduce(initial('command'), {type:'prompt', text:'Is it ready?', now:1});
    s = reduce(s, {type:'start', turnId:'a', now:2});
    s = reduce(s, {type:'complete', turnId:'a', answer:'', aborted:true, now:3});
    s = reduce(s, {type:'prompt', text:'/skill', command:true, now:4});
    s = reduce(s, {type:'start', turnId:'b', now:4 + delay});
    s = reduce(s, {type:'complete', turnId:'b', answer:'Command completed.', now:5 + delay});
    expect(s.items[0]!.state).toBe('interrupted');
    expect(s.thread).toEqual([]);
  }
});

test('detection honors origins, bare words, scoped phrases and preserved excerpts', () => {
  for (const q of ['why', 'how?', 'what', 'waarom', 'hoe', 'wat', 'hoezo', 'please figure out the cause', '<value> why is this wrong?']) expect(isQuestion(q)).toBe(true);
  expect(isQuestion('update the status of the deploy')).toBe(false);
  expect(isQuestion('update the plan to find out later')).toBe(false);
  const long = '# Investigation\n' + 'context '.repeat(300) + '\nWhy is "the option" and `some_code` broken?';
  expect(extract([{role:'user',text:long}])).toHaveLength(0);
  expect(extract([{role:'user',text:long,origin:'composer'}])).toHaveLength(1);
});

test('chained tools preserve question provenance through continuation turns', () => {
  let s = initial('chain');
  const run = (event:Event) => { s = reduce(s,event); };
  run({type:'prompt',text:'Is the first task ready?',origin:'composer',now:1});
  run({type:'start',turnId:'a'}); run({type:'tool',tool:'Agent', toolId:'A'});
  run({type:'complete',turnId:'a',answer:'The first task is running.',now:2});
  run({type:'prompt',text:'Is the second task ready?',origin:'composer',now:3});
  run({type:'start',turnId:'other'}); run({type:'complete',turnId:'other',answer:'The second task is ready.',now:4});
  run({type:'prompt',text:'<task-notification><tool-use-id>A</tool-use-id></task-notification>',origin:'task-notification',now:5});
  run({type:'start',turnId:'b'}); run({type:'tool',tool:'Agent', toolId:'B'});
  run({type:'complete',turnId:'b',answer:'The first task is still progressing with further verification.',now:6});
  run({type:'prompt',text:'<task-notification><tool-use-id>B</tool-use-id></task-notification>',origin:'task-notification',now:7});
  run({type:'start',turnId:'c'}); run({type:'complete',turnId:'c',answer:'The first task has completed with all checks passing.',now:8});
  expect(s.toolItems?.B).toEqual([1]);
  expect(s.items[0]!.replies.at(-1)!.text).toContain('all checks passing');
  expect(s.items[1]!.replies).toHaveLength(1);
});

test('Error explanations are answers', () => {
  const items = extract([{role:'user',text:'Why did it fail?'},{role:'assistant',text:'Error: the fixture timed out during the run.'}]);
  expect(items[0]!.state).toBe('answered');
});


test('rowsFor returns all rows for many cards', () => {
  const view: View = {...initial('many'), items:Array.from({length:50}, (_,i) => ({id:i+1,question:'Is this detailed question and its full explanation ready for the next important review meeting?',askedMs:0,state:'waiting' as const,replies:[],rev:0,seenRev:0})),nowMs:0,isFocused:true,notSaved:false};
  expect(rowsFor(view,39)).toBeGreaterThan(300);
});


test('dictated adverbs and have imperatives', () => {
  for (const question of ['When exactly will it finish', 'Have you run the tests', 'Has the deploy finished'])
    expect(isQuestion(question)).toBe(true);
  expect(isQuestion('Have the printer run the test')).toBe(false);
});

test('gist retains commands and phrases but removes root paths and code', () => {
  const usersRoot = ['', 'Users'].join('/');
  const gist = gistOf(`Use \`${usersRoot}\` and \`/tmp\` and \`return true\` with \`/save-draft\` and \`/sample:show\` and \`dark mode\` today.`).join(' ');
  for (const unwanted of [usersRoot, '/tmp', 'return true']) expect(gist).not.toContain(unwanted);
  for (const wanted of ['/save-draft', '/sample:show', 'dark mode']) expect(gist).toContain(wanted);
});

test('rebuild marks all answers unread', () => {
  const items = extract([
    {role:'user',text:'Is the first ready?'}, {role:'assistant',text:'The first is ready.'},
    {role:'user',text:'Is the second ready?'}, {role:'assistant',text:'The second is ready.'},
    {role:'user',text:'<task-notification>done</task-notification>'},
    {role:'assistant',text:'The second task is fully complete and verified.'},
  ]);
  expect(items.map(item => [item.rev,item.seenRev])).toEqual([[1,0],[1,0]]);
});

test('command turn leaves interrupted question untouched', () => {
  let s = initial('command');
  s = reduce(s,{type:'prompt',text:'Is the task ready?',now:1});
  s = reduce(s,{type:'start',turnId:'first',now:1});
  s = reduce(s,{type:'complete',turnId:'first',answer:'',now:2,aborted:true});
  s = reduce(s,{type:'prompt',text:'/some-skill',command:true,now:3});
  s = reduce(s,{type:'start',turnId:'command',now:103});
  s = reduce(s,{type:'complete',turnId:'command',answer:'The skill completed successfully.',now:104});
  expect(s.items[0]!.state).toBe('interrupted');
  expect(s.items[0]!.replies).toHaveLength(0);
});

test('question rows preserve line breaks and the full long question', () => {
  const question = 'Is this ready?\n\n\n' + 'long '.repeat(140) + 'END';
  const v: View = {...initial('lines'),items:[{id:1,question,askedMs:0,state:'waiting',
    replies:[],rev:0,seenRev:0}],nowMs:0,isFocused:true,notSaved:false};
  expect(title(v.items[0]!,v)).toContain('long '.repeat(140) + 'END');
  expect(title(v.items[0]!,v)).toContain('ready?\n\nlong');
  expect(rowsFor(v,38)).toBeGreaterThan(rowsFor(v,100));
});

test('substantive short updates appear while acknowledgments stay hidden', () => {
  let s = reduce(initial('s'), {type:'prompt', text:'Did deployment succeed?', now:1});
  s = reduce(s, {type:'start', turnId:'a'});
  s = reduce(s, {type:'tool', tool:'Agent', toolId:'updates'});
  s = reduce(s, {type:'complete', turnId:'a', answer:'The deployment is running.', now:2});
  s = reduce(s, {type:'prompt', text:'<tool-use-id>updates</tool-use-id>', origin:'task-notification', now:3});
  s = reduce(s, {type:'start', turnId:'b'});
  s = reduce(s, {type:'complete', turnId:'b', answer:'No. The deployment failed.', now:3});
  expect(cardUpdate(s.items[0]!)?.text).toBe('No. The deployment failed.');
  expect(s.items[0]!.rev).toBe(2);
  s = reduce(s, {type:'prompt', text:'<tool-use-id>updates</tool-use-id>', origin:'task-notification', now:4});
  s = reduce(s, {type:'start', turnId:'c'});
  s = reduce(s, {type:'complete', turnId:'c', answer:'OK.', now:4});
  expect(s.items[0]!.rev).toBe(2);
  expect(cardUpdate(s.items[0]!)?.text).toBe('No. The deployment failed.');
});
test('only explicit continuation resumes interrupted questions', () => {
  let s = reduce(initial('s'), {type:'prompt', text:'What caused the outage?', now:1});
  s = reduce(s, {type:'start', turnId:'a'});
  s = reduce(s, {type:'complete', turnId:'a', answer:'', now:2, aborted:true});
  s = reduce(s, {type:'prompt', text:'Create the release notes.', now:3});
  s = reduce(s, {type:'start', turnId:'b'});
  s = reduce(s, {type:'complete', turnId:'b', answer:'Release notes are ready.', now:4});
  expect(s.items[0]!.state).toBe('interrupted');
  s = reduce(s, {type:'prompt', text:'go ahead', now:5});
  s = reduce(s, {type:'start', turnId:'c'});
  s = reduce(s, {type:'complete', turnId:'c', answer:'The outage was caused by a full disk.', now:6});
  expect(s.items[0]!.state).toBe('interrupted');
  expect(s.items[0]!.replies).toEqual([]);
});
test('long question and reply retain full live text and saved fingerprints', () => {
  let s = reduce(initial('s'), {type:'prompt', text:'Is it ready? ' + 'x'.repeat(1_100_000), now:1});
  s = reduce(s, {type:'start', turnId:'a'});
  s = reduce(s, {type:'complete', turnId:'a', answer:'The task failed. ' + 'x'.repeat(110_000), now:2});
  const result = compact(s);
  expect(result.items).toHaveLength(1);
  expect(result.items[0]!.question.length).toBe(160);
  expect(result.items[0]!.qdigest).toBe(digest(s.items[0]!.question));
  expect(result.items[0]!.replies[0]!.text).toBeUndefined();
  expect(result.items[0]!.replies[0]!.digest).toBe(digest(s.items[0]!.replies[0]!.text!));
  expect(s.items[0]!.question.length).toBeGreaterThan(1_000_000);
  expect(s.items[0]!.replies[0]!.text!.length).toBeGreaterThan(100_000);
  expect(result.items[0]!.replies[0]!.gist[0]).toBe('The task failed.');
});
test('dictated comma questions and code-free gists', () => {
  for (const text of ['the deploy failed, why', 'en de backup, hoe zit dat', 'the task failed, waarom'])
    expect(isQuestion(text)).toBe(true);
  const gist = gistOf('The report (/tmp/foo) at key=/var/log is ready.\nconst x = 1;\n```\nsecret code');
  expect(gist.join(' ')).not.toMatch(/tmp|var|const|secret/);
});


test('rebuild keeps command output between questions in its own turn', () => {
  const state = extractState([
    {role:'user',text:'Why did the first fail?'}, {role:'assistant',text:'The first disk failed.'},
    {role:'user',text:'/some-command'}, {role:'assistant',text:'Command output.'},
    {role:'user',text:'Why did the second fail?'}, {role:'assistant',text:'The second disk failed.'},
  ]);
  expect(state.items.map(item => item.replies[0]?.text)).toEqual(['The first disk failed.', 'The second disk failed.']);
  expect(state.items.map(item => item.state)).toEqual(['answered', 'answered']);
  expect(state.pendingStarts).toEqual([]);
});

test('unknown starts and unmapped notifications cannot attach answers', () => {
  for (const origin of ['other', 'task-notification', undefined]) {
    let state = reduce(initial('unknown'), {type:'prompt',text:'Is the task ready?',now:1});
    state = reduce(state, {type:'start',turnId:'first'});
    state = reduce(state, {type:'complete',turnId:'first',answer:'',now:2,aborted:true});
    if (origin) state = reduce(state, {type:'prompt',text:'<tool-use-id>unknown</tool-use-id>',origin,now:3});
    state = reduce(state, {type:'start',turnId:'unknown'});
    state = reduce(state, {type:'complete',turnId:'unknown',answer:'An unrelated reply.',now:4});
    expect(state.items[0]!.state).toBe('interrupted');
    expect(state.items[0]!.replies).toHaveLength(0);
  }
});

test('human origin classifier is shared by live and rebuild', () => {
  for (const origin of [undefined, 'composer', 'bridge', 'slack-ping', 'sdk', 'human', 'other']) {
    const live = reduce(initial('origins'), {type:'prompt',text:'Is the task ready?',origin,now:1});
    const rebuilt = extract([{role:'user',text:'Is the task ready?',origin}]);
    expect(live.items.length).toBe(isHumanOrigin(origin) ? 1 : 0);
    expect(rebuilt.length).toBe(live.items.length);
  }
  expect(isHumanOrigin('sdk')).toBe(false);
  expect(reduce(initial('meta'), {type:'prompt',text:'Is it ready?',meta:true,now:1}).items).toHaveLength(0);
});

test('transcript human origin restores an answered question', () => {
  const prompt = {role:'user' as const, text:'Is the backup done?', origin:{kind:'human'}};
  expect(isHuman(prompt)).toBe(true);
  const state = extractState([prompt, {role:'assistant', text:'The backup is done.'}]);
  expect(state.items).toHaveLength(1);
  expect(state.items[0]!.question).toBe('Is the backup done?');
  expect(state.items[0]!.state).toBe('answered');
  expect(state.items[0]!.replies[0]!.text).toBe('The backup is done.');
});

test('reconcile recovers unique retained unanswered items without reviving duplicates or evictions', () => {
  const transcript = extractState([
    {role:'user',text:'Is the stale task ready?'}, {role:'assistant',text:'The stale task is complete.'},
    {role:'user',text:'Is the duplicate ready?'}, {role:'assistant',text:'The first duplicate is complete.'},
    {role:'user',text:'Is the duplicate ready?'}, {role:'assistant',text:'The second duplicate is complete.'},
    {role:'user',text:'Is the evicted task ready?'}, {role:'assistant',text:'The evicted task is complete.'},
  ]);
  let stored = initial('reconcile');
  for (const text of ['Is the stale task ready?', 'Is the duplicate ready?'])
    stored = reduce(stored, {type:'prompt',text,now:1});
  stored.items[0]!.state = 'interrupted';
  const result = reconcileAnswers(stored, transcript);
  expect(result.items.map(item => item.state)).toEqual(['answered','waiting']);
  expect(result.items[0]!.replies[0]!.text).toBe('The stale task is complete.');
  expect([result.items[0]!.rev,result.items[0]!.seenRev]).toEqual([1,0]);
  expect(result.items).toHaveLength(2);
  const duplicates = {...stored, items:[...stored.items, {...stored.items[0]!,id:3}]};
  expect(reconcileAnswers(duplicates, transcript).items[0]!.state).toBe('interrupted');
});

test('code and path updates are visible and interrupted items count as waiting', () => {
  let state = reduce(initial('update'), {type:'prompt',text:'Is the work ready?',now:1});
  state = reduce(state, {type:'start',turnId:'first'});
  state = reduce(state, {type:'tool',tool:'Agent', toolId:'update'});
  state = reduce(state, {type:'complete',turnId:'first',answer:'The work is running.',now:2});
  for (const [index, answer] of ['```\nconst x = 1;\n```', `${sampleHome}/file.ts`].entries()) {
    state = reduce(state, {type:'prompt',text:'<tool-use-id>update</tool-use-id>',origin:'task-notification',now:3});
    state = reduce(state, {type:'start',turnId:`update-${index}`});
    state = reduce(state, {type:'complete',turnId:`update-${index}`,answer,now:4});
    expect(cardUpdate(state.items[0]!)?.gist).toEqual(['New reply: press e to read it.']);
    expect(state.items[0]!.rev).toBe(index + 2);
  }
  state = reduce(state, {type:'prompt',text:'Is another task ready?',now:5});
  state = reduce(state, {type:'start',turnId:'second'});
  state = reduce(state, {type:'complete',turnId:'second',answer:'',now:6,aborted:true});
  const view = {...state,nowMs:0,isFocused:false,notSaved:false};
  expect(counts(view).waiting).toBe(1);
});


test('reconciliation does not mistake tool progress for a final answer', () => {
  const stored = reduce(initial('pending'), {type:'prompt',text:'Is the job ready?',now:1});
  const transcript = extractState([{role:'user',text:'Is the job ready?'},
    {role:'assistant',text:'The job is still running.',toolUses:[{id:'tool', tool:'Agent'}]}]);
  expect(reconcileAnswers(stored, transcript).items[0]!.state).toBe('waiting');
});

test('recovery folds injected rows and separates a synthetic non-answer', () => {
  for (const row of [
    {role:'user' as const, text:'Base directory for this skill: /example', isMeta:true},
    {role:'user' as const, text:'<task-notification><tool-use-id>one</tool-use-id></task-notification>'},
  ]) {
    const items = extract([
      {role:'user', text:'Is the task ready?'},
      {role:'assistant', text:'Checking.', toolUses:[{id:'one', tool:'Agent'}]},
      row,
      {role:'assistant', text:'The task is complete.'},
    ]);
    expect(items[0]!.state).toBe('answered');
    expect(items[0]!.replies.at(-1)!.text).toBe('The task is complete.');
  }
  for (const nonanswer of ['No response requested.', 'API Error: unavailable', '']) {
    const items = extract([
      {role:'user', text:'Is the first task ready?'}, {role:'assistant', text:nonanswer},
      {role:'user', text:'Is the second task ready?'}, {role:'assistant', text:'The second task is ready.'},
    ]);
    expect(items.map(item => item.state)).toEqual(['interrupted', 'answered']);
    expect(items[0]!.replies).toEqual([]);
  }
});

test('queue matching uses id, exact text and an unambiguous empty start', () => {
  let state = initial('queue');
  state = reduceActual(state, {type:'prompt', text:'Is the old task ready?', now:1, turnId:'old'});
  state = reduceActual(state, {type:'start', turnId:'old', text:'different text', now:700_000});
  state = reduceActual(state, {type:'complete', turnId:'old', answer:'The old task is ready.', now:700_001});
  state = reduceActual(state, {type:'prompt', text:'Is the new task ready?', now:700_002});
  state = reduceActual(state, {type:'start', turnId:'new', text:'Is the new task ready? context', now:700_003});
  state = reduceActual(state, {type:'complete', turnId:'new', answer:'The new task is ready.', now:700_004});
  state = reduceActual(state, {type:'prompt', text:'Is the third task ready?', now:700_005});
  state = reduceActual(state, {type:'start', turnId:'third', text:'', now:700_006});
  state = reduceActual(state, {type:'complete', turnId:'third', answer:'The third task is ready.', now:700_007});
  expect(state.items.map(item => item.state)).toEqual(['answered', 'waiting', 'waiting']);
});

test('a stale question does not match an empty turn start', () => {
  let state = reduceActual(initial('stale-empty'), {type:'prompt', text:'Is the stale task ready?', now:1});
  state = reduceActual(state, {type:'start', turnId:'stale', text:'', now:60_001});
  state = reduceActual(state, {type:'complete', turnId:'stale', answer:'Too late.', now:60_002});
  expect(state.items.at(-1)!.state).toBe('waiting');
  expect(state.items.at(-1)!.replies).toEqual([]);
});

test('dictated do and modal clauses distinguish questions from instructions', () => {
  for (const text of ['Do the tests pass', 'Do these settings work', 'Will it work', 'Can the build run',
    'Tell me the result', 'Please let me know', 'Can you tell me', 'Kun je let me know',
    'Fix the issue and let me know'])
    expect([text, isQuestion(text)]).toEqual([text, true]);
  for (const text of ['Do the work', 'Will do.', 'Should be fine now, push it.', 'Can be removed.',
    'Fix the issue and tell me'])
    expect([text, isQuestion(text)]).toEqual([text, false]);
});

test('reconcile retains recovered answer and updates with monotonic revision', () => {
  const notification = '<task-notification><tool-use-id>one</tool-use-id></task-notification>';
  const transcript = extractState([
    {role:'user', text:'Is the task ready?'}, {role:'assistant', text:'Checking.', toolUses:[{id:'one', tool:'Agent'}]},
    {role:'assistant', text:'The task is ready.'}, {role:'user', text:notification},
    {role:'assistant', text:'The follow-up check is complete.'},
  ]);
  let stored = reduceActual(initial('s'), {type:'prompt', text:'Is the task ready?', now:1});
  stored.items[0]!.rev = 5;
  stored = reconcileAnswers(stored, transcript);
  expect(stored.items[0]!.replies.map(reply => reply.kind)).toEqual(['answer', 'update']);
  expect(stored.items[0]!.rev).toBeGreaterThan(5);
});


test('leaving an automatic selection marks it seen', () => {
  const state = initial('seen', [{id:1,question:'Is it ready?',askedMs:0,state:'answered',
    replies:[],rev:2,seenRev:0}]);
  markAutoSeen(state, 1);
  expect(state.items[0]!.seenRev).toBe(2);
  state.items[0]!.seenRev = 0;
  state.selectedId = 1;
  markAutoSeen(state, 1);
  expect(state.items[0]!.seenRev).toBe(0);
});

test('tools belong to primary and folded human targets, excluding folded notifications', () => {
  let state = initial('tool-primary');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is the earlier task ready?', now:1});
  run({type:'start', turnId:'earlier', text:'Is the earlier task ready?'});
  run({type:'tool', tool:'Agent', toolId:'earlier-tool'});
  run({type:'complete', turnId:'earlier', answer:'The task is still running.', now:2});
  run({type:'prompt', text:'Is the first task ready?', now:3});
  run({type:'start', turnId:'first', text:'Is the first task ready?'});
  run({type:'prompt', text:'Is the second task ready?', turnId:'first', now:4});
  run({type:'prompt', text:'<tool-use-id>earlier-tool</tool-use-id>', origin:'task-notification',
    turnId:'first', now:5});
  state = migrate(JSON.parse(JSON.stringify(state)), 'tool-primary')!;
  run({type:'tool', tool:'Agent', toolId:'new-tool'});
  expect(state.turnTargets).toEqual([2, 3]);
  expect(state.toolItems!['new-tool']).toEqual([2, 3]);
});

test('restored running turn preserves tool provenance for a later notification', () => {
  const saved = {
    ...initial('tool-reload', [{id:1, question:'Is the stored task ready?', askedMs:1,
      state:'waiting', replies:[], rev:0, seenRev:0}]),
    runningTurnId:'first', turnTargets:[1], thread:[1],
  };
  const restored = migrate(JSON.parse(JSON.stringify(saved)), 'tool-reload');
  expect(restored).toBeDefined();
  expect(restored).not.toBeNull();
  let state = reconcileAnswers(restored!, extractState([]));
  state = reduceActual(state, {type:'tool', tool:'Agent', toolId:'reload-tool'});
  state = reduceActual(state, {type:'complete', turnId:'first', answer:"I'll report when it finishes.", now:2});
  expect(state.items[0]!.state).toBe('answered');
  const notification = '<task-notification><tool-use-id>reload-tool</tool-use-id></task-notification>';
  state = reduceActual(state, {type:'prompt', text:notification, origin:'task-notification', now:3});
  state = reduceActual(state, {type:'start', turnId:'second', text:notification, now:4});
  state = reduceActual(state, {type:'complete', turnId:'second', answer:'The stored task is ready.', now:5});
  expect(state.items[0]!.state).toBe('answered');
  expect(state.items[0]!.replies.at(-1)!.gist).toEqual(['The stored task is ready.']);
});


test('narrow progress and dictated questions avoid false attribution', () => {
  for (const answer of ['No jobs are running.',
    'It is waiting on DNS propagation; nothing to do on our side.']) {
    let state = reduce(initial('answer'), {type:'prompt', text:'Why is it delayed?', now:1});
    state = reduce(state, {type:'start', turnId:'one'});
    state = reduce(state, {type:'complete', turnId:'one', answer, now:2});
    expect(state.items[0]!.state).toBe('answered');
  }
  for (const text of ['Do tests pass', 'Will deployment succeed']) expect(isQuestion(text)).toBe(true);
  for (const text of ['Have it rebuild the index', 'Did the migration, now deploy',
    'Was thinking we should deploy', 'Were wondering about it', 'Klopt ga door',
    'Werkt nu ga verder', 'Heb de PR gemerged', 'Hoe dan ook deploy het'])
    expect([text, isQuestion(text)]).toEqual([text, false]);
});

test('malformed nested persistence fields are normalized safely', () => {
  const value = {...initial('nested'), pendingStarts:[null], thread:['bad'], turnTargets:[null],
    toolItems:{bad:[null]}, items:[{id:1,question:'Is it ready?',askedMs:1,state:'waiting',
      rev:0,seenRev:0,replies:[],hiddenUpdates:[null]}]};
  const state = migrate(value, 'nested')!;
  expect([state.pendingStarts, state.thread, state.turnTargets, state.toolItems, state.items[0]!.hiddenUpdates])
    .toEqual([[], [], [], {}, []]);
  expect(reduceActual(state, {type:'prompt', text:'Can it run?', now:2}).items).toHaveLength(2);
});

test('turn matching prioritizes id and avoids ambiguous or stale fallback', () => {
  let state = initial('matching');
  state = reduceActual(state, {type:'prompt', text:'Is the first task ready?', now:1, turnId:'first'});
  state = reduceActual(state, {type:'prompt', text:'Is the second task ready?', now:2, turnId:'second'});
  state = reduceActual(state, {type:'start', turnId:'second', text:'Is the first task ready?', now:3});
  state = reduceActual(state, {type:'complete', turnId:'second', answer:'The second task is ready.', now:4});
  expect(state.items.map(item => item.state)).toEqual(['waiting', 'answered']);
  state = reduceActual(state, {type:'prompt', text:'Is another task ready?', now:5});
  state = reduceActual(state, {type:'prompt', text:'Is a third task ready?', now:6});
  state = reduceActual(state, {type:'start', turnId:'unknown', text:'unmatched', now:7});
  state = reduceActual(state, {type:'complete', turnId:'unknown', answer:'Unrelated answer.', now:8});
  expect(state.items.slice(2).map(item => item.state)).toEqual(['waiting', 'waiting']);
});

test('one recent pending entry matches only an empty start regardless of kind', () => {
  let state = reduceActual(initial('notification'), {type:'prompt', text:'Is the job ready?', now:1});
  state = reduceActual(state, {type:'start', turnId:'first', text:'Is the job ready?', now:2});
  state = reduceActual(state, {type:'tool', tool:'Agent', toolId:'job', now:3});
  state = reduceActual(state, {type:'complete', turnId:'first', answer:'Working in the background.', now:4});
  state = reduceActual(state, {type:'prompt', text:'<tool-use-id>job</tool-use-id>',
    origin:'task-notification', now:5});
  state = reduceActual(state, {type:'start', turnId:'second', text:'', now:6});
  expect(state.turnTargets).toEqual([1]);
  state = reduceActual(state, {type:'complete', turnId:'second', answer:'The job is ready.', now:7});
  expect(state.items[0]!.state).toBe('answered');
  for (const now of [60_000, -1]) {
    let stale = reduceActual(initial('stale'), {type:'prompt', text:'/command', command:true, now:0});
    stale = reduceActual(stale, {type:'start', turnId:'other', text:'different', now});
    expect(stale.pendingStarts).toHaveLength(1);
  }
  let human = reduceActual(initial('human'), {type:'prompt', text:'Is the task ready?', now:1});
  human = reduceActual(human, {type:'start', turnId:'other', text:'An unrelated turn', now:2});
  human = reduceActual(human, {type:'complete', turnId:'other', answer:'An unrelated answer.', now:3});
  expect([human.items[0]!.state, human.items[0]!.replies.length, human.pendingStarts.length])
    .toEqual(['waiting', 0, 1]);
  let command = reduceActual(initial('command'), {type:'prompt', text:'/command', command:true, now:0});
  command = reduceActual(command, {type:'start', turnId:'other', text:'different', now:59_999});
  expect(command.pendingStarts).toHaveLength(1);
});

test('unmatched starts clear threads while mapped notifications preserve them', () => {
  let state = reduce(initial('thread'), {type:'prompt', text:'Why did it fail?', now:1});
  state = reduce(state, {type:'start', turnId:'one'});
  state = reduce(state, {type:'tool', tool:'Agent', toolId:'job'});
  state = reduce(state, {type:'complete', turnId:'one', answer:'', now:2, aborted:true});
  state = reduce(state, {type:'prompt', text:'<tool-use-id>job</tool-use-id>', origin:'task-notification', now:3});
  state = reduce(state, {type:'start', turnId:'notification'});
  expect(state.thread).toEqual([1]);
  state = reduce(state, {type:'complete', turnId:'notification', answer:'', now:4});
  state = reduceActual(state, {type:'start', turnId:'unknown', text:'unmatched', now:5});
  expect(state.thread).toEqual([]);
});

test('engine tool summaries connect recovered notifications to the originating item', () => {
  const state = extractState([
    {role:'user', text:'Is the backup ready?'},
    {role:'assistant', text:'', toolUses:[{tool_use_id:'tool-1', tool:'Bash', input:{run_in_background:true}}]},
    {role:'user', text:'<task-notification><tool-use-id>tool-1</tool-use-id></task-notification>',
      origin:'task-notification'},
    {role:'assistant', text:'The backup is ready.'},
  ]);
  expect(state.items[0]!.state).toBe('answered');
  expect(state.items[0]!.replies.at(-1)!.text).toBe('The backup is ready.');
});

test('out of order pending prompts remain available until matched or expired', () => {
  let state = initial('pending');
  state = reduceActual(state, {type:'prompt', text:'Is the first task ready?', now:1});
  state = reduceActual(state, {type:'prompt', text:'Is the second task ready?', now:2});
  state = reduceActual(state, {type:'start', turnId:'b', text:'Is the second task ready?', now:3});
  state = reduceActual(state, {type:'complete', turnId:'b', answer:'The second task is ready.', now:4});
  state = reduceActual(state, {type:'start', turnId:'a', text:'Is the first task ready?', now:5});
  state = reduceActual(state, {type:'complete', turnId:'a', answer:'The first task is ready.', now:6});
  expect(state.items.map(item => item.state)).toEqual(['answered','answered']);
});

test('dictated free relatives and do imperatives are not questions', () => {
  for (const text of ['What I want you to do is fix the build.', 'What we need is a rollback.',
    'Which means you should push it.', 'Which is why we should wait.', 'Do this across all hosts',
    'Do updates for all mods', 'Do tasks one and two']) expect([text, isQuestion(text)]).toEqual([text, false]);
  for (const text of ['Does it work, or should I retry?', 'Do tests pass'])
    expect([text, isQuestion(text)]).toEqual([text, true]);
  expect(gistOf('The command `git push --force` is dangerous.').join(' ')).not.toContain('--force');
});


test('asked records migrate to answered and question-ending replies remain ordinary answers', () => {
  const raw = {...initial('migrate'), items:[{id:1, question:'Is it ready?', askedMs:1, state:'asked',
    asks:'Which one?', replies:[], rev:1, seenRev:0}]};
  const migrated = migrate(raw, 'migrate')!;
  expect(migrated.items[0]!.state).toBe('answered');
  expect('asks' in migrated.items[0]!).toBe(false);
  expect(migrate({...raw, schema:1}, 'migrate')).toBeNull();
  let state = reduce(initial('normal'), {type:'prompt', text:'Is it ready?', now:1});
  state = reduce(state, {type:'start', turnId:'a'});
  state = reduce(state, {type:'complete', turnId:'a', answer:'Which build?', now:2});
  state = reduce(state, {type:'prompt', text:'Build the panel.', now:3});
  state = reduce(state, {type:'start', turnId:'b'});
  state = reduce(state, {type:'complete', turnId:'b', answer:'Done.', now:4});
  expect(state.items[0]!.state).toBe('answered');
  expect(state.items[0]!.replies).toHaveLength(1);
});

test('unique text matches digest and length among different bodies with a shared head', () => {
  const head = 'shared head '.repeat(15);
  const answer = head + 'correct body';
  const other = head + 'another body';
  const third = head + 'missing body';
  expect(uniqueText([other, answer], head, digest(answer), answer.length)).toBe(answer);
  expect(uniqueText([other, third], head, digest(answer), answer.length)).toBeUndefined();
});

test('saved long text fingerprints recover only a unique exact candidate', () => {
  expect(digest('hello')).toBe('4f9f2cab');
  expect(digest('é')).toBe('1e9de8c1');
  const question = 'Is it ready? ' + 'q'.repeat(4100);
  const answer = 'Ready. ' + 'a'.repeat(2100);
  const other = answer.slice(0, 160) + 'b'.repeat(answer.length - 160);
  const live = initial('digest', [{id:1, question, askedMs:1, state:'answered', rev:1, seenRev:0,
    replies:[{kind:'answer', text:answer, gist:['Ready.'], atMs:1}]}]);
  live.pendingStarts.push({text:question,kind:'human',questionIds:[1],now:1});
  expect(compact(live).items[0]!.question).toBe(question.slice(0,160));
  const saved = compact(live, 1);
  expect(saved.pendingStarts[0]!.text).toBe(question.slice(0,160));
  expect(live.pendingStarts[0]!.text).toBe(question);
  const item = saved.items[0]!;
  expect(item.qhead).toBe(question.slice(0,160));
  expect(item.qlength).toBe(question.length);
  expect(item.replies[0]!.length).toBe(answer.length);
  expect(uniqueText([other, answer], answer.slice(0,160), digest(answer), answer.length)).toBe(answer);
  expect(uniqueText([answer, answer], answer.slice(0,160), digest(answer), answer.length)).toBe(answer);
  expect(uniqueText([other], answer.slice(0,160), digest(answer), answer.length)).toBeUndefined();
  restoreItem(item, [{role:'user',text:question}, {role:'assistant',text:other}, {role:'assistant',text:answer}]);
  expect(item.question).toBe(question);
  expect(item.replies[0]!.text).toBe(answer);
  expect(compact(saved).items[0]!.replies[0]!.text).toBeUndefined();
  const short = 'A short reply.';
  const pressure = initial('pressure', [{id:1,question:'Ready?',askedMs:1,state:'answered',rev:1,seenRev:0,
    replies:[{kind:'answer',text:short,head:short,digest:digest(short),length:short.length,gist:[],atMs:1}]}]);
  expect(compact(pressure).items[0]!.replies[0]!.text).toBeUndefined();
});

test('polite requests distinguish information requests from work instructions', () => {
  for (const text of ['Can you fix the login bug', 'Could you add tests', 'Would you deploy it',
    'Will you build it', 'Kun je bouwen', 'Kan je pushen', 'Wil je repareren'])
    expect([text,isQuestion(text)]).toEqual([text,false]);
  for (const text of ['Can you check whether the backup ran', 'Could you tell me',
    'Would you fix it?', 'Will you fix it and let me know', 'Kun je checken', 'Kan je kijken',
    'Wil je uitleggen', 'Kun je laten zien']) expect([text,isQuestion(text)]).toEqual([text,true]);
});

test('migration preserves the stored open flag and drops the legacy hide preference', () => {
  const saved = { ...initial('legacy'), open: false, hidden: true, humanCount: 2 };
  const migrated = migrate(saved, 'legacy')!;
  expect(migrated.humanCount).toBe(2);
  expect(migrated.open).toBe(false);
  expect(migrated.hidden).toBeUndefined();
});

test('cursor counts all human prompts and selects only later questions', () => {
  const messages = [{role:'user' as const,text:'Is the old task ready?'},
    {role:'assistant' as const,text:'The old task is ready.'},
    {role:'user' as const,text:'Build the panel.'},
    {role:'assistant' as const,text:'Panel built.'},
    {role:'user' as const,text:'Is the new task ready?'},
    {role:'assistant' as const,text:'The new task is ready.'}];
  const suffix = extractState(messages, 2);
  expect(suffix.humanCount).toBe(3);
  expect(suffix.items.map(item => item.question)).toEqual(['Is the new task ready?']);
  expect(suffix.items[0]!.replies[0]!.text).toBe('The new task is ready.');
  expect(suffix.items[0]!.seenRev).toBe(0);
});

test('ambiguous phrases require clause start and polite fillers are skipped', () => {
  for (const text of ['The result is that the build failed.', 'This is it for today.',
    'ik heb je bericht gelezen']) expect([text,isQuestion(text)]).toEqual([text,false]);
  for (const text of ['waarom werkt het niet', 'can you please check the header',
    'could you maybe explain this', 'kun je even kijken of dit klopt', 'I wonder if the build passed', 'For the report can you check the logs'])
    expect([text,isQuestion(text)]).toEqual([text,true]);
});

test('rebuild keeps the turn open after a tool-only assistant message', () => {
  const items = extract([{role:'user',text:'Why did it fail?'},
    {role:'assistant',text:'The disk was full.'}, {role:'assistant',text:'',toolUses:[{id:'tool', tool:'Agent'}]},
    {role:'user',text:'Is it fixed?'}, {role:'assistant',text:'The disk is fixed.'}]);
  expect(items.map(item => item.replies[0]?.text)).toEqual(['The disk is fixed.', 'The disk is fixed.']);
});

test('voice-only replies are substantive and retain their text', () => {
  const items = extract([{role:'user',text:'Is it ready?'},
    {role:'assistant',text:'<voice lang="en">The task is ready.</voice>'}]);
  expect(items[0]!.state).toBe('answered');
  expect(items[0]!.replies[0]!.text).toBe('The task is ready.');
  expect(items[0]!.replies[0]!.gist).toEqual(['The task is ready.']);
});

test('tiny storage budget returns at most the newest 100 fingerprinted items', () => {
  const items = Array.from({length:110}, (_, n) => ({id:n + 1,question:'Why ' + 'x'.repeat(4100) + n,
    askedMs:n,state:'answered' as const,rev:1,seenRev:0,
    replies:[{kind:'answer' as const,text:'answer',gist:['answer'],atMs:n}]}));
  const saved = compact(initial('small',items), 1);
  expect(saved.items).toHaveLength(100);
  expect(saved.items[0]!.id).toBe(11);
  expect(saved.items.every(item => item.qdigest && item.replies[0]!.digest)).toBe(true);
  expect(saved.olderDropped).toBe(true);
});


test('ambiguous queued starts do not attach unrelated answers', () => {
  let state = reduceActual(initial('ambiguous'), {type:'prompt', text:'Is the backup ready?', now:1});
  state = reduceActual(state, {type:'prompt', text:'<task-notification>done</task-notification>',
    origin:'task-notification', now:2});
  state = reduceActual(state, {type:'start', turnId:'notification', text:'altered notification', now:3});
  state = reduceActual(state, {type:'complete', turnId:'notification', answer:'Unrelated result.', now:4});
  expect(state.items[0]!.state).toBe('waiting');
  state = initial('prefix');
  state = reduceActual(state, {type:'prompt', text:'Is the backup ready for Monday?', now:1});
  state = reduceActual(state, {type:'prompt', text:'Is the backup ready for Tuesday?', now:2});
  state = reduceActual(state, {type:'start', turnId:'ambiguous', text:'Is the backup ready', now:3});
  state = reduceActual(state, {type:'complete', turnId:'ambiguous', answer:'Unrelated result.', now:4});
  expect(state.items.map(item => item.state)).toEqual(['waiting', 'waiting']);
});

test('restored question fingerprints permit transcript answer reconciliation', () => {
  const question = 'Is this long question ready? ' + 'q'.repeat(4100);
  const answer = 'The full question has a completed answer.';
  const saved = compact(initial('restored', [{id:1, question, askedMs:1, state:'waiting', rev:0, seenRev:0,
    replies:[]}]), 1);
  const messages = [{role:'user' as const,text:question}, {role:'assistant' as const,text:answer}];
  restoreItem(saved.items[0]!, messages);
  expect(saved.items[0]!.question).toBe(question);
  expect([saved.items[0]!.qhead, saved.items[0]!.qdigest, saved.items[0]!.qlength]).toEqual([undefined, undefined, undefined]);
  const restored = reconcileAnswers(saved, extractState(messages));
  expect(restored.items[0]!.state).toBe('answered');
  expect(restored.items[0]!.replies[0]!.text).toBe(answer);
  expect(uniqueText([question, question], question.slice(0,160), digest(question), question.length)).toBe(question);
});

test('rebuild uses the last substantive text including progress and text beside tools', () => {
  const question = {role:'user' as const,text:'Is it ready?'};
  const answer = extract([question, {role:'assistant',text:'The server is healthy.',toolUses:[{id:'a', tool:'Agent'}]}])[0]!;
  expect([answer.state, answer.replies.length]).toEqual(['waiting', 0]);
  const progress = "I've launched a background agent and will report back when it finishes.";
  const waiting = extract([question, {role:'assistant',text:'Let me check the logs.',toolUses:[{id:'a', tool:'Agent'}]},
    {role:'assistant',text:progress}])[0]!;
  expect([waiting.state, waiting.replies[0]!.kind, waiting.replies[0]!.text]).toEqual(['answered', 'answer', progress]);
  const result = extract([question, {role:'assistant',text:'The server is healthy.'},
    {role:'assistant',text:'Checking now.',toolUses:[{id:'a', tool:'Agent'}]}])[0]!;
  expect([result.state, result.replies.length]).toEqual(['waiting', 0]);
});

test('rebuild interrupts a candidate followed by an engine non-answer marker', () => {
  for (const marker of ['API Error: 500', 'Prompt is too long', '[Request interrupted by user]',
    'No response requested.']) {
    const item = extract([{role:'user',text:'Why did the build fail?'},
      {role:'assistant',text:'I am reading the test report.',toolUses:[{id:'a', tool:'Agent'}]},
      {role:'assistant',text:marker}])[0]!;
    expect([marker, item.state, item.replies.length]).toEqual([marker, 'interrupted', 1]);
  }
  const item = extract([{role:'user',text:'Is it ready?'}, {role:'assistant',text:'API Error: 500'},
    {role:'assistant',text:'The task is ready.'}])[0]!;
  expect([item.state, item.replies[0]!.text]).toEqual(['answered', 'The task is ready.']);
});

test('restore keeps truncated text and flags when transcript fingerprints do not match', () => {
  const item = initial('legacy', [{id:1, question:'Is it ready?', askedMs:1, state:'answered', rev:1, seenRev:0,
    qhead:'Is it ready?', qdigest:'missing', qlength:100,
    replies:[{kind:'answer',text:'Stored prefix',textTruncated:true,gist:[],atMs:1}]}]).items[0]!;
  restoreItem(item, [{role:'user',text:'Another question?'}, {role:'assistant',text:'Another answer.'}]);
  expect([item.question, item.replies[0]!.text, item.replies[0]!.textTruncated])
    .toEqual(['Is it ready?', 'Stored prefix', true]);
});

test('dictated information requests and work instructions remain distinct', () => {
  for (const text of ['Could you help me understand why the build failed', 'Can you help me see why',
    'Could you help me figure out why', 'Kun je mij uitleggen waarom dit mislukt',
    'Kun je me uitleggen waarom', 'Kun je ons vertellen waarom'])
    expect([text, isQuestion(text)]).toEqual([text, true]);
  for (const text of ['Do all the work now', 'How about we refactor X',
    'Would love it if you fixed this', 'Weet je wat, doe X'])
    expect([text, isQuestion(text)]).toEqual([text, false]);
});

test('dictated questions recognize broader verbs and quantified participles', () => {
  for (const verb of ['cover','include','support','handle','affect','change','break','need','use','contain'])
    expect([verb, isQuestion(`Do these tests ${verb} cold resume`)]).toEqual([verb, true]);
  for (const determiner of ['any','all','some','the','these','those'])
    for (const verb of ['failed','passed','changed','run','been','gone','broken'])
      expect([determiner,verb,isQuestion(`Have ${determiner} tests ${verb}`)]).toEqual([determiner,verb,true]);
});


test('live long heading questions are captured while originless transcript briefs are skipped', () => {
  const question = '# Context\n' + 'Detail. '.repeat(300) + '\nWhy is the task delayed?';
  const state = reduceActual(initial('brief'), {type:'prompt', text:question, now:1});
  expect(state.items.map(item => item.question)).toEqual([question]);
  expect(extract([{role:'user', text:question}])).toEqual([]);
});

test('slash and command prompts do not advance the transcript cursor', () => {
  let state = reduceActual(initial('cursor'), {type:'prompt', text:'/status', now:1});
  state = reduceActual(state, {type:'prompt', text:'command text', command:true, now:2});
  state = reduceActual(state, {type:'prompt', text:'Is it ready?', now:3});
  expect(state.humanCount).toBe(1);
  const transcript = extractState([{role:'user',text:'/status'}, {role:'assistant',text:'Command output.'},
    {role:'user',text:'Is it ready?'}, {role:'assistant',text:'The task is ready.'}], 0);
  expect(transcript.humanCount).toBe(1);
  expect(transcript.items[0]!.replies[0]!.text).toBe('The task is ready.');
});

test('aborted turns keep substantive replies as partials', () => {
  for (const answer of ['The task is ready for use.', 'The cause is a', 'The task is still running.']) {
    let state = reduceActual(initial('abort'), {type:'prompt',text:'Is it ready?',now:1});
    state = reduceActual(state, {type:'start',turnId:'a',text:'Is it ready?'});
    state = reduceActual(state, {type:'complete',turnId:'a',answer,now:2,aborted:true});
    expect(state.items[0]).toMatchObject({state:'interrupted', rev:1, replies:[{kind:'partial', text:answer}]});
  }
});

test('running turn targets are never reconciled with a transcript answer', () => {
  const item = {id:1,question:'Is it ready?',askedMs:1,state:'waiting' as const,rev:0,seenRev:0,replies:[]};
  const transcript = extractState([{role:'user',text:item.question}, {role:'assistant',text:'It is ready.'}]);
  for (const stored of [{...initial('running',[{...item,turnId:'a'}]),runningTurnId:'a'},
    {...initial('running',[item]),runningTurnId:'a',turnTargets:[1]}])
    expect(reconcileAnswers(stored, transcript).items[0]!.state).toBe('waiting');
  const trailing = extractState([{role:'user',text:item.question},
    {role:'assistant',text:'Let me check.',toolUses:[{id:'tool', tool:'Agent'}]}]);
  expect(trailing.items[0]!.state).toBe('waiting');
  expect(trailing.items[0]!.replies).toEqual([]);
  const noFinal = extractState([{role:'user',text:item.question},
    {role:'assistant',text:'Earlier narration.'}, {role:'assistant',text:'',toolUses:[{id:'tool', tool:'Agent'}]},
    {role:'assistant',text:''}]);
  expect(noFinal.items[0]!.state).toBe('waiting');
  expect(noFinal.items[0]!.replies).toEqual([]);
});

test('tool map retains outstanding links and expires them after seven days', () => {
  let state = reduceActual(initial('tools'), {type:'prompt',text:'Is it ready?',now:1});
  state = reduceActual(state, {type:'start',turnId:'a',text:'Is it ready?'});
  state = reduceActual(state, {type:'tool',tool:'Agent', toolId:'waiting',now:1});
  for (let n = 0; n < 501; n++) state = reduceActual(state, {type:'tool',tool:'Agent', toolId:`out-${n}`,now:5});
  expect(Object.keys(state.toolItems!)).toHaveLength(502);
  state = reduceActual(state, {type:'tool',tool:'Agent', toolId:'after-week',now:7 * 86_400_000 + 2});
  expect(state.toolItems!.waiting).toBeUndefined();
});


test('hidden updates are evicted before the latest visible update and initial answer', () => {
  let state = initial('retain');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is the task ready?', now:1});
  run({type:'start', turnId:'a', text:'Is the task ready?'});
  run({type:'tool', tool:'Agent', toolId:'task'});
  run({type:'complete', turnId:'a', answer:'The initial answer is ready.', now:2});
  for (const [index, answer] of ['The visible update is ready.', 'OK.', 'OK.', 'OK.', 'OK.', 'OK.'].entries()) {
    const turnId = `update-${index}`;
    run({type:'prompt', text:'<tool-use-id>task</tool-use-id>', origin:'task-notification', now:3 + index});
    run({type:'start', turnId, text:'<tool-use-id>task</tool-use-id>'});
    run({type:'complete', turnId, answer, now:10 + index});
  }
  const item = state.items[0]!;
  expect(item.replies).toHaveLength(7);
  const saved = compact(state).items[0]!;
  expect(saved.replies).toHaveLength(6);
  expect(saved.replies.map(reply => reply.text)).toContain('The initial answer is ready.');
  expect(saved.replies.map(reply => reply.text)).toContain('The visible update is ready.');
  expect(cardUpdate(saved)?.text).toBe('The visible update is ready.');
});

test('rebuild retains substantive partial text before an interruption', () => {
  const item = extract([{role:'user', text:'Why did it fail?'},
    {role:'assistant', text:'The disk was full and caused the failure.'},
    {role:'user', text:'[Request interrupted by user]'}])[0]!;
  expect(item.state).toBe('interrupted');
  expect(item.replies[0]!.kind).toBe('partial');
  expect(item.replies[0]!.text).toBe('The disk was full and caused the failure.');
});

test('shortened transcript recovery anchors after the last newest stored question', () => {
  const stored = {...initial('short'), humanCount: 20, items: [{id:1, question:'Is the old task ready?',
    askedMs:1, state:'answered' as const, replies:[], rev:1, seenRev:0}]};
  const messages = [{role:'user' as const, text:'Is the old task ready?'},
    {role:'assistant' as const, text:'Yes.'}, {role:'user' as const, text:'Is the old task ready?'},
    {role:'assistant' as const, text:'Yes again.'}, {role:'user' as const, text:'Is the new task ready?'},
    {role:'assistant' as const, text:'The new task is ready.'}];
  const count = extractState(messages).humanCount!;
  expect(recoveryCursor(messages, stored, count)).toBe(2);
  expect(extractState(messages, recoveryCursor(messages, stored, count)).items.map(item => item.question))
    .toEqual(['Is the new task ready?']);
  const missing = {...stored, items:[{...stored.items[0]!, question:'An absent question?'}]};
  expect(extractState(messages, recoveryCursor(messages, missing, count)).items).toEqual([]);
  expect(recoveryCursor(messages, {...stored, humanCount:1}, count)).toBe(1);
});

test('a human question folded into an imperative owns its background tool and answer', () => {
  let state = initial('folded-imperative');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Run the audit.', now:1});
  run({type:'start', turnId:'audit', text:'Run the audit.'});
  run({type:'prompt', text:'Did the audit find errors?', turnId:'audit', now:2});
  run({type:'tool', tool:'Agent', toolId:'B', turnId:'audit'});
  expect(state.toolItems!.B).toEqual([1]);
  run({type:'complete', turnId:'audit', answer:'The audit is still running in the background.', now:3});
  const notification = '<task-notification><tool-use-id>B</tool-use-id></task-notification>';
  run({type:'prompt', text:notification, origin:'task-notification', now:4});
  run({type:'start', turnId:'result', text:notification});
  run({type:'complete', turnId:'result', answer:'The audit found no errors.', now:5});
  expect(state.items[0]).toMatchObject({state:'answered', rev:2});
  expect(state.items[0]!.replies.at(-1)).toMatchObject({kind:'update', text:'The audit found no errors.'});
  const recovered = extractState([
    {role:'user', text:'Run the audit.'},
    {role:'user', text:'Did the audit find errors?'},
    {role:'assistant', text:'', toolUses:[{id:'B', tool:'Agent'}]},
    {role:'assistant', text:'The audit is still running in the background.'},
    {role:'user', text:notification, origin:{kind:'task-notification'}},
    {role:'assistant', text:'The audit found no errors.'},
  ]);
  expect(recovered.toolItems!.B).toEqual([1]);
  expect(recovered.items[0]).toMatchObject({state:'answered', rev:2});
});

test('folded human questions share tool ownership with the running question', () => {
  let state = initial('folded-two');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is the build green?', now:1});
  run({type:'start', turnId:'one', text:'Is the build green?'});
  run({type:'prompt', text:'Why is the host slow?', turnId:'one', now:2});
  run({type:'tool', tool:'Agent', toolId:'X', turnId:'one'});
  expect(state.primaryTargets).toEqual([1, 2]);
  expect(state.toolItems!.X).toEqual([1, 2]);
});



test('substantive status and promises answer, continuation adds visible detail', () => {
  let state = initial('new-model');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is the backup still running?', now:1});
  run({type:'start', turnId:'status', text:'Is the backup still running?'});
  run({type:'complete', turnId:'status', answer:'The backup is still running.', now:2});
  expect(state.items[0]).toMatchObject({state:'answered', rev:1, replies:[{kind:'answer'}]});
  run({type:'prompt', text:'Why did it fail?', now:3});
  run({type:'start', turnId:'promise', text:'Why did it fail?'});
  run({type:'complete', turnId:'promise', answer:"I'll check.", now:4});
  run({type:'prompt', text:'continue', now:5});
  run({type:'start', turnId:'continued', text:'continue'});
  run({type:'complete', turnId:'continued', answer:'The disk was full.', now:6});
  expect(state.items[1]).toMatchObject({state:'answered', rev:2,
    replies:[{kind:'answer', text:"I'll check."}, {kind:'update', text:'The disk was full.'}]});
  expect(cardUpdate(state.items[1]!)?.text).toBe('The disk was full.');
});

test('only pure acknowledgements are hidden and completion updates stay visible', () => {
  let state = initial('ack-model');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is it ready?', now:1});
  run({type:'start', turnId:'one', text:'Is it ready?'});
  run({type:'tool', tool:'Agent', toolId:'job'});
  run({type:'complete', turnId:'one', answer:'No.', now:2});
  const hidden = ['ok', 'okay', 'noted', 'will do', 'sounds good', 'got it', 'on it', 'sure',
    'prima', 'komt goed', 'doe ik'];
  for (const [n, answer] of [...hidden, 'Done.', 'Klaar.', 'Finished.'].entries()) {
    const text = '<tool-use-id>job</tool-use-id>';
    run({type:'prompt', text, origin:'task-notification', now:3+n});
    run({type:'start', turnId:`u${n}`, text});
    const before = state.items[0]!.rev;
    run({type:'complete', turnId:`u${n}`, answer, now:4+n});
    expect(state.items[0]!.rev).toBe(before + (n < hidden.length ? 0 : 1));
    if (n >= hidden.length) expect(cardUpdate(state.items[0]!)?.text).toBe(answer);
  }
});

test('folded notifications use their own body for every mapped item and remain visible', () => {
  let state = initial('folded-body');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is the first task ready?', now:1});
  run({type:'start', turnId:'one', text:'Is the first task ready?'});
  run({type:'tool', tool:'Agent', toolId:'first'});
  run({type:'complete', turnId:'one', answer:'', now:2});
  run({type:'prompt', text:'Is the second task ready?', now:3});
  run({type:'start', turnId:'two', text:'Is the second task ready?'});
  const text = '<task-notification><tool-use-id>first</tool-use-id><summary>Done.</summary></task-notification>';
  run({type:'prompt', text, origin:'task-notification', turnId:'two', now:4});
  run({type:'complete', turnId:'two', answer:'The second result is ready.', now:5});
  expect(state.items[0]).toMatchObject({state:'waiting', rev:2, replies:[{kind:'update', text:'Done.', gist:['Done.']},
    {kind:'other-turn', text:'The second result is ready.', gist:['The second result is ready.']}]});
  expect(state.items[1]!.replies[0]!.text).toBe('The second result is ready.');
  expect(state.items[0]!.replies[0]!.text).toBe('Done.');
  expect(cardUpdate(state.items[0]!)?.text).toBe('Done.');
  const restored = migrate(compact(state), 'folded-body')!.items[0]!;
  expect(restored.replies[1]!.kind).toBe('other-turn');
  expect(cardUpdate(restored)?.text).toBe('Done.');
  const view: View = {...state, selectedId: null, expandedId: null, nowMs: 5, isFocused: true, notSaved: false};
  const changed = {...view, items: [{...restored, replies: [restored.replies[0]!,
    {...restored.replies[1]!, gist:['A long other-turn reply '.repeat(20)]}]}, state.items[1]!]};
  expect(rowsFor(view, 38)).toBe(rowsFor(changed, 38));
  const expanded = {...view, selectedId:1, expandedId:1};
  const longHistory = {...changed, selectedId:1, expandedId:1, items: [{...changed.items[0]!,
    replies: [restored.replies[0]!, {...restored.replies[1]!, text:'A long reply '.repeat(20)}]}, state.items[1]!]};
  expect(rowsFor(longHistory, 38)).toBeGreaterThan(rowsFor(expanded, 38));
});

test('legacy progress replies migrate to visible updates', () => {
  const value = {...initial('legacy-progress'), items:[{id:1, question:'Ready?', askedMs:1,
    state:'waiting', rev:0, seenRev:0, hiddenUpdates:[0],
    replies:[{kind:'progress', text:'Still running.', gist:['Still running.'], atMs:2}]}]};
  const item = migrate(value, 'legacy-progress')!.items[0]!;
  expect(item).toMatchObject({state:'answered', rev:1, hiddenUpdates:[], replies:[{kind:'update'}]});
});

test('gist preserves ordinary slash pairs and unmodified preposition endings', () => {
  expect(gistOf('The value is in.')).toEqual(['The value is in.']);
  expect(gistOf('HTTP/2 handles input/output and A/B testing.')).toEqual(['HTTP/2 handles input/output and A/B testing.']);
  expect(gistOf('The file is in ./some/path.')).toEqual(['Reply available: press e to read it.']);
  expect(gistOf('The file is in folder/sub/file.')).toEqual(['Reply available: press e to read it.']);
});

test('rebuild preserves an answer before an API error and interrupts a bare failure', () => {
  const question = {role:'user' as const, text:'Is it ready?'};
  const answer = extract([question, {role:'assistant', text:'Yes.'}, {role:'assistant', text:'API Error: rate limit'}]);
  expect(answer[0]).toMatchObject({state:'interrupted', replies:[{kind:'partial', text:'Yes.'}]});
  const failed = extract([question, {role:'assistant', text:'API Error: rate limit'}]);
  expect(failed[0]).toMatchObject({state:'interrupted', replies:[]});
});


test('migration reveals old completion updates and retains pure acknowledgements as hidden', () => {
  const value = {...initial('legacy-hidden'), items:[{id:1, question:'Ready?', askedMs:1,
    state:'answered', rev:1, seenRev:1, hiddenUpdates:[1, 2], replies:[
      {kind:'answer', text:'No.', gist:['No.'], atMs:1},
      {kind:'update', text:'Done.', gist:['Done.'], atMs:2},
      {kind:'update', gist:['OK.'], atMs:3}]}]};
  const item = migrate(value, 'legacy-hidden')!.items[0]!;
  expect(item.rev).toBe(2);
  expect(item.hiddenUpdates).toEqual([2]);
  expect(cardUpdate(item)?.text).toBe('Done.');
});


test('reconciliation preserves a recovered folded notification without an answer', () => {
  const stored = initial('reconcile-update', [{id:1, question:'Is the job ready?', askedMs:1,
    state:'waiting', rev:0, seenRev:0, replies:[]}]);
  const recovered = initial('', [{id:1, question:'Is the job ready?', askedMs:0,
    state:'answered', rev:1, seenRev:0,
    replies:[{kind:'update', text:'Done.', gist:['Done.'], atMs:0}]}]);
  const item = reconcileAnswers(stored, recovered).items[0]!;
  expect(item).toMatchObject({state:'answered', rev:1, replies:[{kind:'update', text:'Done.'}]});
  expect(cardUpdate(item)?.text).toBe('Done.');
});


test('folded notification without a summary uses its tag-stripped body', () => {
  let state = initial('folded-fallback');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is the job ready?', now:1});
  run({type:'start', turnId:'one', text:'Is the job ready?'});
  run({type:'tool', tool:'Agent', toolId:'job'});
  run({type:'complete', turnId:'one', answer:'', now:2});
  run({type:'prompt', text:'Is the foreground ready?', now:3});
  run({type:'start', turnId:'two', text:'Is the foreground ready?'});
  const text = '<task-notification><tool-use-id>job</tool-use-id>' +
    'Background command "X" completed (exit code 0)</task-notification>';
  run({type:'prompt', text, origin:'task-notification', turnId:'two', now:4});
  expect(state.items[0]!.replies[0]!.text).toBe('Background command "X" completed (exit code 0)');
});


test('partial replies survive migration and a continuation supplies the first answer', () => {
  let state = initial('partials');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Why did it fail?', now:1});
  run({type:'start', turnId:'a', text:'Why did it fail?'});
  run({type:'complete', turnId:'a', answer:'Let me check the logs.', aborted:true, now:2});
  state = migrate(compact(state), 'partials')!;
  expect(state.items[0]).toMatchObject({state:'interrupted', rev:1,
    replies:[{kind:'partial', text:'Let me check the logs.'}]});
  run({type:'prompt', text:'continue', now:3});
  run({type:'start', turnId:'b', text:'continue'});
  run({type:'complete', turnId:'b', answer:'The disk was full.', now:4});
  expect(state.items[0]).toMatchObject({state:'answered', rev:2,
    replies:[{kind:'partial'}, {kind:'answer', text:'The disk was full.'}]});
  run({type:'prompt', text:'continue', now:5});
  run({type:'start', turnId:'c', text:'continue'});
  run({type:'complete', turnId:'c', answer:'A further check started.', aborted:true, now:6});
  expect(state.items[0]).toMatchObject({state:'answered', rev:3,
    replies:[{kind:'partial'}, {kind:'answer'}, {kind:'update', text:'A further check started.'}]});
});

test('a command resets continuation targets in live and rebuilt state', () => {
  let state = initial('command-reset');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is it ready?', now:1});
  run({type:'start', turnId:'a', text:'Is it ready?'});
  run({type:'complete', turnId:'a', answer:'Yes.', now:2});
  run({type:'prompt', text:'/review', command:true, now:3});
  run({type:'start', turnId:'b', text:'/review'});
  run({type:'complete', turnId:'b', answer:'Review output.', now:4});
  run({type:'prompt', text:'continue', now:5});
  run({type:'start', turnId:'c', text:'continue'});
  run({type:'complete', turnId:'c', answer:'More review output.', now:6});
  expect(state.items[0]!.replies.map(reply => reply.text)).toEqual(['Yes.']);
  const rebuilt = extract([{role:'user', text:'Is it ready?'}, {role:'assistant', text:'Yes.'},
    {role:'user', text:'/review'}, {role:'assistant', text:'Review output.'},
    {role:'user', text:'continue'}, {role:'assistant', text:'More review output.'}]);
  expect(rebuilt[0]!.replies.map(reply => reply.text)).toEqual(['Yes.']);
});

test('done tool links are pruned while an answered question keeps its outstanding link', () => {
  let state = initial('tool-pressure');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is Q1 ready?', now:1}); run({type:'start', turnId:'q1', text:'Is Q1 ready?'});
  run({type:'tool', tool:'Agent', toolId:'T', now:2}); run({type:'complete', turnId:'q1', answer:'Q1 is running.', now:3});
  run({type:'prompt', text:'Is Q2 ready?', now:4}); run({type:'start', turnId:'q2', text:'Is Q2 ready?'});
  for (let n = 0; n < 600; n++) {
    const toolId = `tool-${n}`;
    run({type:'tool', tool:'Agent', toolId, turnId:'q2', now:5+n});
    run({type:'prompt', text:`<task-notification><tool-use-id>${toolId}</tool-use-id><summary></summary>` +
      '</task-notification>', turnId:'q2', now:5+n});
  }
  expect(Object.keys(state.toolItems!).length).toBeLessThanOrEqual(500);
  expect(state.toolItems!.T).toEqual([1]);
  const text = '<task-notification><tool-use-id>T</tool-use-id><summary>Q1 finished.</summary></task-notification>';
  run({type:'prompt', text, turnId:'q2', now:700});
  expect(state.items[0]).toMatchObject({state:'answered', rev:2,
    replies:[{kind:'answer'}, {kind:'update', text:'Q1 finished.'}]});
  expect(state.toolDone!.T).toBe(true);
});

test('notification text without origin maps standalone turns and preserves the thread', () => {
  let state = initial('notification-text');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is the job ready?', now:1}); run({type:'start', turnId:'a', text:'Is the job ready?'});
  run({type:'tool', tool:'Agent', toolId:'job', now:2}); run({type:'complete', turnId:'a', answer:'', now:3});
  const text = '<task-notification><tool-use-id>job</tool-use-id></task-notification>';
  run({type:'prompt', text, now:4}); run({type:'start', turnId:'b', text});
  run({type:'complete', turnId:'b', answer:'The job finished.', now:5});
  expect(state.items[0]).toMatchObject({state:'answered', replies:[{kind:'answer', text:'The job finished.'}]});
  expect(state.thread).toEqual([1]);
  expect(state.toolDone!.job).toBe(true);
});

test('modal promises differ from questions about a subject', () => {
  for (const text of ['Will fix later', 'Will do', 'Will fix it', 'Will check tomorrow', 'Will ship soon'])
    expect(isQuestion(text)).toBe(false);
  expect(isQuestion('Will it work later')).toBe(true);
});

test('rowsFor counts an unavailable question without render-only fields', () => {
  const item = {id:1, question:'Is it ready?', qhead:'Is it ready?', askedMs:0,
    state:'waiting' as const, rev:0, seenRev:0, replies:[]};
  const view: View = {...initial('rows', [item], 1, 1), nowMs:0, isFocused:true, notSaved:false};
  const restored = {...view, items:[{...item, question:'Is it ready? Full text.'}]};
  expect(rowsFor(view, 100)).toBe(rowsFor(restored, 100) + 1);
});


test('live evicts oldest seen replies while saved history evicts hidden replies first', () => {
  let state = initial('seen-retention');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is it ready?', now:1}); run({type:'start', turnId:'a', text:'Is it ready?'});
  run({type:'complete', turnId:'a', answer:'The answer.', now:2});
  for (const [n, text] of ['First visible.', 'OK.', 'Second visible.', 'Third visible.',
    'Fourth visible.', 'Fifth visible.'].entries()) {
    run({type:'prompt', text:'continue', now:3+n}); run({type:'start', turnId:`u${n}`, text:'continue'});
    run({type:'complete', turnId:`u${n}`, answer:text, now:3+n});
  }
  const saved = compact(state).items[0]!;
  expect(saved.replies.map(reply => reply.text)).toContain('First visible.');
  expect(saved.replies.map(reply => reply.text)).not.toContain('OK.');
  run({type:'prompt', text:'continue', now:18}); run({type:'start', turnId:'sixth', text:'continue'});
  run({type:'complete', turnId:'sixth', answer:'Sixth visible.', now:19});
  markSeen(state.items[0]!);
  run({type:'prompt', text:'continue', now:20}); run({type:'start', turnId:'last', text:'continue'});
  run({type:'complete', turnId:'last', answer:'Unseen result.', now:21});
  const texts = state.items[0]!.replies.map(reply => reply.text);
  expect(texts).not.toContain('First visible.');
  expect(texts).toContain('OK.');
  expect(texts).toContain('Unseen result.');
});

test('only background-capable tools retain links through ordinary tool traffic', () => {
  let state = initial('background-only');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is the job ready?', now:1});
  run({type:'start', turnId:'one', text:'Is the job ready?'});
  run({type:'tool', toolId:'background', tool:'Bash', input:{run_in_background:true}, now:2});
  run({type:'tool', toolId:'read', tool:'Read', input:{file_path:'x'}, now:3});
  for (let n = 0; n < 3000; n++) run({type:'tool', toolId:`ordinary-${n}`, tool:'Bash', now:4+n});
  expect(state.toolItems).toEqual({background:[1]});
  for (const [tool, input] of [['Agent', {}], ['Task', {}], ['Monitor', {}],
    ['PowerShell', {run_in_background:true}], ['custom', {run_in_background:true}]] as const)
    run({type:'tool', toolId:tool, tool, input, now:4000});
  expect(Object.keys(state.toolItems!).sort()).toEqual(['Agent', 'Monitor', 'PowerShell', 'Task', 'background', 'custom']);
  run({type:'complete', turnId:'one', answer:'The job is running.', now:4001});
  const text = '<task-notification><tool-use-id>background</tool-use-id></task-notification>';
  run({type:'prompt', text, now:4002}); run({type:'start', turnId:'two', text});
  run({type:'complete', turnId:'two', answer:'The job finished.', now:4003});
  expect(cardUpdate(state.items[0]!)?.text).toBe('The job finished.');
});

test('transcript recovery links notifications only to background-capable tool uses', () => {
  for (const toolUse of [
    {tool_use_id:'job', tool:'Bash', input:{command:'sleep 5', run_in_background:true}},
    {id:'job', name:'Bash', input:{command:'sleep 5', run_in_background:true}},
    {id:'job', name:'Read', input:{}},
  ]) {
    const state = extractState([
      {role:'user', text:'Is the job ready?'},
      {role:'assistant', text:'', toolUses:[toolUse]},
      {role:'assistant', text:'The job is running.'},
      {role:'user', text:'<task-notification><tool-use-id>job</tool-use-id><summary>Job completed.</summary></task-notification>'},
      {role:'assistant', text:'The job completed successfully.'},
    ]);
    expect(cardUpdate(state.items[0]!)?.text).toBe('name' in toolUse && toolUse.name === 'Read' ? undefined : 'The job completed successfully.');
  }
});

test('tool link safety cap removes oldest done links before outstanding links', () => {
  const state = initial('safety-cap');
  state.toolItems = {}; state.toolTimes = {}; state.toolDone = {};
  for (let n = 0; n < 5001; n++) {
    state.toolItems[`t${n}`] = [1]; state.toolTimes[`t${n}`] = n;
  }
  state.toolDone.t5000 = true;
  pruneToolItems(state, 5001);
  expect(Object.keys(state.toolItems)).toHaveLength(5000);
  expect(state.toolItems.t0).toEqual([1]);
  expect(state.toolItems.t5000).toBeUndefined();
  state.toolItems.extra = [1]; state.toolTimes.extra = 5002;
  pruneToolItems(state, 5002);
  expect(state.toolItems.t0).toBeUndefined();
  expect(state.toolItems.t1).toEqual([1]);
  pruneToolItems(state, 5002 + 7 * 86_400_000);
  expect(state.toolItems.t1).toBeUndefined();
});

test('text matching selects the newest matching pending question', () => {
  let state = initial('newest-pending');
  state = reduceActual(state, {type:'prompt', text:'Is it ready?', now:1});
  state = reduceActual(state, {type:'prompt', text:'Is it ready?', now:2});
  state = reduceActual(state, {type:'start', turnId:'new', text:'Is it ready?', now:3});
  state = reduceActual(state, {type:'complete', turnId:'new', answer:'The newest job is ready.', now:4});
  expect(state.items.map(item => item.state)).toEqual(['waiting', 'answered']);
  expect(state.pendingStarts[0]!.questionIds).toEqual([1]);
});

test('folded notification reply is visible and new without changing state', () => {
  let state = initial('folded-context');
  const run = (event: Event) => { state = reduceActual(state, event); };
  run({type:'prompt', text:'Is the background job ready?', now:1});
  run({type:'start', turnId:'one', text:'Is the background job ready?'});
  run({type:'tool', toolId:'job', tool:'Agent', now:2});
  run({type:'complete', turnId:'one', answer:'The job is running.', now:3});
  run({type:'prompt', text:'Is the other job ready?', now:4});
  run({type:'start', turnId:'two', text:'Is the other job ready?'});
  const text = '<task-notification><tool-use-id>job</tool-use-id><summary>Job completed.</summary></task-notification>';
  run({type:'prompt', text, turnId:'two', now:5});
  markSeen(state.items[0]!);
  const rev = state.items[0]!.rev;
  run({type:'complete', turnId:'two', answer:'The output contains the background result.', now:6});
  const item = state.items[0]!;
  expect(item.rev).toBe(rev + 1);
  expect(item.state).toBe('answered');
  expect(cardUpdate(item)?.text).toBe('Job completed.');
  expect(item.replies.at(-1)).toMatchObject({kind:'other-turn', unseen:true,
    gist:['The output contains the background result.']});
  expect(migrate(compact(state), 'folded-context')!.items[0]!.replies.at(-1)!.kind).toBe('other-turn');
});

test('transcript recovery retains folded notification context', () => {
  const notification = '<task-notification><tool-use-id>job</tool-use-id>' +
    '<summary>The background job completed.</summary></task-notification>';
  const state = extractState([
    {role:'user', text:'Is the background job ready?'},
    {role:'assistant', text:'', toolUses:[{tool_use_id:'job', tool:'Agent', input:{}}]},
    {role:'assistant', text:'The job is running.'},
    {role:'user', text:'Is the foreground job ready?'},
    {role:'assistant', text:'', toolUses:[{tool_use_id:'read', tool:'Read', input:{}}]},
    {role:'user', text:notification, origin:'task-notification'},
    {role:'assistant', text:'The background result is 42 and the foreground job is ready.'},
  ]);
  const item = state.items[0]!;
  expect(item.replies.map(reply => reply.kind)).toEqual(['answer', 'update', 'other-turn']);
  expect(cardUpdate(item)?.text).toBe('The background job completed.');
  expect(item.replies[2]!.text).toBe('The background result is 42 and the foreground job is ready.');
  expect(item.rev).toBe(3);
});

test('a folded non-question leaves the current targets intact', () => {
  let state = initial('folded-correction');
  state = reduceActual(state, {type:'prompt', text:'Why did the build fail?', now:1});
  state = reduceActual(state, {type:'start', turnId:'one', text:'Why did the build fail?'});
  state = reduceActual(state, {type:'prompt', text:'Stop using grep, use rg.', turnId:'one', now:2});
  state = reduceActual(state, {type:'complete', turnId:'one', answer:'The build failed because the disk was full.', now:3});
  expect(state.items[0]).toMatchObject({state:'answered', replies:[{text:'The build failed because the disk was full.'}]});
  expect(state.thread).toEqual([1]);
});


test('preamble before a separate tool message stays open until the final answer', () => {
  const item = extractState([{role:'user', text:'What does the log say?'},
    {role:'assistant', text:"I'll check the log."},
    {role:'assistant', text:'', toolUses:[{tool_use_id:'read', tool:'Read', input:{}}]},
    {role:'user', text:'', toolResults:[{tool_use_id:'read'}]},
    {role:'assistant', text:'The log reports a disk error.'}]).items[0]!;
  expect(item.state).toBe('answered');
  expect(item.replies[0]!.text).toBe('The log reports a disk error.');
});

test('folded cancellation detaches earlier targets and later tools', () => {
  for (const cue of ['ignore that', 'ignore this', 'never mind', 'nevermind', 'forget that', 'forget it',
    'scratch that', 'laat maar', 'vergeet dat', 'laat dat maar']) {
    let s = initial('cancel');
    s = reduceActual(s, {type:'prompt', text:'How much disk space remains?', now:1});
    s = reduceActual(s, {type:'start', turnId:'a', text:'How much disk space remains?'});
    s = reduceActual(s, {type:'prompt', text:`${cue}. What time is it?`, turnId:'a', now:2});
    s = reduceActual(s, {type:'tool', tool:'Agent', toolId:'new'});
    expect(s.toolItems!.new).toEqual([2]);
    s = reduceActual(s, {type:'complete', turnId:'a', answer:'14:00', now:3});
    expect(s.items[0]!.state).toBe('waiting');
    expect(s.items[0]!.replies).toEqual([]);
    expect(s.items[1]!.replies[0]!.text).toBe('14:00');
  }
});

test('folded non-question cancellation detaches targets without changing existing tool ownership', () => {
  for (const cue of ['Never mind', 'NEVERMIND', 'ignore that', 'ignore this', 'forget that', 'forget it',
    'scratch that', 'laat maar', 'vergeet dat', 'laat dat maar']) {
    let s = initial('cancel-imperative');
    s = reduceActual(s, {type:'prompt', text:'How much disk space remains?', now:1});
    s = reduceActual(s, {type:'start', turnId:'a', text:'How much disk space remains?'});
    s = reduceActual(s, {type:'tool', tool:'Agent', toolId:'old'});
    s = reduceActual(s, {type:'prompt', text:`${cue}. Make the font bigger.`, turnId:'a', now:2});
    s = reduceActual(s, {type:'tool', tool:'Agent', toolId:'new'});
    expect(s.toolItems!.old).toEqual([1]);
    expect(s.toolItems!.new).toBeUndefined();
    s = reduceActual(s, {type:'complete', turnId:'a', answer:'The font is bigger.', now:3});
    expect(s.items[0]).toMatchObject({state:'waiting', rev:0, replies:[]});
  }
  for (const cue of ['stop', 'instead', 'cancel', 'never mind2']) {
    let s = initial('not-cancel');
    s = reduceActual(s, {type:'prompt', text:'How much disk space remains?', now:1});
    s = reduceActual(s, {type:'start', turnId:'a', text:'How much disk space remains?'});
    s = reduceActual(s, {type:'prompt', text:`${cue}. Make the font bigger.`, turnId:'a', now:2});
    s = reduceActual(s, {type:'complete', turnId:'a', answer:'The disk has 10 GB free.', now:3});
    expect(s.items[0]!.state).toBe('answered');
  }
});

test('shortened recovery uses the newest full question before a fingerprint', () => {
  const old = {id:1, question:'Is the old task ready?', askedMs:1, state:'waiting' as const,
    replies:[], rev:0, seenRev:0};
  const fingerprint = {...old, id:2, question:'A shortened question', qhead:'A shortened question'};
  const state = {...initial('anchor'), humanCount:10, items:[old, fingerprint]};
  const messages = [{role:'user' as const, text:old.question}, {role:'user' as const, text:'Is the new task ready?'}];
  expect(recoveryCursor(messages, state, 2)).toBe(1);
  expect(recoveryCursor(messages, {...state, humanCount:2}, 2)).toBe(2);
});

test('gist strips single-separator file paths while retaining ordinary slash terms', () => {
  expect(gistOf('The fix is in src/index.ts.')).not.toContain('The fix is in src/index.ts.');
  expect(gistOf('Read docs/README.md for details.').join(' ')).not.toContain('docs/README.md');
  for (const term of ['A/B', 'and/or', 'HTTP/2', 'input/output'])
    expect(gistOf(`Use ${term} for the result.`).join(' ')).toContain(term);
});

test('legacy hidden context migrates into a new visible reply', () => {
  const old = {...initial('legacy-context'), items:[{id:1, question:'Ready?', askedMs:1, state:'waiting',
    rev:1, seenRev:1, replies:[{kind:'context', text:'The other reply is ready.', gist:[], atMs:2}]}]};
  const item = migrate(old, 'legacy-context')!.items[0]!;
  expect(item).toMatchObject({state:'waiting', rev:2, seenRev:1,
    replies:[{kind:'other-turn', gist:['The other reply is ready.'], unseen:true}]});
});

test('questions over 4,000 characters are stored short, also far under the budget', () => {
  const long = 'Is the paste right? ' + 'p'.repeat(3_981);
  const limit = 'Is the limit right? ' + 'q'.repeat(3_980);
  expect([long.length, limit.length]).toEqual([4_001, 4_000]);
  const reply = {kind:'answer' as const, text:'It is right. ' + 'a'.repeat(1_900), gist:['It is right.'], atMs:5};
  const partial = {...reply, kind:'partial' as const};
  const input = initial('short', [
    {id:1, question:long, askedMs:1, state:'answered', rev:3, seenRev:2, replies:[reply]},
    {id:2, question:long, askedMs:2, state:'waiting', rev:0, seenRev:0, replies:[]},
    {id:3, question:limit, askedMs:3, state:'answered', rev:1, seenRev:1, replies:[reply]},
    {id:4, question:long, askedMs:4, state:'interrupted', rev:1, seenRev:1, replies:[partial]},
  ]);
  const before = structuredClone(input);
  const saved = compact(input);
  const head = long.slice(0, 160);
  const short = {question:head, qhead:head, qdigest:digest(long), qlength:4_001};
  expect(saved).toEqual({...before, items:[
    {...before.items[0]!, ...short}, before.items[1]!, before.items[2]!, before.items[3]!]});
  expect(input).toEqual(before);
  expect(compact(saved)).toEqual(saved);
  const full = compact(input, 1);
  expect(full.items[1]).toEqual(before.items[1]!);
  const {text, ...rest} = partial;
  expect(full.items[3]).toEqual({...before.items[3]!,
    replies:[{...rest, head:text.slice(0, 160), digest:digest(text), length:text.length}]});
});
