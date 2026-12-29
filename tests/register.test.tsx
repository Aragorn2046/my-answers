import { expect, mock, test } from 'claude-code/testing';
import { register } from '../hooks/register';
import { compact, digest, extractState, initial } from '../hooks/core';
let latestPrompt = '';
const PANE = { plugin: 'my-answers', surface: 'terminal', component: 'Pane', requestId: 'my-answers', props: { title: 'My answers', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } } as const;
test('captures an answer without marking it seen when drawn', async ($, on) => {
  mock.store(on);
  mock.clock(on);
  on('session.id', () => ({ value: 'test-capture' }));
  on('session.messages', () => ({ value: [] }));
  on('session.start', (_, e) => ({ cwd: e.cwd }));
  on('command.register', (_, e) => ({ value: { command: e.name } }));
  on('ui.status', () => ({ value: undefined }));
  on('ui.open', () => ({ value: { isPlaced: true } }));
  on('turn.start', (_, e) => ({ turnId: e.turnId }));
  on('turn.complete', (_, e) => ({ text: e.answer }));
  on('prompt.submit', (_, e) => ({ text: e.text }));
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
  await $.prompt.submit({ text: 'Is the backup complete?', wait: false, origin: { kind: 'composer' } });
  await $.turn.start({ text: 'Is the backup complete?', turnId: 'turn-1' });
  await $.turn.complete({ turnId: 'turn-1', answer: 'The backup completed successfully.', durationMs: 1, isAborted: false, reason: 'answer' });
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type: 'Text', text: /backup completed successfully/ })).toBeDefined();
  expect(await ui.find({ type: 'Text', text: /1 new/ })).toBeDefined();
  await ui.press({ key: 'expand' });
  expect(await ui.find({ type: 'Text', text: /1 new/ })).toBeUndefined();
  await ui.unmount();
});
test('empty session is available on all surfaces', async ($, on) => {
  mock.store(on);
  mock.clock(on);
  on('session.id', () => ({ value: 'test-empty' }));
  on('session.messages', () => ({ value: [] }));
  on('session.start', (_, e) => ({ cwd: e.cwd }));
  on('command.register', (_, e) => ({ value: { command: e.name } }));
  on('ui.status', () => ({ value: undefined }));
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true });
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface });
    expect(await ui.find({ type: 'Text', text: 'No questions asked in this session yet.' })).toBeDefined();
    await ui.unmount();
  }
});
import type { On, PaneOpenArgs } from 'claude-code';
import type { Engine } from 'claude-code/testing';
function setup(on: On, id: string, entries: Readonly<Record<string, unknown>> = {},
  options: { open?: () => Promise<void>; counted?: ReturnType<typeof countedStore> } = {}) {
  latestPrompt = '';
  const world: {
    sessionId: string;
    status?: string;
    messageReads: number;
    opens: PaneOpenArgs[];
    closes: number;
    paneOpen: boolean;
    messagesUnavailable?: boolean;
    clock?: ReturnType<typeof mock.clock>;
    messages: Array<{
      role: 'user' | 'assistant';
      text: string;
      toolUses: Array<{tool_use_id: string; tool: string; input: Record<string, unknown>}>;
    }>;
  } = { sessionId: id, opens: [], closes: 0, paneOpen: false, messages: [], messageReads: 0 };
  if (options.counted) mockCountedStore(on, options.counted);
  else mock.store(on, entries);
  world.clock = mock.clock(on);
  on('session.id', () => ({ value: world.sessionId }));
  on('session.messages', () => {
    world.messageReads++;
    if (world.messagesUnavailable) throw Error('transcript unavailable');
    return { value: world.messages };
  });
  on('session.start', (_, event) => ({ cwd: event.cwd }));
  on('command.register', (_, event) => ({ value: { command: event.name } }));
  on('ui.status', (_, event) => {
    world.status = event.text;
    return { value: undefined };
  });
  on('ui.open', async (_, event) => {
    if (options.open) await options.open();
    world.opens.push(event);
    world.paneOpen = true;
    return { value: { isPlaced: true } };
  });
  on('ui.close', () => {
    world.closes++;
    world.paneOpen = false;
    return {value:undefined};
  });
  on('turn.start', (_, event) => ({ turnId: event.turnId }));
  on('turn.complete', (_, event) => ({ text: event.answer }));
  on('prompt.submit', (_, event) => { if (!event.turnId) latestPrompt = event.text; return { text: event.text }; });
  return world;
}

async function start($: Engine) {
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true });
}

async function ask($: Engine, text: string, turnId?: string) {
  if (!turnId) latestPrompt = text;
  await $.prompt.submit({ text, wait: false, origin: { kind: 'composer' }, ...(turnId ? { turnId } : {}) });
}

async function begin($: Engine, turnId: string) {
  await $.turn.start({ text: latestPrompt, turnId });
}

async function finish($: Engine, turnId: string, answer = 'The answer is complete.', isAborted = false) {
  await $.turn.complete({ turnId, answer, durationMs: 1, isAborted, reason: 'answer' });
}

async function openPane($: Engine) {
  await $.command.run({ command: 'my-answers', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 100 } });
}
function deleteEntry(values: Map<string, unknown>, event: {key: string; ifVersion?: number}) {
  if (event.ifVersion === undefined) {
    values.delete(event.key);
    return {value:undefined};
  }
  const isDeleted = event.ifVersion === 0 && values.delete(event.key);
  return {value:{isDeleted, version:isDeleted ? 1 : 0}};
}
test('session start opens the pane without taking focus', async ($, on) => {
  const world = setup(on, 'start-open');
  await start($);
  await world.clock!.settle();
  expect(world.opens).toHaveLength(1);
  expect(world.opens[0]?.id).toBe('my-answers');
  expect('focus' in world.opens[0]!).toBe(false);
  expect(world.opens[0]?.rows).toBeGreaterThan(0);
});
test('a non-interactive session start does not open the pane', async ($, on) => {
  const world = setup(on, 'start-non-interactive');
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false });
  await ask($, 'Continue work.');
  await world.clock!.settle();
  expect(world.opens).toHaveLength(0);
});
test('a session saved by 0.6.0 with open false still opens', async ($, on) => {
  const world = setup(on, 'start-legacy', {'answers:s:start-legacy': {...initial('start-legacy'), open:false}});
  await start($);
  await world.clock!.settle();
  expect(world.opens).toHaveLength(1);
  expect('focus' in world.opens[0]!).toBe(false);
});
function paneHooks(id: string, stored?: ReturnType<typeof initial>, beforeOpen?: () => void | Promise<void>) {
  const handlers: Record<string, (...args: any[]) => any> = {};
  const opens: PaneOpenArgs[] = [];
  const state = new Map<string, {value: unknown; version: number}>();
  const store = new Map<string, unknown>();
  if (stored) store.set(`answers:s:${id}`, stored);
  const engine = {
    session: { id: () => id, messages: () => [] },
    store: {
      get: (key: string) => store.get(key),
      keys: () => [...store.keys()],
      set: (key: string, value: unknown) => { store.set(key, value); },
    },
    command: { register: () => ({ command: 'my-answers' }) },
    clock: { now: () => 0, after: () => ({ cancel() {} }) },
    state: {
      get: ({key}: {key: string}) => state.get(key) ?? { value: undefined, version: 0 },
      set: ({key}: {key: string}, value: unknown) => {
        const version = (state.get(key)?.version ?? 0) + 1;
        state.set(key, { value, version });
        return { isSet: true, version };
      },
    },
    ui: {
      status() {},
      open: async (event: PaneOpenArgs) => {
        await beforeOpen?.();
        opens.push(event);
        return { isPlaced: true };
      },
    },
  };
  const reload = () => {
    register(((name: string, ...args: any[]) => { handlers[name] = args.at(-1); }) as On, {});
  };
  reload();
  const drain = async () => {
    // Let a detached pane open enqueue its state update in the fake engine.
    for (let n = 0; n < 20; n++) await Promise.resolve();
    return handlers['turn.start']!(engine, {text: '', turnId: 'drain'}, async (event: unknown) => event);
  };
  return { handlers, engine, opens, reload, drain, store, get value() {
    return (state.get('list')?.value as {value: ReturnType<typeof initial>} | undefined)?.value;
  } };
}
test('session start reopens a pane closed on unload', async () => {
  const { handlers, engine, opens, drain, store } = paneHooks('start-after-unload');
  const next = async (event: unknown) => event;
  const startEvent = { cwd: '/', surface: 'terminal', isInteractive: true };
  await handlers['session.start']!(engine, startEvent, next);
  await drain();
  expect(opens).toHaveLength(1);
  const closeEvent = { id: 'my-answers', origin: { kind: 'unload' } };
  expect(await handlers['ui.close']!(engine, closeEvent, next)).toBe(closeEvent);
  expect(store.get('answers:s:start-after-unload')).toMatchObject({ open: false });
  expect(await handlers['session.start']!(engine, startEvent, next)).toBe(startEvent);
  await drain();
  expect(opens).toHaveLength(2);
  expect('focus' in opens[1]!).toBe(false);
});
test('a stalled session start auto-open still forwards the event', async () => {
  let started!: () => void;
  const opening = new Promise<void>(resolve => { started = resolve; });
  const { handlers, engine } = paneHooks('start-open-stalled', undefined, async () => {
    started();
    await new Promise<never>(() => {});
  });
  const event = { cwd: '/', surface: 'terminal', isInteractive: true };
  expect(await handlers['session.start']!(engine, event, async (received: unknown) => received)).toBe(event);
  await opening;
});
test('a close by another plugin permits auto-open on the next prompt', async () => {
  const { handlers, engine, opens, drain } = paneHooks('plugin-close');
  const next = async (event: unknown) => event;
  await handlers['session.start']!(engine, {cwd: '/', surface: 'terminal', isInteractive: true}, next);
  await drain();
  expect(opens).toHaveLength(1);
  await handlers['ui.close']!(engine, {id: 'my-answers', origin: {kind: 'plugin'}}, next);
  await handlers['prompt.submit']!(engine, {text: 'Continue work.', wait: false, origin: {kind: 'composer'}}, next);
  await drain();
  expect(opens).toHaveLength(2);
});
test('only a human prompt auto-opens a closed pane', async () => {
  const { handlers, engine, opens, drain } = paneHooks('prompt-origin');
  const next = async (event: unknown) => event;
  engine.state.set({key: 'isInteractive'}, true);
  const prompt = { text: 'Continue work.', wait: false, origin: { kind: 'composer' } };
  for (const event of [
    { ...prompt, origin: { kind: 'task-notification' } },
    { ...prompt, agentId: 'child' },
    { ...prompt, isMeta: true },
  ]) await handlers['prompt.submit']!(engine, event, next);
  await drain();
  expect(opens).toHaveLength(0);
  expect(await handlers['prompt.submit']!(engine, prompt, next)).toBe(prompt);
  await drain();
  expect(opens).toHaveLength(1);
  expect('focus' in opens[0]!).toBe(false);
  await handlers['prompt.submit']!(engine, prompt, next);
  await drain();
  expect(opens).toHaveLength(1);
});
test('unload close flushes saves when updating pane state fails', async () => {
  const { handlers, engine, drain, store } = paneHooks('failed-unload');
  const next = async (event: unknown) => event;
  await handlers['session.start']!(engine, {cwd: '/', surface: 'terminal', isInteractive: true}, next);
  await drain();
  engine.state.set = () => { throw Error('state unavailable'); };
  const event = {id: 'my-answers', origin: {kind: 'unload'}};
  expect(await handlers['ui.close']!(engine, event, next)).toBe(event);
  expect(store.get('answers:s:failed-unload')).toMatchObject({open: false});
});
test('returning to a hidden session closes an inherited pane', async ($, on) => {
  const world = setup(on, 'start-hidden', {
    'answers:s:prompt-resume': { ...initial('prompt-resume'), open: true, hidden: true },
  });
  await start($);
  await world.clock!.settle();
  const ui = await $.ui.mount({...PANE, props:{...PANE.props, placement:'inline', bodyColumns:38}});
  await ui.press({key:'hide'});
  expect(world.paneOpen).toBe(false);
  await ui.unmount();
  await ask($, 'Continue work.');
  await world.clock!.settle();
  expect(world.opens).toHaveLength(1);
  world.sessionId = 'prompt-resume';
  await ask($, 'Continue work.');
  await world.clock!.settle();
  expect(world.opens).toHaveLength(2);
  expect('focus' in world.opens[1]!).toBe(false);
  expect(world.paneOpen).toBe(true);
  world.sessionId = 'start-hidden';
  await start($);
  await start($);
  await ask($, 'Continue work.');
  await world.clock!.settle();
  expect(world.opens).toHaveLength(2);
  expect(world.closes).toBe(2);
  expect(world.paneOpen).toBe(false);
  await openPane($);
  expect(world.opens[2]?.focus).toBe(true);
  expect(world.paneOpen).toBe(true);
});

test('Hide follows a refit already in progress', async ($, on) => {
  let release: (() => void) | undefined;
  let block = false;
  const world = setup(on, 'hide-refit', {}, {open: async () => {
    if (block) await new Promise<void>(resolve => { release = resolve; });
  }});
  await start($); await world.clock!.settle();
  const ui = await $.ui.mount({...PANE, props:{...PANE.props, placement:'inline', bodyColumns:38}});
  block = true;
  const prompt = ask($, 'Is the receipt ready?');
  for (let n = 0; n < 5000 && !release; n++) await Promise.resolve();
  expect(release).toBeDefined();
  const hide = ui.press({key:'hide'});
  block = false;
  release!();
  await Promise.all([prompt, hide]);
  await ask($, 'Continue work.');
  await world.clock!.settle();
  expect(world.opens).toHaveLength(2);
  expect(world.closes).toBe(1);
  expect(world.paneOpen).toBe(false);
  await ui.unmount();
});

test('a late initial open cannot undo Hide', async ($, on) => {
  let release: (() => void) | undefined;
  const world = setup(on, 'hide-initial', {}, {open: async () => {
    if (!release) await new Promise<void>(resolve => { release = resolve; });
  }});
  await start($);
  for (let n = 0; n < 5000 && !release; n++) await Promise.resolve();
  expect(release).toBeDefined();
  const ui = await $.ui.mount(PANE);
  await ui.press({key:'hide'});
  expect(world.closes).toBe(1);
  release!();
  await world.clock!.settle();
  expect(world.opens).toHaveLength(1);
  expect(world.closes).toBe(2);
  expect(world.paneOpen).toBe(false);
  await ui.unmount();
});

