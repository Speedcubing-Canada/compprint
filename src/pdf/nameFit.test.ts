import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import * as fontkit from 'fontkit';
import {
  badgeFs, compNameFs, compNameW, scorecardEventFs, textWidth, nameBox, nameLayout, nametagName, nametagNameW, splitAtSurname,
  NAME_LINE_HEIGHT, NAME_MAX_FS, NAME_MIN_FS, NAMETAG_NAME_MAX_FS,
} from './nameFit';
import {
  NAMETAG_COMPACT as C, NAMETAG_COMPACT_NAME_FS, NAMETAG_COMPACT_NAME_H, NAMETAG_CONFIGS, NAMETAG_H, PDF_FONT, PDF_FONT_BOLD, PDF_FONT_BOLD_EXT, PDF_FONT_EXT,
  SCORECARD_CONFIGS, NAMETAG_COMP_NAME_FS, NAMETAG_LOGO_SMALL, nametagInnerW, nametagNameH,
} from './layoutConstants';
import { corpus } from '../test/corpus';
import { randomWcif } from '../test/wcifGen';
import { printedName } from '../lib/person';
import { splitName } from '../lib/splitName';
import { getEventName, getNametTagTitleStrings } from '../lib/i18n';
import { WCA_EVENT_ORDER } from '../lib/wcif-parser';

const LONG = 'André Rodrigo César Pinheiro Monte Amado';
const lines = (text: string) => text.split('\n');

describe('Name widths and fonts', () => {
  it('measures Helvetica-Bold, folding accents to their base glyph', () => {
    expect(textWidth('é', 1000)).toBe(556);
    expect(textWidth('Wm', 1000)).toBe(944 + 889);
  });

  const font = (style: string) =>
    fontkit.openSync(fileURLToPath(new URL(`./fonts/scorecard-sans-${style}.otf`, import.meta.url))) as fontkit.Font;

  it.each(['regular', 'bold'])('every measured %s width matches the embedded Helvetica clone', (style) => {
    const f = font(style);
    const latin = [[0x20, 0x24f], [0x1ea0, 0x1ef9]].flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i));
    for (const cp of latin.filter(cp => f.hasGlyphForCodePoint(cp))) {
      const c = String.fromCodePoint(cp);
      const w = textWidth(c, 1000, style === 'bold');
      if (w !== 1000) expect([c, w]).toEqual([c, f.glyphForCodePoint(cp).advanceWidth]);
    }
  });

  it.each(['regular', 'bold'])('embedded %s font has built-in Helvetica\'s line box, or slip rows drop it', (style) => {
    const f = font(style);
    expect([f.ascent, f.descent, f.lineGap]).toEqual([900, -200, 0]);
  });

  // react-pdf picks the first family per glyph, so Helvetica stays first and nothing embeds
  // unless a letter needs the clone.
  it('falls back from Helvetica to the embedded clone', () => {
    expect(PDF_FONT).toEqual(['Helvetica', PDF_FONT_EXT]);
    expect(PDF_FONT_BOLD).toEqual(['Helvetica-Bold', PDF_FONT_BOLD_EXT]);
  });

  it('a decomposed name lays out as its composed form', () => {
    const nfd = 'Nguyễn Phương'.normalize('NFD');
    expect(nameLayout(nfd, 200, 40).text).toBe('Nguyễn Phương');
  });
});

