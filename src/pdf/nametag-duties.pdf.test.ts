import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { parseWCIF, type NametTagEntry } from '../lib/wcif-parser';
import { testSettings } from '../test/fixtures';
import { hasPdftotext, pdfWords } from '../test/pdfFiles';
import { NametTagDocument } from './NametTagDocument';
import { nametagDutyFit } from './nametagDuties';
import { NAMETAG_CONFIGS, NAMETAG_H, NAMETAG_PANEL_BORDER, NAMETAG_PANEL_PAD, nametagHPositions } from './layoutConstants';
import type { LocaleCode, NametTagLayout, PaperFormat } from '../types/settings';
import type { WCIF } from '../types/wcif';

// BC Championship 2026 runs three coloured stages (Red, Blue, Orange) and has the busiest staff
// tags in the fixture corpus. Each locale swaps in its longest colour words, the worst a venue
// naming its stages in that language would print.
const BC = JSON.parse(readFileSync('tests/fixtures/wcif/BCChampionship2026.json', 'utf8')) as WCIF;
const LONGEST: Record<LocaleCode, Record<string, string>> = {
  en: { Red: 'Yellow', Blue: 'Purple', Orange: 'Orange' },
  fr: { Red: 'Violette', Blue: 'Blanche', Orange: 'Orange' },
  es: { Red: 'Amarillo', Blue: 'Naranja', Orange: 'Morado' },
  pt: { Red: 'Vermelho', Blue: 'Amarelo', Orange: 'Laranja' },
};
const LAYOUTS: [NametTagLayout, PaperFormat][] = [['vertical', 'LETTER'], ['vertical', 'A4'], ['horizontal', 'LETTER']];
// logo-only has the tallest header, so it leaves the least room for duties.
const LOGO = 'logo-only';

function busiestTags(lc: LocaleCode, nametagLayout: NametTagLayout, paperFormat: PaperFormat) {
  const settings = testSettings({ competitionId: BC.id, language: lc, nametagLayout, paperFormat, nametagLogoMode: LOGO });
  const recolour = (duties: string[]) => duties.map(d => d.replace(/\b(Red|Blue|Orange)\b/g, c => LONGEST[lc][c]));
  const tags = parseWCIF(BC, settings).nametags.filter(t => !t.nonCompeting).map((t): NametTagEntry => ({
    ...t, compete: recolour(t.compete), scramble: recolour(t.scramble), judge: recolour(t.judge), run: recolour(t.run),
  }));
  const horizontal = nametagLayout === 'horizontal';
  const { panelW, panelH } = horizontal ? NAMETAG_H : NAMETAG_CONFIGS[paperFormat];
  const fit = (t: NametTagEntry) => nametagDutyFit(t, panelW, panelH, LOGO, horizontal);
  const chars = (t: NametTagEntry) => [...t.compete, ...t.scramble, ...t.judge, ...t.run].join('').length;
  const fitting = tags.filter(t => fit(t).fits);
  // Keep the three tags printed smallest: they are the closest to not fitting.
  const tightest = fitting.sort((a, b) => fit(a).fs - fit(b).fs || chars(b) - chars(a)).slice(0, 3);
  return { settings, tightest, overfull: tags.length - fitting.length };
}

// Panels clip their overflow, and rows that do not fit squeeze together, so an overfull tag
// prints spilled or overlapping duties without any error. pdftotext ignores the clip, which
// makes both measurable.
describe.skipIf(!hasPdftotext && !process.env.CI)('nametag duties stay inside the panel', () => {
  it.each((['en', 'fr', 'es', 'pt'] as const).flatMap(lc => LAYOUTS.map(([layout, paper]) => [lc, layout, paper] as const)))(
    '%s, %s %s', async (lc, nametagLayout, paperFormat) => {
      const { settings, tightest, overfull } = busiestTags(lc, nametagLayout, paperFormat);
      const horizontal = nametagLayout === 'horizontal';
      // Tags that cannot fit are not rendered here: the generate page's warning names them. BC has
      // some on horizontal cards, so the tags rendered there are the ones closest to not fitting.
      if (horizontal) expect(overfull).toBeGreaterThan(0);

      const { panelW, panelH } = horizontal ? NAMETAG_H : NAMETAG_CONFIGS[paperFormat];
      const { left, top } = horizontal
        ? nametagHPositions(paperFormat)[0]!
        : { left: NAMETAG_CONFIGS[paperFormat].margin, top: NAMETAG_CONFIGS[paperFormat].margin };
      const right = left + panelW - NAMETAG_PANEL_BORDER - NAMETAG_PANEL_PAD + 0.5;
      const bottom = top + panelH - NAMETAG_PANEL_BORDER;

      for (const tag of tightest) {
        const words = pdfWords(await renderToBuffer(createElement(NametTagDocument, { nametags: [tag], settings }) as never));
        // The first tag's front panel; the page holds nothing else in its X range.
        const panel = words.filter(w => w.xMin >= left && w.xMin < left + panelW && w.yMin >= top);
        const who = `${tag.name}:`;

        expect(panel.filter(w => w.xMax > right).map(w => w.text), `${who} past the right edge`).toEqual([]);
        expect(panel.filter(w => w.yMax > bottom).map(w => w.text), `${who} below the bottom edge`).toEqual([]);
        const overlaps = panel.flatMap((a, i) => panel.slice(i + 1)
          .filter(b => Math.min(a.xMax, b.xMax) - Math.max(a.xMin, b.xMin) > 0.5 && Math.min(a.yMax, b.yMax) - Math.max(a.yMin, b.yMin) > 0.5)
          .map(b => `${a.text}/${b.text}`));
        expect(overlaps, `${who} overlapping words`).toEqual([]);

        // Every duty word is on this panel. pdftotext escapes "&", and the duty line drops the
        // colon after the event name.
        const tokens = (s: string) => s.replace(/&amp;/g, '&').replace(/:/g, '').split(/[\s\u00a0]+/).filter(Boolean);
        const count = (list: string[]) => list.reduce((m, t) => m.set(t, (m.get(t) ?? 0) + 1), new Map<string, number>());
        const printed = count(panel.flatMap(w => tokens(w.text)));
        const expected = count([...tag.compete, ...tag.scramble, ...tag.judge, ...tag.run].flatMap(tokens));
        for (const [t, n] of expected) expect(printed.get(t) ?? 0, `${who} "${t}" printed`).toBeGreaterThanOrEqual(n);
      }
    },
  );
});
