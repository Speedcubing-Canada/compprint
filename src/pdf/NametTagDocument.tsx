import type { ReactNode } from 'react';
import { Document, Page, View, Text, Image, StyleSheet, Svg, Path } from '@react-pdf/renderer';
import type { Style } from '@react-pdf/types';
import { docMeta } from './docMeta';
import type { CompetitionSettings, LiveResultsMode } from '../types/settings';
import type { NametTagEntry, NametTagRole } from '../lib/wcif-parser';
import { EVENT_ICONS } from '../assets/events';
import { getNametTagStrings, type NametTagStrings } from '../lib/i18n';
import { qrPathData } from './qrPath';
import {
  NAMETAGS_PER_PAGE, NAMETAG_COMPACT as C, NAMETAG_CONFIGS, NAMETAG_H, NAMETAG_PANEL_BORDER,
  NAMETAG_COMP_NAME_FS, NAMETAG_LOGO_GAP, NAMETAG_LOGO_SMALL, NAMETAG_PANEL_PAD, ICON_GAP, nametagInnerW, eventIconsVisible, nametagIconSize, liveQrTarget, nametagCompactQrSize, nametagHPositions, nametagNameH,
  nametagTopSectionH, NAMETAG_DUTY_LABEL,
  PDF_FONT as FONT, PDF_FONT_BOLD as FONT_BOLD,
} from './layoutConstants';
import './fontSetup';
import { badgeFs, compactNametagName, compNameFs, compNameW, fitLineFs, nametagName, NAME_LINE_HEIGHT, textWidth } from './nameFit';
import {
  cellLines, DUTY_LINE_GAP, DUTY_LINE_HEIGHT, DUTY_ROW_GAP, dutyItemGap, dutyParts, dutyRows, frontShowsDuties,
  nametagDutyFit, nametagPanel, nametagTableFit, TABLE_BLOCK_GAP, TABLE_NOTE_GAP, TABLE_ROW_PAD, TABLE_TOP, tableColGap, tableHeadFs, type NametagPanel,
} from './nametagDuties';

// Not "WCA Live": that site is being retired, the registrant number outlives it.
const ID_PREFIX = 'ID: ';
const ID_GAP = '    ';
const BADGE_FS = 13;
const ID_FS = 13;
// Badge titles and the competition name never wrap, because the header and badge heights assume
// one line. A long title or name shrinks, then ellipsizes.
const ONE_LINE: Style = { maxLines: 1, textOverflow: 'ellipsis' };

// The WCA ID, then the registrant number in bold like scorecards. The line box keeps `maxFs`'s
// height when the text shrinks, so nothing under it moves.
function IdLine({ entry, maxFs, panelW, style }: {
  entry: NametTagEntry; maxFs: number; panelW: number; style: Style;
}) {
  const id = entry.competitorId === undefined ? '' : String(entry.competitorId);
  const plain = [entry.wcaId, id && ID_PREFIX].filter(Boolean).join(ID_GAP);
  const fontSize = fitLineFs(textWidth(plain, 1, false) + textWidth(id, 1, true), nametagInnerW(panelW), maxFs);
  return (
    <Text style={[style, { fontSize, lineHeight: (maxFs * 1.1) / fontSize }]}>
      {plain || ' '}
      {id && <Text style={{ fontFamily: FONT_BOLD }}>{id}</Text>}
    </Text>
  );
}


// Vertical layout: landscape page, 4 slots wide × 2 tall = 8 slots = 4 pairs.
//   Layout per page (persons A, B, C, D):
//     row 0: [Front_A] [Back_A] [Front_B] [Back_B]
//     row 1: [Front_C] [Back_C] [Front_D] [Back_D]
//
// Horizontal layout: portrait page, 2 slots wide × 4 tall = 8 slots = 4 pairs.
//   Layout per page (persons A, B, C, D):
//     row 0: [Front_A] [Back_A]
//     row 1: [Front_B] [Back_B]
//     row 2: [Front_C] [Back_C]
//     row 3: [Front_D] [Back_D]
//   Cards are landscape 86x55mm (NAMETAG_H), centred on the page, no rotation.

function panelPositions(cfg: { panelW: number; panelH: number; margin: number; gapH: number; gapV: number }) {
  const { panelW, panelH, margin, gapH, gapV } = cfg;
  const pos: { left: number; top: number }[] = [];
  for (let row = 0; row < 2; row++)
    for (let col = 0; col < 4; col++)
      pos.push({ left: margin + col * (panelW + gapH), top: margin + row * (panelH + gapV) });
  return pos;
}

