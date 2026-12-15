// Results use UTF-16 offsets into the original text run, even when case
// folding or Unicode normalization changes the length of a search key.
import { wordPattern } from './text.js';

const MAX_HITS = 100;
export const WINDOW_WORDS = 50;
const key = word => word.toLowerCase().normalize('NFC');
const bucket = () => ({ count: 0, items: [] });

function record(group, run, start, end, count = 0, pair = null) {
  group.count++;
  if (group.items.length >= MAX_HITS) return;
  const { scene, runIndex, text } = run;
  const left = Math.max(0, start - 38);
  const right = Math.min(end + 38, start + 180);
  group.items.push({
    scene, runIndex, index: start, length: end - start, count, pair,
    before: (left ? '…' : '') + text.slice(left, start),
    text: text.slice(start, right) + (text.length > right ? '…' : '')
  });
}

// Sentence edges are deliberately independent of the OS tokenizer. Do not
// break a decimal number, common titles or a person's initials.
function* sentencesIn(text) {
  let start = 0;
  for (const match of text.matchAll(/[.!?…]+[»”"’)]*|\n/gu)) {
    const at = match.index;
    const end = at + match[0].length;
    if (match[0] === '.') {
      if (/\d/.test(text[at - 1]) && /\d/.test(text[end])) continue;
      const left = text.slice(Math.max(start, at - 8), at);
      if (/(?:^|[^\p{L}])(?:Mr|Mrs|Ms|Dr|Prof|г|ул|стр|рис|т|им|напр|т\. е|т\. д|т\. п)$/iu.test(left)
          && /^\s*\p{L}/u.test(text.slice(end, end + 10))) continue;
      if (/(?:^|[\s.])(?![ЯI]$)\p{Lu}$/u.test(left) && /^\s*\p{Lu}/u.test(text.slice(end, end + 10))) continue;
    }
    yield { start, source: text.slice(start, end) };
    start = end;
  }
  if (start < text.length) yield { start, source: text.slice(start) };
}

// Covington & McFall's moving-average type-token ratio. Each full window
// contributes equally. Never join unrelated scenes or pad short texts.
function diversity() {
  const ring = [], counts = new Map();
  let cursor = 0, total = 0, windows = 0;
  return {
    reset() { ring.length = cursor = 0; counts.clear(); },
    push(word) {
      if (ring.length === WINDOW_WORDS) {
        const old = ring[cursor], n = counts.get(old);
        if (n === 1) counts.delete(old);
        else counts.set(old, n - 1);
      }
      ring[cursor] = word;
      cursor = (cursor + 1) % WINDOW_WORDS;
      counts.set(word, (counts.get(word) || 0) + 1);
      if (ring.length === WINDOW_WORDS) { windows++; total += counts.size; }
    },
    value() { return windows ? total / windows / WINDOW_WORDS : null; }
  };
}

const closers = new Map([['(', ')'], ['[', ']'], ['{', '}'], ['«', '»'], ['“', '”'], ['„', '“'], ['"', '"']]);
function punctuation(run, groups, stack) {
  for (const match of run.text.matchAll(/[!?]{2,}|\.{3,}|…+|[()[\]{}«»“”„"]/gu)) {
    const symbol = match[0], i = match.index;
    if (/[!?]/.test(symbol)) record(groups.emphatic, run, i, i + symbol.length);
    else if (/[.…]/.test(symbol)) record(groups.ellipses, run, i, i + symbol.length);
    else if (stack.at(-1)?.close === symbol) stack.pop();
    else if (closers.has(symbol)) stack.push({ run, i, close: closers.get(symbol) });
    else record(groups.unpaired, run, i, i + 1);
  }
}

export function analyze(passages) {
  let words = 0, sentences = 0;
  const vocabulary = new Map(), phrases = new Set(), mattr = diversity();
  const groups = {
    repeats: bucket(), nearby: bucket(), phrases: bucket(), openings: bucket(), paragraphs: bucket(),
    long: bucket(), shortRun: bucket(), clauses: bucket(), dense: bucket(),
    unpaired: bucket(), emphatic: bucket(), ellipses: bucket()
  };
  const lengths = [bucket(), bucket(), bucket(), groups.long];
  let lastScene, firstWord, consecutive = 0, lastOpening;
  const stack = [];
  function endScene() {
    for (const { run, i } of stack) record(groups.unpaired, run, i, i + 1);
    stack.length = 0;
    firstWord = lastOpening = undefined;
    consecutive = 0;
    mattr.reset();
  }

  for (const run of passages) {
    const { scene, runIndex, text } = run;
    if (lastScene !== scene) { endScene(); lastScene = scene; }
    punctuation(run, groups, stack);
    const recent = new Map();
    let paragraphWords = 0, shortCount = 0, shortStart = 0;
    let opening;
    for (const { start, source } of sentencesIn(text)) {
      let count = 0, previous, prior, lastPhraseEnd = -1;
      for (const token of source.matchAll(wordPattern)) {
        const word = key(token[0]), index = start + token.index, length = token[0].length;
        const end = index + length;
        words++;
        paragraphWords++;
        count++;
        mattr.push(word);
        const item = vocabulary.get(word);
        if (item) item.count++;
        else vocabulary.set(word, { word, count: 1, scene, runIndex, index, length });

        if (count === 1) {
          consecutive = word === firstWord ? consecutive + 1 : 1;
          firstWord = word;
          if (consecutive >= 3) record(groups.openings, run, index, end);
        }
        const adjacent = previous && /^\s+$/u.test(text.slice(previous.end, index));
        if (paragraphWords === 2 && adjacent) {
          opening = previous.word + ' ' + word;
          if (lastOpening === opening) record(groups.paragraphs, run, previous.index, end);
        }
        const last = recent.get(word);
        if (adjacent && previous.word === word) {
          record(groups.repeats, run, previous.index, end);
        } else if (last && paragraphWords - last.position <= 12 && paragraphWords - last.position > 1) {
          record(groups.nearby, run, last.index, end, 0, [last.length, index - last.index]);
        }
        if (word.length >= 4) recent.set(word, { index, length, position: paragraphWords });

        if (prior && adjacent) {
          const phrase = prior.word + ' ' + previous.word + ' ' + word;
          if (!phrases.has(phrase)) phrases.add(phrase);
          else if (prior.index >= lastPhraseEnd) {
            record(groups.phrases, run, prior.index, end);
            lastPhraseEnd = end;
          }
        }
        prior = adjacent ? previous : null;
        previous = { word, index, end };
      }
      if (!count) continue;
      sentences++;
      const from = start + source.length - source.trimStart().length;
      const to = start + source.trimEnd().length;
      const bin = count <= 5 ? 0 : count <= 15 ? 1 : count <= 30 ? 2 : 3;
      record(lengths[bin], run, from, to, count);
      if (count <= 5) {
        if (!shortCount) shortStart = from;
        if (++shortCount === 3) record(groups.shortRun, run, shortStart, to);
      } else shortCount = 0;
      if ((source.match(/[,;]/g) || []).length >= 4) record(groups.clauses, run, from, to, count);
    }
    lastOpening = opening;
    if (paragraphWords > 120) record(groups.dense, run, text.length - text.trimStart().length, text.trimEnd().length, paragraphWords);
  }
  endScene();
  const frequent = [...vocabulary.values()].filter(item => item.count > 1 && item.word.length >= 4)
    .sort((a, b) => b.count - a.count).slice(0, 12);
  return {
    words, sentences, unique: vocabulary.size, frequent, mattr: mattr.value(), lengths, groups,
    repeated: groups.repeats.items, repeats: groups.repeats.count,
    lengthy: groups.long.items, long: groups.long.count
  };
}
