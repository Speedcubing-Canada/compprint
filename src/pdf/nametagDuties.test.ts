import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseWCIF } from '../lib/wcif-parser';
import { testSettings } from '../test/fixtures';
import { DUTY_MIN_FS, nametagDutyFit, overfullNametags } from './nametagDuties';
import { NAMETAG_H } from './layoutConstants';
import type { WCIF } from '../types/wcif';

// BC Championship 2026: three coloured stages and staff with 30+ duty items, more than a
// horizontal card holds. nametag-duties.pdf.test.ts renders tags this fit accepts and checks
// they print cleanly.
const BC = JSON.parse(readFileSync('tests/fixtures/wcif/BCChampionship2026.json', 'utf8')) as WCIF;
const settings = (over: Parameters<typeof testSettings>[0] = {}) => testSettings({ competitionId: BC.id, ...over });
const tags = parseWCIF(BC, settings()).nametags;

describe('nametagDutyFit', () => {
  it('prints a light tag at full size and spreads its rows', () => {
    const light = { ...tags[0]!, compete: ['3x3x3: Red 1'], scramble: [], judge: [], run: [] };
    expect(nametagDutyFit(light, NAMETAG_H.panelW, NAMETAG_H.panelH, 'logo-only', true)).toMatchObject({ fs: 7.5, fits: true, roomy: true });
  });

  it('stops at the size floor when nothing fits', () => {
    const huge = { ...tags[0]!, judge: Array.from({ length: 60 }, (_, i) => `Event ${i}: Red 1 & Blue 2 & Orange 3`) };
    expect(nametagDutyFit(huge, NAMETAG_H.panelW, NAMETAG_H.panelH, 'logo-only', true)).toMatchObject({ fs: DUTY_MIN_FS, fits: false });
  });
});

describe('overfullNametags', () => {
  it('names the busiest staff on horizontal cards', () => {
    const names = overfullNametags(tags, settings({ nametagLayout: 'horizontal' }));
    expect(names.length).toBeGreaterThan(0);
    expect(names.every(n => tags.some(t => t.name === n))).toBe(true);
  });

  it('finds every BC tag fits a vertical card', () => {
    expect(overfullNametags(tags, settings({ nametagLayout: 'vertical' }))).toEqual([]);
  });

  it('skips fronts that print QR codes instead of duties', () => {
    expect(overfullNametags(tags, settings({ nametagLayout: 'horizontal', nametagQrMode: 'both-sides' }))).toEqual([]);
    const staff = tags.map(t => ({ ...t, nonCompeting: true }));
    expect(overfullNametags(staff, settings({ nametagLayout: 'horizontal' }))).toEqual([]);
  });
});