function QrSvg({ url, size }: { url: string; size: number }) {
  const { d, modules } = qrPathData(url);
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${modules} ${modules}`}>
      <Path d={d} fill="black" />
    </Svg>
  );
}

const NBSP = ' ';

function badgeColors(role: NametTagRole) {
  if (role === 'delegate' || role === 'organizer' || role === 'staff')
    return { bg: '#343434', fg: 'white' };
  if (role === 'new-competitor')
    return { bg: '#A9A9A9', fg: 'black' };
  return { bg: '#DCDCDC', fg: 'black' };
}

// Each item is its own Text, so no dash artifacts. Items sit four spaces apart, as in the originals.
function DutyLines({ duties, fontSize }: { duties: string[]; fontSize: number }) {
  return (
    <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', rowGap: DUTY_LINE_GAP, columnGap: dutyItemGap(fontSize) }}>
      {duties.map((duty, i) => {
        const parts = dutyParts(duty);
        if (!parts) return <Text key={i} style={{ fontSize, lineHeight: DUTY_LINE_HEIGHT }}>{duty}</Text>;
        const event = parts.event.replace(/ /g, NBSP);
        const group = parts.groups.replace(/ /g, NBSP);
        return (
          <Text key={i} style={{ fontSize, lineHeight: DUTY_LINE_HEIGHT }}>
            <Text style={{ fontFamily: FONT }}>{event + NBSP}</Text>
            <Text style={{ fontFamily: FONT_BOLD }}>{group}</Text>
          </Text>
        );
      })}
    </View>
  );
}

function DutyRows({ entry, panel }: { entry: NametTagEntry; panel: NametagPanel }) {
  const { fs } = nametagDutyFit(entry, panel);
  return (
    <View style={s.dutiesSection}>
      {dutyRows(entry).map(({ kind, duties }) => (
        <View key={kind} style={s.dutyRow}>
          <Text style={[s.dutyLabel, { fontSize: fs, lineHeight: DUTY_LINE_HEIGHT }]}>{panel.labels[kind]}</Text>
          <DutyLines duties={duties} fontSize={fs} />
        </View>
      ))}
    </View>
  );
}

function DutyTable({ entry, panel }: { entry: NametTagEntry; panel: NametagPanel }) {
  const { fs, blocks, blockW, eventW, cols, stack, noteFs } = nametagTableFit(entry, panel);
  const text: Style = { fontSize: fs, lineHeight: DUTY_LINE_HEIGHT };
  // A column's width includes the gap before the next column. Without this padding, text would be centred
  // to the right of the middle between the two column lines. The last column has no gap after it.
  const cell = (col: number): Style => ({ width: cols[col]!.w, paddingRight: col < cols.length - 1 ? tableColGap(fs) : 0, textAlign: 'center' });
  const dividerX = (col: number) => cols.slice(0, col).reduce((x, c) => x + c.w, eventW) - (tableColGap(fs) + TABLE_DIVIDER) / 2;
  return (
    <>
      <View style={s.dutyTable}>
        {blocks.map((rows, i) => (
          <View key={i} style={{ width: blockW }}>
            <View style={s.tableHead}>
              <View style={{ width: eventW }} />
              {cols.map((c, col) => <Text key={c.kind} style={[text, cell(col), { fontSize: tableHeadFs(fs) }]}>{c.label}</Text>)}
            </View>
            {rows.map(({ event, breakBefore, cells }, row) => (
              <View key={event} style={[s.tableRow, row % 2 === 0 ? s.tableStripe : {}]}>
                <Text style={[text, { width: eventW }]}>{event}</Text>
                {cols.map((c, col) => (
                  // One Text per line: react-pdf counts a "\n" as part of the line's width, so a line that
                  // just fits its column would wrap.
                  <View key={c.kind} style={cell(col)}>
                    {cellLines(cells[c.kind], stack).map((line, j) => <Text key={j} style={[text, { fontFamily: FONT_BOLD }]}>{line}</Text>)}
                  </View>
                ))}
                {breakBefore && <View style={s.tableBreak} />}
              </View>
            ))}
            {cols.map((c, col) => <View key={c.kind} style={[s.tableDivider, { left: dividerX(col) }]} />)}
          </View>
        ))}
      </View>
      {noteFs && <Text style={[s.tableNote, { fontSize: noteFs }]}>{panel.labels.laterRounds}</Text>}
    </>
  );
}

// Shared top section
// logoMode:
//   'hidden'    → comp name text only
//   'with-name' → small logo + comp name text side-by-side
//   'logo-only' → large logo centred, no comp name text
function PanelTop({ entry, panel, compName, titleText, showEvents = true }: {
  entry: NametTagEntry; panel: NametagPanel; compName: string; titleText: string; showEvents?: boolean;
}) {
  const { panelW, logoMode, logoDataUrl, compact } = panel;
  const { bg, fg } = badgeColors(entry.role);
  const c: Partial<typeof sc> = compact ? sc : {};
  const name = compact
    ? compactNametagName(entry.name, panelW)
    : nametagName(entry.name, panelW, nametagNameH(logoMode));
  const icons = entry.events.filter(evId => EVENT_ICONS[evId]);
  const iconSz = nametagIconSize(panelW, icons.length, compact);
  const titleFs = badgeFs(titleText, panelW, compact ? C.badgeFs : BADGE_FS);
  const withLogo = logoMode === 'with-name' && !!logoDataUrl;
  const logoW = withLogo ? (compact ? C.logoSmall : NAMETAG_LOGO_SMALL) : 0;
  const compFs = compNameFs(compName, panelW, logoW, compact ? C.compNameFs : NAMETAG_COMP_NAME_FS);

  // Compact tags top-pack and never shrink, so the role badge lands at the same Y on front and
  // back and the two align across the pair. Event icons follow the badge, so hiding them on the
  // QR side does not move it.
  return (
    <View style={compact ? { flexShrink: 0, flexDirection: 'column' } : { height: nametagTopSectionH(logoMode), flexDirection: 'column' }}>
      {logoMode === 'logo-only' && logoDataUrl ? (
        <Image src={logoDataUrl} style={[s.logoLarge, c.logoLarge]} />
      ) : withLogo ? (
        <View style={s.logoHeaderRow}>
          <Image src={logoDataUrl} style={[s.logoSmall, c.logoSmall]} />
          {/* Without maxWidth the ellipsis cuts at the panel's full inner width, not the width left
              beside the logo, so a name too long even at compNameFs's 5pt floor runs past the card edge. */}
          <Text style={[s.compName, ONE_LINE, { marginBottom: 0, fontSize: compFs, maxWidth: compNameW(panelW, logoW) }]}>{compName}</Text>
        </View>
      ) : (
        <Text style={[s.compName, c.compName, ONE_LINE, { fontSize: compFs }]}>{compName}</Text>
      )}
      <Text style={[s.name, c.name, { fontSize: name.fontSize, lineHeight: NAME_LINE_HEIGHT }]}>{name.text}</Text>
      {!compact && <View style={{ flex: 1 }} />}
      <View style={[s.badge, c.badge, { backgroundColor: bg }]}>
        <Text style={[s.badgeText, c.badgeText, ONE_LINE, { color: fg, fontSize: titleFs }]}>{titleText}</Text>
      </View>
      {showEvents && (
        <View style={[s.iconsRow, c.iconsRow]}>
          {icons.map(evId => <Image key={evId} src={EVENT_ICONS[evId]} style={{ width: iconSz, height: iconSz, marginHorizontal: ICON_GAP }} />)}
        </View>
      )}
      {!compact && <IdLine entry={entry} maxFs={ID_FS} panelW={panelW} style={s.wcaId} />}
    </View>
  );
}

// Threads through both panels untouched; only QrSection reads any of it.
interface QrConfig {
  mode: LiveResultsMode;
  competitionId: string;
  wcaLiveId: string | null;
  wcaLivePersonIds: Record<number, string> | null;
}

// Compact: the WCA ID sits centred between badge and the bottom-pinned QR codes. No ID still
// keeps the gap, so a QR front lines up with its back.
function QrSection({ entry, qr, qrSize, strings, compact = false }: {
  entry: NametTagEntry; qr: QrConfig; qrSize: number; strings: NametTagStrings;
  compact?: boolean;
}) {
  const cgComp = `https://www.competitiongroups.com/competitions/${qr.competitionId}`;
  const cgUrl = entry.blank || entry.nonCompeting ? cgComp : `${cgComp}/persons/${entry.registrantId}`;

  const codes = (
    <View style={compact ? sc.qrRow : s.qrSection}>
      <View style={[s.qrCol, compact ? sc.qrCol : {}]}>
        <QrSvg url={cgUrl} size={qrSize} />
        <Text style={s.qrLabel}>{strings.qrSchedule}</Text>
      </View>
      <View style={[s.qrCol, compact ? sc.qrCol : {}]}>
        <QrSvg url={liveQrTarget(qr, entry)} size={qrSize} />
        <Text style={s.qrLabel}>{strings.qrResults}</Text>
      </View>
    </View>
  );
  if (!compact) return codes;
  return (
    <>
      <View style={sc.idSlot}><IdLine entry={entry} maxFs={C.idFs} panelW={NAMETAG_H.panelW} style={sc.wcaId} /></View>
      {codes}
    </>
  );
}

