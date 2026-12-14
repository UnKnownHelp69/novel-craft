// The same token boundaries as the word counter. Offsets stay in UTF-16
// units so a result can select the exact passage in the visual editor.
import { wordPattern } from './text.js';

export function analyze(passages) {
  let words = 0, sentences = 0, repeats = 0, long = 0;
  const vocabulary = new Map(), repeated = [], lengthy = [];
  for (const { scene, runIndex, text } of passages) {
    // Paragraphs and explicit line breaks end a sentence even without punctuation.
    for (const sentence of text.matchAll(/[^.!?…\n]+[.!?…]*[»”"]?/gu)) {
      let count = 0, previous;
      const source = sentence[0];
      for (const token of source.matchAll(wordPattern)) {
        const word = token[0].toLowerCase();
        count++;
        const index = sentence.index + token.index;
        const length = token[0].length;
        const record = vocabulary.get(word);
        if (record) record.count++;
        else vocabulary.set(word, { word, count: 1, scene, runIndex, index, length });
        if (previous?.word === word && /^\s+$/u.test(text.slice(previous.index + previous.length, index))) {
          repeats++;
          if (repeated.length < 100) repeated.push({ scene, runIndex, index: previous.index,
            length: index + length - previous.index, text: text.slice(Math.max(0, previous.index - 40), index + length + 40) });
        }
        previous = { word, index, length };
      }
      if (!count) continue;
      words += count;
      sentences++;
      if (count > 30) {
        long++;
        const excerpt = source.trim();
        if (lengthy.length < 100) lengthy.push({ scene, runIndex, index: sentence.index + source.indexOf(excerpt),
          length: excerpt.length, text: excerpt.slice(0, 220) + (excerpt.length > 220 ? '…' : ''), count });
      }
    }
  }
  const frequent = [...vocabulary.values()].filter(item => item.count > 1 && item.word.length >= 4)
    .sort((a, b) => b.count - a.count).slice(0, 12);
  return { words, sentences, unique: vocabulary.size, frequent, repeated, lengthy, repeats, long };
}
