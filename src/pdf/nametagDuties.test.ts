import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseWCIF } from '../lib/wcif-parser';
import { testSettings } from '../test/fixtures';
import { DUTY_MIN_FS, nametagDutyFit, nametagPanel, overfullNametags } from './nametagDuties';
import { NAMETAG_DUTY_LABEL } from './layoutConstants';
import type { WCIF } from '../types/wcif';

// BC Championship 2026 has staff with more duties than a horizontal card holds. The generate
// page tests cover which layouts warn; nametag-duties.pdf.test.ts checks accepted tags print cleanly.
const BC = JSON.parse(readFileSync('tests/fixtures/wcif/BCChampionship2026.json', 'utf8')) as WCIF;
const settings = (over: Parameters<typeof testSettings>[0] = {}) => testSettings({ competitionId: BC.id, ...over });
const tags = parseWCIF(BC, settings()).nametags;
const horizontal = nametagPanel(settings({ nametagLayout: 'horizontal' }));

describe('nametagDutyFit', () => {
  it('prints a light tag at the label size', () => {
    const light = { ...tags[0]!, compete: ['3x3x3: Red 1'], scramble: [], judge: [], run: [] };
    expect(nametagDutyFit(light, horizontal)).toMatchObject({ fs: NAMETAG_DUTY_LABEL.fs, fits: true });
  });

  it('keeps the size for an item that wraps at any size', () => {
    const wide = { ...tags[0]!, compete: ['3x3x3: Gymnase principal du centre sportif municipal, salle omnisports du deuxième étage 1', 'Skewb: Red 1'], scramble: [], judge: [], run: [] };
    expect(nametagDutyFit(wide, horizontal)).toMatchObject({ fs: NAMETAG_DUTY_LABEL.fs, tooWide: true, fits: false });
  });

  it('stops at the size floor when nothing fits', () => {
    const huge = { ...tags[0]!, judge: Array.from({ length: 60 }, (_, i) => `Event ${i}: Red 1 & Blue 2 & Orange 3`) };
    expect(nametagDutyFit(huge, horizontal)).toMatchObject({ fs: DUTY_MIN_FS, fits: false });
  });
});

describe('overfullNametags', () => {
  const none = { crowded: [], tooWide: [] };

  it('skips fronts that print QR codes instead of duties', () => {
    expect(overfullNametags(tags, settings({ nametagLayout: 'horizontal' })).crowded).not.toEqual([]);
    expect(overfullNametags(tags, settings({ nametagLayout: 'horizontal', nametagQrMode: 'both-sides' }))).toEqual(none);
    const staff = tags.map(t => ({ ...t, nonCompeting: true }));
    expect(overfullNametags(staff, settings({ nametagLayout: 'horizontal' }))).toEqual(none);
  });

  it('tells one item too long for a line apart from too many lines', () => {
    const base = { ...tags[0]!, nonCompeting: undefined, compete: [], scramble: [], judge: [], run: [] };
    const long = { ...base, name: 'Long', compete: ['3x3x3: Gymnase principal du centre sportif municipal, salle omnisports du deuxième étage 1'] };
    const many = { ...base, name: 'Many', judge: Array.from({ length: 60 }, (_, i) => `Event ${i}: Red 1 & Blue 2 & Orange 3`) };
    expect(overfullNametags([long, many], settings({ nametagLayout: 'horizontal' }))).toEqual({ crowded: ['Many'], tooWide: ['Long'] });
  });
});