// One card at its grid position; border, padding and content live on this View.
function PanelFrame({ pos, panel, children }: {
  pos: { left: number; top: number }; panel: NametagPanel; children: ReactNode;
}) {
  return (
    <View style={[s.panel, { position: 'absolute', left: pos.left, top: pos.top, width: panel.panelW, height: panel.panelH }]}>
      {children}
    </View>
  );
}

function FrontPanel({ entry, panel, pos, compName, qr, qrSize }: {
  entry: NametTagEntry; panel: NametagPanel;
  pos: { left: number; top: number }; compName: string;
  qr: QrConfig; qrSize: number;
}) {
  if (!frontShowsDuties(entry, panel)) {
    return <QrPanel entry={entry} panel={panel} pos={pos} compName={compName} titleText={entry.titleFront} qr={qr} qrSize={qrSize} strings={panel.labels} />;
  }

  return (
    <PanelFrame pos={pos} panel={panel}>
      <PanelTop entry={entry} panel={panel} compName={compName} titleText={entry.titleFront} />
      {panel.dutyTable ? <DutyTable entry={entry} panel={panel} /> : <DutyRows entry={entry} panel={panel} />}
    </PanelFrame>
  );
}

function QrPanel({ entry, panel, pos, compName, titleText, qr, qrSize, strings }: {
  entry: NametTagEntry; panel: NametagPanel;
  pos: { left: number; top: number }; compName: string; titleText: string;
  qr: QrConfig; qrSize: number;
  strings: NametTagStrings;
}) {
  return (
    <PanelFrame pos={pos} panel={panel}>
      <PanelTop entry={entry} panel={panel} compName={compName} titleText={titleText} showEvents={eventIconsVisible({ isQrSide: true, compact: panel.compact })} />
      <QrSection entry={entry} qr={qr} qrSize={qrSize} strings={strings} compact={panel.compact} />
    </PanelFrame>
  );
}

