// How a name tag's duty lines fit its front panel. Shared by NametTagDocument, which draws them
// at the size chosen here, and the generate page, which warns about tags that cannot fit.
// Must stay free of any @react-pdf import, or the generate page loads the PDF engine.
import type { CompetitionSettings, NametTagLogoMode } from '../types/settings';
import type { NametTagEntry } from '../lib/wcif-parser';
import { resolveLogo } from '../lib/logo';
import { getNametTagStrings } from '../lib/i18n';
import {
  NAMETAG_CONFIGS, NAMETAG_DUTY_LABEL, NAMETAG_H,
  nametagCompactDutyH, nametagDutyH, nametagIconSize, nametagInnerW,
} from './layoutConstants';
import { compactNametagName, fitLineFs, NAME_LINE_HEIGHT, textWidth } from './nameFit';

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
 * The front panel's layout and size, the logo, whether QR codes print on both sides, and how and in
 * which language the duties are laid out, as a document's settings print them.
 */
export function nametagPanel(settings: CompetitionSettings) {
  const compact = settings.nametagLayout === 'horizontal';
  const { panelW, panelH } = compact ? NAMETAG_H : NAMETAG_CONFIGS[settings.paperFormat];
  const logoDataUrl = resolveLogo(settings);
  const logoMode: NametTagLogoMode = logoDataUrl ? settings.nametagLogoMode : 'hidden';
  return {
    compact, panelW, panelH, logoDataUrl, logoMode,
    qrBothSides: settings.nametagQrMode === 'both-sides',
    dutyTable: settings.nametagDutyLayout === 'by-event',
    labels: getNametTagStrings(settings.language),
  };
}
export type NametagPanel = ReturnType<typeof nametagPanel>;

const KINDS = ['compete', 'scramble', 'judge', 'run'] as const;

/** The front's duty rows in print order, without empty ones. `kind` is the row's label key in NametTagStrings. */
export const dutyRows = (entry: NametTagEntry) =>
  KINDS.map(kind => ({ kind, duties: entry[kind] })).filter(r => r.duties.length > 0);

/** Whether the front prints duties. Both-sides QR mode and non-competing staff print QR codes there instead. */
export const frontShowsDuties = (entry: NametTagEntry, panel: NametagPanel) => !panel.qrBothSides && !entry.nonCompeting;

function dutyAvailH(entry: NametTagEntry, { compact, panelW, panelH, logoMode }: NametagPanel) {
  if (!compact) return nametagDutyH(panelH, logoMode);
  const name = compactNametagName(entry.name, panelW);
  const nameH = name.text.split('\n').length * name.fontSize * NAME_LINE_HEIGHT;
  const icons = entry.events.length;
  return nametagCompactDutyH(logoMode, nameH, icons ? nametagIconSize(panelW, icons, true) : 0);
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
  const rows = dutyRows(entry).map(r => r.duties.map(itemWidth));
  const columnW = nametagInnerW(panel.panelW) - NAMETAG_DUTY_LABEL.w - KERN_SLACK;
  const availH = dutyAvailH(entry, panel);
  const tooWide = Math.max(0, ...rows.flat()) * DUTY_MIN_FS > columnW;
  let fs = NAMETAG_DUTY_LABEL.fs;
  while (fs > DUTY_MIN_FS && dutyRowsH(rows, columnW, fs, tooWide) > availH) fs -= 0.25;
  const spare = availH - dutyRowsH(rows, columnW, fs, tooWide);
  return { fs, availH, spare, tooWide, fits: spare >= 0 && !tooWide };
}

// Sizes of the by-event table: a header line naming the roles, then one row per event, in one
// block or two side by side. NametTagDocument draws the table with the same constants, so the height
// tableAt computes matches the print.
export const TABLE_TOP = 3;
export const TABLE_ROW_PAD = 1.6;
export const TABLE_BLOCK_GAP = 9;
// The gap between one column's text and the next column at font size `fs`, so that they do not touch.
// NametTagDocument draws the line between two columns inside this gap, so a smaller gap brings the
// text closer to the line.
export const tableColGap = (fs: number) => fs * 0.55;
export const tableHeadFs = (fs: number) => Math.min(fs, Math.max(5, fs * 0.8));

