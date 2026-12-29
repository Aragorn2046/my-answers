import { atom, read, update } from 'claude-code';
import type { EngineInterface, Register } from 'claude-code';
import type { Item, List } from '../types';
import {
  initial, migrate, reduce, extractState, reconcileAnswers, cardUpdate,
  markSeen, restoreItem, isHumanOrigin, pruneToolItems, recoveryCursor, SESSION_BYTES,
} from './core';
import { compact } from './core';
import type { Live } from './core';
import { counts, hint, rowsFor, selected, shown } from './view';
import type { View } from './view';
import { ago, cellsOf, displaySafe, printable, questionLines } from './text';
const PANE = 'my-answers';
const list = atom({ plugin: 'my-answers', key: 'list' } as const, initial(''), { shape: 'answers-2' });
const hiddenSessions = { plugin: 'my-answers', key: 'hiddenInSession' } as const;
const interactive = { plugin: 'my-answers', key: 'isInteractive' } as const;
const hidden = new Set<string>();
let hiddenReady = false;
let hiddenDirty = false;
const unhidden = new Set<string>();
let isInteractive: boolean | undefined;
let live: Live = initial('');
let open = false;
let openOnStart = true;
let opening: object | undefined;
let paneRevision = 0;
let closingPane = false;
// A positive width identifies an inline pane; other placements do not need refits.
let columns = 0;
let fitted = 0;
let fittedColumns = 0;
let queue: Promise<unknown> = Promise.resolve();
let saving: Promise<unknown> = Promise.resolve();
let timer: { cancel: () => void } | undefined;
let seedEnabled = false;
const pendingSaves = new Map<string, Live>();
// One entry per stored session, so that a save needs no read per session.
type Entry = { updatedMs?: number; bytes: number };
type Index = { sessions: Map<string, Entry>; version?: number };
type StoredRecord = Live & {savedAtMs: number};
const INDEX_KEY = 'answers:index';
const RECORD = 'answers:s:';
const IDLE_LIMIT = 30 * 86_400_000;
const TARGET_BYTES = 3_500_000;
const HARD_BYTES = 4_000_000;
const MARGIN_BYTES = 64_000;
// Sessions without questions in which the pane was closed or opened by hand: their open flag is saved.
const paneChoices = new Set<string>();
// A session without questions writes no record, so its open flag outlives a session switch here.
const openFlags = new Map<string, boolean>();
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const key = (id: string) => `${RECORD}${id}`;
const metaKey = (id: string) => `answers:m:${id}`;
const serial = <T,>(f: () => Promise<T>): Promise<T> => {
  const result = queue.then(f, f);
  queue = result.catch(() => {});
  return result;
};
const snapshot = (): Live => ({
  ...live,
  thread: [...live.thread],
  pendingStarts: live.pendingStarts.map(entry => ({...entry, questionIds: [...entry.questionIds]})),
  ...(live.turnTargets ? {turnTargets: [...live.turnTargets]} : {}),
  ...(live.foldedTargets ? {foldedTargets: [...live.foldedTargets]} : {}),
  ...(live.primaryTargets ? {primaryTargets: [...live.primaryTargets]} : {}),
  toolItems: Object.fromEntries(Object.entries(live.toolItems ?? {}).map(([id, ids]) => [id, [...ids]])),
  toolTimes: {...live.toolTimes},
  toolDone: {...live.toolDone},
  items: live.items.map((i) => ({
    ...i,
    ...(i.hiddenUpdates ? { hiddenUpdates: [...i.hiddenUpdates] } : {}),
    replies: i.replies.map((r) => ({ ...r, gist: [...r.gist] })),
  })),
});
function safeRows(view: View, width: number): number {
  const n = rowsFor(view, Number.isFinite(width) && width > 0 ? width : 60);
  return Number.isFinite(n) ? Math.max(1, Math.min(5000, Math.ceil(n))) : 1;
}
async function ensure($: EngineInterface, mode: 'current' | 'boundary' | 'reload' = 'current') {
  const id = await $.session.id();
  const switching = !!live.sessionId && live.sessionId !== id;
  await loadHiddenSessions($);
  if (live.sessionId === id && !live.loadFailed && mode !== 'reload' &&
    (!live.recoveryPending || mode === 'current')) {
    await reconcilePane($);
    return;
  }
  if (switching && timer) await flushSaves($);
  try {
    const queued = pendingSaves.get(id);
    let cached: Live | null | undefined;
    if (live.sessionId === id && !live.loadFailed) cached = snapshot();
    else if (queued) cached = structuredClone(queued);
    else if (live.sessionId !== id) {
      const state = await read($, list).catch(() => undefined);
      if (!state?.loadFailed && !state?.recoveryPending) cached = migrate(state, id);
    }
    const migrated = cached ?? migrate(await $.store.get(key(id)), id);
    const readOnly = migrated === null || !!migrated?.readOnly;
    let value = migrated ?? undefined;
    let recoveryPending: true | undefined;
    if (value && !readOnly) {
      if (!cached || cached.recoveryPending) {
        value.runningTurnId = undefined;
        value.turnTargets = [];
        value.foldedTargets = [];
        value.primaryTargets = [];
        value.continuationTurn = false;
        if (cached?.recoveryPending) value.pendingStarts = [];
      }
      const messages = await Promise.resolve().then(() => $.session.messages()).catch(() => undefined);
      if (messages) {
        const transcript = extractState(messages);
        const transcriptCount = transcript.humanCount ?? 0;
        for (const item of value.items) restoreItem(item, messages);
        const cursor = recoveryCursor(messages, value, transcriptCount);
        const suffix = extractState(messages, cursor);
        const equalCountShift = transcriptCount === value.humanCount && cursor < transcriptCount;
        if (equalCountShift) {
          const suffixIds = new Set(suffix.items.map(item => item.id));
          transcript.items = transcript.items.filter(item => !suffixIds.has(item.id));
        }
        value = reconcileAnswers(value, transcript);
        let nextId = Math.max(0, ...value.items.map(item => item.id));
        const imported = new Map<number, number>();
        value.items.push(...suffix.items.map(item => {
          const id = ++nextId;
          imported.set(item.id, id);
          return { ...item, id };
        }));
        if (transcriptCount > cursor) {
          const remap = (ids: number[]) => ids.flatMap(id => imported.has(id) ? [imported.get(id)!] : []);
          const thread = remap(suffix.thread);
          if (thread.length || !suffix.thread.length) value.thread = thread;
          for (const [toolId, ids] of Object.entries(suffix.toolItems ?? {})) {
            const mapped = remap(ids);
            if (mapped.length) {
              (value.toolItems ??= {})[toolId] = mapped;
              if (suffix.toolDone?.[toolId]) (value.toolDone ??= {})[toolId] = true;
              else delete (value.toolDone ??= {})[toolId];
              if (suffix.toolTimes?.[toolId] !== undefined)
                (value.toolTimes ??= {})[toolId] = suffix.toolTimes[toolId]!;
            }
          }
        }
        pruneToolItems(value, Date.now());
        value.humanCount = transcriptCount;
      } else recoveryPending = true;
    }
    if (!value) {
      const seed = seedEnabled ? migrate(await $.store.get('answers:seed'), 'seed') : undefined;
      value = seed ? { ...seed, sessionId: id, open: false } : { ...extractState(await $.session.messages()), sessionId: id };
    }
    // The host shows one pane across session switches. Each record keeps its own open flag.
    live = { ...value, open: value.open ?? openFlags.get(id) ?? false, readOnly, notSaved: readOnly,
      loadFailed: false, captureError: false, recoveryPending };
  } catch {
    live = { ...initial(id), loadFailed: true, captureError: false };
  }
  await reconcilePane($);
  await publishList($);
  await status($);
}
async function publishList($: EngineInterface) {
  try { await update($, list, () => snapshot()); }
  catch { live.captureError = true; }
}
async function status($: EngineInterface) {
  const totals = counts({ ...snapshot(), nowMs: 0, isFocused: false, notSaved: !!live.notSaved });
  const parts = [
    ...(totals.fresh ? [`${totals.fresh} new`] : []),
    ...(totals.waiting ? [`${totals.waiting} waiting`] : []),
  ];
  try {
    await $.ui.status(parts.length ? parts.join(' · ') : undefined);
  } catch { /* Status is independent of capture. */ }
}
function newestItemTime(value: unknown): number {
  const items = (value as {items?: unknown})?.items;
  if (!Array.isArray(items)) return Number.MIN_SAFE_INTEGER;
  let newest = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const times = [item.askedMs, ...(Array.isArray(item.replies) ? item.replies.map((r: any) => r?.atMs) : [])];
    for (const time of times)
      if (typeof time === 'number' && Number.isFinite(time)) newest = Math.max(newest, time);
  }
  return newest === Number.NEGATIVE_INFINITY ? Number.MIN_SAFE_INTEGER : newest;
}
async function publishSave($: EngineInterface, value: Live, notSaved: boolean) {
  await serial(async () => {
    if (live.sessionId === value.sessionId) {
      if (!notSaved) live.olderDropped = !!value.olderDropped;
      live.notSaved = notSaved;
      await changed($, false);
    }
  });
}
function entryOf(value: unknown): Entry | undefined {
  const entry = value as Partial<Entry> | null | undefined;
  if (typeof entry?.bytes !== 'number' || !(entry.bytes >= 0)) return;
  return {bytes: entry.bytes, ...(typeof entry.updatedMs === 'number' ? {updatedMs: entry.updatedMs} : {})};
}
// What the store itself says about a session: its metadata, or its record when that is incomplete.
async function readEntry($: EngineInterface, id: string): Promise<Entry | undefined> {
  const meta = await $.store.get(metaKey(id));
  const entry = entryOf(meta);
  if (entry) return entry;
  const record = await $.store.get(key(id));
  if (record === undefined) return;
  return recordEntry(record, meta);
}
async function readIndex($: EngineInterface): Promise<Index> {
  const get = () => $.store.get(INDEX_KEY, {isVersioned: true});
  let held = await Promise.resolve().then(get).catch(() => undefined);
  if (held?.version === undefined) held = await get();
  const index = held?.value as { schema?: unknown; sessions?: unknown } | null | undefined;
  const sessions = new Map<string, Entry>();
  if (index?.schema === 1 && index.sessions && typeof index.sessions === 'object')
    for (const [id, value] of Object.entries(index.sessions)) {
      const entry = entryOf(value);
      if (entry) sessions.set(id, entry);
    }
  return {sessions, version: held?.version};
}
// The index is optional: an update that fails removes it, so that no old size outlives a changed record.
async function writeIndex($: EngineInterface, {sessions, version}: Index, id?: string) {
  const own = id === undefined ? undefined : sessions.get(id);
  try {
    for (let attempt = 1; version !== undefined && attempt <= 5; attempt++) {
      const {isSet} = await $.store.set(INDEX_KEY, {schema: 1, sessions: Object.fromEntries(sessions)}, {ifVersion: version});
      // Without an own record there is nothing to add to the index that won.
      if (isSet || !own || id === undefined) return;
      ({sessions, version} = await readIndex($));
      sessions.set(id, own);
    }
  } catch { /* The index is removed below. */ }
  if (version !== undefined) {
    try { await $.store.delete(INDEX_KEY, {ifVersion: version}); } catch { /* The record is stored. */ }
  }
}
async function evict($: EngineInterface, sessions: Map<string, Entry>, value: StoredRecord, size: number,
  countOthers: () => number) {
  const limit = await $.clock.now() - IDLE_LIMIT;
  const unchecked: string[] = [];
  const candidates: {id: string; entry: ReturnType<typeof recordEntry>; version: number; metaVersion?: number}[] = [];
  for (const [id, entry] of sessions) {
    if (id === value.sessionId) continue;
    if (entry.updatedMs === undefined || entry.updatedMs > limit) {
      unchecked.push(id);
      continue;
    }
    const record = await $.store.get(key(id), {isVersioned: true});
    const meta = await $.store.get(metaKey(id), {isVersioned: true});
    if (record?.value === undefined) {
      sessions.delete(id);
      continue;
    }
    const found = recordEntry(record.value, meta?.value);
    sessions.set(id, found);
    if (found.updatedMs <= limit && record.version !== undefined)
      candidates.push({id, entry: found, version: record.version,
        metaVersion: meta?.value === undefined ? undefined : meta.version});
  }
  if (!candidates.length || countOthers() + size <= TARGET_BYTES) return;
  for (const id of unchecked) {
    // A recent record can grow before its metadata catches up.
    const record = await $.store.get(key(id));
    if (record === undefined) sessions.delete(id);
    else sessions.set(id, recordEntry(record, sessions.get(id)));
  }
  candidates.sort((a, b) => a.entry.updatedMs - b.entry.updatedMs);
  let evictable = candidates.reduce((sum, candidate) => sum + candidate.entry.bytes, 0);
  for (const {id, entry, version, metaVersion} of candidates) {
    const others = countOthers();
    if (others + size <= TARGET_BYTES) break;
    const pinned = others - evictable;
    // Keep idle records when removing all of them still cannot make this save fit.
    if (pinned + size > HARD_BYTES &&
      pinned + bytes(compact(value, TARGET_BYTES - pinned)) > HARD_BYTES)
      throw new Error('Store exceeds its limit');
    evictable -= entry.bytes;
    await $.store.delete(key(id), {ifVersion: version});
    const remaining = await $.store.get(key(id));
    if (remaining !== undefined) {
      sessions.set(id, recordEntry(remaining, await $.store.get(metaKey(id))));
      continue;
    }
    sessions.delete(id);
    if (metaVersion !== undefined) await $.store.delete(metaKey(id), {ifVersion: metaVersion});
  }
}
function recordEntry(record: unknown, meta: unknown) {
  // The record can be visible before its metadata, even when only display state changed.
  const savedAtMs = (record as {savedAtMs?: unknown} | null)?.savedAtMs;
  const updatedMs = (meta as {updatedMs?: unknown} | null)?.updatedMs;
  return {bytes: bytes(record), updatedMs: Math.max(
    typeof savedAtMs === 'number' && Number.isFinite(savedAtMs) ? savedAtMs : Number.MIN_SAFE_INTEGER,
    typeof updatedMs === 'number' && Number.isFinite(updatedMs) ? updatedMs : Number.MIN_SAFE_INTEGER,
    newestItemTime(record))};
}
async function writeRecord($: EngineInterface, value: StoredRecord, size: number): Promise<Entry> {
  const id = value.sessionId;
  const own = {updatedMs: value.savedAtMs, bytes: size};
  await $.store.set(key(id), value);
  try { await $.store.set(metaKey(id), {...own, schema: 2}); }
  catch { /* The index can still describe the stored record. */ }
  return own;
}
async function store($: EngineInterface, value: StoredRecord, isRebuild = false): Promise<StoredRecord> {
  const id = value.sessionId;
  // A full store may have no room for the index next to the record: free it and count from the records.
  const loadIndex = () => readIndex($).catch((): Index => ({sessions: new Map()}));
  let index = await loadIndex();
  if (isRebuild && index.version !== undefined) {
    await $.store.delete(INDEX_KEY, {ifVersion: index.version}).catch(() => {});
    index = await loadIndex();
  }
  const {sessions} = index;
  if (isRebuild) sessions.clear();
  const stored = new Set((await $.store.keys()).filter(name => name.startsWith(RECORD))
    .map(name => name.slice(RECORD.length)));
  for (const known of sessions.keys()) if (!stored.has(known)) sessions.delete(known);
  const readMissing = async () => {
    for (const name of stored) {
      if (sessions.has(name)) continue;
      const entry = await readEntry($, name);
      if (entry) sessions.set(name, entry);
    }
  };
  await readMissing();
  const size = bytes(value);
  const countOthers = () => {
    let sum = MARGIN_BYTES;
    for (const [other, entry] of sessions) if (other !== id) sum += entry.bytes;
    return sum;
  };
  // The index can be out of date: it may say that there is room, but a loss is decided on the records' own metadata.
  if (!isRebuild && countOthers() + size > TARGET_BYTES) {
    sessions.clear();
    await readMissing();
  }
  let saved = false;
  try {
    if (countOthers() + size > TARGET_BYTES) await evict($, sessions, value, size, countOthers);
    const others = countOthers();
    if (others + size > TARGET_BYTES) value = compact(value, TARGET_BYTES - others);
    const savedSize = bytes(value);
    if (others + savedSize > HARD_BYTES) throw new Error('Store exceeds its limit');
    sessions.set(id, await writeRecord($, value, savedSize));
    saved = true;
    return value;
  } finally { await writeIndex($, index, saved ? id : undefined); }
}
async function persist($: EngineInterface, value: Live, prioritize = false) {
  try {
    if (value.readOnly) return;
    if (!value.items.length && !value.olderDropped && !paneChoices.has(value.sessionId)) {
      if (live.notSaved) await publishSave($, value, false);
      return;
    }
    const record = compact({...value, savedAtMs: await $.clock.now()}, SESSION_BYTES, true);
    const size = bytes(record);
    if (size > SESSION_BYTES) throw new Error('Session exceeds its limit');
    if (prioritize && size + MARGIN_BYTES <= HARD_BYTES) {
      try {
        const own = await writeRecord($, record, size);
        const index = await readIndex($).catch((): Index => ({sessions: new Map()}));
        index.sessions.set(value.sessionId, own);
        await writeIndex($, index, value.sessionId);
        await publishSave($, record, false);
        return;
      } catch { /* A full store needs the normal eviction and compaction plan. */ }
    }
    // Sessions on 0.6.3 change their records without the index, so a failure is counted again from the records.
    const saved = await store($, record).catch(() => store($, record, true));
    await publishSave($, saved, false);
  } catch {
    await publishSave($, value, true);
  }
}
async function enqueueSave($: EngineInterface) {
  if (live.loadFailed || live.recoveryPending) return;
  if (live.readOnly) {
    live.notSaved = true;
    await update($, list, () => snapshot());
    return;
  }
  if (timer) timer.cancel();
  timer = $.clock.after(500, () => {
    void serial(async () => await flushSaves($)).catch(() => captureFailure($)).catch(() => {});
  });
}
async function flushSaves($: EngineInterface, prioritize = false) {
  if (timer) timer.cancel();
  timer = undefined;
  if (live.loadFailed || live.readOnly || !live.sessionId) return;
  openFlags.set(live.sessionId, !!live.open);
  if (live.recoveryPending) return;
  try {
    const latest = snapshot();
    pendingSaves.set(latest.sessionId, latest);
    const save = async () => {
      try { await persist($, latest, prioritize); }
      finally {
        if (pendingSaves.get(latest.sessionId) === latest) pendingSaves.delete(latest.sessionId);
      }
    };
    saving = saving.then(save, save).catch(() => {});
  } catch {
    live.notSaved = true;
  }
  await publishList($);
}
async function changed($: EngineInterface, save = true) {
  await publishList($);
  await status($);
  if (save) await enqueueSave($);
  if (open && columns > 0 && !hidden.has(live.sessionId)) {
    try {
      const width = columns;
      const nowMs = await $.clock.now();
      const rows = safeRows({ ...snapshot(), nowMs, isFocused: false, notSaved: !!live.notSaved }, width);
      if (rows !== fitted || width !== fittedColumns) {
        await $.ui.open({ id: PANE, title: 'My answers', rows });
        fitted = rows;
        fittedColumns = width;
      }
    } catch { /* Refitting is independent of capture. */ }
  }
}
function canAutoOpen() {
  return openOnStart && !open && !opening && !live.loadFailed && hiddenReady && !hidden.has(live.sessionId);
}
async function loadHiddenSessions($: EngineInterface) {
  if (!hiddenReady) {
    try {
      const {value} = await $.state.get(hiddenSessions);
      for (const id of typeof value === 'string' ? [value] : Array.isArray(value) ? value : [])
        if (!unhidden.has(id)) hidden.add(id);
      unhidden.clear();
      hiddenReady = true;
    } catch { return; }
  }
  await saveHiddenSessions($);
}
async function saveHiddenSessions($: EngineInterface) {
  if (!hiddenReady || !hiddenDirty) return;
  try {
    await $.state.set(hiddenSessions, [...hidden]);
    hiddenDirty = false;
  }
  catch { /* The in-process hide choices still apply. */ }
}
async function closePane($: EngineInterface) {
  closingPane = true;
  try {
    await $.ui.close({ id: PANE });
    open = false;
    fitted = fittedColumns = 0;
  } catch { /* A close failure must not block capture. */ }
  finally { closingPane = false; }
}
async function reconcilePane($: EngineInterface) {
  if (!hidden.has(live.sessionId)) return;
  live.open = false;
  if (open) await closePane($);
}
async function autoOpen($: EngineInterface) {
  if (!canAutoOpen()) return;
  const sessionId = live.sessionId;
  const revision = paneRevision;
  const attempt = {};
  try {
    if (isInteractive === undefined) {
      const {value: stored} = await $.state.get(interactive);
      if (isInteractive === undefined) isInteractive = stored;
    }
    if (!isInteractive) return;
    const nowMs = await $.clock.now();
    if (!isInteractive || !canAutoOpen() || live.sessionId !== sessionId || revision !== paneRevision) return;
    const width = columns;
    const rows = safeRows({ ...snapshot(), nowMs, isFocused: false, notSaved: !!live.notSaved }, width || 60);
    opening = attempt;
    await $.ui.open({ id: PANE, title: 'My answers', rows });
    await serial(async () => {
      if (opening !== attempt) return;
      if (hidden.has(live.sessionId) || (revision !== paneRevision && !open)) {
        open = true;
        await closePane($);
        return;
      }
      if (revision !== paneRevision) return;
      fitted = rows;
      fittedColumns = width;
      // An unasked pane with isPlaced: false is open and waits for a wider terminal.
      open = true;
      if (live.sessionId === sessionId) {
        live.open = true;
        await publishList($);
      }
    });
  } catch { /* An auto-open failure must not block the session or prompt. */ }
  finally { if (opening === attempt) opening = undefined; }
}
async function paneClosed($: EngineInterface, hide: boolean, close = false) {
  try {
    await serial(async () => {
      if (hide) {
        try { await ensure($); }
        catch { /* The current pane can still close if the session service fails. */ }
      }
      paneRevision++;
      paneChoices.add(live.sessionId);
      if (hide) {
        hidden.add(live.sessionId);
        unhidden.delete(live.sessionId);
        hiddenDirty = true;
        await saveHiddenSessions($);
      }
      live.open = false;
      if (close) await closePane($);
      else open = false;
      await publishList($);
      await flushSaves($);
    });
    await saving;
  } catch { /* A failed write must not block the pane from closing. */ }
}
async function act($: EngineInterface, fn: () => void | Promise<void>) {
  await serial(async () => {
    await ensure($);
    if (live.loadFailed) return;
    await fn();
    await changed($);
  });
}

