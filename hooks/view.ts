import type { Item, List } from '../types';
import { cardUpdate } from './core';
import { ago, cellsOf, displaySafe, printable, questionLines, rowsOf } from './text';

export type View = List & {
  nowMs: number;
  isFocused: boolean;
  notSaved: boolean;
};

export function shown(view: View): Item[] {
  return [...view.items].reverse();
}

export function selected(view: View): Item | undefined {
  return (
    view.items.find((item) => item.id === view.selectedId) ??
    [...view.items].reverse().find((item) =>
      item.state === 'answered' && item.rev > item.seenRev) ??
    view.items.at(-1)
  );
}

export function counts(view: View) {
  return {
    asked: view.items.length,
    fresh: view.items.filter((item) => item.rev > item.seenRev).length,
    waiting: view.items.filter((item) => item.state === 'waiting' || item.state === 'interrupted').length,
  };
}

export function headline(view: View): string {
  const totals = counts(view);
  return `MY ANSWERS · ${totals.asked} asked${totals.fresh ? ` · ${totals.fresh} new` : ''}${
    totals.waiting ? ` · ${totals.waiting} waiting` : ''
  }${view.notSaved ? ' · not saved' : ''}${
    view.loadFailed ? ' · not loaded' : ''}${
    view.recoveryPending ? ' · recovery pending' : ''}${
    view.captureError ? ' · capture error' : ''
  }${view.olderDropped ? ' · older items not saved' : ''}`;
}

export function title(item: Item, view: View): string {
  return `${questionLines(item.question).join('\n')}${
    item.askedMs ? ` · ${ago(view.nowMs - item.askedMs)}` : ''
  }${
    item.qhead !== undefined && item.question === item.qhead
      ? ' · rest of this question is not stored (press e)' : ''
  }${item.rev > item.seenRev ? '  ● new' : ''}`;
}

export function hint(view: View): string {
  return view.isFocused ? 'Esc: back to the prompt' : 'Click, or press ctrl+x tab to use the keys';
}

export function actions(item: Item, expanded: boolean): string[] {
  return [
    ...(item.replies.length > 0 || item.qhead !== undefined
      ? [`e: ${expanded ? 'Close reply' : 'Read full reply'}`] : []),
    'j: Next',
    'k: Previous',
    'm: Mark all seen',
  ];
}

export function buttonRows(labels: string[], width: number): number {
  let rows = 1;
  let used = 0;
  for (const label of labels) {
    const length = cellsOf(label);
    if (used && used + 3 + length > width) {
      rows++;
      used = length;
    } else {
      used += (used ? 3 : 0) + length;
    }
  }
  return rows;
}

export function rowsFor(view: View, columns: number): number {
  const width = Math.max(1, columns);
  const inner = Math.max(1, width - 4);
  const selectedItem = selected(view);
  const numberWidth = Math.max(0, ...view.items.map((item) => cellsOf(`#${item.id}`)));
  let rows = rowsOf(headline(view), width) + 1;
  if (!view.items.length) {
    rows += rowsOf(view.loadFailed ? "Could not load this session's answers yet; retrying." :
      'No questions asked in this session yet.', width);
  }
  for (const item of shown(view)) {
    rows += 2 + title(item, view).split('\n').reduce(
      (sum, line) => sum + rowsOf(line, Math.max(1, inner - numberWidth - 1)), 0);
    if (item.state === 'answered') {
      const cardAnswer = item.replies.find((r) => r.kind === 'answer');
      for (const gist of cardAnswer?.gist ?? []) {
        rows += rowsOf(printable(gist), inner);
      }
      const answer = item.replies.find((r) => r.kind === 'answer');
      if (answer?.atMs) rows += rowsOf(`answered ${ago(view.nowMs - answer.atMs)}`, inner);
    } else {
      const partial = [...item.replies].reverse().find(reply => reply.kind === 'partial');
      rows += rowsOf(item.state === 'waiting' ? 'Waiting for the answer' :
        partial ? 'Interrupted · partial reply:' : 'Interrupted before an answer', inner);
      if (item.state === 'interrupted')
        for (const gist of partial?.gist ?? []) rows += rowsOf(printable(gist), inner);
    }
    const update = cardUpdate(item);
    if (update) {
      const label = update.kind === 'other-turn' ? 'In another reply' : 'Update';
      rows += rowsOf(`${label}${update.atMs ? ` · ${ago(view.nowMs - update.atMs)}` :
        update.kind === 'other-turn' ? ' ·' : ''}`, inner);
      for (const gist of update.gist.slice(0, 2)) rows += rowsOf(printable(gist), inner);
    }
    if (item.id === selectedItem?.id && view.expandedId === item.id &&
      item.qhead !== undefined && item.question === item.qhead)
      rows += rowsOf('The full text of this question is no longer stored.', inner);
    if (item.id === selectedItem?.id) {
      rows += buttonRows(actions(item, view.expandedId === item.id), inner);
      if (view.expandedId === item.id) {
        for (const reply of item.replies) {
          rows += rowsOf(
            `${reply.kind === 'answer' ? 'Answer' : reply.kind === 'partial' ? 'Partial reply' :
              reply.kind === 'other-turn' ? "Reply in another question's turn" : 'Update'}${
              reply.atMs ? ` · ${ago(view.nowMs - reply.atMs)}` : reply.kind === 'other-turn' ? ' ·' : ''
            }`,
            inner
          );
          if (reply.textTruncated) rows += rowsOf('First 100 000 characters kept.', inner);
          for (const line of displaySafe(reply.text ?? 'The full text of this reply is no longer stored.').split('\n'))
            rows += rowsOf(line, inner);
        }
      }
    }
  }
  rows += 1 + rowsOf(hint(view), width) + 1;
  return rows;
}
