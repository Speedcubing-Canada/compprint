// How a name tag's duty lines fit its front panel. Shared by NametTagDocument, which draws them
// at the size chosen here, and the generate page, which warns about tags that cannot fit.
// Must stay free of any @react-pdf import, or the generate page loads the PDF engine.
import type { CompetitionSettings, NametTagLogoMode } from '../types/settings';
import type { NametTagEntry } from '../lib/wcif-parser';
import { resolveLogo } from '../lib/logo';
import {
  NAMETAG_CONFIGS, NAMETAG_DUTY_LABEL, NAMETAG_H,
  nametagCompactDutyH, nametagDutyH, nametagIconSize, nametagInnerW,
} from './layoutConstants';
import { compactNametagName, NAME_LINE_HEIGHT, textWidth } from './nameFit';

// NametTagDocument draws duty lines with DUTY_LINE_HEIGHT, DUTY_LINE_GAP between wrapped lines and
// DUTY_ROW_GAP between rows, so dutyRowsH below matches the render. Each item ("3x3x3: Red 1") is
// drawn unbroken while it fits the duty column (the card's inner width minus the label column).
// An item wider than the column still wraps onto more lines, and the next item starts a new line.
export const DUTY_LINE_HEIGHT = 1.2;
export const DUTY_LINE_GAP = 2;
export const DUTY_ROW_GAP = 3;
export const DUTY_MIN_FS = 4.5;
// textWidth ignores kerning, and the PDF's bold font kerns some groups slightly wider. Without
// KERN_SLACK a row measured as one line can wrap to two on paper.
const KERN_SLACK = 1;

export const dutyItemGap = (fs: number) => textWidth('    ', fs, false);

/** A duty item's event name and its groups, or null for an item with no ": ". */
export function dutyParts(duty: string): { event: string; groups: string } | null {
  const sep = duty.indexOf(': ');
  return sep === -1 ? null : { event: duty.slice(0, sep), groups: duty.slice(sep + 2) };
}

// The item's width at 1pt: the event name in regular, a space (printed as a non-breaking space of
// the same width), then the groups in bold.
function itemWidth(duty: string) {
  const parts = dutyParts(duty);
  return parts ? textWidth(`${parts.event} `, 1, false) + textWidth(parts.groups, 1, true) : textWidth(duty, 1, false);
}

// Height of the duty rows wrapped as NametTagDocument wraps them, from item widths at 1pt. With
// `wrapWide` false, an item wider than `width` makes the height Infinity, so the caller keeps
// shrinking the size until every item fits on one line. With `wrapWide` true, that item counts
// as the lines it wraps onto.
function dutyRowsH(rows: number[][], width: number, fs: number, wrapWide: boolean): number {
  const gap = dutyItemGap(fs);
  let lines = 0;
  for (const items of rows) {
    let x = Infinity;
    for (const w1 of items) {
      const w = w1 * fs;
      if (w > width) {
        if (!wrapWide) return Infinity;
        // shortcut: counts the item's wrapped lines as if all were full, so a line break before a
        // long word can need one line more than counted. Such tags are already in the too-wide
        // warning. Measure word by word if a wrapped item ever prints past the panel's bottom.
        lines += Math.ceil(w / width);
        x = Infinity;
      } else if (x + gap + w > width) { lines++; x = w; } else x += gap + w;
    }
  }
  return lines * fs * DUTY_LINE_HEIGHT + (lines - rows.length) * DUTY_LINE_GAP + Math.max(0, rows.length - 1) * DUTY_ROW_GAP;
}

/**
 * The front panel's layout and size, the logo, and whether QR codes print on both sides, as a
 * document's settings print them.
 */
export function nametagPanel(settings: CompetitionSettings) {
  const compact = settings.nametagLayout === 'horizontal';
  const { panelW, panelH } = compact ? NAMETAG_H : NAMETAG_CONFIGS[settings.paperFormat];
  const logoDataUrl = resolveLogo(settings);
  const logoMode: NametTagLogoMode = logoDataUrl ? settings.nametagLogoMode : 'hidden';
  return { compact, panelW, panelH, logoDataUrl, logoMode, qrBothSides: settings.nametagQrMode === 'both-sides' };
}
export type NametagPanel = ReturnType<typeof nametagPanel>;

/** The front's duty rows in print order, without empty ones. `kind` is the row's label key in NametTagStrings. */
export const dutyRows = (entry: NametTagEntry) =>
  (['compete', 'scramble', 'judge', 'run'] as const).map(kind => ({ kind, duties: entry[kind] })).filter(r => r.duties.length > 0);

/** Whether the front prints duties. Both-sides QR mode and non-competing staff print QR codes there instead. */
export const frontShowsDuties = (entry: NametTagEntry, panel: NametagPanel) => !panel.qrBothSides && !entry.nonCompeting;

function dutySpace(entry: NametTagEntry, { compact, panelW, panelH, logoMode }: NametagPanel) {
  const rows = dutyRows(entry).map(r => r.duties.map(itemWidth));
  const columnW = nametagInnerW(panelW) - NAMETAG_DUTY_LABEL.w - KERN_SLACK;
  if (!compact) return { rows, columnW, availH: nametagDutyH(panelH, logoMode) };
  const name = compactNametagName(entry.name, panelW);
  const nameH = name.text.split('\n').length * name.fontSize * NAME_LINE_HEIGHT;
  const icons = entry.events.length;
  return { rows, columnW, availH: nametagCompactDutyH(logoMode, nameH, icons ? nametagIconSize(panelW, icons, true) : 0) };
}

/**
 * The size a tag's duty lines print at: the largest quarter point up to NAMETAG_DUTY_LABEL.fs that
 * fits the front panel, but never below DUTY_MIN_FS. `availH` is the duty section's height and `spare`
 * what the rows leave of it at that size. A negative `spare` means even DUTY_MIN_FS overflows,
 * and the rows squeeze together on paper. `tooWide` means one item is wider than the duty column
 * even at DUTY_MIN_FS. That item wraps at any size, so the size is then chosen by height alone
 * instead of shrinking until every item fits on one line. `fits` is false when `spare` is
 * negative or `tooWide` is set.
 */
export function nametagDutyFit(entry: NametTagEntry, panel: NametagPanel) {
  const { rows, columnW, availH } = dutySpace(entry, panel);
  const tooWide = Math.max(0, ...rows.flat()) * DUTY_MIN_FS > columnW;
  let fs = NAMETAG_DUTY_LABEL.fs;
  while (fs > DUTY_MIN_FS && dutyRowsH(rows, columnW, fs, tooWide) > availH) fs -= 0.25;
  const spare = availH - dutyRowsH(rows, columnW, fs, tooWide);
  return { fs, availH, spare, tooWide, fits: spare >= 0 && !tooWide };
}

/**
 * Names on the tags whose front prints duties that do not fit it even at DUTY_MIN_FS. `tooWide` tags
 * have an item longer than the duty column, usually from a long stage name. `crowded` tags have too
 * many lines for the panel's height.
 */
export function overfullNametags(nametags: NametTagEntry[], settings: CompetitionSettings) {
  const panel = nametagPanel(settings);
  const crowded: string[] = [];
  const tooWide: string[] = [];
  for (const t of nametags) {
    if (!frontShowsDuties(t, panel)) continue;
    const fit = nametagDutyFit(t, panel);
    if (fit.tooWide) tooWide.push(t.name);
    else if (fit.spare < 0) crowded.push(t.name);
  }
  return { crowded, tooWide };
}