// Width in points of the grey line between two columns. A thinner line is narrower than one pixel on most
// screens, and PDF viewers then leave out some of the column lines.
const TABLE_DIVIDER = 0.75;
const TABLE_BREAK = 1.2;
// How far a row's grey shading extends past the row's text on each side, in points. Without this
// margin, the event names would touch the edge of the shading.
const STRIPE_BLEED = 2;

const s = StyleSheet.create({
  panel: {
    border: `${NAMETAG_PANEL_BORDER}pt solid black`, borderRadius: 6,
    paddingHorizontal: NAMETAG_PANEL_PAD, paddingTop: C.padTop, paddingBottom: C.padBottom,
    fontFamily: FONT, overflow: 'hidden', backgroundColor: '#ffffff',
    flexDirection: 'column',
  },
  logoHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 3, gap: NAMETAG_LOGO_GAP },
  logoSmall:  { width: NAMETAG_LOGO_SMALL, height: NAMETAG_LOGO_SMALL, objectFit: 'contain' },
  logoLarge:  { height: 28, objectFit: 'contain', alignSelf: 'center', marginBottom: 4 },
  compName:   { fontSize: NAMETAG_COMP_NAME_FS, textAlign: 'center', color: '#333', marginBottom: 4, fontFamily: FONT },
  name:       { textAlign: 'center', fontFamily: FONT, marginBottom: 6 },
  badge:      { borderRadius: 2, height: 22, justifyContent: 'center', marginBottom: 4 },
  badgeText:  { fontSize: BADGE_FS, textAlign: 'center', fontFamily: FONT_BOLD },
  iconsRow:   { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 5, marginBottom: 3 },
  wcaId:      { fontSize: ID_FS, textAlign: 'center', marginBottom: 4, color: '#222', fontFamily: FONT },
  dutiesSection: { flexDirection: 'column', flex: 1, rowGap: DUTY_ROW_GAP, justifyContent: 'space-evenly' },
  dutyRow:    { flexDirection: 'row', alignItems: 'flex-start' },
  dutyLabel:  { fontFamily: FONT_BOLD, width: NAMETAG_DUTY_LABEL.w, flexShrink: 0 },
  dutyTable:  { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: TABLE_BLOCK_GAP, paddingTop: TABLE_TOP },
  tableHead:  { flexDirection: 'row', paddingBottom: TABLE_ROW_PAD },
  tableRow:   { flexDirection: 'row', paddingVertical: TABLE_ROW_PAD / 2, marginHorizontal: -STRIPE_BLEED, paddingHorizontal: STRIPE_BLEED },
  tableStripe: { backgroundColor: '#EEEEEE' },
  // The line between days and at lunch. Keep the absolute position: a border would make the row taller
  // than nametagTableFit computes, and a full table could overflow the card.
  tableBreak: { position: 'absolute', top: -TABLE_BREAK / 2, left: 0, right: 0, height: TABLE_BREAK, backgroundColor: '#444' },
  tableNote:  { flexShrink: 0, marginTop: TABLE_NOTE_GAP, lineHeight: DUTY_LINE_HEIGHT, textAlign: 'center', color: '#444' },
  tableDivider: { position: 'absolute', top: 0, bottom: 0, width: TABLE_DIVIDER, backgroundColor: '#bbb' },
  qrSection:  { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 14 },
  qrCol:      { flexDirection: 'column', alignItems: 'center' },
  qrLabel:    { fontSize: C.labelFs, textAlign: 'center', color: '#444', marginTop: C.labelGap },
});