test('a failed hide-list read preserves earlier hides and retries', async () => {
  const {handlers, engine, opens, drain} = paneHooks('hide-read-current');
  const get = engine.state.get;
  const ref = {key:'hiddenInSession'};
  engine.state.set(ref, ['hide-read-original']);
  let failing = true;
  engine.state.get = key => {
    if (failing && key.key === ref.key) throw Error('state temporarily unavailable');
    return get(key);
  };
  const next = async (e: unknown) => e;
  const event = {cwd:'/', surface:'terminal', isInteractive:true};
  await handlers['session.start']!(engine, event, next);
  await handlers['ui.close']!(engine, {id:'my-answers', origin:{kind:'person'}}, next);
  expect(get(ref).value).toEqual(['hide-read-original']);
  failing = false;
  engine.session.id = () => 'hide-read-original';
  await handlers['session.start']!(engine, event, next);
  await drain();
  expect(opens).toHaveLength(0);
  expect(get(ref).value).toEqual(['hide-read-current','hide-read-original']);
});
test('hiding in a second session preserves the first hide and the command clears only the current hide', async () => {
  const pane = paneHooks('hide-a');
  const { handlers, engine, opens, drain } = pane;
  const next = async (event: unknown) => event;
  const close = {id: 'my-answers', origin: {kind: 'person'}};
  const prompt = {text: 'Continue work.', wait: false, origin: {kind: 'composer'}};
  await handlers['session.start']!(engine, {cwd: '/', surface: 'terminal', isInteractive: true}, next);
  await drain();
  expect(opens).toHaveLength(1);
  await handlers['ui.close']!(engine, close, next);
  engine.session.id = () => 'hide-b';
  await handlers['prompt.submit']!(engine, prompt, next);
  await drain();
  expect(opens).toHaveLength(2);
  await handlers['ui.close']!(engine, close, next);
  expect(pane.value?.open).toBe(false);
  engine.session.id = () => 'hide-a';
  await handlers['prompt.submit']!(engine, prompt, next);
  await drain();
  expect(opens).toHaveLength(2);
  expect(pane.value?.open).toBe(false);
  await handlers['command.run']!(engine);
  expect(opens).toHaveLength(3);
  const hidden = engine.state.get({key: 'hiddenInSession'}).value;
  expect(hidden).toContain('hide-b');
  expect(hidden).not.toContain('hide-a');
});
test('a session switch keeps the shared pane open and the new record closed', async () => {
  const pane = paneHooks('switch-open');
  const { handlers, engine, opens, drain, store } = pane;
  const next = async (event: unknown) => event;
  await handlers['session.start']!(engine, {cwd: '/', surface: 'terminal', isInteractive: true}, next);
  await drain();
  expect(pane.value?.open).toBe(true);
  engine.session.id = () => 'switch-closed';
  store.set('answers:s:switch-closed', {...initial('switch-closed'), open: false});
  await handlers['prompt.submit']!(engine, {text: 'Continue work.', wait: false, origin: {kind: 'composer'}}, next);
  await drain();
  expect(opens).toHaveLength(1);
  expect(pane.value).toMatchObject({sessionId: 'switch-closed', open: false});
  engine.session.id = () => 'switch-open';
  await handlers['prompt.submit']!(engine, {text: 'Continue work.', wait: false, origin: {kind: 'composer'}}, next);
  await drain();
  expect(opens).toHaveLength(1);
  expect(pane.value).toMatchObject({sessionId: 'switch-open', open: true});
});
test('the command reopens a hidden pane and the next prompt keeps it open', async ($, on) => {
  const world = setup(on, 'command-reopen');
  await start($);
  await world.clock!.settle();
  const ui = await $.ui.mount(PANE);
  await ui.press({key:'hide'});
  await ui.unmount();
  await openPane($);
  expect(world.opens).toHaveLength(2);
  expect(world.opens[1]?.focus).toBe(true);
  await ask($, 'Continue work.');
  await world.clock!.settle();
  expect(world.opens).toHaveLength(2);
});
test('Hide closes the pane even when a command is queued during it', async ($, on) => {
  const world = setup(on, 'hide-then-command');
  let release: (() => void) | undefined;
  on('state.set', async (_, event, next) => {
    if (event.plugin === 'my-answers' && event.key === 'hiddenInSession' && !release)
      await new Promise<void>(resolve => { release = resolve; });
    return next(event);
  });
  await start($);
  await world.clock!.settle();
  const ui = await $.ui.mount(PANE);
  const hiding = ui.press({key:'hide'});
  for (let n = 0; n < 5000 && !release; n++) await Promise.resolve();
  expect(release).toBeDefined();
  const reopening = openPane($);
  await world.clock!.settle();
  release!();
  await Promise.all([hiding, reopening]);
  expect(world.opens).toHaveLength(2);
  expect(world.opens[1]?.focus).toBe(true);
  expect(world.closes).toBe(1);
  expect(world.paneOpen).toBe(true);
  await ui.unmount();
});
test('optional state write failures preserve in-process pane choices', async () => {
  const { handlers, engine, opens, drain } = paneHooks('optional-state');
  const next = async (event: unknown) => event;
  const set = engine.state.set;
  let failingKey = 'isInteractive';
  engine.state.set = (ref, value) => {
    if (ref.key === failingKey) throw Error('state unavailable');
    return set(ref, value);
  };
  await handlers['session.start']!(engine, {cwd: '/', surface: 'terminal', isInteractive: true}, next);
  await drain();
  expect(opens).toHaveLength(1);
  failingKey = 'hiddenInSession';
  await handlers['ui.close']!(engine, {id: 'my-answers', origin: {kind: 'person'}}, next);
  const prompt = {text: 'Continue work.', wait: false, origin: {kind: 'composer'}};
  await handlers['prompt.submit']!(engine, prompt, next);
  await drain();
  expect(opens).toHaveLength(1);
  expect(await handlers['command.run']!(engine)).toEqual({text: 'My answers pane opened.'});
  expect(opens).toHaveLength(2);
});
test('a same-session hide survives a hot reload and the next prompt', async () => {
  const id = 'reload-hidden';
  const pane = paneHooks(id, { ...initial(id), open: false, hidden: true });
  const { handlers, engine, opens, drain } = pane;
  const next = async (event: unknown) => event;
  const startEvent = { cwd: '/', surface: 'terminal', isInteractive: true };
  await handlers['session.start']!(engine, startEvent, next);
  await drain();
  expect(opens).toHaveLength(1);
  expect('focus' in opens[0]!).toBe(false);
  await handlers['ui.close']!(engine, { id: 'my-answers', origin: { kind: 'person' } }, next);
  expect(pane.value?.open).toBe(false);
  expect(engine.state.get({key: 'hiddenInSession'}).value).toContain(id);
  pane.reload();
  const prompt = {text: 'Continue work.', wait: false, origin: {kind: 'composer'}};
  await handlers['prompt.submit']!(engine, prompt, next);
  await pane.drain();
  expect(opens).toHaveLength(1);
  expect(pane.value?.open).toBe(false);

  const restored = 'reload-hidden-from-state';
  engine.state.set({key: 'hiddenInSession'}, [id, restored]);
  pane.reload();
  engine.session.id = () => restored;
  await handlers['prompt.submit']!(engine, prompt, next);
  await drain();
  expect(opens).toHaveLength(1);
  engine.session.id = () => id;
  await handlers['command.run']!(engine);
  pane.reload();
  await handlers['prompt.submit']!(engine, prompt, next);
  await pane.drain();
  expect(opens).toHaveLength(3);
  expect('focus' in opens[2]!).toBe(false);
});
test('a prompt after hot reload without known interactivity does not open', async () => {
  const pane = paneHooks('reload-unknown-interactivity');
  pane.reload();
  const event = {text: 'Continue work.', wait: false, origin: {kind: 'composer'}};
  await pane.handlers['prompt.submit']!(pane.engine, event, async (received: unknown) => received);
  await pane.drain();
  expect(pane.opens).toHaveLength(0);
});
test('openOnStart false disables both kinds of auto-open', {options:{openOnStart:false}}, async ($, on) => {
  const world = setup(on, 'start-disabled');
  await start($);
  await ask($, 'Continue work.');
  await world.clock!.settle();
  world.sessionId = 'prompt-disabled';
  await ask($, 'Continue work.');
  await world.clock!.settle();
  expect(world.opens).toHaveLength(0);
});
test('auto-open retries after a failed session load', async ($, on) => {
  const id = 'start-load-failed';
  const clock = mock.clock(on);
  let failing = true;
  let opens = 0;
  on('store.get', (_, event) => {
    if (failing && event.key === `answers:s:${id}`) throw Error('temporary failure');
    return {value: event.key === `answers:s:${id}` ? {...initial(id), open:false, hidden:true} : undefined};
  });
  on('session.id', () => ({value:id}));
  on('session.messages', () => ({value:[]}));
  on('session.start', (_, event) => ({cwd:event.cwd}));
  on('command.register', (_, event) => ({value:{command:event.name}}));
  on('ui.status', () => ({value:undefined}));
  on('ui.open', () => { opens++; return {value:{isPlaced:true}}; });
  on('prompt.submit', (_, event) => ({text:event.text}));
  await start($);
  expect(opens).toBe(0);
  failing = false;
  await ask($, 'Continue work.');
  await clock.settle();
  expect(opens).toBe(1);
});
test('a failed prompt auto-open forwards the original event and retries', async () => {
  let attempts = 0;
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const pane = paneHooks('prompt-open-failed', undefined, async () => {
    if (++attempts === 1) {
      await blocked;
      throw Error('display unavailable');
    }
  });
  const { handlers, engine, opens, drain } = pane;
  engine.state.set({key: 'isInteractive'}, true);
  const event = { text: 'Continue work.', wait: false, origin: { kind: 'composer' } };
  let forwarded = 0;
  const next = async (received: unknown) => {
    forwarded++;
    expect(received).toBe(event);
    return received;
  };
  expect(await handlers['prompt.submit']!(engine, event, next)).toBe(event);
  expect(forwarded).toBe(1);
  release();
  await drain();
  expect(attempts).toBe(1);
  expect(opens).toHaveLength(0);
  expect(pane.value?.open).toBe(false);
  expect(await handlers['prompt.submit']!(engine, event, next)).toBe(event);
  await drain();
  expect(forwarded).toBe(2);
  expect(attempts).toBe(2);
  expect(opens).toHaveLength(1);
  expect('focus' in opens[0]!).toBe(false);
  expect(pane.value?.open).toBe(true);
});
test('a stalled prompt auto-open leaves turn start free to complete', async () => {
  let started!: () => void;
  const opening = new Promise<void>(resolve => { started = resolve; });
  let attempts = 0;
  const pane = paneHooks('prompt-open-stalled', undefined, async () => {
    attempts++;
    started();
    await new Promise<never>(() => {});
  });
  const { handlers, engine } = pane;
  engine.state.set({key: 'isInteractive'}, true);
  const next = async (event: unknown) => event;
  const prompt = {text: 'Is the backup ready?', wait: false, origin: {kind: 'composer'}};
  expect(await handlers['prompt.submit']!(engine, prompt, next)).toBe(prompt);
  await opening;
  const turn = {text: prompt.text, turnId: 'unblocked'};
  expect(await handlers['turn.start']!(engine, turn, next)).toBe(turn);
  expect(pane.value?.runningTurnId).toBe(turn.turnId);
  await handlers['prompt.submit']!(engine, prompt, next);
  await pane.drain();
  expect(attempts).toBe(1);
});
test('a question is answered by its turn', async ($, on) => {
  setup(on, 'answer');
  await start($);
  await ask($, 'Is it ready?');
  await begin($, 'a');
  await finish($, 'a');
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type: 'Text', text: /The answer is complete/ })).toBeDefined();
});
test('a question submitted during a turn joins that turn', async ($, on) => {
  setup(on, 'folded');
  await start($);
  await begin($, 'a');
  await $.prompt.submit({ text: 'Is it ready?', wait: false, origin: { kind: 'composer' }, turnId: 'a' });
  await finish($, 'a');
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type: 'Text', text: /The answer is complete/ })).toBeDefined();
});
test('a non-question adds nothing', async ($, on) => {
  setup(on, 'non-question');
  await start($);
  await ask($, 'Build the panel.');
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type: 'Text', text: /No questions asked/ })).toBeDefined();
});
test('events from an agent do not capture an answer', async ($, on) => {
  setup(on, 'agent');
  await start($);
  await ask($, 'Is it ready?');
  await $.turn.start({ text: '', turnId: 'agent', agentId: 'child' } as Parameters<Engine['turn']['start']>[0]);
  await $.turn.complete({ turnId: 'agent', answer: 'Agent answer.', durationMs: 1, isAborted: false, reason: 'answer', agentId: 'child' } as Parameters<Engine['turn']['complete']>[0]);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type: 'Text', text: 'Waiting for the answer' })).toBeDefined();
});
test('an interrupted turn is answered by a continuation', async ($, on) => {
  setup(on, 'interrupted');
  await start($);
  await ask($, 'Is it ready?');
  await begin($, 'a');
  await finish($, 'a', '', true);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type: 'Text', text: 'Interrupted before an answer' })).toBeDefined();
  await ask($, 'continue');
  await begin($, 'b');
  await finish($, 'b', 'The answer is now fully complete.');
  expect(await ui.find({ type: 'Text', text: /The answer is now fully complete/ })).toBeDefined();
});
test('a new prompt prevents an unrelated turn answering an old interruption', async ($, on) => {
  setup(on, 'new-thread');
  await start($);
  await ask($, 'Is it ready?');
  await begin($, 'a');
  await finish($, 'a', '', true);
  await ask($, 'Why is the build slow?');
  await begin($, 'b');
  await finish($, 'b');
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type: 'Text', text: 'Interrupted before an answer' })).toBeDefined();
  expect(await ui.find({ type: 'Text', text: /The answer is complete/ })).toBeDefined();
});
test('a mapped notification makes a seen answer new again', async ($, on) => {
  setup(on, 'revision');
  on('tool.call', () => ({result:'started'}));
  await start($);
  await ask($, 'Is it ready?');
  await begin($, 'a');
  await $.tool.call({tool:'Bash',command:'true', run_in_background:true,tool_use_id:'revision-tool'});
  await finish($, 'a');
  const ui = await $.ui.mount(PANE);
  await ui.press({ key: 'seen' });
  expect(await ui.find({ type: 'Text', text: /1 new/ })).toBeUndefined();
  await $.prompt.submit({text:'<tool-use-id>revision-tool</tool-use-id>',wait:false,origin:{kind:'task-notification'}});
  await begin($, 'b');
  await finish($, 'b', 'The answer has changed and the new verification is complete.');
  expect(await ui.find({ type: 'Text', text: /1 new/ })).toBeDefined();
});
test('drawing leaves answers unseen while selection marks them seen', async ($, on) => {
  setup(on, 'selection');
  await start($);
  await ask($, 'Is it ready?');
  await begin($, 'a');
  await finish($, 'a');
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type: 'Text', text: /1 new/ })).toBeDefined();
  await ui.press({ key: 'next' });
  expect(await ui.find({ type: 'Text', text: /1 new/ })).toBeUndefined();
});
test('mark all seen clears the status', async ($, on) => {
  const world = setup(on, 'status');
  await start($);
  await ask($, 'Is it ready?');
  await begin($, 'a');
  await finish($, 'a');
  expect(world.status).toBe('1 new');
  await ask($, 'Is the next job ready?');
  await world.clock!.settle();
  expect(world.status).toBe('1 new · 1 waiting');
  const ui = await $.ui.mount(PANE);
  await ui.press({ key: 'seen' });
  expect(world.status).toBe('1 waiting');
  await begin($, 'b');
  await finish($, 'b');
  await ui.press({ key: 'seen' });
  expect(world.status).toBeUndefined();
});
test('expand shows the full reply', async ($, on) => {
  setup(on, 'expand');
  await start($);
  await ask($, 'Is it ready?');
  await begin($, 'a');
  await finish($, 'a', 'The full reply contains useful details.');
  const ui = await $.ui.mount(PANE);
  await ui.press({ key: 'expand' });
  expect(await ui.find({ type: 'Text', text: 'You asked:' })).toBeUndefined();
  expect(await ui.find({ type: 'Text', text: /^Answer/ })).toBeDefined();
  expect(JSON.stringify(await ui.drawn())).toContain('The full reply contains useful details.');
});
test('card shows the entire long question', async ($, on) => {
  setup(on, 'expand-long');
  await start($);
  const question = `Is ${'x'.repeat(696)}?`;
  await ask($, question);
  const card = await $.ui.mount(PANE);
  expect(JSON.stringify(await card.drawn())).toContain(question);
  expect(JSON.stringify(await card.drawn())).not.toContain('You asked:');
  await card.unmount();
  await begin($, 'a');
  await finish($, 'a', 'The full reply contains useful details.');
  const ui = await $.ui.mount(PANE);
  await ui.press({ key: 'expand' });
  expect(await ui.find({ type: 'Text', text: 'You asked:' })).toBeUndefined();
  expect(JSON.stringify(await ui.drawn())).toContain(question);
});
test('a changed session rebuilds from its messages', async ($, on) => {
  const world = setup(on, 'first');
  await start($);
  world.sessionId = 'second';
  world.messages = [{ role: 'user', text: 'Is the second session ready?', toolUses: [] }, { role: 'assistant', text: 'The second session is ready.', toolUses: [] }];
  await ask($, 'Continue work.');
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type: 'Text', text: /The second session is ready/ })).toBeDefined();
});
test('opening requests a positive whole number of rows and refits to the body width', async ($, on) => {
  const world = setup(on, 'rows');
  await start($);
  await ask($, 'Is the question about the long and detailed backup ready for the planned review?');
  await openPane($);
  expect(world.opens[0]?.rows).toBeGreaterThan(0);
  expect(Number.isInteger(world.opens[0]?.rows)).toBe(true);
  await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline', bodyColumns: 38 } });
  const before = world.opens.length;
  await ask($, 'Is the next task ready?');
  await world.clock!.settle();
  expect(world.opens.length).toBeGreaterThan(before);
  expect(world.opens.at(-1)?.rows).toBeGreaterThan(0);
  expect(Number.isInteger(world.opens.at(-1)?.rows)).toBe(true);
});
test('drawing is read-only and pane events update the open flag', async ($, on) => {
  const world = setup(on, 'render-pure');
  let writes = 0;
  let saved: {shape:string; value: ReturnType<typeof initial>} | undefined;
  on('state.set', async (_, event, next) => {
    if (event.plugin === 'my-answers' && event.key === 'list') {
      writes++;
      saved = event.value as typeof saved;
    }
    return next(event);
  });
  await start($);
  await world.clock!.settle();
  const before = writes;
  const ui = await $.ui.mount({...PANE, props:{...PANE.props, placement:'inline', bodyColumns:38}});
  await ui.redraw();
  expect(writes).toBe(before);
  await openPane($);
  expect(saved?.value.open).toBe(true);
  expect(saved?.value.hidden).toBeUndefined();
  const afterOpen = writes;
  await ui.redraw();
  expect(writes).toBe(afterOpen);
  await ui.press({key:'hide'});
  expect(saved?.value.open).toBe(false);
  expect(saved?.value.hidden).toBeUndefined();
});
test('long gist text is present whole on terminal and desktop widths', async ($, on) => {
  setup(on, 'long');
  await start($);
  await ask($, 'Is the job done?');
  await begin($, 'a');
  const answer = 'The long answer contains every detail needed to understand the result and continue with the planned next step without losing any important information.';
  await finish($, 'a', answer);
  for (const surface of ['terminal', 'desktop'] as const) {
    for (const bodyColumns of [38, 60, 100]) {
      const ui = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, bodyColumns } });
      const tree = JSON.stringify(await ui.drawn());
      expect(tree).toContain(answer);
      expect(tree).not.toContain('…');
      await ui.unmount();
    }
  }
});

test('a malformed stored list is ignored and rebuilt', async ($, on) => {
  const world = setup(on, 'corrupt', {
    'answers:s:corrupt': { sessionId: 'corrupt', items: [null], selectedId: null, expandedId: null },
  });
  world.messages = [{ role: 'user', text: 'Is recovery working?', toolUses: [] }];
  await start($);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type: 'Text', text: 'Waiting for the answer' })).toBeDefined();
});

import { rowsFor, type View } from '../hooks/view';
import { cellsOf, wrapRows } from '../hooks/text';

type LayoutNode = { type: string; props?: Record<string, unknown>; children?: (LayoutNode | string)[] };

function layoutText(node: LayoutNode | string): string {
  if (typeof node === 'string') return node;
  if (node.type === 'Button') return `${node.props?.hotkey ? `${node.props.hotkey}: ` : ''}${node.props?.label ?? ''}`;
  return (node.children ?? []).map(layoutText).join('');
}

function layoutRows(node: LayoutNode | string, width: number): string[] {
  if (typeof node === 'string' || node.type === 'Text' || node.type === 'Button') return wrapRows(layoutText(node), Math.max(1, width));
  const props = node.props ?? {};
  const border = props.borderStyle ? 1 : 0;
  const inner = Math.max(1, width - 2 * (border + Number(props.paddingX ?? 0)));
  const children = (node.children ?? []).filter(child => child !== null);
  let rows: string[] = [];
  if (props.flexDirection === 'row' && props.flexWrap === 'wrap') {
    const gap = ' '.repeat(Number(props.columnGap ?? 0));
    for (const child of children) {
      const label = layoutText(child);
      const previous = rows.at(-1);
      if (previous !== undefined && cellsOf(previous + gap + label) <= inner) rows[rows.length - 1] = previous + gap + label;
      else rows.push(label);
    }
  } else if (props.flexDirection === 'row' && children.length) {
    const first = children[0]!;
    const firstText = layoutText(first);
    const firstWidth = typeof first === 'string' ? cellsOf(firstText) : Math.max(cellsOf(firstText), Number(first.props?.width ?? 0));
    const prefix = firstText + ' '.repeat(firstWidth - cellsOf(firstText) + Number(props.columnGap ?? 0));
    const tail = children.slice(1).flatMap(child => layoutRows(child, Math.max(1, inner - cellsOf(prefix))));
    rows = tail.map((line, index) => (index ? ' '.repeat(cellsOf(prefix)) : prefix) + line);
  } else {
    rows = children.flatMap(child => layoutRows(child, inner));
  }
  if (border) rows = ['', ...rows, ''];
  return [...Array(Number(props.marginTop ?? 0)).fill(''), ...rows];
}

test('rowsFor matches the drawn non-expanded tree', async ($, on) => {
  const world = setup(on, 'measure');
  world.messages = [
    { role: 'user', text: 'Is the detailed backup ready for the next review?', toolUses: [] },
    { role: 'assistant', text: 'The backup completed successfully and is ready for the next review.', toolUses: [] },
  ];
  await start($);
  const view: View = {
    sessionId: 'measure',
    items: [{ id: 1, question: 'Is the detailed backup ready for the next review?', askedMs: 0, state: 'answered', replies: [{kind: 'answer', gist: ['The backup completed successfully and is ready for the next review.'], atMs: 0, text: 'The backup completed successfully and is ready for the next review.'}], rev: 1, seenRev: 0, recovered: true, turnId: 'recovered-1' }],
    selectedId: null, expandedId: null, pendingStarts: [], thread: [], nowMs: 0, isFocused: true, notSaved: false,
  };
  for (const width of [38, 60, 100]) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: width } });
    const drawing = await ui.drawn() as unknown as LayoutNode;
    expect(rowsFor(view, width)).toBe(layoutRows(drawing, width).length);
    await ui.unmount();
  }
});

