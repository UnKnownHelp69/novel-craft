import { element } from './book-dialog.js';
import { t, fmtNumber } from './i18n/index.js';
import { WINDOW_WORDS } from './lib/analysis.js';

function vocabulary(result, jump, body) {
  const block = element('div', null, 'analysis-vocabulary');
  const summary = element('div', null, 'analysis-diversity');
  summary.append(element('h3', t('analysis.diversity')));
  if (result.mattr !== null) {
    summary.append(element('strong', fmtNumber(Math.round(result.mattr * 1000) / 10) + '%'));
  }
  summary.append(element('small', t(result.mattr === null ? 'analysis.needWords' : 'analysis.window',
    { n: WINDOW_WORDS })));
  const words = element('div');
  words.append(element('h3', t('analysis.frequent')));
  const chips = element('div', null, 'word-chips');
  for (const hit of result.frequent) {
    const button = element('button', hit.word);
    button.append(element('b', fmtNumber(hit.count)));
    button.onclick = () => jump(hit.scene, hit);
    chips.append(button);
  }
  if (!result.frequent.length) chips.append(element('small', t('analysis.none')));
  words.append(chips);
  block.append(summary, words);
  body.append(block);
}

function showHits(output, group, tip, jump) {
  output.replaceChildren(element('small', tip, 'analysis-tip'));
  output.scrollTop = 0;
  if (!group.count) output.append(element('p', t('analysis.none'), 'view-hint'));
  for (const hit of group.items) {
    const button = element('button', null, 'analysis-hit');
    const title = hit.scene.title + (hit.count ? ' · ' + t('cork.wordCount', { n: hit.count }) : '');
    const line = element('span', hit.before);
    const stop = Math.min(hit.length, hit.text.length);
    if (hit.pair) {
      const [firstEnd, nextStart] = hit.pair;
      line.append(element('mark', hit.text.slice(0, firstEnd)), hit.text.slice(firstEnd, nextStart));
      if (nextStart < stop) line.append(element('mark', hit.text.slice(nextStart, stop)));
    } else line.append(element('mark', hit.text.slice(0, stop)));
    line.append(hit.text.slice(stop));
    button.append(element('small', title), line);
    button.onclick = () => jump(hit.scene, hit);
    output.append(button);
  }
  if (group.items.length < group.count) output.append(element('small', t('analysis.limit')));
}

// Keep only the selected check's excerpts in the DOM. Switching checks
// reuses the computed report, even when the scope is the whole manuscript.
export function renderAnalysis(report, result, jump) {
  const tabs = element('div', null, 'analysis-tabs');
  const content = element('div', null, 'analysis-content');
  const groups = result.groups;
  /** @type {Array<[string, Array<[string, {count:number, items:Array<object>}, string]>]>} */
  const sections = [
    ['analysis.echoes', [
      ['analysis.repeats', groups.repeats, 'analysis.immediate'],
      ['analysis.nearby', groups.nearby, 'analysis.distance'],
      ['analysis.phrases', groups.phrases, 'analysis.triples'],
      ['analysis.openings', groups.openings, 'analysis.sameFirst'],
      ['analysis.paragraphs', groups.paragraphs, 'analysis.samePair']
    ]],
    ['analysis.rhythm', [
      ['analysis.long', groups.long, 'analysis.thirty'],
      ['analysis.shortRun', groups.shortRun, 'analysis.threeShort'],
      ['analysis.clauses', groups.clauses, 'analysis.commas'],
      ['analysis.dense', groups.dense, 'analysis.paragraphSize']
    ]],
    ['analysis.marks', [
      ['analysis.unpaired', groups.unpaired, 'analysis.pairs'],
      ['analysis.emphatic', groups.emphatic, 'analysis.emphasis'],
      ['analysis.ellipses', groups.ellipses, 'analysis.pauses']
    ]],
    ['analysis.vocabulary', []]
  ];
  const active = sections.findIndex(([, checks]) => checks.some(([, group]) => group.count));
  report.append(tabs, content);
  function open(i) {
    const [label, checks] = sections[i];
    [...tabs.children].forEach((tab, k) => tab.setAttribute('aria-pressed', String(i === k)));
    content.replaceChildren();
    if (!checks.length) { vocabulary(result, jump, content); return; }
    const list = element('div', null, 'analysis-checks');
    const output = element('div', null, 'analysis-results');
    content.append(list, output);
    const buttons = [];
    function add(parent, title, group, tip) {
      const button = element('button');
      button.append(element('span', title), element('b', fmtNumber(group.count)));
      buttons.push(button);
      button.onclick = () => {
        for (const b of buttons) b.setAttribute('aria-pressed', String(b === button));
        showHits(output, group, tip, jump);
      };
      parent.append(button);
      return button;
    }
    for (const [title, group, tip] of checks) add(list, t(title), group, t(tip));
    if (label === 'analysis.rhythm') {
      const ranges = ['1–5', '6–15', '16–30', '31+'];
      const chart = element('div', null, 'length-chart');
      list.append(element('small', t('analysis.mean')), chart);
      result.lengths.forEach((group, j) => {
        const button = add(chart, ranges[j], group, t('analysis.range', { range: ranges[j] }));
        button.style.setProperty('--share', (group.count / Math.max(1, result.sentences)) * 100 + '%');
      });
    }
    const first = checks.findIndex(([, group]) => group.count);
    buttons[Math.max(0, first)].click();
  }
  sections.forEach(([label], i) => {
    const button = element('button', t(label));
    button.onclick = () => open(i);
    tabs.append(button);
  });
  open(active < 0 ? sections.length - 1 : active);
}
