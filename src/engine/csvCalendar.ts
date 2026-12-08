// Section 2: Data Input, Delimiter Auto-Detection, Column Mapping, Date/Interval Parsing,
// Business Calendar & Overnight Window Assignment, Data Quality (DQ), and Volume Reconciliation.

import { AppConfig, DemoDatasetSpec } from './config';

export interface ColumnMapping {
  date: string;
  interval: string;
  vol: string;
  aht: string;
  segment: string; // '' if absent
}

export interface ParsedRawCsv {
  delimiter: string;
  headers: string[];
  rows: string[][];
  detectedMapping: ColumnMapping;
}

export interface DqIssue {
  rowNumber: number; // 1-based CSV row (header = 1, data starts 2; or 0 for missing interval summary)
  rule: string;
  detail: string;
  action: 'Error (skipped)' | 'Excluded (closed day)' | 'Excluded (outside window)' | 'Merged (duplicate)' | 'Error (duplicate)' | 'Filled (0 vol)';
  volume: number;
}

export interface WindowInstance {
  windowIndex: number;
  dateStr: string;      // Opening calendar date YYYY-MM-DD
  displayDate: string;  // DD/MM/YYYY
  weekday: number;      // 0..6 of opening date
  weekdayLabel: string;
  openMin: number;      // e.g. 480 (08:00) or 1320 (22:00)
  closeMin: number;     // > openMin in continuous window timeline, e.g. 1200 (20:00) or 1800 (30:00 for 06:00 next day)
  isOvernight: boolean;
  slotCount: number;
  hasVolume: boolean;
  slotVol: number[];
  slotAht: number[];
}

export interface ProcessedDemand {
  valid: boolean;
  fatalError?: string;
  availableSegments: string[];
  selectedSegment: string;
  windows: WindowInstance[];
  openDays: number;
  slotsPerDay: number;
  slotSeconds: number;
  totalRowsRead: number;
  rowsUsed: number;
  rowsErrored: number;
  rowsExcludedClosed: number;
  rowsExcludedWindow: number;
  rowsDuplicated: number;
  missingIntervalsFilled: number;
  fileVolume: number;      // Total valid numeric volume in file (after segment filter if single segment? Also track all-file volume)
  allFileVolume: number;   // Raw sum of valid numeric Vol across entire file
  usedVolume: number;      // Simulated in-window volume
  excludedVolumeClosed: number;
  excludedVolumeOutside: number;
  excludedVolumeSegment: number;
  totalWorkloadSeconds: number;
  totalWorkloadHours: number;
  dqIssues: DqIssue[];
  calendarWarnings: string[];
}

export function detectDelimiter(text: string, candidates: string[]): string {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r\n|\n|\r/).filter((l) => l.trim().length > 0).slice(0, 10);
  if (lines.length === 0) return candidates[0] || ',';
  let bestDelim = candidates[0] || ',';
  let bestScore = -1;
  for (const delim of candidates) {
    const counts = lines.map((line) => splitCsvLine(line, delim).length);
    const minCols = Math.min(...counts);
    const maxCols = Math.max(...counts);
    if (minCols >= 2) {
      const consistency = minCols === maxCols ? minCols * 100 : minCols * 10;
      if (consistency > bestScore) {
        bestScore = consistency;
        bestDelim = delim;
      }
    }
  }
  return bestDelim;
}

export function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delim) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseRawCsv(text: string, cfg: AppConfig): ParsedRawCsv {
  const clean = text.replace(/^\uFEFF/, '');
  const delim = detectDelimiter(clean, cfg.input.delimiters);
  const rawLines = clean.split(/\r\n|\n|\r/);
  const parsedRows: string[][] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (!trimmed) continue;
    parsedRows.push(splitCsvLine(rawLines[i], delim));
  }
  if (parsedRows.length === 0) {
    return {
      delimiter: delim,
      headers: [],
      rows: [],
      detectedMapping: { date: '', interval: '', vol: '', aht: '', segment: '' },
    };
  }
  const headers = parsedRows[0].map((h) => h.trim());
  const rows = parsedRows.slice(1);
  const detectedMapping = autoMapColumns(headers, cfg.input.columnAliases);
  return { delimiter: delim, headers, rows, detectedMapping };
}