test('delayed commands do not modify the previous answer', async ($, on) => {
  const world = setup(on, 'command-update'); await start($); await ask($, 'Is it ready?'); await begin($, 'a');
  await finish($, 'a', 'The original answer is complete and preserved in the history.');
  await $.prompt.submit({ text: '/my-answers', command: {name:'my-answers', args:''}, wait: false, origin: { kind: 'composer' } } as Parameters<Engine['prompt']['submit']>[0]);
  await world.clock!.advance(3100);
  await begin($, 'b'); await finish($, 'b', 'The background verification has completed successfully for the entire deployment.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The original answer is complete');
  expect(tree).not.toContain('background verification has completed successfully');
});
test('a queued question stays waiting while a folded prompt joins the turn', async ($, on) => {
  setup(on, 'multiple'); await start($); await ask($, 'Is it ready?'); await ask($, 'Why is it slow?'); await begin($, 'a'); await ask($, 'Can automation run?', 'a');
  await finish($, 'a', 'The final answer covers all three questions.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree.split('The final answer covers all three questions.').length - 1).toBe(2);
});
test('acknowledgment resumes an interrupted question', async ($, on) => {
  setup(on, 'ack'); await start($); await ask($, 'Is it ready?'); await begin($, 'a'); await finish($, 'a', '', true);
  await ask($, 'go on'); await begin($, 'b'); await finish($, 'b', 'The old question now has an answer.');
  const ui = await $.ui.mount(PANE); expect(await ui.find({type:'Text', text:/old question now has an answer/})).toBeDefined();
});
test('test seed is ignored by default', async ($, on) => {
  setup(on, 'no-seed', {'answers:seed': {sessionId:'seed', items:[{id:1, question:'Is this a seed?', askedMs:0, state:'waiting', replies:[], rev:0, seenRev:0}], selectedId:null, expandedId:null}});
  await start($); const ui = await $.ui.mount(PANE); expect(await ui.find({type:'Text',text:/No questions asked/})).toBeDefined();
});
test('inline expanded rows match the rendered tree', async ($, on) => {
  setup(on, 'expanded-rows'); await start($); await ask($, 'Is the answer ready?'); await begin($, 'a');
  await finish($, 'a', 'The answer is ready.\n\nMore details are available.');
  const ui = await $.ui.mount({...PANE, props:{...PANE.props, placement:'inline', bodyColumns:60}}); await ui.press({key:'expand'});
  const drawing = await ui.drawn() as unknown as LayoutNode;
  const view: View = { ...initial('expanded-rows'), items:[{id:1,question:'Is the answer ready?',askedMs:0,state:'answered',replies:[{kind:'answer',gist:['The answer is ready.','More details are available.'],text:'The answer is ready.\n\nMore details are available.',atMs:0}],rev:1,seenRev:1}],selectedId:1,expandedId:1,nowMs:0,isFocused:true,notSaved:false };
  expect(layoutRows(drawing,60).length).toBe(rowsFor(view,60));
});
test('a cold restored thread accepts a later notification', async ($, on) => {
  setup(on, 'reload', {'answers:s:reload': {
    sessionId:'reload', selectedId:null, expandedId:null, humanPending:false, pendingHumanTexts:[],
    thread:[1], runningTurnId:'a', turnTargets:[1], toolItems:{'reload-tool':[1]},
    items:[{id:1, question:'Is it ready?', askedMs:1, state:'waiting', replies:[], turnId:'a', rev:0, seenRev:0}],
  }});
  await start($); await finish($, 'a', 'The original answer is now ready for the review.');
  await $.prompt.submit({text:'<tool-use-id>reload-tool</tool-use-id>',wait:false,origin:{kind:'task-notification'}});
  await begin($, 'b'); await finish($, 'b', 'The background verification has now completed successfully as well.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).not.toContain('The original answer is now ready');
  expect(tree).toContain('background verification has now completed');
});
test('a stalled store write does not delay the next prompt', async ($, on) => {
  const clock = mock.clock(on);
  on('store.keys', () => ({value:[]}));
  on('store.get', () => ({value:undefined}));
  on('store.set', async () => await new Promise<never>(() => {}));
  on('store.delete', () => ({value:undefined}));
  on('session.id', () => ({value:'slow-store'}));
  on('session.messages', () => ({value:[]}));
  on('session.start', (_, e) => ({cwd:e.cwd}));
  on('command.register', (_, e) => ({value:{command:e.name}}));
  on('ui.status', () => ({value:undefined}));
  on('prompt.submit', (_, e) => ({text:e.text}));
  await start($); await ask($, 'Is the first task ready?');
  await clock.advance(500);
  await ask($, 'Is the second task ready?');
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text',text:/2 waiting/})).toBeDefined();
});
test('state stores turn provenance for a hot reload', async ($, on) => {
  setup(on, 'state-roundtrip');
  let saved: {shape:string; value: ReturnType<typeof initial>} | undefined;
  on('state.set', async (_, event, next) => {
    if (event.plugin === 'my-answers' && event.key === 'list') saved = event.value as typeof saved;
    return next(event);
  });
  await start($); await ask($, 'Is it ready?'); await begin($, 'turn-1');
  expect(saved?.shape).toBe('answers-2');
  expect(saved?.value.runningTurnId).toBe('turn-1');
  expect(saved?.value.thread).toEqual([1]);
  expect(saved?.value.turnTargets).toEqual([1]);
  expect(saved?.value.pendingStarts).toEqual([]);
});
test('test seed is adopted only when enabled', {options:{liveTestSeed:true}}, async ($, on) => {
  setup(on, 'seed-enabled', {'answers:seed': {sessionId:'seed', items:[{id:1, question:'Is this the seed?', askedMs:0, state:'waiting', replies:[], rev:0, seenRev:0}], selectedId:null, expandedId:null}});
  await start($); const ui = await $.ui.mount(PANE); expect(await ui.find({type:'Text',text:/Is this the seed/})).toBeDefined();
});
test('stored list stays authoritative over transcript', async ($, on) => {
  const stored = {sessionId:'reconcile', selectedId:null, expandedId:null, items:[
    {id:2, question:'Is it ready?', askedMs:2, state:'answered', rev:1, seenRev:1,
      replies:[{kind:'answer',gist:['The survivor is ready.'],text:'The survivor is ready.',atMs:2}]},
  ]};
  const world = setup(on, 'reconcile', {'answers:s:reconcile':stored});
  world.messages = [{role:'user',text:'Is it ready?',toolUses:[]},
    {role:'assistant',text:'The evicted answer.',toolUses:[]},
    {role:'user',text:'Is it ready?',toolUses:[]}, {role:'assistant',text:'The survivor is ready.',toolUses:[]}];
  await start($); const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('1 asked'); expect(tree).toContain('The survivor is ready.');
  expect(tree).not.toContain('The evicted answer.');
});

test('bridge questions are captured and notifications never create questions', async ($, on) => {
  setup(on, 'origins');
  await start($);
  await $.prompt.submit({ text:'Is the remote task ready?', wait:false, origin:{kind:'bridge'} });
  await begin($, 'a');
  await finish($, 'a');
  await $.prompt.submit({ text:'Why is the task slow?', wait:false, origin:{kind:'task-notification'} });
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({ type:'Text', text:/1 asked/ })).toBeDefined();
});

test('background results follow their tool ID after another question and a local command', async ($, on) => {
  const world = setup(on, 'tool-provenance');
  on('tool.call', () => ({ result: 'started' }));
  await start($);
  await ask($, 'Is the first task ready?');
  await begin($, 'first');
  await $.tool.call({ tool:'Bash', command:'true', run_in_background:true, tool_use_id:'toolu_first' });
  await finish($, 'first', 'The first task has started and is running.');
  await ask($, 'Is the second task ready?');
  await begin($, 'second');
  await finish($, 'second', 'The second task finished successfully.');
  await $.prompt.submit({ text:'/my-answers', wait:false, origin:{kind:'composer'},
    command:{name:'my-answers'} as never });
  await world.clock!.advance(100);
  await $.prompt.submit({ text:'<task-notification><tool-use-id>toolu_first</tool-use-id></task-notification>',
    wait:false, origin:{kind:'task-notification'} });
  await $.turn.start({text:'<task-notification><tool-use-id>toolu_first</tool-use-id></task-notification>',
    turnId:'notification'});
  await finish($, 'notification', 'The first background task has now completed successfully.');
  const ui = await $.ui.mount(PANE);
  const tree = JSON.stringify(await ui.drawn());
  const first = tree.indexOf('Is the first task ready?');
  const second = tree.indexOf('Is the second task ready?');
  expect(second).toBeGreaterThanOrEqual(0);
  expect(first).toBeGreaterThan(second);
  expect(tree.match(/first background task has now completed/g)).toHaveLength(1);
  expect(tree.slice(first)).toContain('first background task has now completed');
  expect(tree.slice(second, first)).not.toContain('first background task has now completed');
});

test('session end waits for the current save', async ($, on) => {
  const clock = mock.clock(on);
  let release: (() => void) | undefined;
  let saved = false;
  on('store.keys', () => ({value:[]}));
  on('store.get', () => ({value:undefined}));
  on('store.set', async (_, e) => {
    if (e.key === 'answers:s:end-flush') {
      await new Promise<void>(resolve => { release = resolve; });
      saved = true;
    }
    return {value:undefined};
  });
  on('store.delete', () => ({value:undefined}));
  on('session.id', () => ({value:'end-flush'}));
  on('session.messages', () => ({value:[]}));
  on('session.start', (_, e) => ({cwd:e.cwd}));
  on('session.end', (_, e) => ({sessionId:e.sessionId}));
  on('command.register', (_, e) => ({value:{command:e.name}}));
  on('ui.status', () => ({value:undefined}));
  on('prompt.submit', (_, e) => ({text:e.text}));
  await start($);
  await ask($, 'Is the save ready?');
  let ended = false;
  const ending = $.session.end({reason:'other',sessionId:'end-flush',resume:{id:'end-flush'}})
    .then(() => { ended = true; });
  // Allow the asynchronous save chain enough microtasks to reach the pending write.
  for (let n = 0; n < 5000 && !release; n++) await Promise.resolve();
  expect(ended).toBe(false);
  expect(release).toBeDefined();
  await clock.advance(3000);
  expect(ended).toBe(false);
  release!();
  await ending;
  expect(saved).toBe(true);
});

test('a failed read blocks writes and retries on the next event', async ($, on) => {
  const clock = mock.clock(on);
  let failing = true;
  let writes = 0;
  on('store.keys', () => ({value:[]}));
  on('store.get', (_, e) => {
    if (failing && e.key === 'answers:s:failed-load') throw new Error('temporary failure');
    return {value:undefined};
  });
  on('store.set', () => { writes++; return {value:undefined}; });
  on('store.delete', () => ({value:undefined}));
  on('session.id', () => ({value:'failed-load'}));
  on('session.messages', () => ({value:[]}));
  on('session.start', (_, e) => ({cwd:e.cwd}));
  on('command.register', (_, e) => ({value:{command:e.name}}));
  on('ui.status', () => ({value:undefined}));
  on('prompt.submit', (_, e) => ({text:e.text}));
  await start($);
  await clock.advance(600);
  expect(writes).toBe(0);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text',text:/not loaded/})).toBeDefined();
  failing = false;
  await ask($, 'Is it working now?');
  expect(await ui.find({type:'Text',text:/Is it working now/})).toBeDefined();
});

test('a rebuilt waiting question accepts a later continuation', async ($, on) => {
  const world = setup(on, 'rebuilt-waiting');
  world.messages = [{role:'user',text:'Is the recovered task ready?',toolUses:[]}];
  await start($);
  await ask($, 'continue');
  await begin($, 'continuation');
  await finish($, 'continuation', 'The recovered task has completed successfully.');
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text',text:/recovered task has completed/})).toBeDefined();
});

test('saved long questions and replies are compact while the pane keeps the session', async ($, on) => {
  mock.clock(on);
  const bigQuestion = 'Context '.repeat(750);
  const items = Array.from({length:300}, (_, n) => ({
    id:n + 1, question:`${bigQuestion} Is item ${n} ready?`, askedMs:n,
    state:'answered', rev:2, seenRev:2, replies:[
      {kind:'answer',text:'Original answer must survive.',gist:['Original answer must survive.'],atMs:n},
      {kind:'update',text:'update '.repeat(1000),gist:['The update is complete.'],atMs:n+1},
    ],
  }));
  const values = new Map<string, unknown>([['answers:s:budget', {
    sessionId:'budget',selectedId:null,expandedId:null,items,
  }], ['answers:s:other-budget', {data:'o'.repeat(250_000)}]]);
  const operations: string[] = [];
  const total = (entries: Map<string, unknown>) => [...entries.values()].reduce<number>((sum, value) =>
    sum + new TextEncoder().encode(JSON.stringify(value)).length, 0);
  expect(total(values)).toBeGreaterThan(4_194_304);
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_, e) => ({value:values.get(e.key)}));
  on('store.set', (_, e) => {
    operations.push(e.key);
    const next = new Map(values); next.set(e.key, e.value);
    if (total(next) > 4_194_304) throw Error('Store limit exceeded');
    values.set(e.key, e.value); return {value:undefined};
  });
  on('store.delete', (_, e) => { values.delete(e.key); return {value:undefined}; });
  on('session.id', () => ({value:'budget'}));
  on('session.messages', () => ({value:[]}));
  on('session.start', (_, e) => ({cwd:e.cwd}));
  on('session.end', (_, e) => ({sessionId:e.sessionId}));
  on('command.register', (_, e) => ({value:{command:e.name}}));
  on('ui.status', () => ({value:undefined}));
  await start($);
  await $.session.end({reason:'other',sessionId:'budget',resume:{id:'budget'}});
  expect(operations.indexOf('answers:s:budget')).toBeGreaterThanOrEqual(0);
  expect(operations.indexOf('answers:m:budget')).toBeGreaterThan(operations.indexOf('answers:s:budget'));
  const saved = values.get('answers:s:budget') as typeof items extends never ? never : {
    items:typeof items; olderDropped:boolean;
  };
  expect(new TextEncoder().encode(JSON.stringify(saved)).length <= 1_000_000).toBe(true);
  expect(saved.items.length).toBe(300);
  expect(saved.items[0]!.question).toBe(bigQuestion.slice(0, 160));
  expect(values.has('answers:s:other-budget')).toBe(true);
  const ui = await $.ui.mount(PANE);
  expect(JSON.stringify(await ui.drawn())).toContain('300 asked');
});


test('long answer and update bodies are compacted in saved records', async ($, on) => {
  mock.clock(on);
  const answer = 'Answer '.repeat(40_000);
  const values = new Map<string, unknown>([['answers:s:priority', {
    sessionId:'priority',selectedId:null,expandedId:null,items:[{
      id:1,question:'Is it ready?',askedMs:1,state:'answered',rev:2,seenRev:2,
      replies:[{kind:'answer',text:answer,gist:['The answer is complete.'],atMs:1},
        {kind:'update',text:'Update '.repeat(200_000),gist:['The update is complete.'],atMs:2}],
    }],
  }]]);
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_, e) => ({value:values.get(e.key)}));
  on('store.set', (_, e) => { values.set(e.key, e.value); return {value:undefined}; });
  on('store.delete', (_, e) => { values.delete(e.key); return {value:undefined}; });
  on('session.id', () => ({value:'priority'}));
  on('session.messages', () => ({value:[]}));
  on('session.start', (_, e) => ({cwd:e.cwd}));
  on('session.end', (_, e) => ({sessionId:e.sessionId}));
  on('command.register', (_, e) => ({value:{command:e.name}}));
  on('ui.status', () => ({value:undefined}));
  await start($);
  await $.session.end({reason:'other',sessionId:'priority',resume:{id:'priority'}});
  const saved = values.get('answers:s:priority') as {items:{replies:{text?:string}[]}[]};
  expect(saved.items[0]!.replies[0]!.text).toBeUndefined();
  expect(saved.items[0]!.replies[1]!.text).toBeUndefined();
});


test('a substantive error completion is displayed as the answer', async ($, on) => {
  setup(on, 'error-answer');
  await start($);
  await ask($, 'Why did the task fail?');
  await begin($, 'error-turn');
  await $.turn.complete({ turnId:'error-turn', answer:'The disk is full and the task could not finish.',
    durationMs:1, isAborted:false, reason:'error' });
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text',text:/disk is full/})).toBeDefined();
});

test('chained background tools keep the originating question after another thread', async ($, on) => {
  setup(on, 'chain-engine');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the first task ready?'); await begin($, 'a');
  await $.tool.call({tool:'Bash',command:'true', run_in_background:true,tool_use_id:'chain-a'});
  await finish($, 'a', 'The first task has started successfully.');
  await ask($, 'Is the second task ready?'); await begin($, 'other');
  await finish($, 'other', 'The second task completed successfully.');
  await $.prompt.submit({text:'<task-notification><tool-use-id>chain-a</tool-use-id></task-notification>',wait:false,origin:{kind:'task-notification'}});
  await begin($, 'b'); await $.tool.call({tool:'Bash',command:'true', run_in_background:true,tool_use_id:'chain-b'});
  await finish($, 'b', 'The first task is still running with further checks.');
  await $.prompt.submit({text:'<task-notification><tool-use-id>chain-b</tool-use-id></task-notification>',wait:false,origin:{kind:'task-notification'}});
  await begin($, 'c'); await finish($, 'c', 'The first task finished and all verification checks have passed.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree.match(/first task finished and all verification checks have passed/g)?.length).toBe(1);
});

test('Error-prefixed explanation is an answer', async ($, on) => {
  setup(on, 'error-prefix'); await start($); await ask($, 'Why did the task fail?'); await begin($, 'a');
  await finish($, 'a', 'Error: the fixture timed out, so the run did not prove the patch.');
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text',text:/fixture timed out/})).toBeDefined();
});

test('a new session never adopts similar stored sessions', async ($, on) => {
  const prior = {sessionId:'old',items:[{id:1,question:'What next?',askedMs:123,state:'answered',rev:1,seenRev:0,
    replies:[{kind:'answer',text:'An unrelated old answer.',gist:['An unrelated old answer.'],atMs:123}]}],selectedId:null,expandedId:null};
  const world = setup(on, 'new', {'answers:s:old':prior,'answers:index':[{sessionId:'old',updatedMs:123,bytes:500}]});
  world.messages = [{role:'user',text:'What next?',toolUses:[]},{role:'assistant',text:'The new transcript has its own answer.',toolUses:[]}];
  await start($); const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('new transcript has its own answer');
  expect(tree).not.toContain('unrelated old answer');
  expect(tree).toContain('1 new');
});

test('eviction precedes the current session write', async ($, on) => {
  const clock = mock.clock(on);
  const values = new Map<string, unknown>([['answers:index',[
    {sessionId:'old',updatedMs:1,bytes:3_100_000}, {sessionId:'recent',updatedMs:2,bytes:500_000},
  ]],['answers:s:old',{filler:'x'.repeat(3_100_000)}],['answers:s:recent',{filler:'x'.repeat(500_000)}],
  ['answers:m:old',{updatedMs:-700_000,bytes:3_100_013,schema:2}],
  ['answers:m:recent',{updatedMs:2,bytes:500_013,schema:2}],
  ['answers:s:eviction',{sessionId:'eviction',items:[{id:1,question:'x'.repeat(700_000)+' Is it ready?',askedMs:1,state:'waiting',replies:[],rev:0,seenRev:0}],selectedId:null,expandedId:null}]]);
  const operations: string[] = [];
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_, e) => ({value:values.get(e.key), ...(e.isVersioned ? {version:0} : {})}));
  on('store.delete', (_, e) => { operations.push(`delete:${e.key}`); return deleteEntry(values, e); });
  on('store.set', (_, e) => { operations.push(`set:${e.key}`); values.set(e.key,e.value); return {value:undefined}; });
  on('session.id', () => ({value:'eviction'})); on('session.messages', () => ({value:[]}));
  on('session.start', (_,e) => ({cwd:e.cwd})); on('session.end', (_,e) => ({sessionId:e.sessionId}));
  on('command.register', (_,e) => ({value:{command:e.name}})); on('ui.status', () => ({value:undefined}));
  const now = clock.now();
  values.set('answers:m:old',{updatedMs:now-2_678_400_000,bytes:3_100_013,schema:2});
  values.set('answers:m:recent',{updatedMs:now,bytes:500_013,schema:2});
  await start($); await clock.advance(600);
  for (let n = 0; n < 6000; n++) await Promise.resolve();
  await $.session.end({reason:'other',sessionId:'eviction',resume:{id:'eviction'}});
  expect(operations.indexOf('delete:answers:s:old')).toBeGreaterThanOrEqual(0);
  expect(operations.indexOf('delete:answers:s:old') < operations.indexOf('set:answers:s:eviction')).toBe(true);
  expect(values.has('answers:s:eviction')).toBe(true);
  expect(values.has('answers:s:recent')).toBe(true);
  void clock;
});

test('a slow save cannot overwrite a later prompt and the next save includes it', async ($, on) => {
  const clock = mock.clock(on); const values = new Map<string, unknown>([['answers:s:slow-next', {
    sessionId:'slow-next', selectedId:null, expandedId:null, items:[{id:1,question:'Is the old task ready?',askedMs:1,
      state:'answered',rev:2,seenRev:2,replies:[{kind:'answer',text:'The old task finished.',gist:['The old task finished.'],atMs:1},
        {kind:'update',text:'x'.repeat(1_600_000),gist:['The update is ready.'],atMs:2}]}],
  }]]);
  let release: (() => void) | undefined; let first = true;
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_,e) => ({value:values.get(e.key)}));
  on('store.delete', (_,e) => {values.delete(e.key);return {value:undefined};});
  on('store.set', async (_,e) => {
    if (e.key === 'answers:s:slow-next' && first) {first = false; await new Promise<void>(resolve => {release = resolve;});}
    values.set(e.key,e.value); return {value:undefined};
  });
  on('session.id', () => ({value:'slow-next'})); on('session.messages', () => ({value:[]}));
  on('session.start', (_,e) => ({cwd:e.cwd})); on('session.end', (_,e) => ({sessionId:e.sessionId}));
  on('command.register', (_,e) => ({value:{command:e.name}})); on('ui.status', () => ({value:undefined}));
  on('prompt.submit', (_,e) => ({text:e.text}));
  await start($); await ask($, 'Is the first task ready?'); await clock.advance(600);
  for (let n = 0; n < 5000 && !release; n++) await Promise.resolve();
  expect(release).toBeDefined();
  await ask($, 'Is the second task ready?');
  const ui = await $.ui.mount(PANE); expect(await ui.find({type:'Text',text:/2 waiting/})).toBeDefined();
  release!();
  await $.session.end({reason:'other',sessionId:'slow-next',resume:{id:'slow-next'}});
  const saved = values.get('answers:s:slow-next') as {items:{question:string}[]};
  expect(saved.items.map(item => item.question)).toEqual(['Is the old task ready?','Is the first task ready?','Is the second task ready?']);
});


test('an explicit follow-up resumes the prior interrupted thread', async ($, on) => {
  setup(on, 'follow-up'); await start($); await ask($, 'Is the task ready?');
  await begin($, 'a'); await finish($, 'a', '', true);
  await ask($, 'go ahead'); await begin($, 'b');
  await finish($, 'b', 'The task is now complete and verified.');
  const ui = await $.ui.mount(PANE); expect(await ui.find({type:'Text',text:/now complete and verified/})).toBeDefined();
});


test('unknown schema is ignored and the transcript is rebuilt', async ($, on) => {
  const world = setup(on, 'future', {'answers:s:future': {schema:999,sessionId:'future',items:[],
    selectedId:null,expandedId:null}});
  world.messages = [{role:'user',text:'Is recovery ready?',toolUses:[]},
    {role:'assistant',text:'Recovery completed successfully.',toolUses:[]}];
  await start($); const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text',text:/Recovery completed successfully/})).toBeDefined();
  expect(await ui.find({type:'Text',text:/1 new/})).toBeDefined();
  expect(await ui.find({type:'Text',text:/not saved/})).toBeDefined();
});

test('a delayed slash command leaves an interrupted question alone', async ($, on) => {
  const world = setup(on, 'command-interrupted'); await start($);
  await ask($, 'Is the task ready?'); await begin($, 'first'); await finish($, 'first', '', true);
  await $.prompt.submit({text:'/some-skill',wait:false,origin:{kind:'composer'},command:{name:'some-skill'} as never});
  await world.clock!.advance(90_000); await begin($, 'command');
  await finish($, 'command', 'The skill completed successfully.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Interrupted before an answer'); expect(tree).not.toContain('skill completed');
});