describe('Scorecard name fits the header', () => {
  const boxes = Object.entries(SCORECARD_CONFIGS).flatMap(([fmt, cfg]) =>
    [true, false].flatMap(hasLogo => [true, false].map(withCompName => ({
      label: `${fmt} logo=${hasLogo} compName=${withCompName}`,
      box: nameBox(cfg.cardW, hasLogo, withCompName),
    }))));

  it.each(boxes)('$label: a long name wraps to two readable lines that fit', ({ box }) => {
    const { text, fontSize } = nameLayout(LONG, box.w, box.h);
    expect(lines(text)).toHaveLength(2);
    expect(fontSize).toBeGreaterThanOrEqual(12);
    for (const l of lines(text)) expect(textWidth(l, fontSize)).toBeLessThanOrEqual(box.w);
    expect(2 * fontSize * NAME_LINE_HEIGHT).toBeLessThanOrEqual(box.h);
  });

  it.each(boxes)('$label: a short name stays on one line at full size', ({ box }) => {
    expect(nameLayout('Ali Hakim', box.w, box.h)).toEqual({ text: 'Ali Hakim', fontSize: NAME_MAX_FS });
  });

  // The originals print 13pt+ names on one line; wrapping those would drift from them.
  it('a name that reads fine on one line is not wrapped for a small gain', () => {
    const box = nameBox(SCORECARD_CONFIGS.LETTER.cardW, false, false);
    expect(nameLayout('Alexandre Beaulieu-Gagnon', box.w, box.h)).toEqual({ text: 'Alexandre Beaulieu-Gagnon', fontSize: 15.5 });
  });

  it('a hyphenated name can break after the hyphen', () => {
    const box = nameBox(SCORECARD_CONFIGS.LETTER.cardW, true, true);
    expect(nameLayout('Ana Żółtowska-Świętochowska', box.w, box.h).text).toBe('Ana Żółtowska-\nŚwiętochowska');
  });

  it('a name without spaces only shrinks, never below the floor', () => {
    const box = nameBox(SCORECARD_CONFIGS.A4.cardW, true, true);
    const { text, fontSize } = nameLayout('W'.repeat(60), box.w, box.h);
    expect(text).not.toContain('\n');
    expect(fontSize).toBe(NAME_MIN_FS);
  });
});

// Horizontal tags follow the same path, so long Brazilian and Latin American names wrap
// rather than shrink.
describe('Name tag name', () => {
  const cases = [
    ...Object.entries(NAMETAG_CONFIGS).flatMap(([fmt, { panelW }]) =>
      (['hidden', 'with-name', 'logo-only'] as const).map(mode => ({
        label: `${fmt} ${mode}`, panelW, h: nametagNameH(mode), floor: undefined as number | undefined, oneLine: [] as string[],
      }))),
    // Wide enough for these on a single 14pt+ line.
    { label: 'horizontal', panelW: NAMETAG_H.panelW, h: NAMETAG_COMPACT_NAME_H, floor: NAMETAG_COMPACT_NAME_FS,
      oneLine: ['Juan Nicolás Pinzón Martínez', 'Łukasz Żółtowski-Świętochowski'] },
  ];

  it.each(cases)('$label: a long name stays 14pt+, over two lines when it must', ({ panelW, h, floor, oneLine }) => {
    for (const name of ['Juan Nicolás Pinzón Martínez', 'Łukasz Żółtowski-Świętochowski', LONG]) {
      const { text, fontSize } = nametagName(name, panelW, h, floor);
      expect(lines(text)).toHaveLength(oneLine.includes(name) ? 1 : 2);
      expect(fontSize).toBeGreaterThanOrEqual(14);
      for (const l of lines(text)) expect(textWidth(l, fontSize, false)).toBeLessThanOrEqual(nametagNameW(panelW));
      expect(lines(text).length * fontSize * NAME_LINE_HEIGHT).toBeLessThanOrEqual(h);
    }
  });

  // Wrapping takes a 2pt gain, so a longer name can only out-size a shorter one by less.
  it.each(cases)('$label: one more letter never prints a name noticeably bigger', ({ panelW, h, floor }) => {
    const short = nametagName('Jean-Philippe Beaulieu-Roy', panelW, h, floor);
    const long = nametagName('Jean-Philippe Beaulieu-Roys', panelW, h, floor);
    expect(long.fontSize - short.fontSize).toBeLessThan(2);
  });

  it.each(cases)('$label: a short name keeps the original one-line size', ({ panelW, h, floor }) => {
    expect(nametagName('Ali Hakim', panelW, h, floor)).toEqual({ text: 'Ali Hakim', fontSize: NAMETAG_NAME_MAX_FS });
  });
});