export function autoMapColumns(
  headers: string[],
  aliases: AppConfig['input']['columnAliases']
): ColumnMapping {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9_]/g, '');
  const findCol = (aliasList: string[]): string => {
    for (const h of headers) {
      const nh = norm(h);
      if (aliasList.some((a) => norm(a) === nh)) return h;
    }
    for (const h of headers) {
      const nh = norm(h);
      if (aliasList.some((a) => nh.includes(norm(a)))) return h;
    }
    return '';
  };
  return {
    date: findCol(aliases.date),
    interval: findCol(aliases.interval),
    vol: findCol(aliases.vol),
    aht: findCol(aliases.aht),
    segment: findCol(aliases.segment),
  };
}

export function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return false;
  const daysInMonth = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d <= daysInMonth[m - 1];
}

export function parseDateString(
  raw: string,
  format: AppConfig['input']['dateFormat'],
  allowExcelSerial: boolean
): { iso: string; display: string; dayNum: number; weekday: number } | null {
  const s = raw.trim();
  if (!s) return null;

  // Excel serial date check
  if (/^\d+(\.\d+)?$/.test(s)) {
    if (!allowExcelSerial) return null;
    const serial = Math.floor(Number(s));
    if (serial < 1 || serial > 100000) return null;
    // Excel epoch: 25569 = 1970-01-01 (accounts for 1900 leap year bug for serial >= 60)
    const utcMs = (serial - 25569) * 86400000;
    const dt = new Date(utcMs);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    if (!isValidCalendarDate(y, m, d)) return null;
    return formatDateTuple(y, m, d);
  }

  let y = 0;
  let m = 0;
  let d = 0;
  const parts = s.split(/[\/\-]/);
  if (parts.length !== 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  const [p0, p1, p2] = parts.map((p) => Number(p));

  if (format === 'DD/MM/YYYY' || format === 'DD-MM-YYYY') {
    d = p0;
    m = p1;
    y = p2;
  } else if (format === 'MM/DD/YYYY') {
    m = p0;
    d = p1;
    y = p2;
  } else {
    // YYYY-MM-DD or YYYY/MM/DD
    y = p0;
    m = p1;
    d = p2;
  }

  if (!isValidCalendarDate(y, m, d)) return null;
  return formatDateTuple(y, m, d);
}

export function formatDateTuple(y: number, m: number, d: number): {
  iso: string;
  display: string;
  dayNum: number;
  weekday: number;
} {
  const pad2 = (n: number) => (n < 10 ? '0' + n : String(n));
  const iso = `${y}-${pad2(m)}-${pad2(d)}`;
  const display = `${pad2(d)}/${pad2(m)}/${y}`;
  const utcMs = Date.UTC(y, m - 1, d);
  const dayNum = Math.floor(utcMs / 86400000);
  const weekday = new Date(utcMs).getUTCDay(); // 0=Sun..6=Sat
  return { iso, display, dayNum, weekday };
}

export function dayNumToTuple(dayNum: number): {
  iso: string;
  display: string;
  dayNum: number;
  weekday: number;
} {
  const dt = new Date(dayNum * 86400000);
  return formatDateTuple(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function parseTimeHHMM(raw: string, allow2400 = false): number | null {
  const s = raw.trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (allow2400 && hh === 24 && mm === 0) return 1440;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

export function formatMinHHMM(min: number): string {
  const mNorm = ((min % 1440) + 1440) % 1440;
  const hh = Math.floor(mNorm / 60);
  const mm = mNorm % 60;
  return `${hh < 10 ? '0' + hh : hh}:${mm < 10 ? '0' + mm : mm}`;
}

export function formatTimeSecHMS(sec: number): string {
  const totalSec = Math.max(0, sec);
  const dayOffset = Math.floor(totalSec / 86400);
  const rem = totalSec - dayOffset * 86400;
  const hh = Math.floor(rem / 3600);
  const mm = Math.floor((rem - hh * 3600) / 60);
  const ss = rem - hh * 3600 - mm * 60;
  const pad2 = (n: number) => (n < 10 ? '0' + n : String(n));
  const ssStr = Number.isInteger(ss) ? pad2(ss) : ss.toFixed(1).padStart(4, '0');
  return `${pad2(hh)}:${pad2(mm)}:${ssStr}`;
}

export function parseIntervalStartMinutes(raw: string, slotMinutes: number): number | null {
  const s = raw.trim();
  if (!s) return null;

  let startMin: number | null = null;

  // Format: 15:00-15:30 or 15:00 - 15:30
  if (s.includes('-')) {
    const left = s.split('-')[0].trim();
    startMin = parseTimeHHMM(left, false);
  } else if (s.includes(':')) {
    // Format: 15:00 or 15:00:00
    const parts = s.split(':');
    if (parts.length >= 2 && /^\d{1,2}$/.test(parts[0]) && /^\d{2}$/.test(parts[1])) {
      const hh = Number(parts[0]);
      const mm = Number(parts[1]);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        startMin = hh * 60 + mm;
      }
    }
  } else if (/^\d{3,4}$/.test(s)) {
    // Format: 1500 or 800
    const padded = s.padStart(4, '0');
    const hh = Number(padded.slice(0, 2));
    const mm = Number(padded.slice(2, 4));
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      startMin = hh * 60 + mm;
    }
  } else if (/^0?\.\d+$/.test(s) || s === '0') {
    // Excel day fraction [0, 1)
    const frac = Number(s);
    if (!isNaN(frac) && frac >= 0 && frac < 1) {
      startMin = Math.round(frac * 1440);
      if (startMin === 1440) startMin = 0;
    }
  }

  if (startMin === null) return null;
  if (startMin % slotMinutes !== 0) return null;
  return startMin;
}

export function processDemandData(
  raw: ParsedRawCsv,
  mapping: ColumnMapping,
  selectedSegment: string,
  cfg: AppConfig
): ProcessedDemand {
  const slotMin = cfg.slotMinutes;
  const slotSeconds = slotMin * 60;
  const slotsPerDay = Math.round(1440 / slotMin);

  const emptyResult = (fatalError: string): ProcessedDemand => ({
    valid: false,
    fatalError,
    availableSegments: [],
    selectedSegment,
    windows: [],
    openDays: 0,
    slotsPerDay,
    slotSeconds,
    totalRowsRead: raw.rows.length,
    rowsUsed: 0,
    rowsErrored: 0,
    rowsExcludedClosed: 0,
    rowsExcludedWindow: 0,
    rowsDuplicated: 0,
    missingIntervalsFilled: 0,
    fileVolume: 0,
    allFileVolume: 0,
    usedVolume: 0,
    excludedVolumeClosed: 0,
    excludedVolumeOutside: 0,
    excludedVolumeSegment: 0,
    totalWorkloadSeconds: 0,
    totalWorkloadHours: 0,
    dqIssues: [],
    calendarWarnings: [],
  });

  if (!raw.headers.length) return emptyResult('No CSV headers found.');
  const idxDate = raw.headers.indexOf(mapping.date);
  const idxInt = raw.headers.indexOf(mapping.interval);
  const idxVol = raw.headers.indexOf(mapping.vol);
  const idxAht = raw.headers.indexOf(mapping.aht);
  const idxSeg = mapping.segment ? raw.headers.indexOf(mapping.segment) : -1;

  if (idxDate < 0 || idxInt < 0 || idxVol < 0 || idxAht < 0) {
    return emptyResult('Please map all required columns: Date, Interval, Vol, and AHT.');
  }

  // Validate calendar rules
  const calendarWarnings: string[] = [];
  const weekdayMap = new Map<number, { open: boolean; openMin: number; closeMin: number; isOvernight: boolean; label: string }>();
  for (const w of cfg.calendar.weekdays) {
    const om = parseTimeHHMM(w.openTime, false);
    const cm = parseTimeHHMM(w.closeTime, true);
    if (om === null || cm === null || om % slotMin !== 0 || cm % slotMin !== 0) {
      calendarWarnings.push(`${w.label}: Open/Close times must align to ${slotMin}-minute slot boundaries.`);
    }
    const openMin = om ?? 0;
    let closeMin = cm ?? 1440;
    const isOvernight = closeMin <= openMin;
    if (isOvernight) {
      closeMin += 1440;
    }
    weekdayMap.set(w.weekday, {
      open: w.open,
      openMin,
      closeMin,
      isOvernight,
      label: w.label,
    });
  }
  if (calendarWarnings.length > 0) {
    return emptyResult(calendarWarnings[0]);
  }

  const dqIssues: DqIssue[] = [];
  const segmentSet = new Set<string>();

  interface ValidRow {
    csvRow: number;
    dayNum: number;
    iso: string;
    display: string;
    weekday: number;
    slotMinStart: number;
    vol: number;
    ahtSec: number;
    segment: string;
  }

  const validRows: ValidRow[] = [];
  let rowsErrored = 0;
  let allFileVolume = 0;

  for (let i = 0; i < raw.rows.length; i++) {
    const r = raw.rows[i];
    const csvRow = i + 2;
    const rawDate = (r[idxDate] ?? '').trim();
    const rawInt = (r[idxInt] ?? '').trim();
    const rawVol = (r[idxVol] ?? '').trim();
    const rawAht = (r[idxAht] ?? '').trim();
    const rawSeg = idxSeg >= 0 ? (r[idxSeg] ?? '').trim() : '';

    const dt = parseDateString(rawDate, cfg.input.dateFormat, cfg.input.allowExcelSerialDate);
    if (!dt) {
      rowsErrored++;
      dqIssues.push({ rowNumber: csvRow, rule: 'Bad Date', detail: `Invalid date "${rawDate}" for format ${cfg.input.dateFormat}`, action: 'Error (skipped)', volume: 0 });
      continue;
    }

    const sm = parseIntervalStartMinutes(rawInt, slotMin);
    if (sm === null) {
      rowsErrored++;
      dqIssues.push({ rowNumber: csvRow, rule: 'Bad Interval', detail: `Invalid or non-${slotMin}m aligned interval "${rawInt}"`, action: 'Error (skipped)', volume: 0 });
      continue;
    }

    if (rawVol === '' || isNaN(Number(rawVol))) {
      rowsErrored++;
      dqIssues.push({ rowNumber: csvRow, rule: 'Non-numeric Vol', detail: `Vol="${rawVol}"`, action: 'Error (skipped)', volume: 0 });
      continue;
    }
    const vol = Number(rawVol);

    if (rawAht === '' || isNaN(Number(rawAht))) {
      rowsErrored++;
      dqIssues.push({ rowNumber: csvRow, rule: 'Non-numeric AHT', detail: `AHT="${rawAht}"`, action: 'Error (skipped)', volume: 0 });
      continue;
    }
    const ahtRaw = Number(rawAht);
    const ahtSec = cfg.input.ahtUnit === 'minutes' ? ahtRaw * 60 : ahtRaw;

    if (vol < 0 || ahtSec < 0) {
      rowsErrored++;
      dqIssues.push({ rowNumber: csvRow, rule: 'Negative Value', detail: `Vol=${vol}, AHT=${ahtSec}s`, action: 'Error (skipped)', volume: Math.max(0, vol) });
      continue;
    }

    if (vol > 0 && ahtSec <= 0) {
      rowsErrored++;
      dqIssues.push({ rowNumber: csvRow, rule: 'Zero AHT with Vol > 0', detail: `Vol=${vol}, AHT=${ahtSec}s`, action: 'Error (skipped)', volume: vol });
      continue;
    }

    allFileVolume += vol;
    if (rawSeg) segmentSet.add(rawSeg);

    validRows.push({
      csvRow,
      dayNum: dt.dayNum,
      iso: dt.iso,
      display: dt.display,
      weekday: dt.weekday,
      slotMinStart: sm,
      vol,
      ahtSec,
      segment: rawSeg || 'Default',
    });
  }

  const availableSegments = Array.from(segmentSet).sort();
  const effectiveSeg =
    availableSegments.length <= 1
      ? '__ALL__'
      : selectedSegment && (selectedSegment === '__ALL__' || availableSegments.includes(selectedSegment))
      ? selectedSegment
      : '__ALL__';

  let excludedVolumeSegment = 0;
  const segFilteredRows: ValidRow[] = [];
  for (const row of validRows) {
    if (effectiveSeg !== '__ALL__' && row.segment !== effectiveSeg) {
      excludedVolumeSegment += row.vol;
    } else {
      segFilteredRows.push(row);
    }
  }

  const fileVolume = allFileVolume - excludedVolumeSegment;

  if (segFilteredRows.length === 0) {
    return {
      ...emptyResult('No valid rows remain after validation and segment filtering.'),
      availableSegments,
      selectedSegment: effectiveSeg,
      rowsErrored,
      allFileVolume,
      fileVolume,
      excludedVolumeSegment,
      dqIssues,
    };
  }

  // Deduplicate by (iso, slotMinStart, segment when not merged or always merge across selected segment)
  // Section 2: duplicate (date, interval, segment) rows (policy in config: sum / keep last / error)
  const dedupMap = new Map<string, ValidRow>();
  let rowsDuplicated = 0;
  for (const row of segFilteredRows) {
    const key = `${row.dayNum}|${row.slotMinStart}|${effectiveSeg === '__ALL__' ? '__MERGED__' : row.segment}`;
    // Wait: check if exact (date, interval, segment) duplicate vs merging multiple segments
    const exactSegKey = `${row.dayNum}|${row.slotMinStart}|${row.segment}`;
    const existingExact = dedupMap.get(exactSegKey);
    if (existingExact) {
      rowsDuplicated++;
      if (cfg.input.duplicatePolicy === 'error') {
        rowsErrored++;
        dqIssues.push({
          rowNumber: row.csvRow,
          rule: 'Duplicate Row',
          detail: `Duplicate (${row.display}, ${formatMinHHMM(row.slotMinStart)}, ${row.segment})`,
          action: 'Error (duplicate)',
          volume: row.vol,
        });
        continue;
      } else if (cfg.input.duplicatePolicy === 'keep_last') {
        dqIssues.push({
          rowNumber: row.csvRow,
          rule: 'Duplicate Row',
          detail: `Replaced earlier row for (${row.display}, ${formatMinHHMM(row.slotMinStart)})`,
          action: 'Merged (duplicate)',
          volume: row.vol,
        });
        dedupMap.set(exactSegKey, { ...row });
      } else {
        // sum + volume-weighted AHT
        const totVol = existingExact.vol + row.vol;
        const weightedAht =
          totVol > 0 ? (existingExact.vol * existingExact.ahtSec + row.vol * row.ahtSec) / totVol : existingExact.ahtSec;
        dqIssues.push({
          rowNumber: row.csvRow,
          rule: 'Duplicate Row',
          detail: `Summed into (${row.display}, ${formatMinHHMM(row.slotMinStart)}): +${row.vol}`,
          action: 'Merged (duplicate)',
          volume: row.vol,
        });
        existingExact.vol = totVol;
        existingExact.ahtSec = weightedAht;
      }
    } else {
      dedupMap.set(exactSegKey, { ...row });
    }
    void key;
  }

  // Merge segments if "All merged"
  const slotMap = new Map<string, ValidRow>();
  for (const row of dedupMap.values()) {
    const key = `${row.dayNum}|${row.slotMinStart}`;
    const prev = slotMap.get(key);
    if (!prev) {
      slotMap.set(key, { ...row });
    } else {
      const totVol = prev.vol + row.vol;
      prev.ahtSec = totVol > 0 ? (prev.vol * prev.ahtSec + row.vol * row.ahtSec) / totVol : prev.ahtSec;
      prev.vol = totVol;
    }
  }

  // Determine calendar date span from file [minDayNum, maxDayNum]
  let minDayNum = Infinity;
  let maxDayNum = -Infinity;
  for (const row of segFilteredRows) {
    if (row.dayNum < minDayNum) minDayNum = row.dayNum;
    if (row.dayNum > maxDayNum) maxDayNum = row.dayNum;
  }

  // Map each row to its window instance (supporting overnight windows)
  // For an overnight window on date D (close > 1440), rows on D with slot >= openMin
  // and rows on D+1 with slot < closeMin - 1440 belong to D's window instance!
  let rowsUsed = 0;
  let rowsExcludedClosed = 0;
  let rowsExcludedWindow = 0;
  let usedVolume = 0;
  let excludedVolumeClosed = 0;
  let excludedVolumeOutside = 0;
  let totalWorkloadSeconds = 0;

  // Build candidate window instances for every open weekday in [minDayNum - 1 .. maxDayNum]
  // Note: check minDayNum - 1 only if an after-midnight row on minDayNum belongs to minDayNum-1
  const windowByOpenDay = new Map<number, WindowInstance>();
  const ensureWindowInstance = (openDayNum: number): WindowInstance | null => {
    const existing = windowByOpenDay.get(openDayNum);
    if (existing) return existing;
    const tuple = dayNumToTuple(openDayNum);
    const wCfg = weekdayMap.get(tuple.weekday)!;
    if (!wCfg.open) return null;
    const slotCount = Math.round((wCfg.closeMin - wCfg.openMin) / slotMin);
    const inst: WindowInstance = {
      windowIndex: -1,
      dateStr: tuple.iso,
      displayDate: tuple.display,
      weekday: tuple.weekday,
      weekdayLabel: wCfg.label,
      openMin: wCfg.openMin,
      closeMin: wCfg.closeMin,
      isOvernight: wCfg.isOvernight,
      slotCount,
      hasVolume: false,
      slotVol: new Array(slotCount).fill(0),
      slotAht: new Array(slotCount).fill(0),
    };
    windowByOpenDay.set(openDayNum, inst);
    return inst;
  };

  // Pre-populate all open weekdays in [minDayNum .. maxDayNum] for calendar_span openDaysMode
  if (cfg.calendar.openDaysMode === 'calendar_span') {
    for (let d = minDayNum; d <= maxDayNum; d++) {
      ensureWindowInstance(d);
    }
  }

  const populatedSlotKeys = new Set<string>();

  for (const row of slotMap.values()) {
    const prevTuple = dayNumToTuple(row.dayNum - 1);
    const prevWCfg = weekdayMap.get(prevTuple.weekday)!;
    const curWCfg = weekdayMap.get(row.weekday)!;

    let assignedOpenDay: number | null = null;
    let offsetMin = 0;

    // 1. Check if this row falls into previous day's overnight window after midnight
    if (prevWCfg.open && prevWCfg.isOvernight && row.slotMinStart < prevWCfg.closeMin - 1440) {
      assignedOpenDay = row.dayNum - 1;
      offsetMin = 1440 + row.slotMinStart - prevWCfg.openMin;
    } else if (curWCfg.open) {
      if (curWCfg.isOvernight) {
        if (row.slotMinStart >= curWCfg.openMin) {
          assignedOpenDay = row.dayNum;
          offsetMin = row.slotMinStart - curWCfg.openMin;
        }
      } else {
        if (row.slotMinStart >= curWCfg.openMin && row.slotMinStart < curWCfg.closeMin) {
          assignedOpenDay = row.dayNum;
          offsetMin = row.slotMinStart - curWCfg.openMin;
        }
      }
    }

    if (assignedOpenDay !== null) {
      const inst = ensureWindowInstance(assignedOpenDay)!;
      const slotIdx = Math.round(offsetMin / slotMin);
      if (slotIdx >= 0 && slotIdx < inst.slotCount) {
        inst.slotVol[slotIdx] = row.vol;
        inst.slotAht[slotIdx] = row.ahtSec;
        if (row.vol > 0) inst.hasVolume = true;
        populatedSlotKeys.add(`${assignedOpenDay}|${slotIdx}`);
        rowsUsed++;
        usedVolume += row.vol;
        totalWorkloadSeconds += row.vol * row.ahtSec;
        continue;
      }
    }

    // Row was excluded: closed day or outside window
    if (!curWCfg.open) {
      rowsExcludedClosed++;
      excludedVolumeClosed += row.vol;
      dqIssues.push({
        rowNumber: row.csvRow,
        rule: 'Closed Day',
        detail: `${row.display} (${curWCfg.label}) ${formatMinHHMM(row.slotMinStart)}`,
        action: 'Excluded (closed day)',
        volume: row.vol,
      });
    } else {
      rowsExcludedWindow++;
      excludedVolumeOutside += row.vol;
      dqIssues.push({
        rowNumber: row.csvRow,
        rule: 'Outside Business Window',
        detail: `${row.display} ${formatMinHHMM(row.slotMinStart)} outside [${formatMinHHMM(curWCfg.openMin)}, ${curWCfg.closeMin === 1440 ? '24:00' : formatMinHHMM(curWCfg.closeMin)})`,
        action: 'Excluded (outside window)',
        volume: row.vol,
      });
    }
  }

  const minFloorActive = Boolean(cfg.calendar.minCoverageEnabled && cfg.calendar.minCoverageSeats > 0);

  // Filter windows if openDaysMode === 'dates_with_volume'
  const sortedOpenDays = Array.from(windowByOpenDay.keys()).sort((a, b) => a - b);
  const windows: WindowInstance[] = [];
  for (const d of sortedOpenDays) {
    const inst = windowByOpenDay.get(d)!;
    if (cfg.calendar.openDaysMode === 'dates_with_volume' && !inst.hasVolume && !minFloorActive) continue;
    inst.windowIndex = windows.length;
    windows.push(inst);
  }

  // Count missing intervals inside open windows (treated as 0 volume)
  let missingIntervalsFilled = 0;
  for (const w of windows) {
    const openDayNum = Math.floor(Date.parse(w.dateStr + 'T00:00:00Z') / 86400000);
    for (let s = 0; s < w.slotCount; s++) {
      if (!populatedSlotKeys.has(`${openDayNum}|${s}`)) {
        missingIntervalsFilled++;
      }
    }
  }
  if (missingIntervalsFilled > 0) {
    dqIssues.push({
      rowNumber: 0,
      rule: 'Missing In-Window Intervals',
      detail: `${missingIntervalsFilled} open-window slots missing in file; treated as 0 volume`,
      action: 'Filled (0 vol)',
      volume: 0,
    });
  }

  // Check if any open window is shorter than D
  for (const w of windows) {
    const winHours = (w.slotCount * slotMin) / 60;
    if (winHours < cfg.seats.productiveHoursPerDay) {
      calendarWarnings.push(
        `${w.displayDate} (${w.weekdayLabel}) window is ${winHours}h, shorter than D=${cfg.seats.productiveHoursPerDay}h. Effective D on that day is ${winHours}h.`
      );
    }
  }

  return {
    valid: windows.length > 0 && (usedVolume > 0 || minFloorActive),
    fatalError:
      windows.length === 0
        ? 'No open business days found in file date range.'
        : usedVolume <= 0 && !minFloorActive
        ? 'Used in-window volume is 0.'
        : undefined,
    availableSegments,
    selectedSegment: effectiveSeg,
    windows,
    openDays: windows.length,
    slotsPerDay,
    slotSeconds,
    totalRowsRead: raw.rows.length,
    rowsUsed,
    rowsErrored,
    rowsExcludedClosed,
    rowsExcludedWindow,
    rowsDuplicated,
    missingIntervalsFilled,
    fileVolume,
    allFileVolume,
    usedVolume,
    excludedVolumeClosed,
    excludedVolumeOutside,
    excludedVolumeSegment,
    totalWorkloadSeconds,
    totalWorkloadHours: totalWorkloadSeconds / 3600,
    dqIssues,
    calendarWarnings,
  };
}

export function generateTemplateCsv(cfg: AppConfig): string {
  const start = parseDateString(cfg.template.startDate, 'DD/MM/YYYY', false) || formatDateTuple(2026, 12, 14);
  const lines = ['Date,Interval,Vol,AHT,Segment'];
  const count = cfg.template.rowCount;
  for (let i = 0; i < count; i++) {
    const slotMin = cfg.template.startSlotMin + i * cfg.slotMinutes;
    const vol = cfg.template.volumes[i % cfg.template.volumes.length];
    const aht = cfg.input.ahtUnit === 'minutes' ? (cfg.template.ahtSec / 60).toFixed(2) : String(cfg.template.ahtSec);
    lines.push(`${start.display},${formatMinHHMM(slotMin)},${vol},${aht},${cfg.template.segment}`);
  }
  return lines.join('\r\n');
}

export function generateDemoCsv(spec: DemoDatasetSpec, cfg: AppConfig): string {
  const start = parseDateString(spec.startDate, 'DD/MM/YYYY', false) || formatDateTuple(2026, 12, 12);
  const hasSegments = spec.segments && spec.segments.length > 0;
  const lines = [hasSegments ? 'Date,Interval,Vol,AHT,Segment' : 'Date,Interval,Vol,AHT'];

  const ahtVal = cfg.input.ahtUnit === 'minutes' ? (spec.ahtSec / 60).toFixed(2) : String(spec.ahtSec);

  for (let d = 0; d < spec.days; d++) {
    const dt = dayNumToTuple(start.dayNum + d);
    const isOpenDay = spec.recommendedCalendar.openWeekdays.includes(dt.weekday);

    if (!isOpenDay && spec.includeClosedWeekendRows) {
      // Closed day rows across 06:00..21:30 (32 slots)
      for (let m = 360; m < 1320; m += cfg.slotMinutes) {
        lines.push(`${dt.display},${formatMinHHMM(m)},${spec.closedWeekdayVol},${ahtVal}`);
      }
      continue;
    }

    if (!isOpenDay) continue;

    // Outside window rows if enabled (06:00-07:30 and 20:00-21:30)
    if (spec.includeOutsideWindowRows) {
      for (let m = 360; m < spec.daySlotStartMin; m += cfg.slotMinutes) {
        lines.push(`${dt.display},${formatMinHHMM(m)},${spec.outsideWindowVol},${ahtVal}`);
      }
    }

    // In-window rows
    const numSlots = Math.round((spec.daySlotEndMin - spec.daySlotStartMin) / cfg.slotMinutes);
    for (let s = 0; s < numSlots; s++) {
      const m = spec.daySlotStartMin + s * cfg.slotMinutes;
      const baseVol = spec.patternVolumes[s % spec.patternVolumes.length];
      if (hasSegments) {
        for (let segIdx = 0; segIdx < spec.segments.length; segIdx++) {
          const share = segIdx === 0 ? 0.7 : 0.3;
          const v = Math.round(baseVol * share);
          lines.push(`${dt.display},${formatMinHHMM(m)},${v},${ahtVal},${spec.segments[segIdx]}`);
        }
      } else {
        const vStr = Number.isInteger(baseVol) ? String(baseVol) : baseVol.toFixed(6);
        lines.push(`${dt.display},${formatMinHHMM(m)},${vStr},${ahtVal}`);
      }
    }

    if (spec.includeOutsideWindowRows) {
      for (let m = spec.daySlotEndMin; m < 1320; m += cfg.slotMinutes) {
        lines.push(`${dt.display},${formatMinHHMM(m)},${spec.outsideWindowVol},${ahtVal}`);
      }
    }
  }

  return lines.join('\r\n');
}