test('tool notification keeps provenance while tool call is still pending', async ($, on) => {
  setup(on, 'pending-tool'); let release: (() => void) | undefined;
  on('tool.call', async () => { await new Promise<void>(resolve => {release = resolve;}); return {result:'done'}; });
  await start($); await ask($, 'Is the first task ready?'); await begin($, 'first');
  const call = $.tool.call({tool:'Bash',command:'true', run_in_background:true,tool_use_id:'pending-id'});
  for (let n = 0; n < 5000 && !release; n++) await Promise.resolve();
  expect(release).toBeDefined();
  await finish($, 'first', 'The first task started.');
  await ask($, 'Is the second task ready?'); await begin($, 'second'); await finish($, 'second', 'Second task is ready.');
  await $.prompt.submit({text:'<task-notification><tool-use-id>pending-id</tool-use-id></task-notification>',
    wait:false,origin:{kind:'task-notification'}});
  await begin($, 'notification'); await finish($, 'notification', 'The first background task completed successfully.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree.match(/first background task completed successfully/g)?.length).toBe(1);
  release!(); await call;
});

test('failed session switch clears old items, opens an error, and retries on next event', async ($, on) => {
  const clock = mock.clock(on); let id = 'old-load'; let fail = true; let writes = 0;
  on('store.keys', () => ({value:[]}));
  on('store.get', (_, e) => { if (id === 'new-load' && fail && e.key === 'answers:s:new-load') throw Error('failed');
    return {value:undefined}; });
  on('store.set', (_, e) => {if (e.key.includes('new-load')) writes++; return {value:undefined};});
  on('store.delete', () => ({value:undefined}));
  on('session.id', () => ({value:id})); on('session.messages', () => ({value:[]}));
  on('session.start', (_, e) => ({cwd:e.cwd})); on('command.register', (_, e) => ({value:{command:e.name}}));
  on('ui.status', () => ({value:undefined})); on('ui.open', () => ({value:{isPlaced:true}}));
  on('prompt.submit', (_, e) => ({text:e.text}));
  await start($); await ask($, 'Is the old session ready?'); id = 'new-load'; await openPane($);
  const ui = await $.ui.mount(PANE); let tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('not loaded'); expect(tree).toContain("Could not load this session's answers yet; retrying.");
  expect(tree).not.toContain('old session'); await clock.advance(600); expect(writes).toBe(0);
  fail = false; await ask($, 'Is the new session ready?'); tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('new session'); expect(tree).not.toContain('not loaded');
});

test('inactive records are evicted before a shrinking session is written', async ($, on) => {
  const clock = mock.clock(on);
  const current = {sessionId:'shrink',selectedId:null,expandedId:null,items:[{id:1,
    question:'Is this ready? ' + 'q'.repeat(299_000),askedMs:1,state:'answered',rev:1,seenRev:1,
    replies:[{kind:'answer',text:'x'.repeat(710_000),gist:['The answer is ready.'],atMs:1}]}]};
  const bytes = (value: unknown) => value === undefined ? 0 : new TextEncoder().encode(JSON.stringify(value)).length;
  const currentSize = bytes(current);
  const other = {data:'Café ' + 'o'.repeat(1_800_000)};
  const otherSize = bytes(other);
  const values = new Map<string, unknown>([['answers:index',[
    {sessionId:'indexed',updatedMs:2,bytes:otherSize},{sessionId:'shrink',updatedMs:3,bytes:currentSize},
  ]],['answers:s:indexed',other],['answers:m:indexed',{updatedMs:2,bytes:otherSize,schema:2}],
  ['answers:s:orphan',other],['answers:m:orphan',{updatedMs:-700_000,bytes:otherSize,schema:2}],
  ['answers:s:shrink',current]]);
  const ops:string[] = [];
  const total = () => [...values.values()].reduce<number>((n, value) => n + bytes(value), 0);
  on('store.keys', () => ({value:[...values.keys()]})); on('store.get', (_,e) => ({value:values.get(e.key), ...(e.isVersioned ? {version:0} : {})}));
  on('store.delete', (_,e) => {ops.push(`delete:${e.key}`);return deleteEntry(values, e);});
  on('store.set', (_,e) => {ops.push(`set:${e.key}`);
    const prospective = total() + bytes(e.value) - bytes(values.get(e.key));
    if (prospective > 4_194_304) throw Error('Store limit exceeded');
    values.set(e.key,e.value); return {value:undefined};});
  on('session.id', () => ({value:'shrink'})); on('session.messages', () => ({value:[]}));
  on('session.start', (_,e) => ({cwd:e.cwd})); on('session.end', (_,e) => ({sessionId:e.sessionId}));
  on('command.register', (_,e) => ({value:{command:e.name}})); on('ui.status', () => ({value:undefined}));
  const now = clock.now();
  values.set('answers:m:orphan',{updatedMs:now-2_678_400_000,bytes:otherSize,schema:2});
  values.set('answers:m:indexed',{updatedMs:now,bytes:otherSize,schema:2});
  await start($); await clock.advance(600);
  for (let n = 0; n < 6000; n++) await Promise.resolve();
  await $.session.end({reason:'other',sessionId:'shrink',resume:{id:'shrink'}});
  expect(ops.indexOf('set:answers:s:shrink')).toBeGreaterThanOrEqual(0);
  expect(ops.indexOf('delete:answers:s:orphan')).toBeGreaterThanOrEqual(0);
  expect(ops.indexOf('delete:answers:s:orphan')).toBeLessThan(ops.indexOf('set:answers:s:shrink'));
  expect(values.has('answers:m:orphan')).toBe(false);
  expect(values.has('answers:s:indexed')).toBe(true);
  expect(bytes(values.get('answers:s:shrink'))).toBeLessThan(400_000);
});


test('save failure publishes a warning and a later successful save clears it', async ($, on) => {
  const clock = mock.clock(on); let fail = true; const values = new Map<string, unknown>();
  on('store.keys', () => ({value:[...values.keys()]})); on('store.get', (_,e) => ({value:values.get(e.key)}));
  on('store.set', (_,e) => {if (fail) throw Error('save failed'); values.set(e.key,e.value);return {value:undefined};});
  on('store.delete', (_,e) => {values.delete(e.key);return {value:undefined};});
  on('session.id', () => ({value:'save-fail'})); on('session.messages', () => ({value:[]}));
  on('session.start', (_,e) => ({cwd:e.cwd})); on('command.register', (_,e) => ({value:{command:e.name}}));
  on('ui.status', () => ({value:undefined})); on('prompt.submit', (_,e) => ({text:e.text}));
  await start($); await ask($, 'Is the task ready?'); const ui = await $.ui.mount(PANE);
  await clock.advance(600);
  for (let n = 0; n < 5000; n++) await Promise.resolve();
  expect(await ui.find({type:'Text',text:/not saved/})).toBeDefined();
  fail = false; await ask($, 'Is the other task ready?'); await clock.advance(600);
  for (let n = 0; n < 5000; n++) await Promise.resolve();
  expect(await ui.find({type:'Text',text:/not saved/})).toBeUndefined();
});

test('capture error is cleared when a session is loaded', async ($, on) => {
  setup(on, 'capture-fail', { 'answers:s:capture-fail': { ...initial('capture-fail'), captureError: true } });
  await start($); const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text',text:/capture error/})).toBeUndefined();
  await ask($, 'Is the task ready?');
  expect(await ui.find({type:'Text',text:/capture error/})).toBeUndefined();
});

test('prompt with missing origin is captured without throwing', async ($, on) => {
  setup(on, 'missing-origin'); await start($);
  await $.prompt.submit({text:'Is the origin optional?',wait:false} as never);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text',text:/origin optional/})).toBeDefined();
  expect(await ui.find({type:'Text',text:/capture error/})).toBeUndefined();
});


test('multiline questions have accurate inline rows', async ($, on) => {
  setup(on, 'multiline-rows'); await start($);
  const question = 'Is this first line ready?\n\n\nAnd is this second line ready for the final review?';
  await ask($, question);
  const ui = await $.ui.mount({...PANE, props:{...PANE.props, placement:'inline', bodyColumns:38}});
  const drawing = await ui.drawn() as unknown as LayoutNode;
  const view: View = {...initial('multiline-rows'),items:[{id:1,question,askedMs:0,
    state:'waiting',replies:[],rev:0,seenRev:0}],nowMs:0,isFocused:true,notSaved:false};
  expect(layoutRows(drawing,38).length).toBe(rowsFor(view,38));
});


test('intervening notification does not steal a text-matched human start', async ($, on) => {
  setup(on, 'interleaved'); await start($);
  await ask($, 'Is the old task ready?'); await begin($, 'old'); await finish($, 'old', '', true);
  await ask($, 'Is the new task ready?');
  await $.prompt.submit({text:'<task-notification>done</task-notification>', wait:false,
    origin:{kind:'task-notification'}});
  await $.turn.start({text:'Is the new task ready?', turnId:'new'});
  await finish($, 'new', 'The new task is ready.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Interrupted before an answer');
  expect(tree).toContain('The new task is ready.');
});

test('unknown schema stays read only after module registration repeats', async ($, on) => {
  mock.clock(on);
  const future = {schema:999,sessionId:'future-reload',items:[],selectedId:null,expandedId:null,extra:'keep'};
  const values = new Map<string, unknown>([['answers:s:future-reload',future]]);
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_,e) => ({value:values.get(e.key)}));
  on('store.delete', (_,e) => {values.delete(e.key);return {value:undefined};});
  on('store.set', (_,e) => {values.set(e.key,e.value);return {value:undefined};});
  on('session.id', () => ({value:'future-reload'})); on('session.messages', () => ({value:[]}));
  on('session.start', (_,e) => ({cwd:e.cwd})); on('session.end', (_,e) => ({sessionId:e.sessionId}));
  on('command.register', (_,e) => ({value:{command:e.name}})); on('ui.status', () => ({value:undefined}));
  await start($);
  const handlers: Record<string, (...args: any[]) => any> = {};
  register(((name: string, ...args: any[]) => { handlers[name] = args.at(-1); }) as On, {});
  const event = {cwd:'/',surface:'terminal',isInteractive:true};
  await handlers['session.start']!($, event, async (e: unknown) => e);
  await handlers['session.end']!($, {sessionId:'future-reload'}, async (e: unknown) => e);
  expect(values.get('answers:s:future-reload')).toEqual(future);
  expect(values.has('answers:m:future-reload')).toBe(false);
});


test('unknown notification cannot answer an interrupted question', async ($, on) => {
  setup(on, 'unknown-notification'); await start($);
  await ask($, 'Is the first task ready?'); await begin($, 'first'); await finish($, 'first', '', true);
  await $.prompt.submit({text:'<tool-use-id>unmapped</tool-use-id>',wait:false,origin:{kind:'task-notification'}});
  await begin($, 'unknown'); await finish($, 'unknown', 'This unrelated task completed.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Interrupted before an answer');
  expect(tree).not.toContain('This unrelated task completed.');
});

test('load recovers only unique retained waiting answers', async ($, on) => {
  const make = (id: number, question: string) => ({id,question,askedMs:1,
    state:'waiting',replies:[],rev:0,seenRev:0});
  const stored = {...initial('recover-safe'),humanCount:4,items:[make(1,'Is the retained task ready?'),
    make(2,'Is the duplicate ready?')]};
  const world = setup(on, 'recover-safe', {'answers:s:recover-safe':stored});
  world.messages = [
    {role:'user',text:'Is the retained task ready?',toolUses:[]},
    {role:'assistant',text:'The retained task is complete.',toolUses:[]},
    {role:'user',text:'Is the duplicate ready?',toolUses:[]},
    {role:'assistant',text:'The first duplicate is complete.',toolUses:[]},
    {role:'user',text:'Is the duplicate ready?',toolUses:[]},
    {role:'assistant',text:'The second duplicate is complete.',toolUses:[]},
    {role:'user',text:'Is the evicted task ready?',toolUses:[]},
    {role:'assistant',text:'The evicted task is complete.',toolUses:[]},
  ];
  await start($); const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The retained task is complete.'); expect(tree).toContain('1 new');
  expect(tree).toContain('1 waiting'); expect(tree).not.toContain('duplicate is complete');
  expect(tree).not.toContain('evicted task');
});

test('tool without turn ID uses the running turn at its position in the queue', async ($, on) => {
  let block = false; let release: (() => void) | undefined;
  setup(on, 'busy-tool', {}, {open: async () => {
    if (block) await new Promise<void>(resolve => {release = resolve;});
  }});
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the first task ready?'); await begin($, 'first'); await openPane($);
  const ui = await $.ui.mount({...PANE,props:{...PANE.props,placement:'inline'}});
  for (let n = 0; n < 5000; n++) await Promise.resolve();
  block = true;
  const completion = finish($, 'first', 'The first task is ready.');
  for (let n = 0; n < 5000 && !release; n++) await Promise.resolve();
  expect(release).toBeDefined();
  const question = ask($, 'Is the second task ready?');
  const turn = $.turn.start({text:'Is the second task ready?',turnId:'second'});
  const call = $.tool.call({tool:'Bash',command:'true', run_in_background:true,tool_use_id:'busy-id'});
  block = false; release!(); await completion; await question; await turn; await call;
  await finish($, 'second', 'The second task has started.');
  await $.prompt.submit({text:'<tool-use-id>busy-id</tool-use-id>',wait:false,origin:{kind:'task-notification'}});
  await begin($, 'notification'); await finish($, 'notification', 'The second task is now fully complete.');
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The second task is now fully complete.');
  expect(tree.match(/second task is now fully complete/g)?.length).toBe(1);
});

test('active other session is never evicted when the budget cannot be met', async ($, on) => {
  const clock = mock.clock(on);
  const other = {data:'x'.repeat(3_500_000)};
  const values = new Map<string, unknown>([['answers:s:active',other],
    ['answers:m:active',{updatedMs:0,bytes:3_500_011,schema:2}]]);
  const ops: string[] = [];
  on('store.keys', () => ({value:[...values.keys()]})); on('store.get', (_,e) => ({value:values.get(e.key), ...(e.isVersioned ? {version:0} : {})}));
  on('store.delete', (_,e) => {ops.push(`delete:${e.key}`); return deleteEntry(values, e);});
  on('store.set', (_,e) => {ops.push(`set:${e.key}`); values.set(e.key,e.value); return {value:undefined};});
  on('session.id', () => ({value:'active-check'})); on('session.messages', () => ({value:[]}));
  on('session.start', (_,e) => ({cwd:e.cwd})); on('command.register', (_,e) => ({value:{command:e.name}}));
  on('ui.status', () => ({value:undefined})); on('prompt.submit', (_,e) => ({text:e.text}));
  const now = clock.now();
  values.set('answers:m:active',{updatedMs:now,bytes:3_500_011,schema:2});
  await start($); await ask($, 'Is the current task ready?'); await clock.advance(600);
  for (let n = 0; n < 5000; n++) await Promise.resolve();
  expect(values.has('answers:s:active')).toBe(true); expect(values.has('answers:m:active')).toBe(true);
  expect(ops).not.toContain('delete:answers:s:active'); expect(ops).toContain('set:answers:s:active-check');
  const ui = await $.ui.mount(PANE); expect(JSON.stringify(await ui.drawn())).not.toContain('not saved');
  values.set('answers:s:active',{data:'x'.repeat(4_150_000)});
  values.set('answers:m:active',{updatedMs:now,bytes:4_150_011,schema:2});
  ops.length = 0;
  await ask($, 'Is the larger storage retry ready?'); await clock.advance(600);
  for (let n = 0; n < 5000; n++) await Promise.resolve();
  expect(values.has('answers:s:active')).toBe(true); expect(values.has('answers:m:active')).toBe(true);
  expect(ops).not.toContain('delete:answers:s:active'); expect(ops).not.toContain('set:answers:s:active-check');
  expect(JSON.stringify(await ui.drawn())).toContain('not saved');
  await clock.advance(30 * 86_400_000 + 1);
  await ask($, 'Is the retry ready?'); await clock.advance(600);
  for (let n = 0; n < 5000; n++) await Promise.resolve();
  expect(values.has('answers:s:active')).toBe(false);
  expect(values.has('answers:s:active-check')).toBe(true);
  expect(JSON.stringify(await ui.drawn())).not.toContain('not saved');
});

test('status answers and mapped completion updates appear on the card', async ($, on) => {
  setup(on, 'status-engine');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the backup still running?'); await begin($, 'one');
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'status-tool'});
  await finish($, 'one', 'The backup is still running.');
  const ui = await $.ui.mount(PANE);
  let tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The backup is still running.');
  expect(tree).toContain('● new');
  const notification = '<task-notification><tool-use-id>status-tool</tool-use-id></task-notification>';
  await $.prompt.submit({text:notification, wait:false, origin:{kind:'task-notification'}});
  await begin($, 'two'); await finish($, 'two', 'Done.');
  tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Done.');
  expect(tree).toContain('Update');
  await ui.unmount();
});
test('continuation adds an answer after a promise and hides pure acknowledgements', async ($, on) => {
  setup(on, 'continuation-engine');
  await start($); await ask($, 'Why did it fail?'); await begin($, 'one');
  await finish($, 'one', "I'll check.");
  const ui = await $.ui.mount(PANE);
  await ui.press({key:'seen'});
  await ask($, 'continue'); await begin($, 'two'); await finish($, 'two', 'Will do.');
  expect(JSON.stringify(await ui.drawn())).not.toContain('● new');
  await ask($, 'continue'); await begin($, 'three'); await finish($, 'three', 'The disk was full.');
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain("I'll check.");
  expect(tree).toContain('The disk was full.');
  expect(tree).toContain('● new');
  await ui.unmount();
});
test('unknown start and a prompt carrying an old turn id have safe attribution', async ($, on) => {
  setup(on, 'exact-engine'); await start($);
  await ask($, 'Is the first task ready?');
  await ask($, 'Is the other task ready?');
  await $.turn.start({text:'unrelated',turnId:'unknown'});
  await finish($, 'unknown', 'An unrelated result.');
  await ask($, 'Is the second task ready?', 'unknown');
  await $.turn.start({text:'Is the second task ready?',turnId:'matched'});
  await finish($, 'matched', 'The second task is ready.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Waiting for the answer');
  expect(tree).toContain('The second task is ready.');
  expect(tree).not.toContain('An unrelated result.');
});

test('tool call before session start does not throw or show an error', async ($, on) => {
  const world = setup(on, '');
  on('tool.call', () => ({result:'started'}));
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'before-start'});
  await world.clock!.advance(600);
  const ui = await $.ui.mount(PANE);
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('No questions asked in this session yet.');
  expect(tree).not.toContain('capture error');
});

test('moving away leaves the automatic selection unread', async ($, on) => {
  setup(on, 'auto-seen'); await start($);
  await ask($, 'Is the first task ready?'); await begin($, 'first'); await finish($, 'first', 'First is ready.');
  await ask($, 'Is the second task ready?'); await begin($, 'second'); await finish($, 'second', 'Second is ready.');
  await openPane($);
  const ui = await $.ui.mount(PANE);
  expect(JSON.stringify(await ui.drawn())).toContain('2 new');
  await ui.press({key:'next'});
  expect(JSON.stringify(await ui.drawn())).toContain('1 new');
});

test('storage evicts only old sessions and compacts the current session', async ($, on) => {
  const clock = mock.clock(on); const now = clock.now();
  const current = {...initial('room'), items:[{id:1,question:'Is the task ready?',askedMs:1,state:'answered',
    replies:[{kind:'answer',text:'x'.repeat(200_000),gist:['Task ready.'],atMs:1}],rev:1,seenRev:0}]};
  const values = new Map<string, unknown>([
    ['answers:s:recent',{data:'x'.repeat(3_380_000)}],
    ['answers:m:recent',{updatedMs:now-172_800_000,bytes:3_380_011}],
    ['answers:s:old',{data:'x'.repeat(150_000)}],
    ['answers:m:old',{updatedMs:now-2_678_400_000,bytes:150_011}],
    ['answers:s:room',current], ['answers:seed',{data:'x'.repeat(500_000)}],
  ]);
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_,event) => ({value:values.get(event.key), ...(event.isVersioned ? {version:0} : {})}));
  on('store.delete', (_,event) => deleteEntry(values, event));
  on('store.set', (_,event) => {values.set(event.key,event.value); return {value:undefined};});
  on('session.id', () => ({value:'room'})); on('session.messages', () => ({value:[]}));
  on('session.start', (_,event) => ({cwd:event.cwd})); on('session.end', (_,event) => ({sessionId:event.sessionId}));
  on('command.register', (_,event) => ({value:{command:event.name}})); on('ui.status', () => ({value:undefined}));
  await start($); await clock.advance(600);
  for (let n = 0; n < 6000; n++) await Promise.resolve();
  await $.session.end({reason:'other',sessionId:'room',resume:{id:'room'}});
  expect(values.has('answers:s:recent')).toBe(true);
  expect(values.has('answers:s:old')).toBe(false);
  expect(values.has('answers:seed')).toBe(true);
  const saved = values.get('answers:s:room') as typeof current;
  expect(saved.items[0]!.replies[0]!.text).toBeUndefined();
});

test('instruction followed by continuation leaves the older question interrupted', async ($, on) => {
  setup(on, 'thread-reset'); await start($);
  await ask($, 'Why did the first task fail?'); await begin($, 'first'); await finish($, 'first', '', true);
  await ask($, 'Build the new panel.'); await begin($, 'second');
  await finish($, 'second', 'The new panel was built.');
  await ask($, 'continue'); await begin($, 'third'); await finish($, 'third', 'The panel is complete.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Interrupted before an answer');
  expect(tree).not.toContain('The new panel was built.');
  expect(tree).not.toContain('The panel is complete.');
});

test('one fresh pending human matches only an empty start', async ($, on) => {
  setup(on, 'fresh-fallback'); await start($);
  await ask($, 'Is the first result ready?'); await $.turn.start({text:'',turnId:'first'});
  await finish($, 'first', 'The first result is ready.');
  await ask($, 'Is the second result ready?'); await $.turn.start({text:'different',turnId:'second'});
  await finish($, 'second', 'The second result is ready.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The first result is ready.');
  expect(tree).not.toContain('The second result is ready.');
  expect(tree).toContain('Waiting for the answer');
});

test('malformed pending start does not prevent capture', async ($, on) => {
  setup(on, 'bad-nested', {'answers:s:bad-nested': {...initial('bad-nested'), pendingStarts:[null]}});
  await start($); await ask($, 'Is the new task ready?'); await begin($, 'first');
  await finish($, 'first', 'The new task is ready.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The new task is ready.');
  expect(tree).not.toContain('capture error');
});

test('a near-budget save keeps the pane free of save warnings', async ($, on) => {
  const previous = {...initial('pane-pressure'), items:[
    {id:1,question:'Is the oldest task ready? ' + 'old '.repeat(1000),askedMs:1,state:'answered',
      replies:[{kind:'answer',text:'large '.repeat(1000),gist:['The oldest task is ready.'],atMs:1}],rev:1,seenRev:0},
    {id:2,question:'Is the newest task ready?',askedMs:2,state:'waiting',replies:[],rev:0,seenRev:0},
  ]};
  const world = setup(on, 'pane-pressure', {'answers:s:pane-pressure':previous,
    'answers:s:active-pressure':{}, 'answers:m:active-pressure':{updatedMs:worldTime(),bytes:3_435_550}});
  await start($);
  const ui = await $.ui.mount(PANE);
  await ask($, 'Is the panel ready?');
  await world.clock!.advance(600);
  for (let i = 0; i < 6000; i++) await Promise.resolve();
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).not.toContain('not saved');
  expect(tree).toContain('Is the oldest task ready?');
  expect(tree).toContain('Is the newest task ready?');
  expect(tree).toContain('Is the panel ready?');
});

function worldTime() { return Date.now() + 100_000_000_000; }

test('load restores only a unique transcript digest match before expansion', async ($, on) => {
  const question = 'Is the long task ready? ' + 'detail '.repeat(700);
  const answer = 'The task is ready. ' + 'full evidence '.repeat(200);
  const other = answer.slice(0,160) + 'x'.repeat(answer.length - 160);
  const saved = compact({...initial('transcript-recovery'), humanCount:1, items:[{id:1,question,askedMs:1,state:'answered',
    replies:[{kind:'answer',text:answer,gist:['The task is ready.'],atMs:1}],rev:1,seenRev:0}]}, 1);
  const world = setup(on, 'transcript-recovery', {'answers:s:transcript-recovery':saved});
  world.messages = [{role:'user',text:question,toolUses:[]}, {role:'assistant',text:other,toolUses:[]},
    {role:'assistant',text:answer,toolUses:[]}];
  await start($); const ui = await $.ui.mount(PANE); const before = world.messageReads;
  await ui.drawn(); expect(world.messageReads).toBe(before);
  await ui.press({key:'expand'});
  let tree = JSON.stringify(await ui.drawn());
  expect(world.messageReads).toBe(before);
  expect(tree).toContain(question.slice(-100));
  expect(tree).toContain('full evidence');
  expect(tree).not.toContain('The full text of this reply is no longer stored.');
  await ui.drawn(); expect(world.messageReads).toBe(before);
  await ui.press({key:'expand'}); await ui.press({key:'expand'});
  expect(world.messageReads).toBe(before);
});

test('identical transcript copies restore the reply', async ($, on) => {
  const answer = 'The task is ready. ' + 'evidence '.repeat(250);
  const saved = compact({...initial('ambiguous'), items:[{id:1,question:'Is it ready?',askedMs:1,state:'answered',
    replies:[{kind:'answer',text:answer,gist:['The task is ready.'],atMs:1}],rev:1,seenRev:0}]});
  const world = setup(on, 'ambiguous', {'answers:s:ambiguous':saved});
  world.messages = [{role:'assistant',text:answer,toolUses:[]}, {role:'assistant',text:answer,toolUses:[]}];
  await start($); const ui = await $.ui.mount(PANE);
  await ui.press({key:'expand'});
  expect(JSON.stringify(await ui.drawn())).toContain(answer.trim());
  expect(world.messageReads).toBe(1);
});