// Over every name in the real corpus and the generator's hard ones (long, accented, Vietnamese,
// astral-plane): whatever size and break the layout picks must fit the box it is drawn in.
describe('every real name fits', () => {
  const names = [...new Set([
    ...corpus().map(([, w]) => w),
    ...Array.from({ length: 30 }, (_, i) => randomWcif(i + 1)),
  ].flatMap(w => w.persons.map(p => printedName(p.name))))];
  const widest = (text: string, fs: number, bold: boolean) => Math.max(...lines(text).map(l => textWidth(l, fs, bold)));

  it.each(Object.entries(SCORECARD_CONFIGS))('its %s scorecard name box', (_paper, cfg) => {
    const box = nameBox(cfg.cardW, true, false);
    const over = names.filter((n) => {
      const r = nameLayout(n, box.w, box.h);
      return r.fontSize > NAME_MIN_FS && widest(r.text, r.fontSize, true) > box.w + 0.01;
    });
    expect(over).toEqual([]);
  });

  it.each([
    ...Object.entries(NAMETAG_CONFIGS).map(([paper, { panelW }]) => [paper, panelW, nametagNameH('with-name'), undefined] as const),
    ['horizontal', NAMETAG_H.panelW, NAMETAG_COMPACT_NAME_H, NAMETAG_COMPACT_NAME_FS] as const,
  ])('its %s name tag panel', (_layout, panelW, h, floor) => {
    const inner = nametagInnerW(panelW);
    const over = names.filter((n) => {
      const r = nametagName(n, panelW, h, floor);
      // At the floor a name too long for one line wraps, rather than print unreadably small.
      return r.fontSize > NAME_MIN_FS && (widest(r.text, r.fontSize, false) > inner || lines(r.text).length * r.fontSize * NAME_LINE_HEIGHT > h + 0.01);
    });
    expect(over).toEqual([]);
  });

  // Long Brazilian names fit 14pt on the 86mm card; the length estimate alone says 13.
  it('a real name that fits one horizontal 14pt line never prints smaller', () => {
    const { panelW } = NAMETAG_H;
    const shrunk = names.filter(n => textWidth(n, NAMETAG_COMPACT_NAME_FS, false) <= nametagNameW(panelW)
      && nametagName(n, panelW, NAMETAG_COMPACT_NAME_H, NAMETAG_COMPACT_NAME_FS).fontSize < NAMETAG_COMPACT_NAME_FS);
    expect(shrunk).toEqual([]);
  });

  it('a horizontal name that wraps at 14pt never prints one line smaller', () => {
    const { panelW } = NAMETAG_H;
    const wrapsAt14 = (n: string) => [...n].some((c, i) => (c === ' ' || n[i - 1] === '-') && i > 0
      && [n.slice(0, i), n.slice(i).trimStart()].every(l => textWidth(l, NAMETAG_COMPACT_NAME_FS, false) <= nametagNameW(panelW)));
    const shrunk = names.filter((n) => {
      const r = nametagName(n, panelW, NAMETAG_COMPACT_NAME_H, NAMETAG_COMPACT_NAME_FS);
      return lines(r.text).length === 1 && r.fontSize < NAMETAG_COMPACT_NAME_FS && wrapsAt14(r.text);
    });
    expect(shrunk).toEqual([]);
  });

  it.each([
    ...Object.entries(NAMETAG_CONFIGS).map(([paper, { panelW }]) => [paper, panelW, nametagNameH('with-name'), undefined] as const),
    ['horizontal', NAMETAG_H.panelW, NAMETAG_COMPACT_NAME_H, NAMETAG_COMPACT_NAME_FS] as const,
  ])('its %s one-line names stay 4pt clear of the panel', (_layout, panelW, h, floor) => {
    const over = names.filter((n) => {
      const r = nametagName(n, panelW, h, floor);
      return r.fontSize > NAME_MIN_FS && lines(r.text).length === 1 && textWidth(r.text, r.fontSize, false) > nametagNameW(panelW) + 0.01;
    });
    expect(over).toEqual([]);
  });
});

