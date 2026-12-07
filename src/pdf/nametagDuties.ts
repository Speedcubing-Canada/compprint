// How a name tag's duty lines fit its front panel. Shared by NametTagDocument, which draws them
// at the size chosen here, and the generate page, which warns about tags that cannot fit.
// Must stay free of any @react-pdf import, or the generate page loads the PDF engine.
import type { CompetitionSettings, NametTagLogoMode } from '../types/settings';
import type { NametTagEntry } from '../lib/wcif-parser';
import { resolveLogo } from '../lib/logo';
import {
  NAMETAG_CONFIGS, NAMETAG_COMPACT_NAME_FS, NAMETAG_COMPACT_NAME_H, NAMETAG_DUTY_LABEL, NAMETAG_H,
  nametagCompactDutyH, nametagDutyH, nametagIconSize, nametagInnerW,
} from './layoutConstants';
import { NAME_LINE_HEIGHT, nametagName, textWidth } from './nameFit';

// NametTagDocument draws duty lines with this line height and these gaps, so dutyRowsH below
// matches the render. Each item ("3x3x3: Red 1") is drawn unbroken, so it must fit the duty
// column (the card's inner width minus the label column) whole.
export const DUTY_LINE_HEIGHT = 1.2;
export const DUTY_LINE_GAP = 2;
export const DUTY_ROW_GAP = 3;
export const DUTY_MIN_FS = 4.5;

/** Height of the duty rows wrapped as NametTagDocument wraps them, or Infinity when one item is wider than the column. */
export function dutyRowsH(rows: string[][], columnW: number, fs: number): number {
  const gap = textWidth('    ', fs, false);
  let lines = 0;
  for (const items of rows) {
    let x = Infinity;
    for (const duty of items) {
      const sep = duty.indexOf(': ');
      // A duty item is drawn as the event name in regular, a non-breaking space, then the groups in
      // bold. The colon is not printed.
      const w = sep === -1 ? textWidth(duty, fs, false)
        : textWidth(`${duty.slice(0, sep)} `, fs, false) + textWidth(duty.slice(sep + 2), fs, true);
      if (w > columnW) return Infinity;
      if (x + gap + w > columnW) { lines++; x = w; } else x += gap + w;
    }
  }
  return lines * fs * DUTY_LINE_HEIGHT + (lines - rows.length) * DUTY_LINE_GAP + Math.max(0, rows.length - 1) * DUTY_ROW_GAP;
}

/**
 * The size a tag's duty lines print at: the largest quarter point up to the label size that fits
 * the front panel, but never below DUTY_MIN_FS. `fits` is false when even that size overflows,
 * and the rows then overlap on paper. `roomy` leaves enough spare height to spread the rows out.
 */
export function nametagDutyFit(entry: NametTagEntry, panelW: number, panelH: number, logoMode: NametTagLogoMode, compact: boolean) {
  const rows = [entry.compete, entry.scramble, entry.judge, entry.run].filter(r => r.length > 0);
  const columnW = nametagInnerW(panelW) - NAMETAG_DUTY_LABEL.w;
  let availH = nametagDutyH(panelH, logoMode);
  if (compact) {
    const name = nametagName(entry.name, panelW, NAMETAG_COMPACT_NAME_H, NAMETAG_COMPACT_NAME_FS);
    const nameH = name.text.split('\n').length * name.fontSize * NAME_LINE_HEIGHT;
    const icons = entry.events.length;
    availH = nametagCompactDutyH(logoMode, nameH, icons ? nametagIconSize(panelW, icons, true) : 0);
  }
  let fs = NAMETAG_DUTY_LABEL.fs;
  while (fs > DUTY_MIN_FS && dutyRowsH(rows, columnW, fs) > availH) fs -= 0.25;
  const h = dutyRowsH(rows, columnW, fs);
  return { fs, fits: h <= availH, roomy: h < availH * 0.9 };
}

/** Names on the tags whose duties do not fit their front panel at DUTY_MIN_FS. */
export function overfullNametags(nametags: NametTagEntry[], settings: CompetitionSettings): string[] {
  // Both-sides QR mode prints QR codes on the front instead of duties, as do non-competing staff tags.
  if (settings.nametagQrMode === 'both-sides') return [];
  const compact = settings.nametagLayout === 'horizontal';
  const { panelW, panelH } = compact ? NAMETAG_H : NAMETAG_CONFIGS[settings.paperFormat];
  const logoMode = resolveLogo(settings) ? settings.nametagLogoMode : 'hidden';
  return nametags
    .filter(t => !t.nonCompeting && !nametagDutyFit(t, panelW, panelH, logoMode, compact).fits)
    .map(t => t.name);
}
