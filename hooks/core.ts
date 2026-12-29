import type { Item, List, Reply, PendingStart } from '../types';
import { clipGraphemes } from './text';
export const QUESTION_WORDS = [
  `what what's whats why how how's when where who whom whose which is are was were do does did`,
  `can could would should will shall may might have has had am isn't aren't don't doesn't didn't`,
  `can't won't wat waarom hoe wanneer waar waarvoor waarmee waardoor wie welke welk zijn waren`,
  `kan kun kunt kunnen mag mogen moet moeten zou zouden heb hebt heeft hebben ben bent wordt`,
  `worden weet werkt klopt hoeveel hoezo`,
].join(' ').split(' ');
export const QUESTION_PHRASES = [
  'i wonder',
  "i'm wondering",
  'do you know',
  'can you check',
  'let me know',
  'is it',
  'is that',
  'is there',
  'are there',
  'how come',
  'what about',
  'any idea',
  'what happened',
  'kunt u',
  'check even',
  'zoek uit',
  'weet je',
  'hoe zit',
  'hoe staat',
  'klopt het',
  'is het',
  'zijn er',
  'heb je',
  'wat is',
  'wat zijn',
  'ik vraag me af',
  'waarom',
  'hoe komt',
  'want to know',
  'curious whether',
  'curious if',
  'wondering whether',
  'wondering if',
  'benieuwd of',
  'wil weten',
];
const ACK = new RegExp(
  String.raw`^(?:ok(?:ay)?|yes|go|yosh|ja|doe maar|thanks|thank you|dank|dank je|` +
    String.raw`go on|continue|carry on|keep going|ga door|ga verder|doorgaan)[.!\s]*$`, 'i'
);
const SUBJECT = new RegExp(
  '^(?:i|you|we|they|he|she|it|there|this|that|these|those|the|a|an|my|your|our|his|her|' +
    'their|its|everything|anything|everyone|anyone|someone|something|all|any)$', 'i'
);
const PRONOUN = /^(?:i|you|we|they|he|she|it)$/i;
const AUXILIARY = /^(?:is|are|was|were|will|would|can|could|should|has|have|had|am)$/i;
const DUTCH_INVERSION = /^(?:kun je|heb je|is het|werkt het|zijn er|weet je|kan het|moet ik)\b/i;
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ambiguous = new Set(['is it', 'is that', 'is there', 'are there', 'waarom', 'wat is', 'wat zijn',
  'is het', 'zijn er', 'heb je', 'weet je', 'klopt het', 'hoe zit', 'hoe staat']);
const phrase = new RegExp(
  `(?:^|[^\\p{L}])(?:${QUESTION_PHRASES.filter(entry => !ambiguous.has(entry)).map(escapeRe).join('|')})` +
    `(?=$|[^\\p{L}])`, 'iu'
);
const shortPhrase = new RegExp(`^(?:${[...ambiguous].map(escapeRe).join('|')})(?=$|[^\\p{L}])`, 'iu');
export function engineTag(text: string): boolean {
  return new RegExp(
    String.raw`^\s*(?:<\/?(?:task-notification|tool-use-id|system-reminder|command-[\w-]*|` +
      String.raw`local-command[\w-]*|bash-[\w-]*|user-prompt-submit-hook)\b|\[Request interrupted|Caveat:)`, 'i'
  ).test(text) ||
    /^\s*(?:This session is being continued from a previous conversation|Base directory for this skill:)/i
      .test(text);
}

function sideAgentNote(text: string): boolean {
  return /^\s*Here is a note offered by a side agent:/i.test(text);
}

function normalized(text: string): string {
  return text
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`]*`|"[^"\n]*"|“[^”]*”/g, ' ')
    .replace(/^[ \t]*>.*$/gm, ' ')
    .replace(/https?:\/\/\S+/gi, (match) => ' ' + (match.match(/[.,!?;:]+$/)?.[0] ?? ''));
}

function longPromptText(text: string): string {
  return normalized(text)
    .replace(/"([^"\n]{41,}|[^"\n]*\?[^"\n]*)"|“([^”]{41,}|[^”]*\?[^”]*)”/g, ' ')
    .replace(/^[ \t]*(?:[-+*]|\d+[.)])[ \t]+/gm, '');
}

function clauses(text: string): string[] {
  return (
    text
      .match(/[^.!?;\n]+(?:[.!?;]+|(?=\n|$))/g)
      ?.map((part) => part.trim())
      .filter(Boolean) ?? []
  );
}

function stripPreface(clause: string): string {
  return clause
    .trim()
    .replace(
      /^(?:(?:okay|ok|oké|so|and|but|hey|right|well|alright|nou|dus|en|maar|hé|trouwens|oh)[,\s]+)+/i,
      ''
    );
}

function nonQuestionOpening(text: string): boolean {
  return /^(?:how about\s+we|would\s+(?:love|like)\b|weet je wat\s*,)/i.test(text);
}