type DutyKind = typeof KINDS[number];
export interface DutyTableRow { event: string; breakBefore: boolean; cells: Partial<Record<DutyKind, string>> }

/**
 * The tag's events in schedule order, with its groups in each role. An event on a single stage shows only
 * its group numbers ("1 & 2", not "Group 1 & 2"), because "Group" in every cell makes the numbers hard to find.
 */
export function dutyTableRows(entry: NametTagEntry, { labels }: Pick<NametagPanel, 'labels'>): DutyTableRow[] {
  const shortCell = (groups: string) => {
    const numbers = groups.match(/\d[\d &]*$/)?.[0];
    return numbers && groups === labels.dutyGroup(numbers) ? numbers : groups;
  };
  const byEvent = new Map(entry.dutyEvents.map(({ name, breakBefore }): [string, DutyTableRow] => [name, { event: name, breakBefore, cells: {} }]));
  for (const { kind, duties } of dutyRows(entry))
    for (const duty of duties) {
      const parts = dutyParts(duty);
      const row = parts && byEvent.get(parts.event);
      if (row) row.cells[kind] = shortCell(parts.groups);
    }
  return [...byEvent.values()];
}

/** A cell's printed lines: `stack` puts each stage of "Red 1, Blue 3" on its own line. */
export const cellLines = (cell: string | undefined, stack: boolean) =>
  !cell ? [] : stack ? cell.replace(/, /g, ',\n').split('\n') : [cell];

/**
 * The by-event table's text widths at 1pt, and how many lines each row prints, with or without
 * stacked cells. tableAt scales these widths to each size nametagTableFit tries. Measuring the text
 * again at every size would freeze the generate page for a moment.
 */
function measureTable(rows: DutyTableRow[], panel: NametagPanel, stack: boolean) {
  const cols = KINDS.filter(kind => rows.some(r => r.cells[kind])).map(kind => {
    const label = panel.labels[kind].replace(/:$/, '');
    const cells = rows.flatMap(r => cellLines(r.cells[kind], stack)).map(line => textWidth(line, 1, true));
    return { kind, label, labelW: textWidth(label, 1, false), cellW: Math.max(0, ...cells) };
  });
  return {
    rows, stack, cols,
    eventW: Math.max(0, ...rows.map(r => textWidth(r.event, 1, false))),
    lines: new Map(rows.map(r => [r, Math.max(1, ...cols.map(c => cellLines(r.cells[c.kind], stack).length))])),
  };
}

function tableAt(measured: ReturnType<typeof measureTable>, panel: NametagPanel, availH: number, fs: number, blockCount: number) {
  const { rows, stack, lines } = measured;
  const blockW = (nametagInnerW(panel.panelW) - (blockCount - 1) * TABLE_BLOCK_GAP) / blockCount;
  const headFs = tableHeadFs(fs);
  const gap = tableColGap(fs);
  // Bold kerning can print a cell wider than textWidth measures, and the cell would wrap. KERN_SLACK
  // covers a whole line of duties; a cell is much shorter, so half of KERN_SLACK is enough.
  const pad = gap + KERN_SLACK / 2;
  const eventW = measured.eventW * fs + pad;
  const cols = measured.cols.map(({ kind, label, labelW, cellW }) => ({ kind, label, w: Math.max(labelW * headFs, cellW * fs) + pad }));
  const natural = eventW + cols.reduce((sum, c) => sum + c.w, 0);
  // `natural` counts a gap after every column, but the last column needs none.
  const spareW = blockW - (natural - gap);
  const spread = Math.max(0, blockW - natural) / (cols.length + 1);

  const rowH = (r: DutyTableRow) => lines.get(r)! * fs * DUTY_LINE_HEIGHT + TABLE_ROW_PAD;
  const rowsH = (block: DutyTableRow[]) => block.reduce((sum, r) => sum + rowH(r), 0);
  // Splits two blocks where the taller one is shortest. Splitting by row count would waste height,
  // because a row with stacked cells is taller than the others.
  let blocks = [rows];
  if (blockCount === 2)
    for (let i = 1; i < rows.length; i++) {
      const split = [rows.slice(0, i), rows.slice(i)];
      if (Math.max(...split.map(rowsH)) < Math.max(...blocks.map(rowsH))) blocks = split;
    }
  const height = headFs * DUTY_LINE_HEIGHT + TABLE_ROW_PAD + Math.max(...blocks.map(rowsH));
  const spare = availH - TABLE_TOP - height;
  // The last column gets exactly the width left in the block. With its own width plus the gap after it, the
  // columns can add up to more than blockW. The columns would then print narrower than the widths tableAt
  // returns, with their text on top of the lines that NametTagDocument draws between columns.
  const lastW = blockW - (natural - (cols.at(-1)?.w ?? 0)) - cols.length * spread;
  return { fs, blocks, blockW, stack, spare, spareW, eventW: eventW + spread, cols: cols.map((c, i) => ({ ...c, w: i === cols.length - 1 ? lastW : c.w + spread })) };
}