test('mark all seen clears every rebuilt answer', async ($, on) => {
  const world = setup(on, 'rebuilt-unseen');
  world.messages = [{role:'user',text:'Is the first ready?',toolUses:[]},
    {role:'assistant',text:'The first is ready.',toolUses:[]},
    {role:'user',text:'Is the second ready?',toolUses:[]},
    {role:'assistant',text:'The second is ready.',toolUses:[]}];
  await start($); const ui = await $.ui.mount(PANE);
  expect(JSON.stringify(await ui.drawn())).toContain('2 new');
  await ui.press({key:'seen'});
  expect(JSON.stringify(await ui.drawn())).not.toContain('● new');
});

test('pane opens after a simulated state restore and still refits inline', async ($, on) => {
  const restored = {...initial('reload-open'), open:true};
  const world = setup(on, 'reload-open', {'answers:s:reload-open':restored}); await start($);
  await world.clock!.settle();
  expect(world.opens).toHaveLength(1);
  const ui = await $.ui.mount({...PANE, props:{...PANE.props,placement:'inline',bodyColumns:38}});
  for (let i = 0; i < 6000; i++) await Promise.resolve();
  const before = world.opens.length;
  await ask($, 'Is the detailed task for the upcoming review ready?');
  for (let i = 0; i < 6000; i++) await Promise.resolve();
  expect(world.opens.length).toBeGreaterThan(before);
  expect(JSON.stringify(await ui.drawn())).toContain('Is the detailed task');
});

test('a later pending turn leaves an earlier question available', async ($, on) => {
  setup(on, 'out-of-order'); await start($);
  await ask($, 'Is the first task ready?'); await ask($, 'Is the second task ready?');
  await $.turn.start({text:'Is the second task ready?',turnId:'b'}); await finish($, 'b', 'Second is ready.');
  await $.turn.start({text:'Is the first task ready?',turnId:'a'}); await finish($, 'a', 'First is ready.');
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('First is ready.'); expect(tree).toContain('Second is ready.');
});

test('command reports a failed pane opening', async ($, on) => {
  setup(on, 'open-error', {}, {open: async () => { throw new Error('display unavailable'); }});
  await start($);
  const result = await $.command.run({command:'my-answers',args:'',origin:{kind:'composer'},
    presentation:{isFullscreen:true,columns:100}});
  expect(result.text?.startsWith('Could not open My answers: ')).toBe(true);
});

test('metadataless and refreshed records survive storage pressure', async ($, on) => {
  const clock = mock.clock(on); const now = clock.now();
  const current = {...initial('safe-eviction'), items:[{id:1,question:'Is the task ready?',askedMs:1,
    state:'waiting',replies:[],rev:0,seenRev:0}]};
  const values = new Map<string, unknown>([
    ['answers:s:no-meta',{data:'x'.repeat(1_750_000),items:[{askedMs:now}]}],
    ['answers:s:refreshed',{data:'x'.repeat(1_750_000)}],
    ['answers:m:refreshed',{updatedMs:now-2_678_400_000,bytes:1_750_011,schema:2}],
    ['answers:s:safe-eviction',current],
  ]);
  let metaReads = 0; const ops: string[] = [];
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_,event) => {
    if (event.key === 'answers:m:refreshed' && ++metaReads === 2)
      values.set(event.key,{updatedMs:now,bytes:1_750_011,schema:2});
    return {value:values.get(event.key), ...(event.isVersioned ? {version:0} : {})};
  });
  on('store.delete', (_,event) => {ops.push(`delete:${event.key}`); return deleteEntry(values, event);});
  on('store.set', (_,event) => {ops.push(`set:${event.key}`); values.set(event.key,event.value); return {value:undefined};});
  on('session.id', () => ({value:'safe-eviction'})); on('session.messages', () => ({value:[]}));
  on('session.start', (_,event) => ({cwd:event.cwd}));
  on('command.register', (_,event) => ({value:{command:event.name}})); on('ui.status', () => ({value:undefined}));
  on('prompt.submit', (_,event) => ({text:event.text}));
  await start($); const ui = await $.ui.mount(PANE); await clock.advance(600);
  for (let i = 0; i < 6000; i++) await Promise.resolve();
  expect(values.has('answers:s:no-meta')).toBe(true);
  expect(values.has('answers:s:refreshed')).toBe(true);
  expect(ops).not.toContain('delete:answers:s:no-meta');
  expect(ops).not.toContain('delete:answers:s:refreshed');
  expect(ops).toContain('set:answers:s:safe-eviction');
  expect(JSON.stringify(await ui.drawn())).not.toContain('not saved');
  values.set('answers:s:refreshed',{data:'x'.repeat(2_400_000)});
  values.set('answers:m:refreshed',{updatedMs:now,bytes:2_400_011,schema:2});
  ops.length = 0;
  await ask($, 'Is the larger storage retry ready?'); await clock.advance(600);
  for (let i = 0; i < 6000; i++) await Promise.resolve();
  expect(values.has('answers:s:no-meta')).toBe(true);
  expect(values.has('answers:s:refreshed')).toBe(true);
  expect(ops).not.toContain('delete:answers:s:no-meta');
  expect(ops).not.toContain('delete:answers:s:refreshed');
  expect(ops).not.toContain('set:answers:s:safe-eviction');
  expect(JSON.stringify(await ui.drawn())).toContain('not saved');
});

test('cold load imports unsaved prompts after the cursor and leaves evicted prompts out', async ($, on) => {
  const world = setup(on, 'cursor-load', {'answers:s:cursor-load':{...initial('cursor-load'),humanCount:1}});
  world.messages = [{role:'user',text:'Is the evicted task ready?',toolUses:[]},
    {role:'assistant',text:'The evicted task is ready.',toolUses:[]},
    {role:'user',text:'Is the unsaved task ready?',toolUses:[]},
    {role:'assistant',text:'The unsaved task is ready.',toolUses:[]}];
  await start($); const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Is the unsaved task ready?');
  expect(tree).toContain('The unsaved task is ready.');
  expect(tree).toContain('1 new');
  expect(tree).not.toContain('evicted task');
});

test('an empty saved cursor imports a live question missed by the save', async ($, on) => {
  const world = setup(on, 'empty-cursor', {'answers:s:empty-cursor':initial('empty-cursor')});
  world.messages = [{role:'user',text:'Is the captured task ready?',toolUses:[]},
    {role:'assistant',text:'The captured task is ready.',toolUses:[]}];
  await start($); const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Is the captured task ready?');
  expect(tree).toContain('The captured task is ready.');
  expect(tree).toContain('1 new');
});

test('cold load displays a full fingerprinted question or a clear unavailable note', async ($, on) => {
  const question = 'Is the long task ready? ' + 'detail '.repeat(700);
  const missing = 'Why is the other long task slow? ' + 'other '.repeat(800);
  const source = {...initial('long-load'),humanCount:1,items:[
    {id:1,...shortFields(question),askedMs:1,state:'waiting' as const,replies:[],rev:0,seenRev:0},
    {id:2,...shortFields(missing),askedMs:2,state:'waiting' as const,replies:[],rev:0,seenRev:0}]};
  const world = setup(on, 'long-load', {'answers:s:long-load':source});
  world.messages = [{role:'user',text:question,toolUses:[]}];
  await start($); const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain(question.slice(-100));
  expect(tree).toContain('rest of this question is not stored (press e)');
});

test('a near-limit session end saves the new question without a warning', async ($, on) => {
  const clock = mock.clock(on);
  const stored = {...initial('neighbour-pressure'),humanCount:0,items:[{
    id:1,question:'Is this task ready?',askedMs:1,state:'waiting',replies:[],rev:0,seenRev:0}]};
  const values = new Map<string, unknown>([
    ['answers:s:neighbour-pressure',stored], ['answers:s:active-neighbour',{}],
    ['answers:m:active-neighbour',{updatedMs:clock.now(),bytes:3_800_000}],
  ]);
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_, e) => ({value:values.get(e.key)}));
  on('store.set', (_, e) => {values.set(e.key,e.value); return {value:undefined};});
  on('store.delete', (_, e) => {values.delete(e.key); return {value:undefined};});
  on('session.id', () => ({value:'neighbour-pressure'}));
  on('session.messages', () => ({value:[]}));
  on('session.start', (_, e) => ({cwd:e.cwd}));
  on('session.end', (_, e) => ({sessionId:e.sessionId}));
  on('command.register', (_, e) => ({value:{command:e.name}}));
  on('ui.status', () => ({value:undefined}));
  on('prompt.submit', (_, e) => ({text:e.text}));
  await start($); await ask($, 'Is the new task ready?');
  await $.session.end({reason:'other',sessionId:'neighbour-pressure',resume:{id:'neighbour-pressure'}});
  expect(values.get('answers:s:neighbour-pressure')).toMatchObject({items:[
    {question:'Is this task ready?'}, {question:'Is the new task ready?'},
  ]});
  const ui = await $.ui.mount(PANE); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Is this task ready?');
  expect(tree).not.toContain('not saved');
});

test('inline expanded reply keeps indentation and blank lines', async ($, on) => {
  setup(on, 'inline-lines'); await start($);
  await ask($, 'Is the task ready?'); await begin($, 'lines');
  await finish($, 'lines', 'Ready.\n\n  indented line\n\tlast line');
  const ui = await $.ui.mount({...PANE,props:{...PANE.props,placement:'inline'}});
  await ui.press({key:'expand'}); const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('  indented line');
  expect(tree).toContain('    last line');
});

test('a newly imported waiting question accepts a continuation', async ($, on) => {
  const world = setup(on, 'cursor-waiting', {'answers:s:cursor-waiting':initial('cursor-waiting')});
  world.messages = [{role:'user',text:'Is the unsaved job ready?',toolUses:[]}];
  await start($); await ask($, 'continue'); await begin($, 'after-resume');
  await finish($, 'after-resume', 'The unsaved job is now ready.');
  const ui = await $.ui.mount(PANE);
  expect(JSON.stringify(await ui.drawn())).toContain('The unsaved job is now ready.');
});

test('an altered notification cannot answer a queued human question', async ($, on) => {
  setup(on, 'ambiguous-notification');
  await start($);
  await ask($, 'Is the backup ready?');
  await $.prompt.submit({text:'<task-notification>finished</task-notification>', wait:false,
    origin:{kind:'task-notification'}});
  await $.turn.start({text:'altered notification', turnId:'notification'});
  await finish($, 'notification', 'This unrelated task has finished.');
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:'Waiting for the answer'})).toBeDefined();
  expect(await ui.find({type:'Text', text:/This unrelated task has finished/})).toBeUndefined();
});

test('cold load answers a restored fingerprinted question', async ($, on) => {
  const question = 'Is the long task ready? ' + 'detail '.repeat(700);
  const source = {...initial('fingerprint-answer'), humanCount:1, items:[{id:1, ...shortFields(question), askedMs:1,
    state:'waiting' as const, replies:[], rev:0, seenRev:0}]};
  const world = setup(on, 'fingerprint-answer', {'answers:s:fingerprint-answer':source});
  world.messages = [{role:'user',text:question,toolUses:[]},
    {role:'assistant',text:'The long task is complete.',toolUses:[]}];
  await start($);
  const ui = await $.ui.mount(PANE);
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain(question.slice(-100));
  expect(tree).toContain('The long task is complete.');
  expect(tree).not.toContain('Waiting for the answer');
});

test('session end saves the current question before scanning storage', async ($, on) => {
  const clock = mock.clock(on);
  const values = new Map<string, unknown>();
  const operations: string[] = [];
  on('store.keys', () => { operations.push('scan'); return {value:[...values.keys()]}; });
  on('store.get', (_, event) => ({value:values.get(event.key)}));
  on('store.set', (_, event) => {
    operations.push(event.key); values.set(event.key, event.value); return {value:undefined};
  });
  on('store.delete', () => ({value:undefined}));
  on('session.id', () => ({value:'end-priority'}));
  on('session.messages', () => ({value:[]}));
  on('session.start', (_, event) => ({cwd:event.cwd}));
  on('session.end', (_, event) => ({sessionId:event.sessionId}));
  on('command.register', (_, event) => ({value:{command:event.name}}));
  on('ui.status', () => ({value:undefined}));
  on('prompt.submit', (_, event) => ({text:event.text}));
  await start($);
  await ask($, 'Is the saved question ready?');
  const ui = await $.ui.mount(PANE);
  expect(JSON.stringify(await ui.drawn())).toContain('Is the saved question ready?');
  await $.session.end({reason:'other',sessionId:'end-priority',resume:{id:'end-priority'}});
  expect(operations).toEqual(['answers:s:end-priority', 'answers:m:end-priority']);
  const saved = values.get('answers:s:end-priority') as {items:{question:string}[]};
  expect(saved.items[0]!.question).toBe('Is the saved question ready?');
  await clock.advance(5000);
  expect(JSON.stringify(await ui.drawn())).toContain('Waiting for the answer');
});

test('missing metadata uses the newest item time for eviction', async ($, on) => {
  const clock = mock.clock(on);
  const now = clock.now();
  const values = new Map<string, unknown>([
    ['answers:s:old-no-meta',{data:'x'.repeat(2_000_000),items:[{askedMs:now-40*86_400_000}]}],
    ['answers:s:recent-no-meta',{data:'x'.repeat(1_600_000),items:[{askedMs:1,
      replies:[{atMs:now-86_400_000}]}]}],
  ]);
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_, event) => ({value:values.get(event.key), ...(event.isVersioned ? {version:0} : {})}));
  on('store.set', (_, event) => {values.set(event.key,event.value); return {value:undefined};});
  on('store.delete', (_, event) => deleteEntry(values, event));
  on('session.id', () => ({value:'orphan-dates'}));
  on('session.messages', () => ({value:[]}));
  on('session.start', (_, event) => ({cwd:event.cwd}));
  on('command.register', (_, event) => ({value:{command:event.name}}));
  on('ui.status', () => ({value:undefined}));
  on('prompt.submit', (_, event) => ({text:event.text}));
  await start($);
  await ask($, 'Is the current question ready?');
  const ui = await $.ui.mount(PANE);
  await clock.advance(600);
  for (let n = 0; n < 6000; n++) await Promise.resolve();
  expect(values.has('answers:s:old-no-meta')).toBe(false);
  expect(values.has('answers:s:recent-no-meta')).toBe(true);
  expect(values.has('answers:m:recent-no-meta')).toBe(false);
  expect(JSON.stringify(await ui.drawn())).toContain('Is the current question ready?');
});

test('a shared prefix does not select either queued question', async ($, on) => {
  setup(on, 'ambiguous-prefix');
  await start($);
  await ask($, 'Is the backup ready for Monday?');
  await ask($, 'Is the backup ready for Tuesday?');
  await $.turn.start({text:'Is the backup ready', turnId:'shared-prefix'});
  await finish($, 'shared-prefix', 'This answer belongs elsewhere.');
  const ui = await $.ui.mount(PANE);
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('2 waiting');
  expect(tree).not.toContain('This answer belongs elsewhere.');
});

test('turn completion saves the current answer without advancing the clock', async ($, on) => {
  mock.clock(on);
  const values = new Map<string, unknown>();
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_, event) => ({value:values.get(event.key)}));
  on('store.set', (_, event) => {values.set(event.key, event.value); return {value:undefined};});
  on('store.delete', (_, event) => {values.delete(event.key); return {value:undefined};});
  on('session.id', () => ({value:'immediate-turn'}));
  on('session.messages', () => ({value:[]}));
  on('session.start', (_, event) => ({cwd:event.cwd}));
  on('command.register', (_, event) => ({value:{command:event.name}}));
  on('ui.status', () => ({value:undefined}));
  on('prompt.submit', (_, event) => ({text:event.text}));
  on('turn.start', (_, event) => ({turnId:event.turnId}));
  on('turn.complete', (_, event) => ({text:event.answer}));
  on('tool.call', () => ({result:'started'}));
  await start($);
  await ask($, 'Is the saved answer ready?');
  await begin($, 'immediate');
  await $.tool.call({tool:'Bash',command:'true', run_in_background:true,tool_use_id:'immediate-tool'});
  await finish($, 'immediate', 'The saved answer is ready.');
  for (let n = 0; n < 6000; n++) await Promise.resolve();
  const saved = values.get('answers:s:immediate-turn') as {
    items:{state:string; replies:{text:string}[]}[]; toolItems:Record<string, number[]>;
  };
  expect(saved.items[0]!.state).toBe('answered');
  expect(saved.items[0]!.replies[0]!.text).toBe('The saved answer is ready.');
  expect(saved.toolItems['immediate-tool']).toEqual([1]);
  const ui = await $.ui.mount(PANE);
  expect(JSON.stringify(await ui.drawn())).toContain('The saved answer is ready.');
});


test('background notification survives 3000 ordinary tool calls', {timeoutMs:60_000}, async ($, on) => {
  setup(on, 'tool-cap');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the background task ready?'); await begin($, 'a');
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'pending'});
  await finish($, 'a', 'The background job is still running.');
  await ask($, 'Is the panel ready?'); await begin($, 'other');
  for (let n = 0; n < 3000; n++)
    await $.tool.call({tool:'Bash', command:'true', tool_use_id:`other-${n}`});
  await finish($, 'other', 'The panel is ready.');
  await $.prompt.submit({text:'<tool-use-id>pending</tool-use-id>', wait:false,
    origin:{kind:'task-notification'}});
  await begin($, 'notification'); await finish($, 'notification', 'The background task is ready.');
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:/The background task is ready/})).toBeDefined();
  expect(await ui.find({type:'Text', text:/Waiting for the answer/})).toBeUndefined();
});

test('cold load recovers an answer despite stale running markers', async ($, on) => {
  const stored = {...initial('mid-turn', [{id:1,question:'Is it ready?',askedMs:1,
    state:'waiting',rev:0,seenRev:0,replies:[],turnId:'a'}]),
    runningTurnId:'a',turnTargets:[1],thread:[1],humanCount:1};
  const world = setup(on, 'mid-turn', {'answers:s:mid-turn':stored});
  world.messages = [{role:'user',text:'Is it ready?',toolUses:[]},
    {role:'assistant',text:'The recovered answer is ready.',toolUses:[]}];
  await start($);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:/The recovered answer is ready/})).toBeDefined();
  expect(await ui.find({type:'Text', text:/Waiting for the answer/})).toBeUndefined();
  await finish($, 'a', 'The real answer is ready.');
  expect(await ui.find({type:'Text', text:/The real answer is ready/})).toBeUndefined();
});

test('aborting after a substantive reply shows a partial in the pane', async ($, on) => {
  setup(on, 'abort-answer');
  await start($); await ask($, 'Why did it fail?'); await begin($, 'a');
  await finish($, 'a', 'The disk was full and caused the failure.', true);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:/The disk was full/})).toBeDefined();
  expect(await ui.find({type:'Text', text:'Interrupted · partial reply:'})).toBeDefined();
  await ui.unmount();
});


test('metadata is refreshed across successful saves', async ($, on) => {
  const clock = mock.clock(on);
  const values = new Map<string, unknown>([
    ['answers:s:old', initial('old')],
    ['answers:m:old', {updatedMs:clock.now(),bytes:100,schema:2}],
  ]);
  let reads = 0;
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_, e) => {if (e.key === 'answers:m:old') reads++; return {value:values.get(e.key)};});
  on('store.set', (_, e) => {values.set(e.key,e.value); return {value:undefined};});
  on('store.delete', (_, e) => {values.delete(e.key); return {value:undefined};});
  on('session.id', () => ({value:'cache-meta'})); on('session.messages', () => ({value:[]}));
  on('session.start', (_, e) => ({cwd:e.cwd})); on('command.register', (_, e) => ({value:{command:e.name}}));
  on('ui.status', () => ({value:undefined})); on('prompt.submit', (_, e) => ({text:e.text}));
  on('turn.start', (_, e) => ({turnId:e.turnId})); on('turn.complete', (_, e) => ({text:e.answer}));
  await start($); await ask($, 'Is it ready?'); await begin($, 'a'); await finish($, 'a', 'It is ready.');
  for (let n = 0; n < 6000; n++) await Promise.resolve();
  await ask($, 'Why did it fail?'); await begin($, 'b'); await finish($, 'b', 'The disk was full.');
  for (let n = 0; n < 6000; n++) await Promise.resolve();
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text',text:/The disk was full/})).toBeDefined();
  expect(reads).toBeGreaterThanOrEqual(2);
});

test('hidden updates preserve the visible update in the card and history', async ($, on) => {
  setup(on, 'retention-engine');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the task ready?'); await begin($, 'first');
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'retained'});
  await finish($, 'first', 'The initial answer is ready.');
  for (const [index, answer] of ['The visible update is ready.', 'OK.', 'OK.', 'OK.', 'OK.', 'OK.'].entries()) {
    await $.prompt.submit({text:'<tool-use-id>retained</tool-use-id>', wait:false,
      origin:{kind:'task-notification'}});
    await begin($, `retention-${index}`); await finish($, `retention-${index}`, answer);
  }
  const ui = await $.ui.mount(PANE);
  let tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The visible update is ready.');
  await ui.press({key:'expand'});
  tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The initial answer is ready.');
  expect(tree).toContain('The visible update is ready.');
});

