import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { parseWCIF, type NametTagEntry } from '../lib/wcif-parser';
import { testSettings } from '../test/fixtures';
import { hasPdftotext, pdfWords } from '../test/pdfFiles';
import { NametTagDocument } from './NametTagDocument';
import { DUTY_LINE_GAP, DUTY_LINE_HEIGHT, frontShowsDuties, nametagDutyFit, nametagPanel } from './nametagDuties';
import { NAMETAG_COMPACT, NAMETAG_CONFIGS, NAMETAG_PANEL_BORDER, NAMETAG_PANEL_PAD, nametagHPositions } from './layoutConstants';
import type { LocaleCode, NametTagLayout, NametTagLogoMode, PaperFormat } from '../types/settings';
import type { WCIF } from '../types/wcif';

// BC Championship 2026 runs three stages (Red, Blue, Orange) and has the busiest staff tags in
// the fixture corpus. Each locale maps those stages to long colour words from its language, as a
// venue naming its stages by colour in that language could print.
const BC = JSON.parse(readFileSync('tests/fixtures/wcif/BCChampionship2026.json', 'utf8')) as WCIF;
const LONGEST: Record<LocaleCode, Record<string, string>> = {
  en: { Red: 'Yellow', Blue: 'Purple', Orange: 'Orange' },
  fr: { Red: 'Violette', Blue: 'Blanche', Orange: 'Orange' },
  es: { Red: 'Amarillo', Blue: 'Naranja', Orange: 'Morado' },
  pt: { Red: 'Vermelho', Blue: 'Amarelo', Orange: 'Laranja' },
};
const LAYOUTS: [NametTagLayout, PaperFormat][] = [['vertical', 'LETTER'], ['vertical', 'A4'], ['horizontal', 'LETTER']];
const LOGOS: NametTagLogoMode[] = ['hidden', 'with-name', 'logo-only'];

function tightestTags(lc: LocaleCode, nametagLayout: NametTagLayout, paperFormat: PaperFormat, nametagLogoMode: NametTagLogoMode) {
  const settings = testSettings({ competitionId: BC.id, language: lc, nametagLayout, paperFormat, nametagLogoMode });
  const panel = nametagPanel(settings);
  const recolour = (duties: string[]) => duties.map(d => d.replace(/\b(Red|Blue|Orange)\b/g, c => LONGEST[lc][c]));
  const tags = parseWCIF(BC, settings).nametags.filter(t => frontShowsDuties(t, panel)).map((t): NametTagEntry => ({
    ...t, compete: recolour(t.compete), scramble: recolour(t.scramble), judge: recolour(t.judge), run: recolour(t.run),
  }));
  const fitting = tags.map(tag => ({ tag, fit: nametagDutyFit(tag, panel) })).filter(({ fit }) => fit.fits);
  // The three tags with the least height to spare, at whatever size they print.
  const tightest = fitting.sort((a, b) => a.fit.spare - b.fit.spare).slice(0, 3);
  return { settings, tightest, overfull: tags.length - fitting.length };
}

// Panels clip their overflow, and rows that do not fit squeeze together, so an overfull tag
// prints spilled or overlapping duties without any error. pdftotext ignores the clip, which
// makes both measurable.
describe.skipIf(!hasPdftotext && !process.env.CI)('nametag duties stay inside the panel', () => {
  it.each((['en', 'fr', 'es', 'pt'] as const).flatMap(lc =>
    LAYOUTS.flatMap(([layout, paper]) => LOGOS.map(logo => [lc, layout, paper, logo] as const))))(
    '%s, %s %s, %s', async (lc, nametagLayout, paperFormat, logo) => {
      const { settings, tightest, overfull } = tightestTags(lc, nametagLayout, paperFormat, logo);
      const horizontal = nametagLayout === 'horizontal';
      // Tags that cannot fit are left out of this test: the generate page's warning names them. BC
      // must still have some on horizontal logo-only cards, so the warning's case stays covered.
      if (horizontal && logo === 'logo-only') expect(overfull).toBeGreaterThan(0);

      const { panelW, panelH } = nametagPanel(settings);
      const { left, top } = horizontal
        ? nametagHPositions(paperFormat)[0]!
        : { left: NAMETAG_CONFIGS[paperFormat].margin, top: NAMETAG_CONFIGS[paperFormat].margin };
      const right = left + panelW - NAMETAG_PANEL_BORDER - NAMETAG_PANEL_PAD + 0.5;
      const bottom = top + panelH - NAMETAG_PANEL_BORDER - NAMETAG_COMPACT.padBottom + 0.5;

      for (const { tag, fit } of tightest) {
        const words = pdfWords(await renderToBuffer(createElement(NametTagDocument, { nametags: [tag], settings }) as never));
        // The tag's front panel. Nothing else on the page sits in the panel's X range.
        const panel = words.filter(w => w.xMin >= left && w.xMin < left + panelW && w.yMin >= top);
        const who = `${tag.name} at ${fit.fs}pt:`;

        expect(panel.filter(w => w.xMax > right).map(w => w.text), `${who} past the right edge`).toEqual([]);
        expect(panel.filter(w => w.yMax > bottom).map(w => w.text), `${who} into the bottom padding`).toEqual([]);
        const overlaps = panel.flatMap((a, i) => panel.slice(i + 1)
          .filter(b => Math.min(a.xMax, b.xMax) - Math.max(a.xMin, b.xMin) > 0.5 && Math.min(a.yMax, b.yMax) - Math.max(a.yMin, b.yMin) > 0.5)
          .map(b => `${a.text}/${b.text}`));
        expect(overlaps, `${who} overlapping words`).toEqual([]);

        // Squeezed rows can sit closer than their line height without glyphs touching, so check
        // the spacing between successive duty lines: never less than a line plus its gap, minus
        // 0.5pt because pdftotext's word boxes differ slightly between the regular and bold fonts.
        const dutyTop = bottom - 0.5 - fit.availH;
        // A word whose top is within 1pt of the previous word's top is on the same line.
        const lineTops = [...new Set(panel.filter(w => w.yMin >= dutyTop - 0.5).map(w => w.yMin))]
          .sort((a, b) => a - b)
          .filter((y, i, ys) => i === 0 || y - ys[i - 1]! > 1);
        const pitches = lineTops.slice(1).map((y, i) => +(y - lineTops[i]!).toFixed(2));
        const minPitch = fit.fs * DUTY_LINE_HEIGHT + DUTY_LINE_GAP - 0.5;
        expect(pitches.filter(p => p < minPitch), `${who} lines closer than ${minPitch.toFixed(2)}`).toEqual([]);

        // Every one of the tag's duty words is printed on its front panel. pdftotext escapes "&",
        // and the duty line drops the colon after the event name.
        const tokens = (s: string) => s.replace(/&amp;/g, '&').replace(/:/g, '').split(/[\s\u00a0]+/).filter(Boolean);
        const count = (list: string[]) => list.reduce((m, t) => m.set(t, (m.get(t) ?? 0) + 1), new Map<string, number>());
        const printed = count(panel.flatMap(w => tokens(w.text)));
        const expected = count([...tag.compete, ...tag.scramble, ...tag.judge, ...tag.run].flatMap(tokens));
        for (const [t, n] of expected) expect(printed.get(t) ?? 0, `${who} "${t}" printed`).toBeGreaterThanOrEqual(n);
      }
    },
  );
});