// The note under the by-event table saying that later rounds can add duties. With a larger
// TABLE_NOTE_GAP or TABLE_NOTE_FS, a four-event table on a horizontal card would have no room left for
// the note, and the note would not print.
export const TABLE_NOTE_GAP = 1.5;
const TABLE_NOTE_FS = 6;
const TABLE_NOTE_MIN_FS = 5;

// The note's font size, or null when the tag needs no note or has no room for one. `spare` is the
// height left under the table once the table's own size is chosen, so the note never shrinks the table.
function tableNoteFs(entry: NametTagEntry, panel: NametagPanel, spare: number): number | null {
  if (!entry.laterRounds || entry.dutyEvents.length === 0) return null;
  const fs = fitLineFs(textWidth(panel.labels.laterRounds, 1, false), nametagInnerW(panel.panelW) - KERN_SLACK, TABLE_NOTE_FS, TABLE_NOTE_MIN_FS);
  return spare >= TABLE_NOTE_GAP + fs * DUTY_LINE_HEIGHT ? fs : null;
}

/**
 * The by-event table as it prints, at the largest quarter point up to NAMETAG_DUTY_LABEL.fs that
 * fits the front panel. At equal size, one block wins over two, and unstacked cells over stacked.
 * `fits` is false when the table does not fit at DUTY_MIN_FS. The table then prints smaller than
 * DUTY_MIN_FS, because the panel would cut off its last events otherwise. `tooWide` says why it does
 * not fit: the columns are wider than the whole card at DUTY_MIN_FS, usually from a long stage name.
 * `noteFs` is the size of the note under the table, or null when none prints.
 */
export function nametagTableFit(entry: NametTagEntry, panel: NametagPanel) {
  const rows = dutyTableRows(entry, panel);
  const availH = dutyAvailH(entry, panel);
  const flat = measureTable(rows, panel, false);
  const stacked = measureTable(rows, panel, true);
  const tooWide = tableAt(stacked, panel, availH, DUTY_MIN_FS, 1).spareW < 0;
  for (let fs: number = NAMETAG_DUTY_LABEL.fs; fs > 1; fs -= 0.25)
    for (const blockCount of [1, 2])
      for (const measured of [flat, stacked]) {
        const table = tableAt(measured, panel, availH, fs, blockCount);
        if (table.spare >= 0 && table.spareW >= 0) return { ...table, availH, tooWide, fits: fs >= DUTY_MIN_FS, noteFs: tableNoteFs(entry, panel, table.spare) };
      }
  return { ...tableAt(stacked, panel, availH, 1, 1), availH, tooWide, fits: false, noteFs: null };
}

/**
 * Names on the tags whose front prints duties that do not fit it even at DUTY_MIN_FS, in the layout
 * the settings pick. `tooWide` tags have an item or a table column too long for the card, usually
 * from a long stage name. `crowded` tags have too many duties for the panel.
 */
export function overfullNametags(nametags: NametTagEntry[], settings: CompetitionSettings) {
  const panel = nametagPanel(settings);
  const crowded: string[] = [];
  const tooWide: string[] = [];
  for (const t of nametags) {
    if (!frontShowsDuties(t, panel)) continue;
    const fit = panel.dutyTable ? nametagTableFit(t, panel) : nametagDutyFit(t, panel);
    if (fit.tooWide) tooWide.push(t.name);
    else if (!fit.fits) crowded.push(t.name);
  }
  return { crowded, tooWide };
}