describe('splitAtSurname', () => {
  it.each([
    ['Max Park', 'Park', ['Max ', 'Park']],
    ['Juan Pablo\nPérez García', 'Pérez García', ['Juan Pablo\n', 'Pérez García']],
    ['Maria Fernanda Pérez\nGarcía', 'Pérez García', ['Maria Fernanda ', 'Pérez\nGarcía']],
    ['Jean-Philippe Gagnon-\nTremblay', 'Gagnon-Tremblay', ['Jean-Philippe ', 'Gagnon-\nTremblay']],
  ] as const)('%j', (laid, surname, parts) => {
    expect(splitAtSurname(laid, surname)).toEqual(parts);
  });

  // Real names through the real layout: a wrong realignment would underline the wrong letters.
  it('splits every laid-out real name exactly at its surname', () => {
    const box = nameBox(SCORECARD_CONFIGS.LETTER.cardW, true, false);
    const persons = [...corpus().map(([, w]) => w), ...Array.from({ length: 30 }, (_, i) => randomWcif(i + 1))]
      .flatMap(w => w.persons);
    let wrapped = 0;
    const bad = persons.flatMap((p) => {
      const name = printedName(p.name);
      const { surname } = splitName(name, p.countryIso2);
      if (!surname) return [];
      const laid = nameLayout(name, box.w, box.h).text;
      if (laid.includes('\n')) wrapped++;
      const [before, sur] = splitAtSurname(laid, surname);
      return before + sur === laid && sur.replace(/-\n/g, '-').replace(/\n/g, ' ') === surname ? [] : [name];
    });
    expect(bad).toEqual([]);
    expect(wrapped).toBeGreaterThan(10);
  });
});

// Only a long custom title may shrink: every built-in one prints at full size, as it did before custom titles.
describe('name tag badge title', () => {
  const titles = (['en', 'fr', 'es', 'pt'] as const).flatMap(lang => {
    const t = getNametTagTitleStrings(lang).front;
    return [true, false].flatMap(f => [t.delegate(f), t.organizer(f), t.newCompetitor(f), t.competitor(f), t.staff(f)]);
  });
  const badges = [
    ...Object.entries(NAMETAG_CONFIGS).map(([paper, c]) => [`vertical ${paper}`, c.panelW, 13] as const),
    ['horizontal', NAMETAG_H.panelW, C.badgeFs] as const,
  ];

  it.each(badges)('%s: built-in titles keep full size', (_, panelW, maxFs) => {
    expect(titles.filter(t => badgeFs(t, panelW, maxFs) < maxFs)).toEqual([]);
  });

  it('shrinks a long custom title', () => {
    expect(badgeFs('INTERNATIONAL BROADCAST TEAM LEAD', NAMETAG_CONFIGS.LETTER.panelW, 13)).toBeLessThan(13);
  });
});

describe('name tag competition name', () => {
  const layouts = [
    ...Object.entries(NAMETAG_CONFIGS).map(([paper, c]) => [`vertical ${paper}`, c.panelW, NAMETAG_LOGO_SMALL, NAMETAG_COMP_NAME_FS] as const),
    ['horizontal', NAMETAG_H.panelW, C.logoSmall, C.compNameFs] as const,
  ];

  it.each(layouts)('%s: a short name keeps full size, with or without logo', (_, panelW, logoW, maxFs) => {
    expect(compNameFs('Toronto Open 2026', panelW, logoW, maxFs)).toBe(maxFs);
    expect(compNameFs('Toronto Open 2026', panelW, 0, maxFs)).toBe(maxFs);
  });

  it.each(layouts)('%s: a long name shrinks to fit beside the logo', (_, panelW, logoW, maxFs) => {
    for (const name of ['Championnat Québécois Silencieux 2026', 'Campeonato Brasileiro de Speedcubing Mega Edition 2026']) {
      const fs = compNameFs(name, panelW, logoW, maxFs);
      expect(textWidth(name, fs, false)).toBeLessThanOrEqual(compNameW(panelW, logoW));
    }
  });

  it('Championnat Québécois Silencieux 2026 shrinks on LETTER with a logo', () => {
    expect(compNameFs('Championnat Québécois Silencieux 2026', NAMETAG_CONFIGS.LETTER.panelW, NAMETAG_LOGO_SMALL, NAMETAG_COMP_NAME_FS)).toBeLessThan(NAMETAG_COMP_NAME_FS);
  });
});

describe('scorecard event cell', () => {
  const names = (['en', 'fr', 'es', 'pt'] as const).flatMap(lang => WCA_EVENT_ORDER.map(id => getEventName(id, lang)));

  it.each(Object.entries(SCORECARD_CONFIGS))('%s: every event name fits on one line at 8pt or more', (_, c) => {
    expect(names.filter(n => scorecardEventFs(n, c.cardW, true) < 8)).toEqual([]);
  });

  it('keeps full size for English names', () => {
    expect(WCA_EVENT_ORDER.filter(id => scorecardEventFs(getEventName(id, 'en'), SCORECARD_CONFIGS.A4.cardW, true) < 9)).toEqual([]);
  });
});