function questionClause(clause: string): boolean {
  const trimmed = stripPreface(clause);
  if (trimmed.includes('?')) return true;
  if (nonQuestionOpening(trimmed)) return false;
  const polite = trimmed.match(/^(?:(?:can|could|would|will)\s+you|(?:kun|kan|wil)\s+je)\s+(.+)/i);
  const fillers = /^(?:(?:please|just|even|maybe|quickly|also|really|eens|misschien|snel|ook|gewoon|nog)\s+)+/i;
  const politeText = polite?.[1]?.replace(fillers, '').replace(/^(?:mij|me|ons)\s+/i, '') ?? '';
  const politeVerb = politeText.match(/^\w+/)?.[0];
  if (polite) {
    const info = new RegExp('^(?:check|tell|confirm|explain|find|look|see|verify|show|say|describe|' +
      'clarify|compare|list|summarise|summarize|checken|kijken|nagaan|uitleggen|vertellen|zeggen|' +
      'laten|bevestigen|vergelijken)$', 'i');
    return info.test(politeVerb ?? '') || /^help me (?:understand|see|figure out)\b/i.test(politeText) ||
      /\b(?:let me know|tell me)\b/i.test(trimmed);
  }
  if (/^(?:what|which)\s+(?:i|you|we|they|he|she|it)\s+(?:is|was|means|need|want)\b/i.test(trimmed) ||
    /^which\s+(?:means|is\s+why)\b/i.test(trimmed)) return false;
  if (
    /^do not\s+\w+/i.test(trimmed) ||
    /^don't\s+(?!i\b|you\b|we\b|they\b|he\b|she\b|it\b)\w+/i.test(trimmed)
  )
    return false;
  if (/^hoe dan ook\b/i.test(trimmed)) return false;
  if (/^(?:did|does)\s+\w+(?:\s+\w+)?,/i.test(trimmed)) return false;
  if (/^(?:why|how|what|waarom|hoe|wat|hoezo)[.!]*$/i.test(trimmed)) return true;
  if (DUTCH_INVERSION.test(trimmed)) return true;
  if (/^(?:will|would|can|could|should)\s+(?:do|fix|check)\b/i.test(trimmed) ||
    /^(?:will|would|can|could|should)\s+\w+\s+(?:later|tomorrow|soon|morgen|straks)\b/i.test(trimmed))
    return false;
  const words =
    trimmed
      .toLowerCase()
      .split(/,(?=\s|$)/, 1)[0]!
      .match(/^[\p{L}']+(?:\s+[\p{L}']+){0,4}/u)?.[0]
      .split(/\s+/) ?? [];
  const first = words[0] ?? '';
  const adverb = /^(?:exactly|really|actually|still|now|precies|eigenlijk|nou|nog)$/;
  const second = words[adverb.test(words[1] ?? '') ? 2 : 1] ?? '';
  if (first === 'when' || first === 'where')
    return AUXILIARY.test(second) || /^(?:do|does|did|shall|may|might)$/.test(second);
  if (/^(?:will|would|can|could|should)$/.test(first)) {
    const determiner = /^(?:the|a|an|this|that|these|those|my|your|our|their)$/;
    return PRONOUN.test(second) || (determiner.test(second) && Boolean(words[2])) ||
      (!/^(?:be|do|not|have|happen)$/.test(second) && Boolean(second) && Boolean(words[2]));
  }
  if (/^(?:was|were)$/.test(first) && /^(?:thinking|wondering|going)$/.test(second)) return false;
  if (/^(?:did|does)$/.test(first)) return Boolean(second) && Boolean(words[2]);
  if (/^(?:is|are|was|were)$/.test(first)) return Boolean(second);
  if (/^(?:have|has|had)$/.test(first)) {
    const determiner = /^(?:any|all|some|the|this|that|these|those|my|your|our|their)$/;
    const participle = /^(?:\w+(?:ed|en|ne|un)|run|been|gone|broken)$/;
    return (/^(?:you|we|they|i|he|she|it|there)$/.test(second) &&
      (first !== 'have' || !/^(?:it|there)$/.test(second))) ||
      (determiner.test(words[1] ?? '') && Boolean(words[2]) && participle.test(words[3] ?? '') &&
        (words[3] !== 'run' || !words[4]));
  }
  if (first === 'zijn')
    return /^(?:er|ze|we|jullie|het|de|die|deze|dat|alle|jouw|je|mijn|onze)$/.test(second);
  if (/^(?:may|might)$/.test(first)) return /^(?:i|we)$/.test(second);
  if (first === 'am') return SUBJECT.test(second);
  if (/^(?:klopt|werkt|heb|hebt)$/.test(first))
    return /^(?:het|dat|je|jij|u|er|alles)$/.test(second);
  const doVerb = new RegExp('^(?:pass|work|run|exist|match|fit|help|matter|apply|count|look|seem|stay|hold|' +
    'load|start|finish|build|compile|succeed|fail|cover|include|support|handle|affect|change|break|need|use|contain)$');
  if (first === 'do') return /^(?:i|you|we|they)$/.test(second) ||
    (/^[a-z]+s$/.test(second) && !/^(?:this|his|is|was)$/.test(second) && doVerb.test(words[2] ?? '')) ||
    (/^(?:the|these|those|this|that|my|your|our|all|any|every)$/.test(second) && Boolean(words[2]) &&
      !/^(?:the|a|an|this|that|these|those|my|your|our)$/.test(words[2] ?? '') &&
      doVerb.test(words[3] ?? ''));
  if (first === 'does' || first === 'did') return Boolean(second);
  if (/^(?:don't|doesn't|didn't|isn't|aren't|can't|won't)$/.test(first)) return PRONOUN.test(second);
  return QUESTION_WORDS.includes(first) && Boolean(second);
}

function hasQuestionPhrase(clause: string): boolean {
  const text = clause.replace(/\bwhat happened\b/gi, (match) =>
    /^(?:what happened)\b/i.test(clause.trim()) ? match : ''
  );
  const request = /^(?:(?:can you|could you|please|kun je|kan je|wil je)\s+)?(?:explain|leg uit|vertel)\b/i;
  const scoped = /(?:^|\b(?:can you|could you|please|kun je|kan je)\s+)(?:status of|find out|figure out)\b/i;
  const ask = /^(?:(?:please|can you|could you|kun je)\s+)?(?:let me know|tell me)\b/i;
  const prefaced = stripPreface(text);
  if (!prefaced.includes('?') && nonQuestionOpening(prefaced)) return false;
  if (/^(?:(?:can|could|would|will)\s+you|(?:kun|kan|wil)\s+je)\s+\w+/i.test(prefaced))
    return questionClause(prefaced) || phrase.test(text);
  if (/^(?:what|which)\s+(?:i|you|we|they|he|she|it)\s+(?:is|was|means|need|want)\b/i.test(prefaced) ||
    /^which\s+(?:means|is\s+why)\b/i.test(prefaced)) return false;
  return request.test(prefaced) || scoped.test(prefaced) || ask.test(prefaced) ||
    shortPhrase.test(prefaced) || phrase.test(text);
}

export function isBrief(text: string): boolean {
  return text.length >= 2000 && /^\s*#/.test(text.trimStart());
}

export function isQuestion(text: string): boolean {
  const raw = text.trim();
  if (
    !raw ||
    /^\/\S+(?:\s.*)?$/s.test(raw) ||
    ACK.test(raw) ||
    (/^you are\s/i.test(raw) && raw.length >= 300 && !raw.includes('?'))
  )
    return false;
  if (/^hoe dan ook\b/i.test(raw)) return false;
  const clean = raw.length > 320 ? longPromptText(raw) : normalized(raw);
  const commaQuestion = /,(?=\s*(?:what|why|how|when|where|who|which|wat|waarom|hoe|wanneer|waar|wie|welke)\b)/i;
  const parts = clauses(clean).flatMap(part => part.split(commaQuestion));
  return parts.some(
    (part) =>
      questionClause(part) ||
      (!/^do not\s+\w+/i.test(part) &&
        !/^don't\s+(?!i\b|you\b|we\b|they\b|he\b|she\b|it\b)\w+/i.test(part) &&
        hasQuestionPhrase(part))
  );
}

export function printable(text: string): string {
  return text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const voiceBlock = /<voice\b[^>]*>([\s\S]*?)<\/voice\s*>/gi;
const htmlComment = /<!--[\s\S]*?-->/g;
const codeFence = '^ {0,3}(?=`{3,}[^`\\r\\n]*\\r?$|~{3,})' +
  '(?<fence>(?<mark>`|~)\\k<mark>{2,})(?!\\k<mark>)[^\\r\\n]*(?:\\r?\\n[\\s\\S]*?)?' +
  '(?:^ {0,3}\\k<fence>\\k<mark>*[\\t ]*\\r?$|(?![\\s\\S]))';
const replyMarkup = new RegExp([
  codeFence,
  '(?<!`)(?<ticks>`+)(?!`)[^\\r\\n]*?(?<!`)\\k<ticks>(?!`)',
  voiceBlock.source,
  htmlComment.source,
].join('|'), 'gim');
const blockCode = new RegExp(codeFence, 'gm');

function trimReplyEnd(text: string): string {
  let end = text.length;
  const trimHorizontal = (at: number) => {
    while (text[at - 1] === ' ' || text[at - 1] === '\t') at--;
    return at;
  };
  while (true) {
    end = trimHorizontal(end);
    const line = end >= 6 && text.slice(end - 6, end).toLowerCase() === '&nbsp;'
      ? trimHorizontal(end - 6) : end;
    if (text[line - 1] !== '\n') return text.slice(0, end);
    end = line - 1;
  }
}

function legacyReply(answer: string): string {
  const body = trimReplyEnd(answer.replace(voiceBlock, '').replace(htmlComment, ''));
  return body.trim() ? body : [...answer.matchAll(voiceBlock)].map(match => match[1]).join('\n').trim();
}

export function cleanReply(answer: string): string {
  if (!answer.includes('`') && !answer.includes('~~~')) return legacyReply(answer);
  const spoken: string[] = [];
  const body = trimReplyEnd(answer.replace(replyMarkup, (match, fence, _mark, ticks, voice) => {
    if (fence || ticks) return match;
    if (voice !== undefined) spoken.push(voice);
    return '';
  }));
  return body.trim() ? body : spoken.join('\n').trim();
}
// Resume and errors can contain assistant text that is not an answer.
export function substantiveReply(answer: string): boolean {
  const clean = cleanReply(answer).trim();
  return (
    Boolean(clean) &&
    clean !== 'No response requested.' &&
    !/^(?:API Error|Prompt is too long|\[Request interrupted|Request interrupted by user)/.test(clean)
  );
}

function cleanGist(text: string): {text: string; removed: boolean} {
  let removed = false;
  const drop = () => { removed = true; return " "; };
  const spans: string[] = [];
  const protectedText = text.replace(/`([^`]*)`/g, (_, content: string) => {
    const roots = new Set(('tmp home usr etc var opt bin sbin mnt dev proc sys root srv lib boot run media ' +
      'private users volumes applications library system').split(' '));
    const command =
      /^\/[a-z][a-z0-9]*(?:[:-][a-z0-9]+)*$/i.test(content) &&
      !roots.has(content.slice(1).toLowerCase());
    const identifier = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(content) ||
      (/^[\da-f]{7,}$/i.test(content) && /\d/.test(content) && /[a-f]/i.test(content));
    const phrase =
      /^[\p{L}\p{N} -]+$/u.test(content) &&
      /[\p{L}\p{N}]/u.test(content) &&
      content.trim().split(/\s+/).length <= 3 &&
      !content.split(/[\s-]+/).some(word =>
        ('return true false null undefined function const let var import export class new await async def lambda')
          .split(' ').includes(word.toLowerCase())) &&
      !identifier;
    if (/\s--?[a-z]|[|>=]|&&/i.test(content) || (!command && !phrase)) {
      return drop();
    }
    spans.push(content);
    return `\uE000${spans.length - 1}\uE001`;
  });
  const clean = printable(
    protectedText
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/\S+/gi, (match) => drop() + (match.match(/[.,!?;:]+$/)?.[0] ?? ''))
      .replace(/\b[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}\b/gi, drop)
      .replace(/\b[\da-f]{7,}\b/gi, (match) => (/\d/.test(match) && /[a-f]/i.test(match) ? drop() : match))
      .replace(/(?:^|(?<=[\s(=:\["\x27]))(?:~\/|\.\.?\/|\/)[^\s,;)]*|\b[\w.-]+(?:\/[\w.@-]+){2,}(?:[:#]\d+)?/g, drop)
      .replace(/\b[\w.-]+\/[\w@-][\w@.-]*\.[a-z0-9]{1,10}\b/gi, drop)
      .replace(/(?:\b[a-z]:[\\/]|\\\\|~\\)[^\s,;)]*/gi, drop)
      .replace(/(?<![\w./-])[\w.-]+:\d+(?::\d+)?\b/g, (match) =>
        /^\d{1,2}:\d{2}(?::\d{2})?$/.test(match) ? match : drop()
      )
      .replace(/\s+#\d+\s*$/, ' ')
      .replace(/[*_]/g, '')
      .replace(/\(\s*\)/g, ' ')
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/\uE000(\d+)\uE001/g, (_, index: string) => spans[Number(index)] ?? '')
  );
  return {text: clean.replace(/^\p{L}/u, (letter) => letter.toUpperCase()), removed};
}

function sentences(text: string): string[] {
  const pieces: string[] = [];
  let start = 0;
  for (const match of text.matchAll(/[.!?]+(?=\s|$)/g)) {
    const end = match.index! + match[0].length;
    const prefix = text.slice(start, end);
    if (match[0] === '.' && /(?:\b(?:e\.g|i\.e|etc|vs|bijv|o\.a|incl|ca)|\b[A-Z])\.$/i.test(prefix)) continue;
    const part = prefix.trim();
    if (part) pieces.push(part);
    start = end;
  }
  const tail = text.slice(start).trim();
  if (tail) pieces.push(tail);
  return pieces;
}

export function gistOf(answer: string): string[] {
  const voice = [...answer.matchAll(/<voice\b[^>]*>([\s\S]*?)<\/voice\s*>/gi)]
    .map((match) => match[1] ?? '')
    .join(' ');
  const clean = cleanReply(answer).replace(blockCode, '');
  const lines = clean
    .split('\n')
    .filter((line) => !/^\s*(?:\||#{1,6}\s|(?:[-*_]\s*){3,}$|\$\s)/.test(line))
    .filter((line) => !/(?:;\s*$|^\s*[{}]\s*$|=>|\b\w+\(\))/.test(line))
    .filter(
      (line) =>
        !/^\s*\*\*[^*]+\*\*\s*$/.test(line) ||
        /[.!?]\*\*\s*$/.test(line) ||
        /^\s*\*\*result(?:aat)?\s*:/i.test(line)
    )
    .map((line) => ({
      bold: /^\s*(?:[-+*]\s+|\d+[.)]\s+)?(?:\*\*[^*]+\*\*|__[^_]+__)\s*$/.test(line),
      text: line.replace(/^\s*>\s?/, '').replace(/^\s*(?:[-+*]|\d+[.)])\s+/, ''),
    }));
  const resultIndex = lines.findIndex(({ text }) => /\*\*result(?:aat)?(?::\*\*|\*\*\s*:|:)/i.test(text));
  const result =
    resultIndex >= 0
      ? (lines[resultIndex]?.text ?? '').replace(/^.*?\*\*result(?:aat)?(?::\*\*|\*\*\s*:|:)\s*/i, '')
      : '';
  const ordered = resultIndex < 0 ? lines : [{ text: result, bold: false }, ...lines.slice(resultIndex + 1)];
  const collect = (input: { text: string; bold: boolean }[], allowLead = false) =>
    input
      .filter(({ text }) => !text.trim().endsWith(':'))
      .flatMap(({ text, bold }) => sentences(text).map(part => ({...cleanGist(part), bold})))
      .map(({ text, bold, removed }) => ({ line: text, bold, removed }))
      .filter(({ line, removed }) => Boolean(line) &&
        (!removed || !/(?:\b(?:type|run|use|see|in|at|to|with|from|via)\b|:)\s*[.!?]*$/i.test(line)))
      .filter(
        ({ line, bold }, index) =>
          ((allowLead && index === 0) || line.split(/\s+/).length >= 3) &&
          ((allowLead && index === 0) || !ACK.test(line)) &&
          ((allowLead && index === 0) || !bold || line.split(/\s+/).length > 4)
      )
      .slice(0, 3)
      .map(({ line }) => line);
  const found = collect(ordered, true);
  if (found.length) return found;
  const fromVoice = collect([{ text: voice, bold: false }], true);
  return fromVoice.length ? fromVoice : ['Reply available: press e to read it.'];
}

export function storedReply(text: string): string {
  return text;
}
export type Live = List;
export function initial(
  sessionId: string,
  items: Item[] = [],
  selectedId: number | null = null,
  expandedId: number | null = null
): Live {
  return {
    schema: 2,
    sessionId,
    items,
    selectedId,
    expandedId,
    pendingStarts: [],
    thread: [],
    toolItems: {},
    humanCount: 0,
  };
}
const acknowledgment = /^(?:ok(?:ay)?|noted|will do|sounds good|got it|on it|sure|prima|komt goed|doe ik)[\s.,!?;:]*$/i;

export function migrate(value: unknown, id: string): Live | null | undefined {
  if (!value || typeof value !== 'object') return;
  const raw = value as any;
  if (raw.schema !== undefined && raw.schema !== 2) return null;
  if (
    raw.sessionId !== id ||
    !Array.isArray(raw.items) ||
    !raw.items.every(
      (i: any) =>
        i &&
        Number.isInteger(i.id) &&
        typeof i.question === 'string' &&
        typeof i.askedMs === 'number' && Number.isFinite(i.askedMs) &&
        (i.turnId === undefined || typeof i.turnId === 'string') &&
        (i.questionTruncated === undefined || typeof i.questionTruncated === 'boolean') &&
        (i.recovered === undefined || i.recovered === true) &&
        ['waiting', 'answered', 'interrupted', 'asked'].includes(i.state) &&
        (i.qhead === undefined || typeof i.qhead === 'string') &&
        (i.qdigest === undefined || typeof i.qdigest === 'string') &&
        (i.qlength === undefined || Number.isInteger(i.qlength)) &&
        Number.isInteger(i.rev) &&
        Number.isInteger(i.seenRev) &&
        (i.replies === undefined ||
          (Array.isArray(i.replies) &&
            i.replies.every(
              (r: any) =>
                r &&
                ['answer', 'update', 'partial', 'other-turn', 'context', 'progress'].includes(r.kind) &&
                typeof r.atMs === 'number' && Number.isFinite(r.atMs) &&
                (r.textTruncated === undefined || typeof r.textTruncated === 'boolean') &&
                (r.rev === undefined || Number.isInteger(r.rev)) &&
                (r.unseen === undefined || typeof r.unseen === 'boolean') &&
                (r.notificationBody === undefined || typeof r.notificationBody === 'boolean') &&
                Array.isArray(r.gist) &&
                r.gist.every((line: unknown) => typeof line === 'string') &&
                (r.text === undefined || typeof r.text === 'string') &&
                (r.head === undefined || typeof r.head === 'string') &&
                (r.digest === undefined || typeof r.digest === 'string') &&
                (r.length === undefined || Number.isInteger(r.length))
            )))
    )
  )
    return;
  const intArray = (v: unknown): v is number[] => Array.isArray(v) && v.every(Number.isInteger);
  const validPending = (entry: any) => entry && typeof entry === 'object' &&
    typeof entry.text === 'string' && ['human', 'command', 'notification', 'other'].includes(entry.kind) &&
    (entry.toolId === undefined || typeof entry.toolId === 'string') &&
    (entry.turnId === undefined || typeof entry.turnId === 'string') &&
    intArray(entry.questionIds) && typeof entry.now === 'number' && Number.isFinite(entry.now);
  const items: Item[] = raw.items.map((i: any) => {
    const replies: Reply[] = (i.replies ?? []).map((r: any) => ({
      kind: r.kind === 'progress' ? 'update' : r.kind === 'context' ? 'other-turn' : r.kind,
      gist: r.kind === 'context' && r.text ? gistOf(r.text) : [...r.gist], atMs: r.atMs,
      ...(r.rev === undefined ? {} : {rev: r.rev}),
      ...(r.unseen === undefined ? {} : {unseen: r.unseen}),
      ...(r.notificationBody === undefined ? {} : {notificationBody: r.notificationBody}),
      ...(r.head === undefined ? {} : {head: r.head}),
      ...(r.digest === undefined ? {} : {digest: r.digest}),
      ...(r.length === undefined ? {} : {length: r.length}),
      ...(r.text === undefined ? {} : {text: r.text}),
      ...(r.textTruncated === undefined ? {} : {textTruncated: r.textTruncated}),
    }));
    const migrated = (i.replies ?? []).filter((r: any) => r.kind === 'progress').length;
    const contexts = (i.replies ?? []).filter((r: any) => r.kind === 'context').length;
    let contextRev = i.rev;
    for (let n = 0; n < replies.length; n++) {
      if (i.replies[n].kind === 'context') {
        replies[n]!.rev = ++contextRev;
        replies[n]!.unseen = true;
      }
    }
    const oldHidden: number[] = intArray(i.hiddenUpdates) ? i.hiddenUpdates : [];
    const hidden = oldHidden.filter((n: number) => {
      const reply = i.replies?.[n];
      const text = reply?.text ?? (reply?.gist?.length === 1 ? reply.gist[0] : '');
      return reply?.kind === 'update' && acknowledgment.test(cleanReply(text).trim());
    });
    const revealed = oldHidden.filter(n => i.replies?.[n]?.kind === 'update' && !hidden.includes(n)).length;
    return {
      id: i.id, question: i.question, askedMs: i.askedMs,
      state: i.state === 'asked' || migrated ? 'answered' : i.state,
      rev: i.rev + migrated + revealed + contexts, seenRev: i.seenRev, replies,
      ...(i.turnId === undefined ? {} : {turnId: i.turnId}),
      ...(i.qhead === undefined ? {} : {qhead: i.qhead}),
      ...(i.qdigest === undefined ? {} : {qdigest: i.qdigest}),
      ...(i.qlength === undefined ? {} : {qlength: i.qlength}),
      ...(i.recovered === true ? {recovered: true as const} : {}),
      hiddenUpdates: hidden,
    };
  });
  const validTools = raw.toolItems && typeof raw.toolItems === 'object' && !Array.isArray(raw.toolItems) &&
    Object.values(raw.toolItems).every(intArray);
  const result: Live = {
    ...initial(id, items,
      Number.isInteger(raw.selectedId) ? raw.selectedId : null,
      Number.isInteger(raw.expandedId) ? raw.expandedId : null),
    ...(typeof raw.runningTurnId === 'string' ? {runningTurnId: raw.runningTurnId} : {}),
    ...(typeof raw.lastTurnId === 'string' ? {lastTurnId: raw.lastTurnId} : {}),
    ...(raw.readOnly === true ? {readOnly: true} : {}),
    ...(raw.olderDropped === true ? {olderDropped: true} : {}),
    thread: intArray(raw.thread) ? raw.thread : [],
    turnTargets: intArray(raw.turnTargets) ? raw.turnTargets : [],
    foldedTargets: intArray(raw.foldedTargets) ? raw.foldedTargets : [],
    primaryTargets: intArray(raw.primaryTargets) ? raw.primaryTargets :
      (intArray(raw.turnTargets) ? raw.turnTargets.filter((id: number) =>
        !intArray(raw.foldedTargets) || !raw.foldedTargets.includes(id)) : []),
    continuationTurn: raw.continuationTurn === true,
    pendingStarts: Array.isArray(raw.pendingStarts) && raw.pendingStarts.every(validPending) ? raw.pendingStarts : [],
    toolItems: validTools ? Object.fromEntries(Object.entries(raw.toolItems).filter(([, ids]) =>
      (ids as number[]).length > 0)) as Record<string, number[]> : {},
    toolDone: raw.toolDone && typeof raw.toolDone === 'object' && !Array.isArray(raw.toolDone)
      ? Object.fromEntries(Object.entries(raw.toolDone).filter(([, done]) => done === true)) as Record<string, boolean>
      : {},
    toolTimes: raw.toolTimes && typeof raw.toolTimes === 'object' && !Array.isArray(raw.toolTimes)
      ? Object.fromEntries(Object.entries(raw.toolTimes).filter(([, time]) =>
        typeof time === 'number' && Number.isFinite(time))) as Record<string, number> : {},
    ...(typeof raw.open === 'boolean' ? {open: raw.open} : {}),
    humanCount: Number.isInteger(raw.humanCount) && raw.humanCount >= 0 ? raw.humanCount : undefined,
  };
  pruneToolItems(result, Date.now());
  return result;
}
export function markSeen(item: Item): void {
  item.seenRev = item.rev;
  for (const reply of item.replies) reply.unseen = false;
}
export function markAutoSeen(state: Live, selectedId?: number): void {
  if (state.selectedId !== null) return;
  const item = state.items.find(entry => entry.id === selectedId);
  if (item) markSeen(item);
}

export const isHumanOrigin = (kind?: string) =>
  !kind || ['composer', 'bridge', 'slack-ping', 'human'].includes(kind);
export type Event =
  | {
      type: 'prompt';
      text: string;
      now: number;
      meta?: boolean;
      command?: boolean;
      origin?: string;
      turnId?: string;
    }
  | { type: 'start'; turnId: string; text?: string; now?: number }
  | { type: 'tool'; toolId: string; tool: string; input?: Record<string, unknown>; turnId?: string; now?: number }
  | { type: 'complete'; turnId: string; answer: string; now: number; aborted?: boolean };
const cancellation = new RegExp(
  '^(?:ignore that|ignore this|never mind|nevermind|forget that|forget it|scratch that|' +
  'laat maar|vergeet dat|laat dat maar)(?=$|[\\s\\p{P}])', 'iu'
);
const continuation = new RegExp(
  '^(?:continue|go on|go ahead|carry on|keep going|proceed|yes|yes please|ok|okay|do it|retry|try again|' +
  'ga door|ga verder|doorgaan|doe maar|ja|ja graag|opnieuw)(?:\\s+(?:please|graag))?[\\s.!?,]*$', 'i'
);
// Completed links are evicted first; outstanding links survive ordinary storage pressure.
export function pruneToolItems(state: Live, now: number): void {
  const tools = state.toolItems ??= {};
  const times = state.toolTimes ??= {};
  const done = state.toolDone ??= {};
  const remove = (id: string) => { delete tools[id]; delete times[id]; delete done[id]; };
  for (const [id, targets] of Object.entries(tools)) {
    if (!targets.length || (times[id] !== undefined && now - times[id]! > 7 * 86_400_000)) remove(id);
  }
  let ids = Object.keys(tools).sort((a, b) => (times[a] ?? now) - (times[b] ?? now));
  for (const id of ids) {
    if (ids.length <= 500) break;
    if (done[id]) { remove(id); ids = ids.filter(entry => entry !== id); }
  }
  while (ids.length > 5000) remove(ids.shift()!);
}
export function recordTool(state: Live, toolId: string, now: number): void {
  const targets = state.primaryTargets ?? state.turnTargets ?? [];
  if (!toolId || !targets.length) return;
  const tools = state.toolItems ??= {};
  delete tools[toolId];
  tools[toolId] = [...targets];
  (state.toolTimes ??= {})[toolId] = now;
  delete (state.toolDone ??= {})[toolId];
  pruneToolItems(state, now);
}

function trimReplies(item: Item, limit: number, saved: boolean): void {
  while (true) {
    const answer = item.replies.findIndex(reply => reply.kind === 'answer');
    const eligible = item.replies.map((reply, index) => ({reply, index})).filter(({reply, index}) =>
      index !== answer && (saved || (reply.unseen !== undefined ? !reply.unseen :
        reply.rev !== undefined ? reply.rev <= item.seenRev : item.rev <= item.seenRev)));
    const protectedCount = item.replies.length - eligible.length;
    if (saved ? item.replies.length <= limit : eligible.length <= limit) break;
    if (!eligible.length || (saved && protectedCount >= limit)) break;
    const hidden = saved ? eligible.find(({index}) => item.hiddenUpdates?.includes(index)) : undefined;
    const removed = (hidden ?? eligible[0]!).index;
    item.replies.splice(removed, 1);
    item.hiddenUpdates = (item.hiddenUpdates ?? []).filter(n => n !== removed).map(n => n > removed ? n - 1 : n);
  }
}

function appendReply(item: Item, fullText: string, now: number, forceUpdate = false, partial = false): void {
  const hasAnswer = item.replies.some(reply => reply.kind === 'answer') || item.state === 'answered';
  const kind: Reply['kind'] = partial && !hasAnswer ? 'partial' : hasAnswer ? 'update' : 'answer';
  const gist = gistOf(fullText);
  const visible = forceUpdate || kind !== 'update' || !acknowledgment.test(fullText.trim());
  if (visible) item.rev++;
  const reply: Reply = {kind, text: fullText, head: fullText.slice(0, 160), gist, atMs: now,
    rev: item.rev, unseen: true};
  if (kind === 'update' && gist.join(' ') === 'Reply available: press e to read it.')
    reply.gist = ['New reply: press e to read it.'];
  if (!visible) (item.hiddenUpdates ??= []).push(item.replies.length);
  item.replies.push(reply);
  item.state = kind === 'partial' ? 'interrupted' : 'answered';
  trimReplies(item, 6, false);
}

function appendVisibleUpdate(item: Item, text: string, now: number, kind: 'update' | 'other-turn'): void {
  item.rev++;
  item.replies.push({kind, text, head: text.slice(0, 160), gist: gistOf(text), atMs: now,
    rev: item.rev, unseen: true, ...(kind === 'update' ? {notificationBody: true} : {})});
  trimReplies(item, 6, false);
}

function notificationBody(text: string): string {
  const summary = text.match(/<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i)?.[1];
  return cleanReply((summary ?? text).replace(/<tool-use-id\b[^>]*>[\s\S]*?<\/tool-use-id\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
export function reduce(previous: Live, event: Event): Live {
  if (event.type === 'prompt' && sideAgentNote(event.text)) return previous;
  const state: Live = {
    ...previous,
    items: previous.items.map(item => ({ ...item, replies: [...item.replies],
      hiddenUpdates: [...(item.hiddenUpdates ?? [])] })),
    thread: [...previous.thread],
    pendingStarts: (previous.pendingStarts ?? []).map(entry => ({...entry, questionIds: [...entry.questionIds]})),
    toolItems: Object.fromEntries(Object.entries(previous.toolItems ?? {}).map(([id, ids]) => [id, [...ids]])),
    toolTimes: {...previous.toolTimes},
    toolDone: {...previous.toolDone},
    turnTargets: [...(previous.turnTargets ?? [])],
    foldedTargets: [...(previous.foldedTargets ?? [])],
    primaryTargets: [...(previous.primaryTargets ?? previous.turnTargets ?? [])],
  };
  if (event.type === 'tool') {
    if ((event.turnId ?? state.runningTurnId) === state.runningTurnId && state.runningTurnId && event.toolId &&
      (['Agent', 'Task', 'Monitor'].includes(event.tool) || event.input?.run_in_background === true)) {
      recordTool(state, event.toolId, event.now ?? Date.now());
    }
  } else if (event.type === 'prompt') {
    const isHumanPrompt = !event.meta && isHumanOrigin(event.origin);
    if (!event.command && !/^\s*\//.test(event.text) &&
      isHuman({role: 'user', text: event.text, origin: event.origin, isMeta: event.meta}))
      state.humanCount = (state.humanCount ?? 0) + 1;
    const kind: PendingStart['kind'] = event.command ? 'command' :
      event.origin === 'task-notification' || (!event.origin && /^\s*<task-notification\b/i.test(event.text))
      ? 'notification' : isHumanPrompt ? 'human' : 'other';
    const toolId = kind === 'notification'
      ? event.text.match(/<tool-use-id>\s*([^<\s]+)\s*<\/tool-use-id>/i)?.[1] : undefined;
    const ids: number[] = [];
    if (kind === 'human' && !engineTag(event.text) && isQuestion(event.text)) {
      const question = event.text.trim();
      const item: Item = {
        id: Math.max(0, ...state.items.map(entry => entry.id)) + 1,
        question,
        askedMs: event.now, state: 'waiting', replies: [], rev: 0,
        seenRev: 0, ...(event.turnId ? {turnId: event.turnId} : {}),
      };
      ids.push(item.id);
      state.items.push(item);
    }
    if (!event.turnId || event.turnId !== state.runningTurnId) {
      state.pendingStarts.push({text: event.text.trim(), kind, toolId, questionIds: ids, now: event.now,
        ...(event.turnId ? {turnId: event.turnId} : {})});
      state.pendingStarts = state.pendingStarts.slice(-20);
    } else if (event.turnId === state.runningTurnId) {
      const additions = kind === 'human' ? ids : kind === 'notification' && toolId
        ? state.toolItems![toolId] ?? [] : [];
      if (kind === 'notification') {
        if (toolId && state.toolItems![toolId]) (state.toolDone ??= {})[toolId] = true;
        const body = notificationBody(event.text);
        if (body) for (const item of state.items)
          if (additions.includes(item.id)) appendVisibleUpdate(item, body, event.now, 'update');
        state.foldedTargets = [...new Set([...(state.foldedTargets ?? []), ...additions])];
      } else {
        if (kind === 'human' &&
          cancellation.test(event.text.trim().replace(/\s+/g, ' '))) {
          state.turnTargets = [];
          state.primaryTargets = [];
          state.foldedTargets = [];
          state.thread = [];
        }
        state.turnTargets = [...new Set([...(state.turnTargets ?? []), ...additions])];
      }
      if (kind === 'human' && ids.length) {
        state.primaryTargets = [...new Set([...(state.primaryTargets ?? []), ...ids])];
        state.thread = [...new Set([...state.thread, ...ids])];
      }
    }
  } else if (event.type === 'start') {
    const text = (event.text ?? '').trim();
    let index = state.pendingStarts.findIndex(entry => entry.turnId === event.turnId);
    if (index < 0 && text) index = state.pendingStarts.findLastIndex(entry => entry.text === text);
    if (index < 0 && !text && event.now !== undefined && state.pendingStarts.length === 1) {
      const entry = state.pendingStarts[0]!;
      if (event.now >= entry.now && event.now - entry.now < 60_000) index = 0;
    }
    const entry = index < 0 ? undefined : state.pendingStarts[index];
    if (index >= 0) state.pendingStarts.splice(index, 1);
    if (event.now !== undefined)
      state.pendingStarts = state.pendingStarts.filter(entry => event.now! - entry.now <= 600_000);
    state.runningTurnId = event.turnId;
    state.lastTurnId = event.turnId;
    let targets: number[] = [];
    state.continuationTurn = false;
    if (entry?.kind === 'human') {
      if (!entry.questionIds.length && entry.text.length <= 40 && continuation.test(entry.text)) {
        targets = state.thread.filter(id => state.items.some(item => item.id === id));
        state.continuationTurn = true;
      } else {
        targets = [...entry.questionIds];
        state.thread = [...targets];
      }
    } else if (entry?.kind === 'notification' && entry.toolId && state.toolItems![entry.toolId]) {
      targets = [...state.toolItems![entry.toolId]!];
      (state.toolDone ??= {})[entry.toolId] = true;
    } else if (!entry || entry.kind === 'command') {
      state.thread = [];
    }
    state.turnTargets = targets;
    state.primaryTargets = [...targets];
    state.foldedTargets = [];
    for (const item of state.items)
      if (targets.includes(item.id) && item.state !== 'answered') item.turnId = event.turnId;
  } else {
    if (state.runningTurnId !== event.turnId) return state;
    const targets = new Set(state.turnTargets ?? []);
    for (const item of state.items) {
      if (!targets.has(item.id)) continue;
      if (!substantiveReply(event.answer)) {
        if (event.aborted && item.state !== 'answered') item.state = 'interrupted';
        continue;
      }
      appendReply(item, cleanReply(event.answer), event.now, false, event.aborted);
    }
    if (substantiveReply(event.answer)) {
      for (const item of state.items) {
        if (!state.foldedTargets?.includes(item.id) || targets.has(item.id)) continue;
        appendVisibleUpdate(item, cleanReply(event.answer), event.now, 'other-turn');
      }
    }
    state.runningTurnId = undefined;
    state.turnTargets = [];
    state.foldedTargets = [];
    state.primaryTargets = [];
    state.continuationTurn = false;
  }
  return state;
}
// The digest identifies cleaned transcript text without retaining its full body.
export function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
export function uniqueText(
  candidates: readonly string[], head?: string, hash?: string, length?: number
): string | undefined {
  if (head === undefined || hash === undefined || length === undefined) return;
  const matches = [...new Set(candidates.filter(text =>
    text.startsWith(head) && text.length === length && digest(text) === hash))];
  return matches.length === 1 ? matches[0] : undefined;
}
export function restoreItem(item: Item, messages: readonly Message[]): void {
  if (item.qhead !== undefined && item.question === item.qhead) {
    const text = uniqueText(messages.filter(isHuman).map(message => message.text.trim()),
      item.qhead, item.qdigest, item.qlength);
    if (text !== undefined) {
      item.question = text;
      delete item.qhead;
      delete item.qdigest;
      delete item.qlength;
    }
  }
  const answers = messages.filter(message => message.role === 'assistant').map(message => message.text);
  const cleaned = answers.map(cleanReply);
  let legacy: string[] | undefined;
  for (const reply of item.replies) {
    if (reply.text === undefined || reply.textTruncated) {
      let text = uniqueText(cleaned, reply.head, reply.digest, reply.length);
      if (text === undefined && reply.digest !== undefined) {
        legacy ??= answers.map(legacyReply);
        const matched = uniqueText(legacy, reply.head, reply.digest, reply.length);
        if (matched !== undefined) {
          const candidates = new Set(cleaned.filter((_, index) => legacy![index] === matched));
          if (candidates.size === 1) text = candidates.values().next().value;
        }
      }
      if (text !== undefined) {
        reply.text = text;
        delete reply.textTruncated;
      }
    }
  }
}
export const SESSION_BYTES = 1_000_000;
// Compact a copy; the active session retains its full list and text.
export function compact<T extends Live>(input: T, budgetBytes = SESSION_BYTES, previewUnanswered = false): T {
  const value = structuredClone(input);
  const sizeOf = (entry: unknown) => new TextEncoder().encode(JSON.stringify(entry)).length;
  const dropText = (reply: Reply) => {
    if (reply.text === undefined) return;
    const clean = cleanReply(reply.text);
    reply.head = clean.slice(0, 160);
    reply.digest = digest(clean);
    reply.length = clean.length;
    delete reply.text;
    delete reply.textTruncated;
  };
  const dropQuestion = (item: Item) => {
    if (item.question.length <= 4_000) return;
    const question = item.question.trim();
    item.qhead = question.slice(0, 160);
    item.qdigest = digest(question);
    item.qlength = question.length;
    item.question = item.qhead;
  };
  for (const item of value.items) {
    if (item.state === 'answered') dropQuestion(item);
    trimReplies(item, 6, true);
    for (const reply of item.replies) {
      reply.gist = reply.gist.slice(0, 3).map(line => clipGraphemes(line, 320));
      if (reply.text !== undefined && (reply.digest !== undefined || reply.text.length > 2_000)) dropText(reply);
    }
  }
  for (const pending of value.pendingStarts) {
    if (pending.text.length > 4_000) pending.text = pending.text.slice(0, 160);
  }
  const replies = value.items.flatMap(item => item.replies).filter(reply => reply.text !== undefined)
    .sort((a, b) => a.atMs - b.atMs);
  let size = sizeOf(value);
  for (const reply of replies) {
    if (size <= budgetBytes) break;
    const before = sizeOf(reply);
    dropText(reply);
    size += sizeOf(reply) - before;
  }
  const dropped = new Set<number>();
  for (const item of value.items) {
    if (size <= budgetBytes || value.items.length - dropped.size <= 100) break;
    if (item.state !== 'answered') continue;
    dropped.add(item.id);
    size -= sizeOf(item) + 1;
  }
  if (dropped.size) {
    value.items = value.items.filter(item => !dropped.has(item.id));
    value.thread = value.thread.filter(id => !dropped.has(id));
    value.turnTargets = value.turnTargets?.filter(id => !dropped.has(id));
    value.foldedTargets = value.foldedTargets?.filter(id => !dropped.has(id));
    value.primaryTargets = value.primaryTargets?.filter(id => !dropped.has(id));
    for (const entry of value.pendingStarts) entry.questionIds = entry.questionIds.filter(id => !dropped.has(id));
    for (const [id, ids] of Object.entries(value.toolItems ?? {})) {
      const kept = ids.filter(itemId => !dropped.has(itemId));
      if (kept.length) value.toolItems![id] = kept;
      else {
        delete value.toolItems![id];
        if (value.toolTimes) delete value.toolTimes[id];
        if (value.toolDone) delete value.toolDone[id];
      }
    }
    if (value.selectedId !== null && dropped.has(value.selectedId)) value.selectedId = null;
    if (value.expandedId !== null && dropped.has(value.expandedId)) value.expandedId = null;
    value.olderDropped = true;
  }
  if (previewUnanswered) {
    if (dropped.size) size = sizeOf(value);
    for (const item of value.items) {
      if (size <= budgetBytes) break;
      if (item.state === 'answered' || item.question.length <= 4_000) continue;
      const before = sizeOf(item);
      dropQuestion(item);
      size += sizeOf(item) - before;
    }
  }
  return value;
}

export function cardUpdate(item: Item): Reply | undefined {
  let otherTurn: Reply | undefined;
  for (let index = item.replies.length - 1; index >= 0; index--) {
    const reply = item.replies[index]!;
    if (item.hiddenUpdates?.includes(index)) continue;
    if (reply.kind === 'other-turn') otherTurn ??= reply;
    if (reply.kind === 'update' && (!otherTurn || reply.notificationBody)) return reply;
  }
  return otherTurn;
}
export type Message = {
  role: 'user' | 'assistant';
  text: string;
  origin?: { kind?: string } | string;
  isMeta?: boolean;
  toolResults?: readonly unknown[];
  toolUses?: readonly unknown[];
};
export function isHuman(message: Message): boolean {
  const text = message.text.trim();
  const origin = typeof message.origin === 'string' ? message.origin : message.origin?.kind;
  return (
    message.role === 'user' &&
    !message.isMeta &&
    isHumanOrigin(origin) &&
    Boolean(text) &&
    !message.toolResults?.length &&
    !engineTag(text) &&
    !/^\//.test(text) &&
    !sideAgentNote(text) &&
    !(origin === undefined && isBrief(text))
  );
}
export function hasQuestion(items: readonly Item[], text: string): boolean {
  return items.some(item => item.qhead !== undefined && item.question === item.qhead
    ? text.startsWith(item.qhead) && text.length === item.qlength && digest(text) === item.qdigest
    : item.question === text);
}

// A shortened transcript needs a text anchor rather than the old positional cursor.
export function recoveryCursor(messages: readonly Message[], stored: Live, transcriptCount: number): number {
  const count = stored.humanCount ?? transcriptCount;
  if (transcriptCount > count) return count;
  const newest = stored.items.findLast(item => item.qhead === undefined || item.question !== item.qhead);
  if (!newest) return transcriptCount;
  let humanCount = 0;
  let anchor = -1;
  let matches = 0;
  let newQuestion = false;
  for (const message of messages) {
    if (!isHuman(message)) continue;
    humanCount++;
    const text = message.text.trim();
    if (text === newest.question) {
      anchor = humanCount;
      matches++;
      newQuestion = false;
    } else if (anchor > 0 && transcriptCount === count && isQuestion(text) && !hasQuestion(stored.items, text)) {
      newQuestion = true;
    }
  }
  if (transcriptCount === count && (newest !== stored.items.at(-1) || matches !== 1 || !newQuestion ||
    stored.items.filter(item => hasQuestion([item], newest.question)).length !== 1)) return count;
  return anchor < 0 ? transcriptCount : anchor;
}
export function extractState(messages: readonly Message[], afterHuman = 0): Live {
  let state = initial('');
  let sequence = 0;
  let current: string | undefined;
  let lastText = '';
  let priorTool = false;
  let failed = false;
  let lastTextFinal = false;
  let assistantSeen = false;
  let trailingTool = false;
  const importedIds = new Set<number>();
  const finish = (aborted = false) => {
    if (current) {
      state = reduce(state, { type: 'complete', turnId: current,
        answer: lastText, now: 0, aborted: aborted || failed });
    }
    current = undefined;
    lastText = '';
    priorTool = false;
    failed = false;
    lastTextFinal = false;
    assistantSeen = false;
    trailingTool = false;
  };
  for (const message of messages) {
    if (message.role === 'user' && sideAgentNote(message.text)) continue;
    if (message.role === 'user' && /^\s*\//.test(message.text) && !message.toolResults?.length) {
      finish();
      state = reduce(state, {type: 'prompt', text: message.text, now: 0, command: true});
      current = `recovered-${++sequence}`;
      state = reduce(state, {type: 'start', turnId: current, text: message.text});
    } else if (isHuman(message)) {
      if (current && ((assistantSeen && !priorTool) || /^\//.test(message.text)))
        finish(!substantiveReply(lastText));
      const folded = current;
      const before = new Set(state.items.map(item => item.id));
      state = reduce(state, {
        type: 'prompt',
        text: message.text,
        now: 0,
        command: /^\//.test(message.text),
        origin: typeof message.origin === 'string' ? message.origin : message.origin?.kind,
        turnId: folded,
      });
      if ((state.humanCount ?? 0) > afterHuman)
        for (const item of state.items) if (!before.has(item.id)) importedIds.add(item.id);
      if (!current) {
        current = `recovered-${++sequence}`;
        state = reduce(state, { type: 'start', turnId: current, text: message.text });
      }
    } else if (message.role === 'user' && /^\s*\[Request interrupted/i.test(message.text)) {
      finish(true);
    } else if (message.role === 'user' && !message.toolResults?.length && message.text.trim()) {
      const origin = typeof message.origin === 'string' ? message.origin : message.origin?.kind;
      if (message.isMeta || engineTag(message.text) || (origin && !isHumanOrigin(origin))) {
        const folded = current && (!lastText || priorTool) ? current : undefined;
        if (!folded) finish();
        state = reduce(state, {
          type: 'prompt',
          text: message.text,
          now: 0,
          meta: message.isMeta,
          origin: origin ?? (/^\s*<task-notification\b/i.test(message.text) ? 'task-notification' : 'other'),
          turnId: folded,
        });
        if (!folded) {
          current = `recovered-${++sequence}`;
          state = reduce(state, { type: 'start', turnId: current, text: message.text });
        }
      }
    } else if (message.role === 'assistant') {
      assistantSeen = true;
      if (substantiveReply(message.text)) {
        lastText = message.text;
        failed = false;
        lastTextFinal = !message.toolUses?.length;
      } else if ((lastText && cleanReply(message.text).trim()) ||
        /^(?:API Error|Prompt is too long|\[Request interrupted|Request interrupted by user)/
          .test(cleanReply(message.text).trim())) failed = true;
      trailingTool = Boolean(message.toolUses?.length);
      if (trailingTool) lastTextFinal = false;
      priorTool = trailingTool;
      for (const tool of message.toolUses ?? []) {
        const summary = tool as { tool_use_id?: string; id?: string; tool?: string; name?: string;
          input?: Record<string, unknown> };
        const id = summary.tool_use_id ?? summary.id;
        if (id && current) state = reduce(state, { type: 'tool', toolId: id, tool: summary.tool ?? summary.name ?? '',
          input: summary.input, turnId: current });
      }
    }
  }
  if (!current || failed || (assistantSeen && lastTextFinal && !trailingTool)) finish();
  state.items = state.items.filter(item => importedIds.has(item.id)).map((item) => ({
    ...item, askedMs: 0,
    seenRev: 0, recovered: true,
  }));
  return state;
}
export function extract(messages: readonly Message[]): Item[] {
  return extractState(messages).items;
}

// Recover only unambiguous answers for questions that the stored list still retains.
export function reconcileAnswers(stored: Live, transcript: Live): Live {
  const counts = (items: Item[]) => {
    const result = new Map<string, number>();
    for (const item of items) result.set(item.question, (result.get(item.question) ?? 0) + 1);
    return result;
  };
  const storedCounts = counts(stored.items);
  const transcriptCounts = counts(transcript.items);
  return { ...stored, items: stored.items.map(item => {
    if ((stored.runningTurnId && item.turnId === stored.runningTurnId) ||
      stored.turnTargets?.includes(item.id) || item.state === 'answered' ||
      item.qhead !== undefined ||
      storedCounts.get(item.question) !== 1 ||
      transcriptCounts.get(item.question) !== 1) return item;
    const recovered = transcript.items.find(entry => entry.question === item.question);
    if (!recovered || recovered.state !== 'answered') return item;
    if (!recovered.replies.length) return item;
    const replies = recovered.replies.map(entry => ({ ...entry, gist: [...entry.gist] }));
    return { ...item, state: 'answered', replies, hiddenUpdates: [...(recovered.hiddenUpdates ?? [])],
      rev: item.rev + Math.max(1, recovered.rev), seenRev: Math.min(item.seenRev, item.rev) };
  }) };
}