test('folded notification shows its body on the card and the reply in history', async ($, on) => {
  setup(on, 'folded-body-engine');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the first task ready?'); await begin($, 'one');
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'folded-first'});
  await finish($, 'one', 'The first task is running.');
  await ask($, 'Is the second task ready?'); await begin($, 'two');
  const notification = '<task-notification><tool-use-id>folded-first</tool-use-id>' +
    '<summary>Background completed successfully.</summary></task-notification>';
  await $.prompt.submit({text:notification, wait:false, origin:{kind:'task-notification'}, turnId:'two'});
  await finish($, 'two', 'The foreground task is ready.');
  const ui = await $.ui.mount(PANE);
  let tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Background completed successfully.');
  expect(tree).toContain('2 new');
  await ui.press({key:'next'}); await ui.press({key:'expand'});
  tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Background completed successfully.');
  expect(tree).toContain("Reply in another question's turn");
  expect(tree.slice(tree.indexOf("Reply in another question's turn"))).toContain('The foreground task is ready.');
  await ui.unmount();
});
test('folded completion makes a seen answer new again', async ($, on) => {
  setup(on, 'folded-seen');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the first task ready?'); await begin($, 'one');
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'folded-seen-tool'});
  await finish($, 'one', 'The first task is ready.');
  const ui = await $.ui.mount(PANE);
  await ui.press({key:'seen'});
  await ask($, 'Is the second task ready?'); await begin($, 'two');
  const text = '<tool-use-id>folded-seen-tool</tool-use-id><summary>Done.</summary>';
  await $.prompt.submit({text, wait:false, origin:{kind:'task-notification'}, turnId:'two'});
  await finish($, 'two', 'The second task is ready.');
  let tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Done.');
  expect(tree).toContain('2 new');
  await ui.press({key:'next'}); await ui.press({key:'expand'});
  tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The first task is ready.');
  expect(tree).toContain("Reply in another question's turn");
  expect(tree.slice(tree.indexOf("Reply in another question's turn"))).toContain('The second task is ready.');
  await ui.unmount();
});
test('cold load imports questions after the last anchor in a shortened transcript', async ($, on) => {
  const stored = {...initial('short-load'),humanCount:20,items:[{id:1,question:'Is the old task ready?',
    askedMs:1,state:'answered' as const,replies:[{kind:'answer' as const,gist:['Old answer.'],atMs:1}],
    rev:1,seenRev:1}]};
  const world = setup(on, 'short-load', {'answers:s:short-load':stored});
  world.messages = [{role:'user',text:'Is the old task ready?',toolUses:[]},
    {role:'assistant',text:'Old answer.',toolUses:[]},
    {role:'user',text:'Is the new task ready?',toolUses:[]},
    {role:'assistant',text:'The new task is ready.',toolUses:[]}];
  await start($);
  const ui = await $.ui.mount(PANE);
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Is the old task ready?');
  expect(tree).toContain('Is the new task ready?');
  expect(tree).toContain('The new task is ready.');
  expect(tree).toContain('2 asked');
});

test('a question folded into an imperative owns the background result', async ($, on) => {
  setup(on, 'folded-imperative-engine');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Run the audit.'); await begin($, 'audit');
  await ask($, 'Did the audit find errors?', 'audit');
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'audit-B'});
  await finish($, 'audit', 'The audit is still running in the background.');
  await $.prompt.submit({text:'<tool-use-id>audit-B</tool-use-id>', wait:false,
    origin:{kind:'task-notification'}});
  await begin($, 'result'); await finish($, 'result', 'The audit found no errors.');
  const ui = await $.ui.mount(PANE);
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The audit found no errors.');
  expect(tree).not.toContain('Waiting for the answer');
});

test('folded notification and continuation update their own questions', async ($, on) => {
  setup(on, 'folded-continuation-engine');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the first job ready?'); await begin($, 'first');
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'first-job-engine'});
  await finish($, 'first', 'The first job is still running.');
  await ask($, 'Is the second job ready?'); await begin($, 'second');
  await finish($, 'second', 'The second job is still running.');
  await ask($, 'continue'); await begin($, 'continued');
  const text = '<tool-use-id>first-job-engine</tool-use-id><summary>First job finished.</summary>';
  await $.prompt.submit({text, wait:false, origin:{kind:'task-notification'}, turnId:'continued'});
  await finish($, 'continued', 'The second job is ready.');
  const ui = await $.ui.mount(PANE);
  let tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('First job finished.');
  expect(tree).toContain('The second job is ready.');
  expect(tree).toContain('2 new');
  await ui.press({key:'next'}); await ui.press({key:'expand'});
  tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain("Reply in another question's turn");
  expect(tree.slice(tree.indexOf("Reply in another question's turn"))).toContain('The second job is ready.');
  await ui.unmount();
});
test('a tool started after a folded question belongs to both human questions', async ($, on) => {
  setup(on, 'folded-questions-engine');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the build green?'); await begin($, 'first');
  await ask($, 'Why is the host slow?', 'first');
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'both-questions'});
  await finish($, 'first', 'The checks are still running in the background.');
  await $.prompt.submit({text:'<tool-use-id>both-questions</tool-use-id>', wait:false,
    origin:{kind:'task-notification'}});
  await begin($, 'result'); await finish($, 'result', 'The checks finished successfully.');
  const ui = await $.ui.mount(PANE);
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('2 new');
  expect(tree).not.toContain('Waiting for the answer');
});


test('queued mid-turn question owns a tool before its notification', async ($, on) => {
  let block = false;
  let release: (() => void) | undefined;
  setup(on, 'tool-order', {}, {open: async () => {
    if (block) await new Promise<void>(resolve => {release = resolve;});
  }});
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the first task ready?'); await begin($, 'one'); await openPane($);
  const ui = await $.ui.mount({...PANE, props:{...PANE.props, placement:'inline'}});
  for (let n = 0; n < 5000; n++) await Promise.resolve();
  block = true;
  const hold = openPane($);
  for (let n = 0; n < 5000 && !release; n++) await Promise.resolve();
  expect(release).toBeDefined();
  const question = ask($, 'Why is the host slow?', 'one');
  const call = $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'queued-tool', turnId:'one'} as
    Parameters<Engine['tool']['call']>[0]);
  await call;
  const notification = '<tool-use-id>queued-tool</tool-use-id><summary>Host check complete.</summary>';
  const folded = $.prompt.submit({text:notification, wait:false, origin:{kind:'task-notification'}, turnId:'one'});
  const queued = Promise.all([hold, question, folded]);
  block = false; release!();
  await queued;
  await finish($, 'one', 'The foreground answer is ready.');
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Why is the host slow?');
  expect(tree.match(/Host check complete\./g)?.length).toBe(2);
  expect(tree).toContain('The foreground answer is ready.');
  await ui.unmount();
});


test('aborted and error turns show partials, and continuation answers them', async ($, on) => {
  setup(on, 'partial-engine');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Why did the build fail?'); await begin($, 'abort');
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'partial-tool'});
  await finish($, 'abort', 'Let me check the logs.', true);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:'Interrupted · partial reply:'})).toBeDefined();
  expect(await ui.find({type:'Text', text:/Let me check the logs/})).toBeDefined();
  await ask($, 'continue'); await begin($, 'continued');
  await finish($, 'continued', 'The disk was full.');
  expect(await ui.find({type:'Text', text:/The disk was full/})).toBeDefined();
  await ask($, 'Why is the server slow?'); await begin($, 'error');
  await $.turn.complete({turnId:'error', answer:'I will inspect the server.', durationMs:1,
    isAborted:false, reason:'error'});
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Interrupted · partial reply:');
  expect(tree).toContain('I will inspect the server.');
  await ui.unmount();
});

test('unseen answer and seven updates remain in pane history', async ($, on) => {
  setup(on, 'unseen-eight-engine');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the task ready?'); await begin($, 'first');
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'unseen-job'});
  await finish($, 'first', 'The initial answer is ready.');
  for (let n = 0; n < 7; n++) {
    await $.prompt.submit({text:'<tool-use-id>unseen-job</tool-use-id>', wait:false,
      origin:{kind:'task-notification'}});
    await begin($, `update-${n}`); await finish($, `update-${n}`, `Background result ${n} is ready.`);
  }
  const ui = await $.ui.mount(PANE);
  await ui.press({key:'expand'});
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The initial answer is ready.');
  for (let n = 0; n < 7; n++) expect(tree).toContain(`Background result ${n} is ready.`);
  await ui.unmount();
});

test('a completed tool flood preserves an outstanding answered question link', {timeoutMs:60_000}, async ($, on) => {
  setup(on, 'tool-pressure-engine');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is Q1 ready?'); await begin($, 'q1');
  await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:'outstanding'});
  await finish($, 'q1', 'Q1 is running.');
  await ask($, 'Is Q2 ready?'); await begin($, 'q2');
  for (let n = 0; n < 600; n++) {
    const id = `done-${n}`;
    await $.tool.call({tool:'Bash', command:'true', run_in_background:true, tool_use_id:id});
    const text = `<task-notification><tool-use-id>${id}</tool-use-id><summary></summary></task-notification>`;
    await $.prompt.submit({text, wait:false, turnId:'q2', origin:{kind:'task-notification'}});
  }
  const text = '<task-notification><tool-use-id>outstanding</tool-use-id>' +
    '<summary>Q1 finished successfully.</summary></task-notification>';
  await $.prompt.submit({text, wait:false, turnId:'q2'} as Parameters<Engine['prompt']['submit']>[0]);
  await finish($, 'q2', 'Q2 is ready.');
  for (let n = 0; n < 6000; n++) await Promise.resolve();
  const ui = await $.ui.mount(PANE);
  let tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Q1 finished successfully.');
  await ui.press({key:'next'}); await ui.press({key:'expand'});
  tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain("Reply in another question's turn");
  expect(tree.slice(tree.indexOf("Reply in another question's turn"))).toContain('Q2 is ready.');
  await ui.unmount();
});

test('ordinary Read does not link a later notification to the question', async ($, on) => {
  setup(on, 'ordinary-read');
  on('tool.call', () => ({result:'read'}));
  await start($); await ask($, 'Is the file ready?'); await begin($, 'one');
  await $.tool.call({tool:'Read', file_path:'example.txt', tool_use_id:'ordinary-read-id'});
  await finish($, 'one', 'The file is ready.');
  const text = '<task-notification><tool-use-id>ordinary-read-id</tool-use-id></task-notification>';
  await $.prompt.submit({text, wait:false, origin:{kind:'task-notification'}});
  await begin($, 'two'); await finish($, 'two', 'This unrelated notification must not appear.');
  const ui = await $.ui.mount(PANE);
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The file is ready.');
  expect(tree).not.toContain('This unrelated notification must not appear.');
  await ui.unmount();
});


test('flat and nested shell calls link later background notifications', async ($, on) => {
  setup(on, 'background-shapes');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the flat job ready?'); await begin($, 'flat');
  await $.tool.call({tool:'Bash', command:'sleep 5', run_in_background:true, tool_use_id:'bg-1'});
  await finish($, 'flat', 'The flat job is running.');
  await ask($, 'Is the nested job ready?'); await begin($, 'nested');
  await $.tool.call({tool:'Bash', input:{command:'sleep 5', run_in_background:true}, tool_use_id:'bg-2'} as unknown as
    Parameters<Engine['tool']['call']>[0]);
  await finish($, 'nested', 'The nested job is running.');
  for (const [id, answer] of [['bg-1', 'The flat job completed.'], ['bg-2', 'The nested job completed.']]) {
    const text = `<task-notification><tool-use-id>${id}</tool-use-id></task-notification>`;
    await $.prompt.submit({text, wait:false, origin:{kind:'task-notification'}});
    await begin($, `notification-${id}`); await finish($, `notification-${id}`, answer);
  }
  const ui = await $.ui.mount(PANE);
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('The flat job completed.');
  expect(tree).toContain('The nested job completed.');
  await ui.unmount();
});

test('folded reply becomes new again after its notification is read', async ($, on) => {
  setup(on, 'folded-read-notification');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the background ready?'); await begin($, 'one');
  await $.tool.call({tool:'Bash', command:'sleep 5', run_in_background:true, tool_use_id:'folded-bg'});
  await finish($, 'one', 'The background is running.');
  await ask($, 'Is the foreground ready?'); await begin($, 'two');
  const text = '<task-notification><tool-use-id>folded-bg</tool-use-id><summary>Finished.</summary>' +
    '</task-notification>';
  await $.prompt.submit({text, wait:false, turnId:'two', origin:{kind:'task-notification'}});
  const ui = await $.ui.mount(PANE);
  await ui.press({key:'seen'});
  await finish($, 'two', 'The background result is 42.');
  let tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Finished.');
  expect(tree).toContain('2 new');
  await ui.press({key:'next'}); await ui.press({key:'expand'});
  tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain("Reply in another question's turn");
  expect(tree.slice(tree.indexOf("Reply in another question's turn"))).toContain('The background result is 42.');
  await ui.unmount();
});

test('a folded cancellation leaves the earlier question waiting', async ($, on) => {
  setup(on, 'folded-cancel-engine');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'How much disk space remains?'); await begin($, 'one');
  await ask($, 'Ignore that. What time is it?', 'one');
  await $.tool.call({tool:'Bash', command:'sleep 5', run_in_background:true, tool_use_id:'cancel-tool'});
  await finish($, 'one', '14:00');
  const ui = await $.ui.mount(PANE);
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Waiting for the answer');
  expect(tree).toContain('14:00');
  const text = '<task-notification><tool-use-id>cancel-tool</tool-use-id></task-notification>';
  await $.prompt.submit({text, wait:false, origin:{kind:'task-notification'}});
  await begin($, 'notification'); await finish($, 'notification', 'The clock is correct.');
  const next = JSON.stringify(await ui.drawn());
  expect(next).toContain('Waiting for the answer');
  expect(next).toContain('The clock is correct.');
  await ui.unmount();
});

test('selecting another card leaves the automatic selection unread', async ($, on) => {
  setup(on, 'explicit-selection-only');
  await start($); await ask($, 'Is the first task ready?'); await begin($, 'one');
  await finish($, 'one', 'The first task is ready.');
  await ask($, 'Is the second task ready?'); await begin($, 'two');
  await finish($, 'two', 'The second task is ready.');
  const ui = await $.ui.mount(PANE);
  expect(JSON.stringify(await ui.drawn())).toContain('2 new');
  await ui.press({key:'next'});
  const tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('1 new');
  expect(tree).toContain('● new');
  await ui.unmount();
});


test('session end falls back to the normal plan when the current record cannot fit', async ($, on) => {
  mock.clock(on);
  const values = new Map<string, unknown>();
  const operations: string[] = [];
  let first = true;
  on('store.keys', () => {operations.push('scan'); return {value:[...values.keys()]};});
  on('store.get', (_, event) => ({value:values.get(event.key)}));
  on('store.set', (_, event) => {
    operations.push(event.key);
    if (event.key === 'answers:s:end-fallback' && first) {first = false; throw Error('full');}
    values.set(event.key, event.value); return {value:undefined};
  });
  on('store.delete', (_, event) => {values.delete(event.key); return {value:undefined};});
  on('session.id', () => ({value:'end-fallback'}));
  on('session.messages', () => ({value:[]}));
  on('session.start', (_, event) => ({cwd:event.cwd}));
  on('session.end', (_, event) => ({sessionId:event.sessionId}));
  on('command.register', (_, event) => ({value:{command:event.name}}));
  on('ui.status', () => ({value:undefined}));
  on('prompt.submit', (_, event) => ({text:event.text}));
  await start($); await ask($, 'Is the saved question ready?');
  await $.session.end({reason:'other',sessionId:'end-fallback',resume:{id:'end-fallback'}});
  expect(operations[0]).toBe('answers:s:end-fallback');
  expect(operations).toContain('scan');
  expect(values.has('answers:s:end-fallback')).toBe(true);
});


test('folded notification and reply keep a waiting question open in the pane', async ($, on) => {
  setup(on, 'folded-waiting-pane');
  on('tool.call', () => ({result:'started'}));
  await start($); await ask($, 'Is the background ready?'); await begin($, 'one');
  await $.tool.call({tool:'Bash', command:'sleep 5', run_in_background:true, tool_use_id:'waiting-bg'});
  await finish($, 'one', '');
  await ask($, 'Is the foreground ready?'); await begin($, 'two');
  const text = '<task-notification><tool-use-id>waiting-bg</tool-use-id><summary>Done.</summary>' +
    '</task-notification>';
  await $.prompt.submit({text, wait:false, turnId:'two', origin:{kind:'task-notification'}});
  const ui = await $.ui.mount(PANE);
  await ui.press({key:'seen'});
  await finish($, 'two', 'The other reply contains the result.');
  let tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Waiting for the answer');
  expect(tree).toContain('Done.');
  expect(tree).toContain('2 new');
  await ui.press({key:'next'}); await ui.press({key:'expand'});
  tree = JSON.stringify(await ui.drawn());
  expect(tree).toContain('Waiting for the answer');
  expect(tree).toContain("Reply in another question's turn");
  expect(tree.slice(tree.indexOf("Reply in another question's turn"))).toContain('The other reply contains the result.');
  await ui.unmount();
});

type Saved = ReturnType<typeof initial>;
function sharedStore(on: On, id: string) {
  const clock = mock.clock(on);
  const values = new Map<string, unknown>();
  const session: {id: string; messages: Array<{role: 'user' | 'assistant'; text: string; toolUses: []}>} = {id, messages:[]};
  on('store.keys', () => ({value:[...values.keys()]}));
  on('store.get', (_, e) => ({value:values.get(e.key)}));
  on('store.set', (_, e) => {values.set(e.key, e.value); return {value:undefined};});
  on('store.delete', (_, e) => {values.delete(e.key); return {value:undefined};});
  on('session.id', () => ({value:session.id})); on('session.messages', () => ({value:session.messages}));
  on('session.start', (_, e) => ({cwd:e.cwd})); on('command.register', (_, e) => ({value:{command:e.name}}));
  on('ui.status', () => ({value:undefined})); on('ui.open', () => ({value:{isPlaced:true}}));
  on('prompt.submit', (_, e) => ({text:e.text})); on('session.end', (_, e) => ({sessionId:e.sessionId}));
  on('turn.start', (_, e) => ({turnId:e.turnId})); on('turn.complete', (_, e) => ({text:e.answer}));
  const settle = async () => {
    await clock.advance(600);
    for (let n = 0; n < 2000; n++) await Promise.resolve();
  };
  const record = () => values.get(`answers:s:${id}`) as Saved;
  // Opens another session in between, so that the list comes from the store again.
  const reload = async ($: Engine, turns: ReadonlyArray<readonly [string, string]>) => {
    session.id = 'in-between'; session.messages = []; await start($);
    session.id = id; session.messages = turns.flatMap(([question, answer]) => [
      {role:'user' as const, text:question, toolUses:[] as []}, {role:'assistant' as const, text:answer, toolUses:[] as []}]);
    await start($);
  };
  const end = ($: Engine) => $.session.end({reason:'other', sessionId:id, resume:{id}});
  return {settle, record, reload, end};
}
const pasted = (end: string) => 'Is the paste right? ' + 'd'.repeat(20_980 - end.length) + end;
const shortFields = (text: string) => {
  const question = text.trim();
  const head = question.slice(0, 160);
  return {question:head, qhead:head, qdigest:digest(question), qlength:question.length};
};
async function expanded($: Engine, text: string) {
  const ui = await $.ui.mount(PANE);
  let tree = JSON.stringify(await ui.drawn());
  if (!tree.includes(text)) {await ui.press({key:'expand'}); tree = JSON.stringify(await ui.drawn());}
  await ui.unmount();
  return tree;
}

test('a pasted question is stored short and stays complete in the pane, also after a reload', async ($, on) => {
  const {settle, record, reload, end} = sharedStore(on, 'paste');
  const question = pasted(' the very end');
  expect(question).toHaveLength(21_000);
  await start($); await ask($, question); await begin($, 'one'); await finish($, 'one', 'The paste is right.');
  await settle();
  expect(record().items[0]).toMatchObject({...shortFields(question), state:'answered'});
  expect(JSON.stringify(record()).length).toBeLessThan(10_000);
  expect(await expanded($, 'the very end')).toContain('the very end');
  await end($);
  expect(record().items[0]).toMatchObject(shortFields(question));
  await reload($, [[question, 'The paste is right.']]);
  const tree = await expanded($, 'the very end');
  expect(tree).toContain('the very end'); expect(tree).not.toContain('no longer stored');
});

test('pasted questions with the same start each get their own text and answer back after a reload', async ($, on) => {
  const {settle, record, reload, end} = sharedStore(on, 'same-start');
  const turns = [' end one', ' end two', ' end one'].map((text, n) => [pasted(text), `Paste ${n + 1} is right.`] as const);
  const stored = turns.map(([question, text]) => ({...shortFields(question), state:'answered', replies:[{text}]}));
  await start($);
  for (const [n, [question, answer]] of turns.entries()) {
    await ask($, question); await begin($, `turn-${n}`); await finish($, `turn-${n}`, answer);
  }
  await settle();
  expect(record().items).toHaveLength(3);
  expect(record().items).toMatchObject(stored);
  await reload($, turns);
  const ui = await $.ui.mount(PANE);
  const tree = JSON.stringify(await ui.drawn());
  await ui.unmount();
  // The newest question comes first; each card holds its own full text and its own answer.
  const cards = tree.split('"key":"card-').slice(1).reverse();
  expect(cards).toHaveLength(3);
  for (const [n, [question, answer]] of turns.entries()) {
    expect(cards[n]!.startsWith(`${n + 1}"`)).toBe(true);
    expect(cards[n]!).toContain(`"${question}"`); expect(cards[n]!).toContain(`"${answer}"`);
  }
  expect(tree).not.toContain('no longer stored');
  await end($);
  expect(record().items).toHaveLength(3);
  expect(record().items).toMatchObject(stored);
});

for (const [name, state] of [['waits', 'waiting'], ['was interrupted', 'interrupted']] as const) {
  test(`a pasted question that ${name} is stored complete and needs no transcript after a reload`, async ($, on) => {
    const {settle, record, reload, end} = sharedStore(on, state);
    const question = pasted(' the very end');
    const replies = state === 'interrupted' ? [{kind:'partial', text:'The paste is right so far.'}] : [];
    await start($); await ask($, question);
    if (state === 'interrupted') {await begin($, 'one'); await finish($, 'one', 'The paste is right so far.', true);}
    await settle();
    expect(record().items).toHaveLength(1);
    expect(record().items[0]).toMatchObject({question, state, replies});
    expect(record().items[0]!.qhead).toBe(undefined);
    await reload($, []);
    const tree = await expanded($, 'the very end');
    expect(tree).toContain('the very end'); expect(tree).not.toContain('no longer stored');
    const earlier = record();
    await end($);
    expect(record()).not.toBe(earlier);
    expect(record().items).toHaveLength(1);
    expect(record().items[0]).toMatchObject({question, state, replies});
    expect(record().items[0]!.qhead).toBe(undefined);
  });
}

