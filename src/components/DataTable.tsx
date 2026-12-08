// Section 9B: Enterprise DataTable with sticky header, sort, per-column filter, global search,
// pagination (from CONFIG), column show/hide, row count, Copy, and All/Filtered .xlsx + .csv export.

import React from 'react';
import {
  CellType,
  SheetColumn,
  buildCsvText,
  buildXlsxBytes,
  timestampFileSuffix,
  triggerBlobDownload,
} from '../engine/xlsxBuilder';
import { IconCopy, IconDownload, IconSearch } from './Icons';

export interface TableColumnDef<T = Record<string, any>> {
  key: string;
  label: string;
  type: CellType;
  align?: 'left' | 'right' | 'center';
  width?: number;
  render?: (row: T) => React.ReactNode;
  exportValue?: (row: T) => any;
  sortValue?: (row: T) => number | string;
}

interface DataTableProps<T = Record<string, any>> {
  title?: string;
  sheetName: string;
  filePrefix: string;
  columns: TableColumnDef<T>[];
  rows: T[];
  pageSize: number;
  rowHighlight?: (row: T) => 'accepted' | 'warn' | 'fail' | undefined;
  maxHeightClass?: string;
}

export function DataTable<T extends Record<string, any>>({
  title,
  sheetName,
  filePrefix,
  columns,
  rows,
  pageSize,
  rowHighlight,
  maxHeightClass = 'max-h-[540px]',
}: DataTableProps<T>) {
  const [globalSearch, setGlobalSearch] = React.useState('');
  const [showColFilters, setShowColFilters] = React.useState(false);
  const [colFilters, setColFilters] = React.useState<Record<string, string>>({});
  const [sortKey, setSortKey] = React.useState<string | null>(null);
  const [sortDir, setSortDir] = React.useState<'asc' | 'desc'>('asc');
  const [page, setPage] = React.useState(1);
  const [hiddenCols, setHiddenCols] = React.useState<Set<string>>(() => new Set());
  const [showColMenu, setShowColMenu] = React.useState(false);
  const [exportFilteredOnly, setExportFilteredOnly] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    setPage(1);
  }, [rows, globalSearch, colFilters]);

  const visibleColumns = React.useMemo(
    () => columns.filter((c) => !hiddenCols.has(c.key)),
    [columns, hiddenCols]
  );

  const getRawVal = React.useCallback((row: T, col: TableColumnDef<T>) => {
    if (col.exportValue) return col.exportValue(row);
    return row[col.key];
  }, []);

  const filteredRows = React.useMemo(() => {
    const gq = globalSearch.trim().toLowerCase();
    const activeFilters = Object.entries(colFilters).filter(([, v]) => v.trim() !== '');
    if (!gq && activeFilters.length === 0) return rows;

    return rows.filter((row) => {
      for (const [k, fv] of activeFilters) {
        const col = columns.find((c) => c.key === k);
        const val = col ? getRawVal(row, col) : row[k];
        const s = val === null || val === undefined ? '' : String(val).toLowerCase();
        if (!s.includes(fv.trim().toLowerCase())) return false;
      }
      if (gq) {
        const matchAny = columns.some((c) => {
          const v = getRawVal(row, c);
          return v !== null && v !== undefined && String(v).toLowerCase().includes(gq);
        });
        if (!matchAny) return false;
      }
      return true;
    });
  }, [rows, globalSearch, colFilters, columns, getRawVal]);

  const sortedRows = React.useMemo(() => {
    if (!sortKey) return filteredRows;
    const col = columns.find((c) => c.key === sortKey);
    if (!col) return filteredRows;
    const copy = [...filteredRows];
    copy.sort((a, b) => {
      const va = col.sortValue ? col.sortValue(a) : getRawVal(a, col);
      const vb = col.sortValue ? col.sortValue(b) : getRawVal(b, col);
      const na = typeof va === 'number' ? va : Number(va);
      const nb = typeof vb === 'number' ? vb : Number(vb);
      let cmp = 0;
      if (col.type !== 'string' && col.type !== 'date' && !isNaN(na) && !isNaN(nb)) {
        cmp = na - nb;
      } else {
        cmp = String(va ?? '').localeCompare(String(vb ?? ''), undefined, { numeric: true });
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [filteredRows, sortKey, sortDir, columns, getRawVal]);

  const safePageSize = Math.max(1, pageSize || 25);
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / safePageSize));
  const curPage = Math.min(page, totalPages);
  const pageRows = sortedRows.slice((curPage - 1) * safePageSize, curPage * safePageSize);

  const handleSort = (key: string) => {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortKey(null);
    }
  };

  const buildExportPayload = () => {
    const targetRows = exportFilteredOnly ? sortedRows : rows;
    const colsToExport: SheetColumn[] = visibleColumns.map((c) => ({
      key: c.key,
      label: c.label,
      type: c.type,
      width: c.width,
    }));
    const flatRows = targetRows.map((r) => {
      const obj: Record<string, any> = {};
      for (const c of visibleColumns) {
        obj[c.key] = getRawVal(r, c);
      }
      return obj;
    });
    return { colsToExport, flatRows };
  };

  const handleExportXlsx = () => {
    const { colsToExport, flatRows } = buildExportPayload();
    const bytes = buildXlsxBytes([{ name: sheetName, columns: colsToExport, rows: flatRows }]);
    triggerBlobDownload(
      bytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      `${filePrefix}_${timestampFileSuffix()}.xlsx`
    );
  };

  const handleExportCsv = () => {
    const { colsToExport, flatRows } = buildExportPayload();
    const csv = buildCsvText(colsToExport, flatRows);
    triggerBlobDownload(csv, 'text/csv;charset=utf-8;', `${filePrefix}_${timestampFileSuffix()}.csv`);
  };

  const handleCopy = async () => {
    const targetRows = exportFilteredOnly ? sortedRows : rows;
    const header = visibleColumns.map((c) => c.label).join('\t');
    const body = targetRows
      .map((r) => visibleColumns.map((c) => String(getRawVal(r, c) ?? '')).join('\t'))
      .join('\n');
    try {
      await navigator.clipboard.writeText(`${header}\n${body}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback copy unavailable
    }
  };

  const toggleCol = (key: string) => {
    setHiddenCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else if (visibleColumns.length > 1) {
        next.add(key);
      }
      return next;
    });
  };

  return (
    <div className="rounded-lg border border-neutral-200 bg-white">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3">
        <div className="flex items-center gap-3">
          {title && <h3 className="text-sm font-semibold text-neutral-900">{title}</h3>}
          <span className="font-mono-num text-xs text-neutral-500">
            {sortedRows.length.toLocaleString()} {sortedRows.length === rows.length ? 'rows' : `of ${rows.length.toLocaleString()} rows`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Global search */}
          <div className="relative">
            <IconSearch className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-neutral-400" />
            <input
              type="text"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder="Search table..."
              className="h-8 w-44 rounded border border-neutral-300 bg-white pl-8 pr-2.5 text-xs text-neutral-800 placeholder-neutral-400 focus:border-neutral-900 focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowColFilters((v) => !v)}
            className={`h-8 rounded border px-2.5 text-xs font-medium whitespace-nowrap ${
              showColFilters
                ? 'border-neutral-900 bg-neutral-900 text-white'
                : 'border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50'
            }`}
          >
            Column Filters
          </button>

          {/* Column show/hide */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowColMenu((v) => !v)}
              className="h-8 rounded border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap"
            >
              Columns ({visibleColumns.length}/{columns.length})
            </button>
            {showColMenu && (
              <div className="absolute right-0 z-30 mt-1 max-h-64 w-52 overflow-y-auto rounded-md border border-neutral-200 bg-white p-2 shadow-lg">
                {columns.map((c) => (
                  <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs text-neutral-700 hover:bg-neutral-100">
                    <input
                      type="checkbox"
                      checked={!hiddenCols.has(c.key)}
                      onChange={() => toggleCol(c.key)}
                      className="accent-[var(--sq-red)]"
                    />
                    <span className="truncate">{c.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-1.5 rounded border border-neutral-200 bg-neutral-50 px-2 py-1.5 text-[11px] text-neutral-600 whitespace-nowrap">
            <input
              type="checkbox"
              checked={exportFilteredOnly}
              onChange={(e) => setExportFilteredOnly(e.target.checked)}
              className="accent-[var(--sq-red)]"
            />
            Filtered only
          </label>

          <button
            type="button"
            onClick={handleCopy}
            className="flex h-8 items-center gap-1 rounded border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap"
          >
            <IconCopy className="w-3.5 h-3.5" />
            {copied ? 'Copied' : 'Copy'}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="flex h-8 items-center gap-1 rounded border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap"
          >
            CSV
          </button>

          <button
            type="button"
            onClick={handleExportXlsx}
            className="flex h-8 items-center gap-1.5 rounded bg-neutral-900 px-3 text-xs font-medium text-white hover:bg-neutral-800 whitespace-nowrap"
          >
            <IconDownload className="w-3.5 h-3.5" />
            Excel (.xlsx)
          </button>
        </div>
      </div>

      {/* Table wrapper with sticky header */}
      <div className={`overflow-auto ${maxHeightClass}`}>
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 bg-neutral-900 text-white">
            <tr>
              {visibleColumns.map((col) => {
                const isSorted = sortKey === col.key;
                const alignCls =
                  col.align === 'right' || (col.align !== 'left' && col.align !== 'center' && (col.type === 'number' || col.type === 'percent'))
                    ? 'text-right'
                    : col.align === 'center'
                    ? 'text-center'
                    : 'text-left';
                return (
                  <th
                    key={col.key}
                    onClick={() => handleSort(col.key)}
                    className={`cursor-pointer select-none border-b border-neutral-800 px-3 py-2.5 font-semibold tracking-tight whitespace-nowrap hover:bg-neutral-800 ${alignCls}`}
                  >
                    <span>{col.label}</span>
                    {isSorted && (
                      <span className="ml-1 text-[10px] text-[var(--sq-red)]">
                        {sortDir === 'asc' ? '▲' : '▼'}
                      </span>
                    )}
                  </th>
                );
              })}
            </tr>
            {showColFilters && (
              <tr className="bg-neutral-800">
                {visibleColumns.map((col) => (
                  <th key={col.key} className="px-2 py-1.5 font-normal">
                    <input
                      type="text"
                      value={colFilters[col.key] || ''}
                      onChange={(e) => setColFilters((prev) => ({ ...prev, [col.key]: e.target.value }))}
                      placeholder="Filter..."
                      className="w-full min-w-[64px] rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-[11px] text-white placeholder-neutral-500 focus:border-[var(--sq-red)] focus:outline-none"
                    />
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-neutral-200">
            {pageRows.length === 0 ? (
              <tr>
                <td colSpan={visibleColumns.length} className="px-4 py-8 text-center text-xs text-neutral-500">
                  No matching rows.
                </td>
              </tr>
            ) : (
              pageRows.map((row, idx) => {
                const hl = rowHighlight ? rowHighlight(row) : undefined;
                const bgCls =
                  hl === 'accepted'
                    ? 'bg-red-50/80 font-medium'
                    : hl === 'fail'
                    ? 'bg-red-50/40'
                    : hl === 'warn'
                    ? 'bg-amber-50/60'
                    : idx % 2 === 1
                    ? 'bg-neutral-50/60'
                    : 'bg-white';
                return (
                  <tr key={idx} className={`${bgCls} hover:bg-neutral-100/80 transition-colors`}>
                    {visibleColumns.map((col) => {
                      const alignCls =
                        col.align === 'right' || (col.align !== 'left' && col.align !== 'center' && (col.type === 'number' || col.type === 'percent'))
                          ? 'text-right font-mono-num'
                          : col.align === 'center'
                          ? 'text-center'
                          : 'text-left';
                      return (
                        <td key={col.key} className={`px-3 py-2 text-neutral-800 whitespace-nowrap ${alignCls}`}>
                          {col.render ? col.render(row) : String(row[col.key] ?? '—')}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="flex items-center justify-between border-t border-neutral-200 px-4 py-2.5 text-xs text-neutral-600">
        <div className="font-mono-num">
          Showing {sortedRows.length === 0 ? 0 : (curPage - 1) * safePageSize + 1}–
          {Math.min(curPage * safePageSize, sortedRows.length)} of {sortedRows.length.toLocaleString()}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={curPage <= 1}
            onClick={() => setPage(1)}
            className="rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-40 hover:bg-neutral-100"
          >
            First
          </button>
          <button
            type="button"
            disabled={curPage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded border border-neutral-300 px-2.5 py-1 text-xs disabled:opacity-40 hover:bg-neutral-100"
          >
            Prev
          </button>
          <span className="px-2 font-mono-num">
            Page {curPage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={curPage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="rounded border border-neutral-300 px-2.5 py-1 text-xs disabled:opacity-40 hover:bg-neutral-100"
          >
            Next
          </button>
          <button
            type="button"
            disabled={curPage >= totalPages}
            onClick={() => setPage(totalPages)}
            className="rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-40 hover:bg-neutral-100"
          >
            Last
          </button>
        </div>
      </div>
    </div>
  );
}
