// Section 9: Hand-drawn SVG Charts (Zero chart libraries)
import React from 'react';
import { CaseEvaluation, DayAggregated, IntervalAggregated } from '../engine/simulator';

export const IntervalProfileChart: React.FC<{
  intervals: IntervalAggregated[];
  title?: string;
}> = ({ intervals, title }) => {
  if (intervals.length === 0) return null;
  const W = 820;
  const H = 240;
  const pad = { top: 24, right: 48, bottom: 40, left: 48 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const maxVol = Math.max(1, ...intervals.map((d) => Math.max(d.offered.mean, d.plannedVol)));
  const maxCov = Math.max(1, ...intervals.map((d) => d.coverage));
  const maxQ = Math.max(1, ...intervals.map((d) => d.avgQueue.mean));
  const rightMax = Math.max(maxCov, maxQ);

  const barW = Math.max(4, innerW / intervals.length - 4);
  const xAt = (i: number) => pad.left + (i + 0.5) * (innerW / intervals.length);
  const yVol = (v: number) => pad.top + innerH - (v / maxVol) * innerH;
  const yRight = (v: number) => pad.top + innerH - (v / rightMax) * innerH;

  const covPoints = intervals.map((d, i) => `${xAt(i).toFixed(1)},${yRight(d.coverage).toFixed(1)}`).join(' ');
  const qPoints = intervals.map((d, i) => `${xAt(i).toFixed(1)},${yRight(d.avgQueue.mean).toFixed(1)}`).join(' ');

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold text-neutral-900">
          {title || 'Offered Volume, Seat Coverage & Mean Queue Length by Interval'}
        </h4>
        <div className="flex items-center gap-4 text-[11px] text-neutral-600">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-neutral-300" />
            Offered Calls
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-[var(--sq-red)]" />
            Coverage (Seats)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-amber-600" />
            Mean Queue
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
        {/* Horizontal gridlines */}
        {[0, 0.25, 0.5, 0.75, 1].map((frac, idx) => {
          const y = pad.top + innerH * (1 - frac);
          return (
            <g key={idx}>
              <line x1={pad.left} x2={W - pad.right} y1={y} y2={y} stroke="#e5e7eb" strokeWidth="1" />
              <text x={pad.left - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#6b7280">
                {Math.round(maxVol * frac)}
              </text>
              <text x={W - pad.right + 6} y={y + 3} textAnchor="start" fontSize="9" fill="#6b7280">
                {(rightMax * frac).toFixed(1)}
              </text>
            </g>
          );
        })}

        {/* Offered Volume Bars */}
        {intervals.map((d, i) => {
          const x = xAt(i) - barW / 2;
          const y = yVol(d.offered.mean);
          const h = pad.top + innerH - y;
          return (
            <g key={i}>
              <rect x={x} y={y} width={barW} height={Math.max(0, h)} fill="#d4d4d8" rx="1" />
              {(intervals.length <= 24 || i % 2 === 0) && (
                <text
                  x={xAt(i)}
                  y={H - pad.bottom + 14}
                  textAnchor="middle"
                  fontSize="8.5"
                  fill="#52525b"
                  transform={intervals.length > 16 ? `rotate(-35 ${xAt(i)} ${H - pad.bottom + 14})` : undefined}
                >
                  {d.intervalLabel}
                </text>
              )}
            </g>
          );
        })}

        {/* Coverage Line */}
        <polyline fill="none" stroke="var(--sq-red)" strokeWidth="2.2" points={covPoints} />
        {intervals.map((d, i) => (
          <circle key={`c-${i}`} cx={xAt(i)} cy={yRight(d.coverage)} r="2.5" fill="var(--sq-red)" />
        ))}

        {/* Mean Queue Line */}
        <polyline fill="none" stroke="#d97706" strokeWidth="1.8" strokeDasharray="4 2" points={qPoints} />
      </svg>
    </div>
  );
};

export const DailySlaChart: React.FC<{
  days: DayAggregated[];
  slaTargetPct?: number;
}> = ({ days, slaTargetPct }) => {
  if (days.length === 0) return null;
  const W = 680;
  const H = 200;
  const pad = { top: 20, right: 20, bottom: 38, left: 44 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;
  const barW = Math.min(48, Math.max(12, innerW / days.length - 10));

  const yAt = (pct: number) => pad.top + innerH - (Math.min(100, Math.max(0, pct)) / 100) * innerH;

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="mb-2 flex items-center justify-between">
        <h4 className="text-xs font-semibold text-neutral-900">Daily SLA % vs Target</h4>
        <div className="flex items-center gap-3 text-[11px] text-neutral-600">
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 bg-neutral-900" /> Meets target</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 bg-[var(--sq-red)]" /> Below target</span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
        {[0, 25, 50, 75, 100].map((v) => {
          const y = yAt(v);
          return (
            <g key={v}>
              <line x1={pad.left} x2={W - pad.right} y1={y} y2={y} stroke="#e5e7eb" />
              <text x={pad.left - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#6b7280">
                {v}%
              </text>
            </g>
          );
        })}

        {days.map((d, i) => {
          const cx = pad.left + (i + 0.5) * (innerW / days.length);
          const y = yAt(d.slaPct.mean);
          const h = pad.top + innerH - y;
          const fail = slaTargetPct !== undefined && d.slaPct.mean < slaTargetPct;
          return (
            <g key={d.dateStr}>
              <rect
                x={cx - barW / 2}
                y={y}
                width={barW}
                height={Math.max(0, h)}
                fill={fail ? 'var(--sq-red)' : '#18181b'}
                rx="2"
              />
              <text x={cx} y={y - 4} textAnchor="middle" fontSize="9" fontWeight="600" fill="#111827">
                {d.slaPct.mean.toFixed(1)}%
              </text>
              <text x={cx} y={H - pad.bottom + 14} textAnchor="middle" fontSize="9" fill="#52525b">
                {d.displayDate.slice(0, 5)}
              </text>
              <text x={cx} y={H - pad.bottom + 25} textAnchor="middle" fontSize="8" fill="#71717a">
                {d.weekdayLabel.slice(0, 3)}
              </text>
            </g>
          );
        })}

        {slaTargetPct !== undefined && (
          <g>
            <line
              x1={pad.left}
              x2={W - pad.right}
              y1={yAt(slaTargetPct)}
              y2={yAt(slaTargetPct)}
              stroke="var(--sq-red)"
              strokeWidth="1.5"
              strokeDasharray="5 3"
            />
          </g>
        )}
      </svg>
    </div>
  );
};

export const SearchPathChart: React.FC<{
  cases: CaseEvaluation[];
  acceptedSeats: number | null;
}> = ({ cases, acceptedSeats }) => {
  if (cases.length === 0) return null;
  const W = 680;
  const H = 190;
  const pad = { top: 22, right: 28, bottom: 38, left: 46 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const minS = Math.min(...cases.map((c) => c.seats));
  const maxS = Math.max(...cases.map((c) => c.seats));
  const spanS = Math.max(1, maxS - minS);

  const xAt = (i: number) =>
    cases.length === 1 ? pad.left + innerW / 2 : pad.left + (i / (cases.length - 1)) * innerW;
  const yAt = (seats: number) => pad.top + innerH - ((seats - minS) / spanS) * innerH;

  const pts = cases.map((c, i) => `${xAt(i).toFixed(1)},${yAt(c.seats).toFixed(1)}`).join(' ');

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="mb-2 flex items-center justify-between">
        <h4 className="text-xs font-semibold text-neutral-900">Minimum-Seat Search Path</h4>
        <div className="flex items-center gap-3 text-[11px] text-neutral-600">
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-black" /> Pass</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--sq-red)]" /> Fail</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-[var(--sq-red)] bg-white" /> Accepted</span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
        {[0, 0.5, 1].map((f, idx) => {
          const val = Math.round(minS + f * spanS);
          const y = pad.top + innerH * (1 - f);
          return (
            <g key={idx}>
              <line x1={pad.left} x2={W - pad.right} y1={y} y2={y} stroke="#e5e7eb" />
              <text x={pad.left - 8} y={y + 3} textAnchor="end" fontSize="9" fill="#6b7280">
                {val}
              </text>
            </g>
          );
        })}

        <polyline fill="none" stroke="#52525b" strokeWidth="1.8" points={pts} />

        {cases.map((c, i) => {
          const x = xAt(i);
          const y = yAt(c.seats);
          const isAcc = c.phase === 'final' && c.seats === acceptedSeats && c.passed;
          return (
            <g key={i}>
              <circle
                cx={x}
                cy={y}
                r={isAcc ? 6.5 : 4.5}
                fill={isAcc ? '#ffffff' : c.passed ? '#0a0a0a' : 'var(--sq-red)'}
                stroke={isAcc ? 'var(--sq-red)' : '#ffffff'}
                strokeWidth={isAcc ? 2.5 : 1.5}
              />
              <text x={x} y={y - 9} textAnchor="middle" fontSize="9" fontWeight="600" fill="#111827">
                {c.seats}
              </text>
              <text x={x} y={H - pad.bottom + 14} textAnchor="middle" fontSize="8.5" fill="#52525b">
                {c.phase}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