test('a pasted question that was stored while waiting is stored short once answered', async ($, on) => {
  const {settle, record} = sharedStore(on, 'then-answered');
  const question = pasted(' the very end');
  await start($); await ask($, question); await settle();
  expect(record().items).toMatchObject([{question, state:'waiting'}]);
  await begin($, 'one'); await finish($, 'one', 'The paste is right.'); await settle();
  expect(record().items).toHaveLength(1);
  expect(record().items[0]).toMatchObject({...shortFields(question), state:'answered', replies:[{text:'The paste is right.'}]});
});

test('without the question in the transcript the stored start and the answer remain', async ($, on) => {
  const {settle, record, reload, end} = sharedStore(on, 'gone');
  const question = pasted(' the very end');
  const answer = 'The paste is right. ' + 'All of it. '.repeat(100) + 'That is the whole answer.';
  await start($); await ask($, question); await begin($, 'one'); await finish($, 'one', answer); await settle();
  await reload($, []);
  const tree = await expanded($, 'That is the whole answer.');
  expect(tree).toContain('The full text of this question is no longer stored.');
  expect(tree).toContain('That is the whole answer.'); expect(tree).not.toContain('the very end');
  await end($);
  expect(record().items[0]).toMatchObject({...shortFields(question), replies:[{text:answer}]});
});


const MILLISECONDS_PER_DAY = 86_400_000;
const settleAll = async (n = 20_000) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
// A versioned store that several engines can share, with every call counted.
function countedStore(entries: Iterable<[string, unknown]> = []) {
  const values = new Map<string, unknown>(entries);
  const versions = new Map<string, number>();
  const ops: string[] = [];
  let failSet: ((key: string) => boolean) | undefined;
  const store = {
    get: async (key: string, options?: {isVersioned?: boolean}) => {
      ops.push(`get:${key}`);
      return options?.isVersioned ? {value: values.get(key), version: versions.get(key) ?? 0} : values.get(key);
    },
    keys: async () => { ops.push('keys'); return [...values.keys()]; },
    set: async (key: string, value: unknown, options?: {ifVersion?: number}) => {
      ops.push(`set:${key}`);
      if (failSet?.(key)) throw Error('store refused the write');
      const version = versions.get(key) ?? 0;
      if (options?.ifVersion !== undefined && options.ifVersion !== version) return {isSet: false, version};
      values.set(key, JSON.parse(JSON.stringify(value)));
      versions.set(key, version + 1);
      return {isSet: true, version: version + 1};
    },
    delete: async (key: string, options?: {ifVersion?: number}) => {
      ops.push(`delete:${key}`);
      const version = versions.get(key) ?? 0;
      if (options?.ifVersion !== undefined && options.ifVersion !== version) return {isDeleted:false, version};
      if (!values.delete(key)) return {isDeleted:false, version};
      versions.set(key, version + 1);
      return {isDeleted:true, version:version + 1};
    },
  };
  return { values, ops, store, failOn: (test?: (key: string) => boolean) => { failSet = test; } };
}
function mockCountedStore(on: On, counted: ReturnType<typeof countedStore>) {
  const {store} = counted;
  on('store.get', async (_, e) => {
    const held = await store.get(e.key, e.isVersioned ? {isVersioned: true} : undefined);
    return e.isVersioned ? held as {value: unknown; version: number} : {value: held};
  });
  on('store.keys', async () => ({value: await store.keys()}));
  on('store.set', async (_, e) => {
    const answer = await store.set(e.key, e.value, e.ifVersion === undefined ? undefined : {ifVersion: e.ifVersion});
    return {value: e.ifVersion === undefined ? undefined : answer};
  });
  on('store.delete', async (_, e) => {
    const outcome = await store.delete(e.key, {ifVersion: e.ifVersion});
    return {value:e.ifVersion === undefined ? undefined : outcome};
  });
}
function countedEngine(on: On, id: string | (() => string), counted: ReturnType<typeof countedStore>,
  beforeOpen?: () => void) {
  const clock = mock.clock(on);
  mockCountedStore(on, counted);
  on('session.id', () => ({value: typeof id === 'string' ? id : id()})); on('session.messages', () => ({value: []}));
  on('session.start', (_, e) => ({cwd: e.cwd})); on('session.end', (_, e) => ({sessionId: e.sessionId}));
  on('command.register', (_, e) => ({value: {command: e.name}})); on('ui.status', () => ({value: undefined}));
  on('ui.open', () => { beforeOpen?.(); return {value: {isPlaced: true}}; });
  on('prompt.submit', (_, e) => ({text: e.text}));
  on('turn.start', (_, e) => ({turnId: e.turnId})); on('turn.complete', (_, e) => ({text: e.answer}));
  return clock;
}
const record = (id: string, updatedMs: number, count = 1, size = 500): [string, unknown][] => [
  [`answers:s:${id}`, initial(id, Array.from({length: count}, (_, n) => ({id: n + 1, question: 'Is it ready?',
    askedMs: updatedMs, state: 'waiting' as const, replies: [], rev: 0, seenRev: 0})))],
  [`answers:m:${id}`, {updatedMs, bytes: size, schema: 2}],
];
const crowd = (now: number, count = 2000, size = 500) =>
  Array.from({length: count}, (_, n) => idleRecord(`other-${n}`, now, size)).flat();
function idleRecord(id: string, updatedMs: number, size: number): [string, unknown][] {
  const value = {data:'', items:[{askedMs:updatedMs}]};
  value.data = 'x'.repeat(size - JSON.stringify(value).length);
  return [[`answers:s:${id}`, value], [`answers:m:${id}`, {updatedMs, bytes:size, schema:2}]];
}

test('a session without items writes no record until its first item arrives', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'late-item', counted);
  await start($); await clock.advance(600); await settleAll();
  await $.prompt.submit({text: 'Run the nightly job.', wait: false, origin: {kind: 'task-notification'}});
  await $.turn.start({text: 'Run the nightly job.', turnId: 'job'});
  await finish($, 'job', 'The nightly job ran.'); await clock.advance(600); await settleAll();
  expect(counted.ops.filter(op => op.startsWith('set:'))).toEqual([]);
  await ask($, 'Is the first item saved?'); await clock.advance(600); await settleAll();
  expect((counted.values.get('answers:s:late-item') as {items: unknown[]}).items).toHaveLength(1);
  expect(counted.values.get('answers:m:late-item')).toMatchObject({schema: 2});
});

type IndexValue = {schema: number; sessions: Record<string, {updatedMs: number; bytes: number}>};
const indexOf = (counted: ReturnType<typeof countedStore>) => counted.values.get('answers:index') as IndexValue;
const metaOf = (counted: ReturnType<typeof countedStore>, id: string) =>
  counted.values.get(`answers:m:${id}`) as {updatedMs: number; bytes: number};
function fill(counted: ReturnType<typeof countedStore>, entries: [string, unknown][], isIndexed = true) {
  const sessions: IndexValue['sessions'] = {};
  for (const [key, value] of entries) {
    counted.values.set(key, value);
    if (key.startsWith('answers:m:')) {
      const {updatedMs, bytes} = value as {updatedMs: number; bytes: number};
      sessions[key.slice('answers:m:'.length)] = {updatedMs, bytes};
    }
  }
  if (isIndexed) counted.values.set('answers:index', {schema: 1, sessions});
}
const save = async (clock: ReturnType<typeof mock.clock>) => { await clock.advance(600); await settleAll(); };
const endSession = ($: Engine, id: string) => $.session.end({reason: 'other', sessionId: id, resume: {id}});

for (const [name, size] of [['far below', 500], ['just below', 1_650]] as const)
  test(`one save among 2,000 indexed sessions ${name} the target makes at most 8 store calls`, async ($, on) => {
    const counted = countedStore();
    const clock = countedEngine(on, 'one-save', counted);
    fill(counted, crowd(clock.now(), 2000, size));
    await start($); await save(clock);
    await ask($, 'Is the save small?');
    counted.ops.length = 0;
    await save(clock);
    expect(counted.ops).toContain('set:answers:s:one-save');
    expect(counted.ops).toContain('set:answers:m:one-save');
    expect(counted.ops.length).toBeLessThanOrEqual(8);
    const {updatedMs, bytes} = metaOf(counted, 'one-save');
    expect(indexOf(counted).sessions['one-save']).toEqual({updatedMs, bytes});
    expect(Object.keys(indexOf(counted).sessions)).toHaveLength(2001);
    counted.ops.length = 0;
    await ask($, 'Is the second save small?');
    await endSession($, 'one-save');
    expect(counted.ops[0]).toBe('set:answers:s:one-save');
    expect(counted.ops.length).toBeLessThanOrEqual(8);
    expect(indexOf(counted).sessions['one-save']!.bytes).toBe(metaOf(counted, 'one-save').bytes);
  });

test('only the first save after the update reads every session, also for another session', async ($, on) => {
  const counted = countedStore();
  let id = 'first';
  const clock = countedEngine(on, () => id, counted);
  fill(counted, crowd(clock.now()), false);
  await start($); await ask($, 'Is it saved?'); await save(clock);
  expect(counted.ops).toContain('get:answers:m:other-1999');
  counted.ops.length = 0;
  await ask($, 'Is it saved again?'); await save(clock);
  expect(counted.ops).toContain('set:answers:s:first');
  expect(counted.ops.length).toBeLessThanOrEqual(8);
  id = 'second';
  await ask($, 'Is the other session saved?');
  counted.ops.length = 0;
  await save(clock);
  expect(counted.ops).toContain('set:answers:s:second');
  expect(counted.ops.length).toBeLessThanOrEqual(8);
  expect(Object.keys(indexOf(counted).sessions)).toHaveLength(2002);
});

for (const losses of [1, 5])
  test(`two sessions save at the same moment and the index write is lost ${losses} times`, async ($, on) => {
    const counted = countedStore();
    const clock = countedEngine(on, 'here', counted); const now = clock.now();
    const {set} = counted.store;
    let lost = 0;
    counted.store.set = async (key, value, options) => {
      if (key === 'answers:index' && lost < losses) {
        lost++;
        const name = `there-${lost}`;
        for (const [key, value] of record(name, now)) counted.values.set(key, value);
        await set(key, {schema: 1, sessions: {...indexOf(counted)?.sessions, [name]: {updatedMs: now, bytes: 500}}});
      }
      return set(key, value, options);
    };
    await start($); await ask($, 'Are both saved?'); await save(clock);
    expect(lost).toBe(losses);
    expect(counted.values.has('answers:s:here')).toBe(true);
    if (losses < 5) expect(Object.keys(indexOf(counted).sessions).sort()).toEqual(['here', 'there-1']);
    else expect(indexOf(counted)).toBeUndefined();
    const ui = await $.ui.mount(PANE);
    expect(await ui.find({type: 'Text', text: /not saved/})).toBeUndefined();
    await ask($, 'Are both listed?'); await save(clock);
    const names = ['here', ...Array.from({length: losses}, (_, n) => `there-${n + 1}`)];
    expect(Object.keys(indexOf(counted).sessions).sort()).toEqual(names);
    for (const name of names) expect(counted.values.has(`answers:s:${name}`)).toBe(true);
  });

test('a refused index write never marks the record as not saved', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'no-index', counted);
  counted.failOn(key => key === 'answers:index');
  await start($); await ask($, 'Is it saved?'); await save(clock);
  await ask($, 'Is it saved at the end?'); await endSession($, 'no-index');
  expect((counted.values.get('answers:s:no-index') as {items: unknown[]}).items).toHaveLength(2);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type: 'Text', text: /not saved/})).toBeUndefined();
});

test('a transient index read is retried before the ending save updates it', async ($, on) => {
  const counted = countedStore();
  const id = 'retry-index';
  const clock = countedEngine(on, id, counted);
  fill(counted, record('neighbour', clock.now()));
  const {get} = counted.store;
  let reads = 0;
  counted.store.get = async (key, options) => {
    if (key === 'answers:index' && ++reads === 1) throw Error('Index temporarily unavailable');
    return get(key, options);
  };
  await start($); await ask($, 'Is the report ready?'); await endSession($, id);
  expect(reads).toBe(2);
  expect(indexOf(counted).sessions[id]!.bytes).toBe(metaOf(counted, id).bytes);
  expect(indexOf(counted).sessions.neighbour).toBeDefined();
});

test('records written or removed by 0.6.3 are reconciled at the next save', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'newer', counted); const now = clock.now();
  fill(counted, record('gone', now));
  counted.values.delete('answers:s:gone'); counted.values.delete('answers:m:gone');
  for (const [key, value] of record('older-version', now, 1, 700)) counted.values.set(key, value);
  counted.values.set('answers:s:no-meta', initial('no-meta'));
  await start($); await ask($, 'Is it taken in?'); await save(clock);
  expect(Object.keys(indexOf(counted).sessions).sort()).toEqual(['newer', 'no-meta', 'older-version']);
  expect(indexOf(counted).sessions['older-version']).toEqual({updatedMs: now, bytes: 700});
});

test('a session that 0.6.3 used again is not evicted on its old index date', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'pressed', counted); const now = clock.now();
  fill(counted, [...idleRecord('resumed', now - 40 * MILLISECONDS_PER_DAY, 210_000), ...idleRecord('idle', now - 31 * MILLISECONDS_PER_DAY, 200_000),
    ...idleRecord('idle-later', now - 30.5 * MILLISECONDS_PER_DAY, 200_000), ...crowd(now, 10, 300_000)]);
  counted.values.set('answers:m:resumed', {updatedMs: now, bytes: 210_000, schema: 2});
  await start($); await ask($, 'Is there room?'); await save(clock);
  expect(counted.values.has('answers:s:resumed')).toBe(true);
  expect(indexOf(counted).sessions.resumed).toEqual({updatedMs: now, bytes: 210_000});
  expect(counted.values.has('answers:s:idle')).toBe(false);
  expect(counted.values.has('answers:m:idle')).toBe(false);
  expect(counted.values.has('answers:s:idle-later')).toBe(true);
  expect(counted.values.has('answers:s:pressed')).toBe(true);
});

test('a save that cannot fit preserves the idle and recent records', async ($, on) => {
  const counted = countedStore();
  const id = 'no-room';
  const clock = countedEngine(on, id, counted); const now = clock.now();
  const entries: [string, unknown][] = [...idleRecord('idle', now - 40 * MILLISECONDS_PER_DAY, 150_000),
    idleRecord('recent', now, 3_930_000)[0]!, ['answers:m:recent', {updatedMs:now, bytes:3_880_000}]];
  fill(counted, entries);
  await start($);
  await ask($, 'Is the application ready? ' + 'extra detail '.repeat(1_000));
  await save(clock);
  for (const [key, value] of entries) expect(counted.values.get(key)).toEqual(value);
  expect(counted.values.has(`answers:s:${id}`)).toBe(false);
  expect(counted.ops.filter(op => op.startsWith('delete:answers:s:'))).toEqual([]);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:/not saved/})).toBeDefined();
});

test('an idle record with stale metadata is ranked by its actual age', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'age-order', counted); const now = clock.now();
  const [refreshed, metadata] = idleRecord('refreshed', now - 35 * MILLISECONDS_PER_DAY, 150_000);
  fill(counted, [refreshed!, [metadata![0], {updatedMs:now - 50 * MILLISECONDS_PER_DAY, bytes:150_000}],
    ...idleRecord('older', now - 42 * MILLISECONDS_PER_DAY, 150_000), ...idleRecord('recent', now, 3_260_000)]);
  await start($); await ask($, 'Is the package ready?'); await save(clock);
  expect(counted.values.has('answers:s:refreshed')).toBe(true);
  expect(counted.values.has('answers:s:older')).toBe(false);
  expect(indexOf(counted).sessions.refreshed!.updatedMs).toBe(now - 35 * MILLISECONDS_PER_DAY);
  expect(counted.values.has('answers:s:age-order')).toBe(true);
});

test('a concurrent record write between eviction recheck and deletion survives', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'eviction-race', counted);
  const now = clock.now();
  const idle = {data:'x'.repeat(250_000), items:[{askedMs:now - 40 * MILLISECONDS_PER_DAY}]};
  const refreshed = {...idle, items:[{askedMs:now}]};
  const key = 'answers:s:idle-race';
  const meta = 'answers:m:idle-race';
  fill(counted, [[key,idle], [meta,{updatedMs:idle.items[0]!.askedMs, bytes:JSON.stringify(idle).length}],
    ...crowd(now, 10, 330_000)]);
  const {delete: remove} = counted.store;
  let version: number | undefined;
  counted.store.delete = async (target, options) => {
    if (target === key) {
      version = options?.ifVersion;
      await counted.store.set(key, refreshed);
      await counted.store.set(meta, {updatedMs:now, bytes:JSON.stringify(refreshed).length});
    }
    return remove(target, options);
  };
  await start($); await ask($, 'Is the other task saved?'); await save(clock);
  expect(version).toBeDefined();
  expect(counted.values.get(key)).toEqual(refreshed);
  expect(metaOf(counted, 'idle-race').updatedMs).toBe(now);
  expect(counted.ops).not.toContain(`delete:${meta}`);
  expect(counted.values.has('answers:s:eviction-race')).toBe(true);
});

test('a display save before the eviction recheck survives delayed metadata', async ($, on) => {
  const counted = countedStore();
  const idleId = 'idle-display';
  let sessionId = idleId;
  const clock = countedEngine(on, () => sessionId, counted);
  const now = clock.now();
  const old = now - 40 * MILLISECONDS_PER_DAY;
  const key = `answers:s:${idleId}`;
  const meta = `answers:m:${idleId}`;
  const idle = initial(idleId, [{id:1, question:'Is the café open?', askedMs:old, state:'answered',
    replies:[{kind:'answer', text:'The café is open.', gist:['The café is open.'], atMs:old}], rev:1, seenRev:0}]);
  const oldMeta = {updatedMs:old, bytes:new TextEncoder().encode(JSON.stringify(idle)).length};
  fill(counted, [[key,idle], [meta,oldMeta]]);
  await start($);
  const pane = await $.ui.mount(PANE);
  await pane.press({key:'expand'}); await save(clock);
  const refreshed = counted.values.get(key);
  const savedMeta = metaOf(counted, idleId);
  expect(refreshed).toMatchObject({schema:2, expandedId:1, items:[{askedMs:old, seenRev:1, replies:[{atMs:old}]}]});
  expect(savedMeta.bytes).toBe(new TextEncoder().encode(JSON.stringify(refreshed)).length);
  await pane.unmount();

  fill(counted, [[key,idle], [meta,oldMeta], ...crowd(now + MILLISECONDS_PER_DAY, 10, 350_000)]);
  const {get} = counted.store;
  let wrote = false;
  counted.store.get = async (target, options) => {
    if (target === key && options?.isVersioned && !wrote) {
      wrote = true;
      await counted.store.set(key, refreshed);
    }
    return get(target, options);
  };
  sessionId = 'display-eviction';
  await start($); await ask($, 'Is there room for this question?'); await save(clock);
  expect(wrote).toBe(true);
  expect(counted.values.get(key)).toEqual(refreshed);
  expect(counted.values.get(meta)).toEqual(oldMeta);
  expect(counted.ops).not.toContain(`delete:${key}`);
  expect(indexOf(counted).sessions[idleId]).toEqual({updatedMs:savedMeta.updatedMs, bytes:savedMeta.bytes});
  expect(counted.values.has(`answers:s:${sessionId}`)).toBe(true);

  await clock.advance(30 * MILLISECONDS_PER_DAY);
  await ask($, 'Is there room now?'); await save(clock);
  expect(counted.values.has(key)).toBe(false);
  expect(counted.values.has(meta)).toBe(false);
});

test('a failed growth write preserves prior metadata and the retry records the actual size', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'growth-retry', counted);
  const key = 'answers:s:growth-retry';
  const meta = 'answers:m:growth-retry';
  await start($); await ask($, 'Is the first check ready?'); await save(clock);
  const before = counted.values.get(key);
  const oldMeta = metaOf(counted, 'growth-retry');
  counted.ops.length = 0;
  counted.failOn(name => name === key);
  await ask($, 'Can you check this longer waiting request? ' + 'extra detail '.repeat(400));
  await save(clock);
  expect(counted.values.get(key)).toEqual(before);
  expect(metaOf(counted, 'growth-retry')).toEqual(oldMeta);
  expect(counted.ops).not.toContain(`set:${meta}`);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:/not saved/})).toBeDefined();
  counted.failOn();
  await endSession($, 'growth-retry');
  const stored = counted.values.get(key) as Saved;
  expect(stored.items).toHaveLength(2);
  expect(metaOf(counted, 'growth-retry').bytes).toBe(new TextEncoder().encode(JSON.stringify(stored)).length);
  expect(await ui.find({type:'Text', text:/not saved/})).toBeUndefined();
});

test('returning before a save finishes keeps the newest queued snapshot', async ($, on) => {
  const counted = countedStore();
  let id = 'pending-return';
  const clock = countedEngine(on, () => id, counted);
  const {set} = counted.store;
  const key = `answers:s:${id}`;
  const releases: (() => void)[] = [];
  let writes = 0;
  counted.store.set = async (name, value, options) => {
    if (name === key && ++writes <= 2) await new Promise<void>(resolve => releases.push(resolve));
    return set(name, value, options);
  };
  await start($); await ask($, 'Is the first delivery ready?'); await save(clock);
  expect(releases).toHaveLength(1);
  id = 'pending-other'; await start($);
  id = 'pending-return'; await start($);
  await ask($, 'Is the second delivery ready?'); await save(clock);
  id = 'pending-other'; await start($);
  releases[0]!(); await settleAll();
  expect(releases).toHaveLength(2);
  expect((counted.values.get(key) as Saved).items).toHaveLength(1);
  id = 'pending-return'; await start($);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:/2 waiting/})).toBeDefined();
  releases[1]!();
  await endSession($, id);
  expect(counted.values.get(key)).toMatchObject({items:[
    {question:'Is the first delivery ready?'}, {question:'Is the second delivery ready?'},
  ]});
});