async function captureFailure($: EngineInterface) {
  try {
    await serial(async () => {
      live.captureError = true;
      await update($, list, () => snapshot());
    });
  } catch { /* The state service itself may be unavailable. */ }
}

export const register: Register = (on, options) => {
  timer?.cancel();
  seedEnabled = options?.liveTestSeed === true;
  openOnStart = typeof options?.openOnStart === 'boolean' ? options.openOnStart : true;
  live = initial('');
  open = false;
  opening = undefined;
  hiddenReady = false;
  isInteractive = undefined;
  columns = 0;
  fitted = 0;
  fittedColumns = 0;
  pendingSaves.clear();
  timer = undefined;
  paneChoices.clear();
  openFlags.clear();
  on('session.start', async ($, e, next) => {
    let registrationFailed = false;
    try { await $.command.register({ name: PANE, description: 'Show your questions and answers' }); }
    catch (error) {
      registrationFailed = !/already|duplicate/i.test(String(error));
    }
    try {
      await serial(async () => {
        isInteractive = e.isInteractive;
        try { await $.state.set(interactive, isInteractive); }
        catch { /* Interactivity is still known in this module. */ }
        await ensure($, 'reload');
        if (registrationFailed) live.captureError = true;
        if (!live.loadFailed) await enqueueSave($);
        else if (registrationFailed) await update($, list, () => snapshot());
        if (e.isInteractive) void autoOpen($);
      });
    } catch { await captureFailure($); }
    return next(e);
  });
  on('session.end', async ($, e, next) => {
    try {
      await serial(async () => {
        await ensure($, 'boundary');
        if (!live.loadFailed) await changed($);
        await flushSaves($, true);
      });
      let timeout: { cancel: () => void } | undefined;
      try {
        await Promise.race([saving, new Promise<void>((resolve) => { timeout = $.clock.after(5000, resolve); })]);
      } finally {
        timeout?.cancel();
      }
    } catch { await captureFailure($); }
    return next(e);
  });
  on('prompt.submit', async ($, e, next) => {
    try {
      if (
        !(
          e as typeof e & {
            agentId?: string;
          }
        ).agentId
      )
        await serial(async () => {
          const origin = e.origin?.kind;
          // A new human turn can recover completed transcript turns before capture resumes.
          await ensure($, !e.turnId && !e.isMeta && isHumanOrigin(origin) ? 'boundary' : 'current');
          if (live.loadFailed || live.recoveryPending) return;
          live = reduce(live, {
            type: 'prompt',
            text: e.text,
            now: await $.clock.now(),
            meta: e.isMeta,
            command: !!e.command,
            ...(origin ? { origin } : {}),
            turnId: e.turnId,
          });
          live.captureError = false;
          await changed($);
          if (!e.isMeta && isHumanOrigin(origin)) void autoOpen($);
        });
    } catch { await captureFailure($); }
    return next(e);
  });
  on('tool.call', async ($, e, next) => {
    if (!e.agentId && e.tool_use_id) {
      const turnId = (e as typeof e & {turnId?: string}).turnId;
      void serial(async () => {
        if (!live.sessionId) await ensure($);
        if (live.loadFailed || live.recoveryPending) return;
        const nested = (e as typeof e & {input?: Record<string, unknown>}).input;
        const input = {...e, ...nested, run_in_background: nested?.run_in_background === true ||
          (e as typeof e & {run_in_background?: boolean}).run_in_background === true};
        live = reduce(live, {type: 'tool', toolId: e.tool_use_id!, tool: e.tool, input,
          turnId, now: await $.clock.now()});
        live.captureError = false;
        await update($, list, () => snapshot());
      }).catch(() => captureFailure($)).catch(() => {});
    }
    return next(e);
  });
  on('turn.start', async ($, e, next) => {
    try {
      if (!e.agentId)
        await serial(async () => {
          await ensure($);
          if (live.loadFailed || live.recoveryPending) return;
          live = reduce(live, { type: 'start', turnId: e.turnId, text: e.text, now: await $.clock.now() });
          live.captureError = false;
          await changed($);
        });
    } catch { await captureFailure($); }
    return next(e);
  });
  on('turn.complete', async ($, e, next) => {
    try {
      if (!e.agentId)
        await serial(async () => {
          await ensure($);
          if (live.loadFailed || live.recoveryPending) return;
          live = reduce(live, {
            type: 'complete',
            turnId: e.turnId,
            answer: e.answer,
            now: await $.clock.now(),
            aborted: e.isAborted || e.reason === 'error',
          });
          live.captureError = false;
          await changed($, false);
          await flushSaves($);
        });
    } catch { await captureFailure($); }
    return next(e);
  });
  on('command.run', { command: PANE }, async ($) => {
    let opened = false;
    try {
      await serial(async () => {
        await ensure($);
        const nowMs = await $.clock.now();
        const v = { ...snapshot(), nowMs, isFocused: true, notSaved: !!live.notSaved };
        const width = columns;
        const rows = safeRows(v, width || 60);
        paneRevision++;
        await $.ui.open({ id: PANE, title: 'My answers', focus: true, rows });
        opened = true;
        fitted = rows;
        fittedColumns = width;
        open = true;
        const wasHidden = hidden.delete(v.sessionId);
        if (!hiddenReady) unhidden.add(v.sessionId);
        if (wasHidden || !hiddenReady) hiddenDirty = true;
        await saveHiddenSessions($);
        paneChoices.add(v.sessionId);
        live.open = true;
        await publishList($);
        await enqueueSave($);
        await status($);
      });
    } catch (error) {
      await captureFailure($);
      if (!opened) {
        const reason = printable(error instanceof Error ? error.message : String(error)).slice(0, 120);
        return { text: `Could not open My answers: ${reason || 'unknown error'}` };
      }
    }
    return { text: 'My answers pane opened.' };
  });
  on('ui.close', { id: PANE }, async ($, e, next) => {
    // A close emitted from reconciliation must not enter the serial queue again.
    if (!closingPane) await paneClosed($, e.origin.kind === 'person');
    return next(e);
  });
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Markdown } = $.ui.resolve(e);
    const value = structuredClone(await read($, list));
    const expandedItem = value.items.find(entry => entry.id === value.expandedId);
    const missingQuestion = !!expandedItem && expandedItem.qhead !== undefined &&
      expandedItem.question === expandedItem.qhead;
    const v: View = { ...value, nowMs: await $.clock.now(), isFocused: e.props.isFocused,
      notSaved: !!value.notSaved };
    const c = counts(v);
    const sel = selected(v);
    const width = Math.max(0, ...v.items.map((i) => cellsOf(`#${i.id}`)));
    columns = e.props.placement === 'inline' && Number.isFinite(e.props.bodyColumns) && e.props.bodyColumns > 0
      ? e.props.bodyColumns : 0;
    // Drawing never changes seen state; only a deliberate selection does.
    const select = (id: number) =>
      act($, () => {
        live.selectedId = id;
        live.expandedId = null;
        const i = live.items.find((x) => x.id === id);
        if (i) markSeen(i);
      });
    const move = (delta: number) =>
      act($, () => {
        const arr = [...live.items].reverse();
        const cur = selected({ ...snapshot(), nowMs: v.nowMs, isFocused: true, notSaved: !!live.notSaved });
        const at = Math.max(
          0,
          arr.findIndex((i) => i.id === cur?.id)
        );
        const i = arr[Math.max(0, Math.min(arr.length - 1, at + delta))];
        if (i) {
          live.selectedId = i.id;
          live.expandedId = null;
          markSeen(i);
        }
      });
    const expand = (id: number) =>
      act($, async () => {
        live.selectedId = id;
        live.expandedId = live.expandedId === id ? null : id;
        const i = live.items.find((x) => x.id === id);
        if (i) {
          markSeen(i);
          if (live.expandedId === id &&
            ((i.qhead !== undefined && i.question === i.qhead) ||
              i.replies.some(reply => reply.text === undefined || reply.textTruncated))) {
            try { restoreItem(i, await $.session.messages()); } catch { /* The transcript may be unavailable. */ }
          }
        }
      });
    const cardReplies = (item: Item) => {
      const answer = item.replies.find((reply) => reply.kind === 'answer');
      const updateReply = cardUpdate(item);
      const partial = [...item.replies].reverse().find(reply => reply.kind === 'partial');
      return (
        <Box flexDirection="column">
{item.state === 'waiting' ? (
                  <Box flexDirection="column">
                    <Text color="inactive" wrap="wrap">Waiting for the answer</Text>
                  </Box>
                ) : item.state === 'interrupted' ? (
                  <Box flexDirection="column">
                    <Text color="warning" wrap="wrap">
                      {partial ? 'Interrupted · partial reply:' : 'Interrupted before an answer'}
                    </Text>
                    {(partial?.gist ?? []).map((gist, index) => (
                      <Text key={`partial-${index}`} color="text" wrap="wrap">{printable(gist)}</Text>
                    ))}
                  </Box>
                ) : (
                  <Box flexDirection="column">
                    {(answer?.gist ?? []).map((gist, index) => (
                      <Text key={`gist-${index}`} color="text" bold={index === 0} wrap="wrap">
                        {printable(gist)}
                      </Text>
                    ))}
                    {answer?.atMs ? (
                      <Text dimColor wrap="wrap">{`answered ${ago(v.nowMs - answer.atMs)}`}</Text>
                    ) : null}
                  </Box>
                )}
          {updateReply ? (
            <Box flexDirection="column">
              <Text dimColor wrap="wrap">{`${updateReply.kind === 'other-turn' ? 'In another reply' : 'Update'}${
                updateReply.atMs ? ` · ${ago(v.nowMs - updateReply.atMs)}` :
                  updateReply.kind === 'other-turn' ? ' ·' : ''
              }`}</Text>
              {updateReply.gist.slice(0, 2).map((g, n) => (
                <Text key={`update-${n}`} color="text" wrap="wrap">{printable(g)}</Text>
              ))}
            </Box>
          ) : null}
        </Box>
      );
    };
    const expandedHistory = (item: Item) => (

                  <Box flexDirection="column">
                    {item.replies.map((reply, index) => (
                      <Box key={`reply-${index}`} flexDirection="column">
                        <Text dimColor wrap="wrap">{`${
                          reply.kind === 'answer' ? 'Answer' : reply.kind === 'partial' ? 'Partial reply' :
                            reply.kind === 'other-turn' ? "Reply in another question's turn" : 'Update'
                        }${
                          reply.atMs ? ` · ${ago(v.nowMs - reply.atMs)}` : reply.kind === 'other-turn' ? ' ·' : ''
                        }`}</Text>
                        {reply.textTruncated ? (
                          <Text dimColor wrap="wrap">First 100 000 characters kept.</Text>
                        ) : null}
                        {reply.text === undefined ? (
                          <Text dimColor wrap="wrap">
                            The full text of this reply is no longer stored.
                          </Text>
                        ) : e.props.placement === 'dock' ? (
                          <Markdown text={displaySafe(reply.text)} />
                        ) : (
                          displaySafe(reply.text).split('\n').map((paragraph, n) => (
                            <Text key={`p-${n}`} wrap="wrap">
                              {paragraph}
                            </Text>
                          ))
                        )}
                      </Box>
                    ))}
                  </Box>

    );
    return (
      <Box flexDirection="column">
        <Text wrap="wrap">
          <Text color="claude" bold>
            MY ANSWERS
          </Text>
          <Text bold>{` · ${c.asked} asked`}</Text>
          {c.fresh > 0 ? <Text color="warning" bold>{` · ${c.fresh} new`}</Text> : null}
          {c.waiting > 0 ? <Text dimColor>{` · ${c.waiting} waiting`}</Text> : null}
          {v.notSaved ? <Text dimColor> · not saved</Text> : null}
          {v.loadFailed ? <Text dimColor> · not loaded</Text> : null}
          {v.recoveryPending ? <Text dimColor> · recovery pending</Text> : null}
          {v.captureError ? <Text dimColor> · capture error</Text> : null}
          {v.olderDropped ? <Text dimColor> · older items not saved</Text> : null}
        </Text>
        <Box flexDirection="column" marginTop={1} flexShrink={0}>
          {v.items.length === 0 ? (
            <Text dimColor wrap="wrap">
              {v.loadFailed ? "Could not load this session's answers yet; retrying." :
                'No questions asked in this session yet.'}
            </Text>
          ) : null}
          {shown(v).map((item) => {
            const active = item.id === sel?.id;
            const expanded = active && v.expandedId === item.id;
            const lines = questionLines(item.question);
            return (
              <Box
                key={`card-${item.id}`}
                flexDirection="column"
                flexShrink={0}
                borderStyle="round"
                borderColor={active ? 'claude' : 'subtle'}
                paddingX={1}
              >
                <Box flexDirection="row" columnGap={1}>
                  <Box width={width} flexShrink={0}>
                    {active ? (
                      <Text color="claude" bold>{`#${item.id}`}</Text>
                    ) : (
                      <Button
                        key={`select-${item.id}`}
                        plain
                        dimColor
                        label={`#${item.id}`}
                        onPress={() => select(item.id)}
                      />
                    )}
                  </Box>
                  <Box flexDirection="column" flexShrink={1} flexGrow={1}>
                    {lines.map((line, index) => (
                      <Text key={`question-${index}`} wrap="wrap">
                        <Text color="text" bold={active}>{line}</Text>
                        {index === lines.length - 1 && item.askedMs ? (
                          <Text dimColor>{` · ${ago(v.nowMs - item.askedMs)}`}</Text>
                        ) : null}
                        {index === lines.length - 1 && item.qhead !== undefined &&
                          item.question === item.qhead ? (
                          <Text dimColor> · rest of this question is not stored (press e)</Text>
                        ) : null}
                        {index === lines.length - 1 && item.rev > item.seenRev ? (
                          <Text color="warning" bold>  ● new</Text>
                        ) : null}
                      </Text>
                    ))}
                  </Box>
                </Box>
                {expanded && missingQuestion ? (
                  <Text dimColor wrap="wrap">The full text of this question is no longer stored.</Text>
                ) : null}
                {cardReplies(item)}
                {active ? (
                  <Box flexDirection="row" flexWrap="wrap" columnGap={3}>
                    {(item.replies.length > 0 || item.qhead !== undefined) ? (
                      <Button
                        key="expand"
                        plain
                        hotkey="e"
                        label={expanded ? 'Close reply' : 'Read full reply'}
                        onPress={() => expand(item.id)}
                      />
                    ) : null}
                    <Button key="next" plain hotkey="j" label="Next" onPress={() => move(1)} />
                    <Button key="previous" plain hotkey="k" label="Previous" onPress={() => move(-1)} />
                    <Button
                      key="seen"
                      plain
                      hotkey="m"
                      label="Mark all seen"
                      onPress={() =>
                        act($, () => {
                          for (const entry of live.items) {
                            markSeen(entry);
                          }
                        })
                      }
                    />
                  </Box>
                ) : null}
                {expanded ? expandedHistory(item) : null}
              </Box>
            );
          })}
        </Box>
        <Box flexDirection="column" marginTop={1} flexShrink={0}>
          <Text dimColor wrap="wrap">
            {hint(v)}
          </Text>
          <Button
            key="hide"
            plain
            dimColor
            role="dismiss"
            label="Hide"
            onPress={async () => {
              // The host skips this plugin's ui.close hook for its own close call.
              await paneClosed($, true, true);
            }}
          />
        </Box>
      </Box>
    );
  });
};
