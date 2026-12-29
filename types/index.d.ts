export type Reply = { gist: string[]; head?: string; digest?: string; length?: number; text?: string; textTruncated?: boolean; atMs: number; rev?: number; unseen?: boolean; notificationBody?: boolean; kind: 'answer' | 'update' | 'partial' | 'other-turn' };
export type PendingStart = {
  text: string; turnId?: string; kind: 'human' | 'command' | 'notification' | 'other'; toolId?: string;
  questionIds: number[]; now: number;
};
export type Item = {
  id: number; question: string; qhead?: string; qdigest?: string; qlength?: number; askedMs: number;
  turnId?: string; hiddenUpdates?: number[]; state: 'waiting' | 'interrupted' | 'answered'; replies: Reply[];
  rev: number; seenRev: number; recovered?: true;
};
export type Answer = Item;
export type List = {
  open?: boolean; hidden?: boolean; notSaved?: boolean; loadFailed?: boolean; captureError?: boolean; readOnly?: boolean;
  recoveryPending?: true;
  humanCount?: number; schema?: 2; sessionId: string; items: Item[]; selectedId: number | null; expandedId: number | null;
  runningTurnId?: string; pendingStarts: PendingStart[];
  thread: number[];
  foldedTargets?: number[]; turnTargets?: number[]; primaryTargets?: number[]; continuationTurn?: boolean;
  toolItems?: Record<string, number[]>; toolTimes?: Record<string, number>; toolDone?: Record<string, boolean>; lastTurnId?: string; olderDropped?: boolean;
};
declare module 'claude-code' {
  interface PluginState {
    'my-answers': { list: Shaped<List>; hiddenInSession: string[] | string | null; isInteractive: boolean };
  }
}