// Horizontal overrides, from the table the QR budget adds up.
const sc = StyleSheet.create({
  compName:   { fontSize: C.compNameFs, marginBottom: C.gap },
  name:       { marginBottom: C.gap },
  logoSmall:  { width: C.logoSmall, height: C.logoSmall },
  logoLarge:  { height: C.logoLarge, marginBottom: C.gap },
  badge:      { height: C.badgeH, marginBottom: 0 },
  badgeText:  { fontSize: C.badgeFs },
  iconsRow:   { marginTop: C.gap, marginBottom: C.iconsBottom },
  idSlot:     { flex: 1, justifyContent: 'center', paddingVertical: C.idClear },
  wcaId:      { fontSize: C.idFs, textAlign: 'center', color: '#222', fontFamily: FONT },
  qrRow:      { flexShrink: 0, flexDirection: 'row', justifyContent: 'center' },
  qrCol:      { width: C.qrPitch },
});

interface Props {
  nametags: NametTagEntry[];
  settings: CompetitionSettings;
}

export function NametTagDocument({ nametags, settings }: Props) {
  const panel = nametagPanel(settings);
  const { compact: horizontal, logoMode } = panel;
  const { competitionId, competitionName } = settings;
  const qr: QrConfig = {
    mode: settings.liveResultsMode,
    competitionId,
    wcaLiveId: settings.wcaLiveId,
    wcaLivePersonIds: settings.wcaLivePersonIds,
  };

  // The back is printed in the secondary language, like its title.
  const backStrings = getNametTagStrings(settings.secondaryLanguage ?? settings.language);

  const { pos, orientation, qrSize } = horizontal
    ? { pos: nametagHPositions(settings.paperFormat), orientation: 'portrait' as const, qrSize: nametagCompactQrSize(logoMode) }
    : { pos: panelPositions(NAMETAG_CONFIGS[settings.paperFormat]), orientation: 'landscape' as const, qrSize: logoMode === 'logo-only' ? 65 : 75 };
  const pages: NametTagEntry[][] = [];
  for (let i = 0; i < nametags.length; i += NAMETAGS_PER_PAGE) pages.push(nametags.slice(i, i + NAMETAGS_PER_PAGE));

  return (
    <Document {...docMeta(competitionName, 'Name Tags')}>
      {pages.map((page, pi) => (
        <Page key={pi} size={settings.paperFormat} orientation={orientation} style={{ backgroundColor: '#ffffff' }}>
          {page.flatMap((entry, ei) => {
            const frontPos = pos[ei * 2];
            const backPos  = pos[ei * 2 + 1];
            if (!frontPos || !backPos) return [];
            return [
              <FrontPanel
                key={`f${ei}`} entry={entry} panel={panel} pos={frontPos}
                compName={competitionName}
                qr={qr} qrSize={qrSize}
              />,
              <QrPanel
                key={`b${ei}`} entry={entry} panel={panel} pos={backPos}
                compName={competitionName} titleText={entry.titleBack}
                qr={qr} qrSize={qrSize} strings={backStrings}
              />,
            ];
          })}
        </Page>
      ))}
    </Document>
  );
}