test('an equal-count transcript shift keeps a new question and a repeat after the anchor', async ($, on) => {
  const id = 'shifted-transcript';
  const key = `answers:s:${id}`;
  const user = (text: string) => ({role:'user' as const, text, toolUses:[]});
  const answer = (text: string) => ({role:'assistant' as const, text, toolUses:[]});
  const repeated = user('Is the first box ready?');
  const retained = [user('Is the second box ready?'), answer('The second box is ready.')];
  const stored = {...extractState([repeated, user('[Request interrupted by user]'),
    user('Check the labels.'), answer('The labels are fine.'), ...retained]), sessionId:id};
  const counted = countedStore([[key, stored]]);
  const world = setup(on, id, {}, {counted});
  on('session.end', (_, e) => ({sessionId:e.sessionId}));
  world.messages = [...retained, user('Is the third box ready?'), answer('The third box is ready.'), repeated,
    {role:'assistant', text:'', toolUses:[{tool_use_id:'pickup', tool:'Bash', input:{run_in_background:true}}]},
    answer('The first box is now ready for pickup.')];
  await start($); await start($);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:/4 asked/})).toBeDefined();
  for (const ordinal of ['second', 'third']) {
    expect(await ui.find({type:'Text', text:`Is the ${ordinal} box ready?`})).toBeDefined();
    expect(await ui.find({type:'Text', text:`The ${ordinal} box is ready.`})).toBeDefined();
  }
  expect(await ui.find({type:'Text', text:'The first box is now ready for pickup.'})).toBeDefined();
  await endSession($, id);
  expect(counted.values.get(key)).toMatchObject({humanCount:3, thread:[4], toolItems:{pickup:[4]}, items:[
    {id:1, question:repeated.text, state:'interrupted', replies:[]},
    {id:2, question:'Is the second box ready?'},
    {id:3, question:'Is the third box ready?'},
    {id:4, question:repeated.text, state:'answered', replies:[{text:'The first box is now ready for pickup.'}]},
  ]});
});

test('unavailable transcript leaves a full saved waiting question intact', async ($, on) => {
  const id = 'no-transcript-waiting';
  const question = pasted('Waiting for the parcel?');
  const stored = compact(initial(id, [{id:1, question, state:'waiting', askedMs:1,
    replies:[], rev:0, seenRev:0}]), 1);
  const world = setup(on, id, {[`answers:s:${id}`]:stored});
  world.messagesUnavailable = true;
  await start($);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:/Waiting for the parcel\?/})).toBeDefined();
  expect(await ui.find({type:'Text', text:/not loaded/})).toBeUndefined();
});

test('a retry loads and retains the saved answer after the first read fails', async ($, on) => {
  const id = 'saved-read-retry';
  const key = `answers:s:${id}`;
  const counted = countedStore([[key, {...initial(id, [{id:1, question:'Is the invoice ready?', askedMs:1,
    state:'answered', rev:1, seenRev:0, replies:[{kind:'answer', gist:['The invoice is ready.'], atMs:2}]}]),
    humanCount:1}]]);
  const clock = countedEngine(on, id, counted);
  const {get} = counted.store;
  let reads = 0;
  counted.store.get = async (name, options) => {
    if (name === key && ++reads === 1) throw Error('Record temporarily unavailable');
    return get(name, options);
  };
  await start($);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:/not loaded/})).toBeDefined();
  await ask($, 'Is the receipt ready?');
  expect(reads).toBe(2);
  await save(clock);
  expect(await ui.find({type:'Text', text:'The invoice is ready.'})).toBeDefined();
  expect(await ui.find({type:'Text', text:'Is the receipt ready?'})).toBeDefined();
  expect(counted.values.get(key)).toMatchObject({items:[
    {question:'Is the invoice ready?', replies:[{gist:['The invoice is ready.']}]},
    {question:'Is the receipt ready?'}]});
});

test('a transcript outage preserves the cursor across a session switch and recovers both missing answers', async ($, on) => {
  const id = 'transcript-retry';
  const key = `answers:s:${id}`;
  const other = 'transcript-other';
  const otherKey = `answers:s:${other}`;
  const user = (text: string) => ({role:'user' as const, text, toolUses:[]});
  const answer = (text: string) => ({role:'assistant' as const, text, toolUses:[]});
  const first = [user('Is the order ready?'), answer('The order is ready.')];
  const stored = {...extractState(first), sessionId:id};
  const otherStored = {...extractState([user('Is the table booked?'), answer('The table is booked.')]), sessionId:other};
  const counted = countedStore([[key, stored], [otherKey, otherStored]]);
  const world = setup(on, id, {}, {counted});
  on('session.end', (_, e) => ({sessionId:e.sessionId}));
  world.messagesUnavailable = true;
  await start($);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:'The order is ready.'})).toBeDefined();
  expect(await ui.find({type:'Text', text:/recovery pending/})).toBeDefined();
  const during = user('Is the receipt ready?');
  await ask($, during.text); await begin($, 'during'); await finish($, 'during', 'The receipt has been printed.');
  await save(world.clock!);
  expect(counted.values.get(key)).toEqual(stored);
  world.sessionId = other;
  await start($); await save(world.clock!);
  expect(await ui.find({type:'Text', text:'The table is booked.'})).toBeDefined();
  expect(await ui.find({type:'Text', text:'The order is ready.'})).toBeUndefined();
  expect(counted.values.get(otherKey)).toEqual(otherStored);

  const missed = user('Is the label ready?');
  world.sessionId = id;
  await start($);
  expect(await ui.find({type:'Text', text:/recovery pending/})).toBeDefined();
  world.messages = [...first, missed, answer('The label is in the box.'), during, answer('The receipt has been printed.')];
  world.messagesUnavailable = false;
  await ask($, 'Is the package ready?'); await begin($, 'after'); await finish($, 'after', 'The package is at the door.');
  await endSession($, id);
  expect(await ui.find({type:'Text', text:/4 asked/})).toBeDefined();
  expect(await ui.find({type:'Text', text:/recovery pending/})).toBeUndefined();
  expect(counted.values.get(key)).toMatchObject({humanCount:4, items:[
    {question:first[0]!.text, replies:[{text:'The order is ready.'}]},
    {question:missed.text, replies:[{text:'The label is in the box.'}]},
    {question:during.text, replies:[{text:'The receipt has been printed.'}]},
    {question:'Is the package ready?', replies:[{text:'The package is at the door.'}]},
  ]});
  expect(counted.values.get(otherKey)).toEqual(otherStored);
});

test('a very large waiting question uses a recoverable preview to stay within the session budget', async ($, on) => {
  const counted = countedStore();
  const id = 'large-waiting';
  const clock = countedEngine(on, id, counted);
  const large = 'Is the report ready? ' + 'details '.repeat(130_000) + 'Thank you.';
  const item = {id:1, question:large, state:'waiting' as const, askedMs:1, replies:[], rev:0, seenRev:0};
  fill(counted, [[`answers:s:${id}`, initial(id, [item])], ...idleRecord('neighbour', clock.now(), 3_000_000)]);
  await start($); await save(clock);
  expect(counted.values.get(`answers:s:${id}`)).toMatchObject({items:[{state:'waiting', question:large.slice(0,160),
    qhead:large.slice(0,160), qdigest:digest(large), qlength:large.length}]});
  expect(metaOf(counted, id).bytes).toBeLessThan(1_000_000);
  expect(counted.values.has('answers:s:neighbour')).toBe(true);
});

test('a waiting question over the available hard limit leaves the saved record intact', async ($, on) => {
  const counted = countedStore();
  const id = 'hard-waiting';
  const clock = countedEngine(on, id, counted);
  const key = `answers:s:${id}`;
  const prior = initial(id, [{id:1, question:'Is the first parcel ready?', state:'waiting', askedMs:1,
    replies:[], rev:0, seenRev:0}]);
  fill(counted, [[key, prior], ...crowd(clock.now(), 10, 392_000)]);
  await start($);
  const question = 'Is the application ready? ' + 'extra detail '.repeat(3500) + 'Please check the last page.';
  await ask($, question); await save(clock);
  expect(counted.values.get(key)).toEqual(prior);
  expect(counted.values.has(`answers:m:${id}`)).toBe(false);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type:'Text', text:/last page/})).toBeDefined();
  expect(await ui.find({type:'Text', text:/not saved/})).toBeDefined();
});

for (const failure of ['refit', 'atom'] as const)
  test(`a failed ${failure} cannot skip the final turn or session save`, async ($, on) => {
    const counted = countedStore();
    const id = `optional-${failure}`;
    const key = `answers:s:${id}`;
    let failing = false;
    let failed = 0;
    const clock = countedEngine(on, id, counted, () => {
      if (failing && failure === 'refit') { failed++; throw Error('cannot refit pane'); }
    });
    on('state.set', async (_, e, next) => {
      if (failing && failure === 'atom' && e.key === 'list') { failed++; throw Error('cannot publish pane'); }
      return next(e);
    });
    await start($); await clock.settle();
    await ask($, 'Is the parcel ready?'); await begin($, 'parcel');
    const pane = await $.ui.mount({...PANE, props:{...PANE.props, placement:'inline', bodyColumns:38}});
    failing = true;
    await finish($, 'parcel', 'The parcel is ready to collect.'); await settleAll();
    expect(counted.values.get(key)).toMatchObject({items:[{state:'answered'}]});
    await ask($, 'Is the next parcel ready?'); await endSession($, id);
    expect(counted.values.get(key)).toMatchObject({items:[{state:'answered'}, {question:'Is the next parcel ready?'}]});
    expect(failed).toBeGreaterThan(1);
    await pane.unmount();
  });

test('no second session goes when another session already made room', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'late', counted); const now = clock.now();
  fill(counted, [...record('oldest', now - 40 * MILLISECONDS_PER_DAY, 1, 300_000), ...record('second', now - 35 * MILLISECONDS_PER_DAY, 1, 300_000),
    ...crowd(now, 10, 300_000)]);
  const {keys} = counted.store;
  counted.store.keys = async () => {
    const names = await keys();
    counted.values.delete('answers:s:oldest'); counted.values.delete('answers:m:oldest');
    return names;
  };
  await start($); await ask($, 'Is there room already?'); await save(clock);
  expect(counted.ops.filter(op => op.startsWith('delete:'))).toEqual([]);
  expect(counted.values.has('answers:s:second')).toBe(true);
  expect(counted.values.has('answers:s:late')).toBe(true);
  expect(indexOf(counted).sessions.oldest).toBeUndefined();
});

test('a refused priority save is compacted and stored at once, twice in a row', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'refused', counted);
  fill(counted, crowd(clock.now(), 50, 69_000));
  const {set} = counted.store;
  let refused = 0;
  counted.store.set = async (key, value, options) => {
    // Only a compacted record has no reply text left.
    if (key === 'answers:s:refused' && (value as ReturnType<typeof initial>).items.some(item =>
      item.replies.some(reply => reply.text !== undefined))) {
      refused++;
      throw Error('store refused the write');
    }
    return set(key, value, options);
  };
  await start($);
  const ui = await $.ui.mount(PANE);
  for (const [n, turn] of ['a', 'b'].entries()) {
    await ask($, `Is part ${turn} ready?`); await begin($, turn);
    await finish($, turn, `Part ${turn} is ready. ${'word '.repeat(300)}`); await settleAll();
    counted.values.delete('answers:s:refused');
    counted.ops.length = 0;
    await endSession($, 'refused');
    expect(refused).toBe(n + 1);
    expect(counted.ops).toContain('set:answers:s:refused');
    const saved = counted.values.get('answers:s:refused') as {items: {question: string; state: string}[]};
    expect(saved.items.at(-1)).toMatchObject({question: `Is part ${turn} ready?`, state: 'answered'});
    expect(await ui.find({type: 'Text', text: /not saved/})).toBeUndefined();
  }
});

test('a write the host refuses is counted again from the records', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'grown', counted); const now = clock.now();
  fill(counted, [...idleRecord('idle', now - 31 * MILLISECONDS_PER_DAY, 200_000), ...crowd(now, 10, 100_000)]);
  // These sessions run 0.6.3 and grew since the index was written.
  for (const [key, value] of crowd(now, 10, 340_000)) counted.values.set(key, value);
  counted.failOn(key => key === 'answers:s:grown' && counted.values.has('answers:s:idle'));
  await start($); await ask($, 'Is it saved?'); await save(clock);
  expect(counted.values.has('answers:s:idle')).toBe(false);
  expect(counted.values.has('answers:s:grown')).toBe(true);
  expect(indexOf(counted).sessions['other-0']!.bytes).toBe(340_000);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type: 'Text', text: /not saved/})).toBeUndefined();
});

test('an index entry that is far too large evicts and compacts nothing', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'kept', counted); const now = clock.now();
  fill(counted, [...record('shrunk', now), ...record('idle', now - 31 * MILLISECONDS_PER_DAY, 1, 10_000)]);
  indexOf(counted).sessions.shrunk!.bytes = 3_600_000;
  const reply = `It is kept. ${'word '.repeat(300)}`.trim();
  await start($); await ask($, 'Is it kept?'); await begin($, 'a'); await finish($, 'a', reply); await save(clock);
  expect(counted.ops.filter(op => op.startsWith('delete:'))).toEqual([]);
  expect(counted.values.has('answers:s:idle')).toBe(true);
  expect(counted.values.get('answers:s:kept')).toMatchObject({items: [{replies: [{text: reply}]}]});
  expect(indexOf(counted).sessions.shrunk).toEqual({updatedMs: now, bytes: 500});
});

test('stale size metadata for a shrunk record does not evict an idle answer', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'autosave', counted);
  const now = clock.now();
  const old = now - 31 * MILLISECONDS_PER_DAY;
  const idle = initial('idle', [{id:1, question:'Is the spare key in the drawer?', askedMs:old, state:'answered',
    replies:[{kind:'answer', text:'The spare key is in the drawer.', gist:['In the drawer.'], atMs:old}], rev:1, seenRev:1}]);
  const shrunk = {...initial('shrunk'), savedAtMs:now};
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
  const idleMeta = {updatedMs:old, bytes:bytes(idle), schema:2};
  const staleMeta = {updatedMs:now, bytes:3_600_000, schema:2};
  fill(counted, [['answers:s:idle', idle], ['answers:m:idle', idleMeta],
    ['answers:s:shrunk', shrunk], ['answers:m:shrunk', staleMeta]]);
  await start($);
  await ask($, 'Is the new note saved?');
  counted.ops.length = 0;
  await save(clock);
  expect(counted.ops).toContain('get:answers:s:idle');
  expect(counted.ops).toContain('get:answers:s:shrunk');
  const saved = counted.values.get('answers:s:autosave');
  expect(saved).toMatchObject({items: [{question:'Is the new note saved?'}]});
  expect(staleMeta.bytes + bytes(idle) + bytes(saved) + 64_000).toBeGreaterThan(3_500_000);
  expect(bytes(shrunk) + bytes(idle) + bytes(saved) + 64_000).toBeLessThan(3_500_000);
  expect(counted.values.get('answers:s:idle')).toEqual(idle);
  expect(counted.values.get('answers:m:idle')).toEqual(idleMeta);
});

test('an index entry that is too small does not hide a store above the hard limit', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'hidden', counted); const now = clock.now();
  fill(counted, crowd(now, 10, 360_000));
  counted.values.set('answers:m:other-0', {updatedMs: now, bytes: 800_000, schema: 2});
  await start($); await ask($, 'Is it over the limit?'); await save(clock);
  expect(counted.values.has('answers:s:hidden')).toBe(false);
  expect(counted.ops.filter(op => op.startsWith('delete:answers:s:'))).toEqual([]);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type: 'Text', text: /not saved/})).toBeDefined();
});

test('the index of 3,000 sessions costs no record its place', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'margin', counted); const now = clock.now();
  fill(counted, [...record('idle', now - 40 * MILLISECONDS_PER_DAY, 1, 120_000), ...crowd(now, 2999, 1_100)]);
  const records = 120_000 + 2999 * 1_100;
  expect(records + 64_000 + 10_000).toBeLessThan(3_500_000);
  expect(records + JSON.stringify(indexOf(counted)).length).toBeGreaterThan(3_500_000);
  const reply = `It costs nothing. ${'word '.repeat(300)}`.trim();
  await start($); await ask($, 'Does the index cost a record?');
  await begin($, 'a'); await finish($, 'a', reply); await save(clock);
  expect(counted.ops.filter(op => op.startsWith('delete:'))).toEqual([]);
  expect(counted.values.has('answers:s:idle')).toBe(true);
  expect(counted.values.get('answers:s:margin')).toMatchObject({items: [{replies: [{text: reply}]}]});
});

// Every index write of `isFailing` sessions loses to another session, or throws.
function failIndex(counted: ReturnType<typeof countedStore>, how: 'loses' | 'throws', isFailing: () => boolean) {
  const {set} = counted.store;
  counted.store.set = async (key, value, options) => {
    if (key === 'answers:index' && isFailing()) {
      if (how === 'throws') throw Error('store refused the write');
      await set(key, indexOf(counted) ?? {schema: 1, sessions: {}});
    }
    return set(key, value, options);
  };
}
for (const how of ['loses', 'throws'] as const) {
  test(`an index write that ${how} leaves no old size of a session that grew`, async ($, on) => {
    const counted = countedStore();
    let id = 'grower';
    const clock = countedEngine(on, () => id, counted);
    failIndex(counted, how, () => id === 'grower');
    fill(counted, [...record('grower', clock.now()), ...crowd(clock.now(), 3)]);
    await start($); await ask($, `Is it larger? ${'word '.repeat(2_000)}`); await save(clock);
    const grown = metaOf(counted, 'grower');
    expect(grown.bytes).toBeGreaterThan(5_000);
    expect(counted.values.has('answers:index')).toBe(false);
    id = 'next';
    await ask($, 'Is the new size counted?'); await save(clock);
    expect(indexOf(counted).sessions.grower).toEqual({updatedMs: grown.updatedMs, bytes: grown.bytes});
    expect(Object.keys(indexOf(counted).sessions)).toHaveLength(5);
  });

  test(`no save passes the hard limit after an index write that ${how} hid the growth`, async ($, on) => {
    const counted = countedStore();
    const names = Array.from({length: 8}, (_, n) => `grower-${n}`);
    let id = names[0]!;
    const clock = countedEngine(on, () => id, counted); const now = clock.now();
    failIndex(counted, how, () => id.startsWith('grower-'));
    fill(counted, [...names.flatMap(name => record(name, now)), ...crowd(now, 10, 300_000)]);
    const total = () => [...counted.values].reduce((sum, [key, value]) =>
      key.startsWith('answers:m:') ? sum + (value as {bytes: number}).bytes : sum, 0);
    await start($);
    for (id of names) {
      await ask($, `Is ${id} larger? ${'word '.repeat(40_000)}`); await save(clock);
      expect(total()).toBeLessThanOrEqual(4_000_000);
    }
    expect(metaOf(counted, names[0]!).bytes).toBeGreaterThan(150_000);
    id = 'last';
    await ask($, `Is the last one saved? ${'word '.repeat(40_000)}`); await save(clock);
    expect(counted.values.has('answers:s:last')).toBe(false);
    const ui = await $.ui.mount(PANE);
    expect(await ui.find({type:'Text', text:/not saved/})).toBeDefined();
    expect(total()).toBeLessThanOrEqual(4_000_000);
  });
}

test('an index that does not fit next to the records costs no save', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'tight', counted);
  fill(counted, crowd(clock.now(), 200));
  const used = () => [...counted.values].reduce((sum, [key, value]) => sum + key.length + JSON.stringify(value).length, 0);
  const room = used() + 50;
  const {set} = counted.store;
  let refusedIndexes = 0;
  counted.store.set = async (key, value, options) => {
    const held = counted.values.has(key) ? key.length + JSON.stringify(counted.values.get(key)).length : 0;
    if (used() - held + key.length + JSON.stringify(value).length > room) {
      if (key === 'answers:index') refusedIndexes++;
      throw Error('store is full');
    }
    return set(key, value, options);
  };
  await start($); await ask($, 'Is it saved without an index?'); await save(clock);
  expect(refusedIndexes).toBeGreaterThan(0);
  expect(counted.values.has('answers:index')).toBe(false);
  expect(counted.values.get('answers:s:tight')).toMatchObject({items: [{question: 'Is it saved without an index?'}]});
  expect(metaOf(counted, 'tight').bytes).toBe(JSON.stringify(counted.values.get('answers:s:tight')).length);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type: 'Text', text: /not saved/})).toBeUndefined();
});

test('a save above the hard limit is not saved although the host would take it', async ($, on) => {
  const counted = countedStore();
  const clock = countedEngine(on, 'over', counted);
  fill(counted, crowd(clock.now(), 10, 394_000));
  await start($); await ask($, 'Is it over the limit?'); await save(clock);
  expect(counted.values.has('answers:s:over')).toBe(false);
  expect(counted.ops.filter(op => op.startsWith('delete:answers:s:'))).toEqual([]);
  const ui = await $.ui.mount(PANE);
  expect(await ui.find({type: 'Text', text: /not saved/})).toBeDefined();
});

for (const [name, value] of [
  ['a list from another version', [{sessionId: 'other-0', updatedMs: 1, bytes: 1}]],
  ['a future schema', {schema: 2, sessions: {'other-0': {updatedMs: 1, bytes: 1}}}],
  ['text', 'broken'], ['null', null], ['no sessions', {schema: 1, sessions: null}],
  ['broken entries', {schema: 1, sessions: {'other-0': null, 'other-1': {bytes: 'x'}, 'other-2': {bytes: -1}}}],
] as const)
  test(`an index holding ${name} is built again`, async ($, on) => {
    const counted = countedStore();
    const clock = countedEngine(on, 'mender', counted); const now = clock.now();
    fill(counted, crowd(now, 3), false);
    counted.values.set('answers:index', value);
    await start($); await ask($, 'Is it mended?'); await save(clock);
    expect(Object.keys(indexOf(counted).sessions).sort()).toEqual(['mender', 'other-0', 'other-1', 'other-2']);
    expect(indexOf(counted).sessions['other-0']).toEqual({updatedMs: now, bytes: 500});
    for (const id of ['mender', 'other-0', 'other-1', 'other-2'])
      expect(counted.values.has(`answers:s:${id}`)).toBe(true);
  });
