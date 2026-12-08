// Section 9B: Pure JavaScript .xlsx (ECMA-376) and .csv Exporter + ZIP/CRC32 Validator
// Zero external libraries. Uncompressed stored ZIP entries with CRC-32 table.

export type CellType = 'string' | 'number' | 'percent' | 'date' | 'time';

export interface SheetColumn {
  key: string;
  label: string;
  type: CellType;
  width?: number;
}

export interface SheetSpec {
  name: string;
  columns: SheetColumn[];
  rows: Array<Record<string, any>>;
}

// IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeUtf8(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

function stripInvalidXml(s: string): string {
  // Strip control characters disallowed in XML 1.0
  return s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');
}

function escapeXml(s: string): string {
  return stripInvalidXml(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeSheetName(raw: string, usedNames: Set<string>): string {
  let base = stripInvalidXml(raw).replace(/[\[\]:*?\/\\]/g, '_').trim();
  if (!base) base = 'Sheet';
  base = base.slice(0, 31);
  let name = base;
  let counter = 2;
  while (usedNames.has(name)) {
    const suffix = `_${counter}`;
    name = base.slice(0, 31 - suffix.length) + suffix;
    counter++;
  }
  usedNames.add(name);
  return name;
}

function colIndexToLetters(idx: number): string {
  let s = '';
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function toExcelSerialDate(val: any): number | null {
  if (typeof val === 'number' && isFinite(val)) return val;
  if (typeof val !== 'string') return null;
  const s = val.trim();
  let y = 0;
  let m = 0;
  let d = 0;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) {
    y = Number(iso[1]);
    m = Number(iso[2]);
    d = Number(iso[3]);
  } else {
    const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
    if (dmy) {
      d = Number(dmy[1]);
      m = Number(dmy[2]);
      y = Number(dmy[3]);
    }
  }
  if (!y || !m || !d) return null;
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000) + 25569;
}

function toExcelTimeFraction(val: any): number | null {
  if (typeof val === 'number' && isFinite(val)) {
    // Assume seconds if > 1, or fraction if 0..1? Let's treat seconds >= 0 modulo 86400
    return ((val % 86400) + 86400) % 86400 / 86400;
  }
  if (typeof val !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/.exec(val.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = m[3] ? Number(m[3]) : 0;
  if (hh === 24 && mm === 0 && ss === 0) return 1;
  return (hh * 3600 + mm * 60 + ss) / 86400;
}

function buildWorksheetXml(columns: SheetColumn[], rows: Array<Record<string, any>>): string {
  const numCols = Math.max(1, columns.length);
  const numRows = rows.length + 1;
  const lastCol = colIndexToLetters(numCols - 1);

  // Compute sensible column widths
  const widths = columns.map((col) => {
    let maxLen = col.label.length + 3;
    const sampleLimit = Math.min(rows.length, 200);
    for (let i = 0; i < sampleLimit; i++) {
      const v = rows[i][col.key];
      const str = v === null || v === undefined ? '' : String(v);
      if (str.length + 2 > maxLen) maxLen = str.length + 2;
    }
    return Math.min(48, Math.max(col.width ?? 10, maxLen));
  });

  const colsXml = widths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(1)}" customWidth="1"/>`)
    .join('');

  const parts: string[] = [];
  parts.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
  parts.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">');
  // Strict Excel element order: sheetViews, sheetFormatPr, cols, sheetData, autoFilter
  parts.push('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>');
  parts.push('<sheetFormatPr defaultRowHeight="15"/>');
  parts.push(`<cols>${colsXml}</cols>`);
  parts.push('<sheetData>');

  // Header row (style 1: bold white on black)
  let headerCells = '';
  for (let c = 0; c < columns.length; c++) {
    const ref = `${colIndexToLetters(c)}1`;
    headerCells += `<c r="${ref}" t="inlineStr" s="1"><is><t xml:space="preserve">${escapeXml(columns[c].label)}</t></is></c>`;
  }
  parts.push(`<row r="1">${headerCells}</row>`);

  // Data rows
  for (let r = 0; r < rows.length; r++) {
    const rowObj = rows[r];
    const rowNum = r + 2;
    let rowCells = '';
    for (let c = 0; c < columns.length; c++) {
      const col = columns[c];
      const ref = `${colIndexToLetters(c)}${rowNum}`;
      const val = rowObj[col.key];
      if (val === null || val === undefined || val === '') {
        continue;
      }

      if (col.type === 'date') {
        const serial = toExcelSerialDate(val);
        if (serial !== null) {
          rowCells += `<c r="${ref}" t="n" s="2"><v>${serial}</v></c>`;
          continue;
        }
      } else if (col.type === 'percent') {
        const num = Number(val);
        if (isFinite(num)) {
          // Stored as fraction with percent style s="3"
          rowCells += `<c r="${ref}" t="n" s="3"><v>${num / 100}</v></c>`;
          continue;
        }
      } else if (col.type === 'time') {
        const frac = toExcelTimeFraction(val);
        if (frac !== null) {
          rowCells += `<c r="${ref}" t="n" s="4"><v>${frac}</v></c>`;
          continue;
        }
      } else if (col.type === 'number') {
        const num = Number(val);
        if (isFinite(num)) {
          const style = Number.isInteger(num) ? 5 : 6;
          rowCells += `<c r="${ref}" t="n" s="${style}"><v>${num}</v></c>`;
          continue;
        }
      }

      rowCells += `<c r="${ref}" t="inlineStr" s="0"><is><t xml:space="preserve">${escapeXml(String(val))}</t></is></c>`;
    }
    parts.push(`<row r="${rowNum}">${rowCells}</row>`);
  }

  parts.push('</sheetData>');
  parts.push(`<autoFilter ref="A1:${lastCol}${numRows}"/>`);
  parts.push('</worksheet>');
  return parts.join('');
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="dd/mm/yyyy"/>
  </numFmts>
  <fonts count="2">
    <font><sz val="10"/><color rgb="FF111827"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0A0A0A"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="7">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="21" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

function buildZipStored(entries: ZipEntryInput[]): Uint8Array {
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  const dosTime = 0x0000;
  const dosDate = 0x5821; // 2024-01-01 valid DOS date

  for (const entry of entries) {
    const nameBytes = encodeUtf8(entry.name);
    const data = entry.data;
    const crc = crc32(data);
    const size = data.length;

    // Local file header (30 bytes + filename)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // compression 0 = stored
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localChunks.push(lh, data);

    // Central directory header (46 bytes + filename)
    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    centralChunks.push(ch);
    offset += lh.length + data.length;
  }

  let cdSize = 0;
  for (const c of centralChunks) cdSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const chunk of localChunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  for (const chunk of centralChunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  out.set(eocd, pos);
  return out;
}

const EXCEL_MAX_DATA_ROWS = 1048575; // 1,048,576 total rows including header

export function buildXlsxBytes(sheetsInput: SheetSpec[]): Uint8Array {
  const usedNames = new Set<string>();
  const finalSheets: Array<{ name: string; columns: SheetColumn[]; rows: Array<Record<string, any>> }> = [];

  for (const sh of sheetsInput) {
    if (sh.rows.length <= EXCEL_MAX_DATA_ROWS) {
      finalSheets.push({
        name: sanitizeSheetName(sh.name, usedNames),
        columns: sh.columns,
        rows: sh.rows,
      });
    } else {
      let part = 1;
      for (let i = 0; i < sh.rows.length; i += EXCEL_MAX_DATA_ROWS) {
        const suffix = part === 1 ? '' : ` (${part})`;
        finalSheets.push({
          name: sanitizeSheetName(sh.name + suffix, usedNames),
          columns: sh.columns,
          rows: sh.rows.slice(i, i + EXCEL_MAX_DATA_ROWS),
        });
        part++;
      }
    }
  }

  const entries: ZipEntryInput[] = [];

  const contentTypeOverrides = finalSheets
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join('');

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${contentTypeOverrides}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const sheetsDecl = finalSheets
    .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('');

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetsDecl}</sheets>
</workbook>`;

  const wbRelsList = finalSheets
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join('');

  const wbRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${wbRelsList}
  <Relationship Id="rId${finalSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  entries.push({ name: '[Content_Types].xml', data: encodeUtf8(contentTypesXml) });
  entries.push({ name: '_rels/.rels', data: encodeUtf8(rootRelsXml) });
  entries.push({ name: 'xl/workbook.xml', data: encodeUtf8(workbookXml) });
  entries.push({ name: 'xl/_rels/workbook.xml.rels', data: encodeUtf8(wbRelsXml) });
  entries.push({ name: 'xl/styles.xml', data: encodeUtf8(buildStylesXml()) });

  for (let i = 0; i < finalSheets.length; i++) {
    const sh = finalSheets[i];
    entries.push({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: encodeUtf8(buildWorksheetXml(sh.columns, sh.rows)),
    });
  }

  return buildZipStored(entries);
}

export function buildCsvText(columns: SheetColumn[], rows: Array<Record<string, any>>): string {
  const esc = (val: any): string => {
    const s = val === null || val === undefined ? '' : String(val);
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [columns.map((c) => esc(c.label)).join(',')];
  for (const r of rows) {
    lines.push(columns.map((c) => esc(r[c.key])).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

export function triggerBlobDownload(bytesOrText: Uint8Array | string, mime: string, filename: string) {
  const part: BlobPart = typeof bytesOrText === 'string' ? bytesOrText : new Uint8Array(bytesOrText);
  const blob = new Blob([part], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function timestampFileSuffix(): string {
  const d = new Date();
  const pad2 = (n: number) => (n < 10 ? '0' + n : String(n));
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

// Section 12 Test 22 helper: Parse and verify a generated .xlsx ZIP container + CRC32 + XML structure
export function inspectZipEntries(bytes: Uint8Array): {
  valid: boolean;
  error?: string;
  entries: Array<{ name: string; text: string; crcOk: boolean }>;
} {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const entries: Array<{ name: string; text: string; crcOk: boolean }> = [];
  let pos = 0;

  while (pos + 4 <= bytes.length) {
    const sig = dv.getUint32(pos, true);
    if (sig === 0x02014b50 || sig === 0x06054b50) break;
    if (sig !== 0x04034b50) {
      return { valid: false, error: `Invalid local header signature at ${pos}`, entries };
    }
    const expectedCrc = dv.getUint32(pos + 14, true);
    const compSize = dv.getUint32(pos + 18, true);
    const nameLen = dv.getUint16(pos + 26, true);
    const extraLen = dv.getUint16(pos + 28, true);
    const nameStart = pos + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > bytes.length) {
      return { valid: false, error: `Truncated entry at ${pos}`, entries };
    }
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLen));
    const slice = bytes.subarray(dataStart, dataEnd);
    const actualCrc = crc32(slice);
    const crcOk = actualCrc === expectedCrc;
    if (!crcOk) {
      return { valid: false, error: `CRC mismatch for ${name}`, entries };
    }
    entries.push({ name, text: decoder.decode(slice), crcOk });
    pos = dataEnd;
  }

  return { valid: entries.length >= 6, entries };
}
