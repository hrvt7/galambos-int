'use client';
// The agent flow graph: sources → load → 12 checks → findings → priority.
// Same component drives the live run (nodes light up as the server reports each stage) and the finished overview.
import type { CSSProperties } from 'react';

export type NodeState = 'idle' | 'run' | 'done';
export interface FlowNode {
  id: string;
  col: number; // 0 sources, 1 load, 2 rules, 3 findings, 4 priority
  label: string;
  value: string;
  sub?: string;
  state: NodeState;
  tone?: 'accent' | 'high' | 'medium' | 'low' | 'plain';
  onClick?: () => void;
}
export interface FlowEdge { from: string; to: string; weight: number }

type Box = { x: number; y: number; w: number; h: number };

function layout(nodes: FlowNode[], vertical: boolean) {
  const cols = [0, 1, 2, 3, 4].map((c) => nodes.filter((n) => n.col === c));
  const pos = new Map<string, Box>();
  if (!vertical) {
    const most = Math.max(...cols.map((l) => l.length));
    const W = 1180, H = Math.max(460, most * 74 + (most - 1) * 16), nw = [176, 196, 196, 196, 166], gx = [0, 260, 500, 740, 1010];
    cols.forEach((list, c) => {
      const nh = c === 1 || c === 2 ? 96 : 74;
      const gap = list.length > 1 ? Math.min(26, (H - list.length * nh) / (list.length - 1)) : 0;
      const total = list.length * nh + (list.length - 1) * gap;
      list.forEach((n, i) => pos.set(n.id, { x: gx[c], y: (H - total) / 2 + i * (nh + gap), w: nw[c], h: nh }));
    });
    return { pos, w: W, h: H };
  }
  // Mobile: rows top to bottom; wide rows wrap in a 2-column grid
  const W = 360, cw = 166, gap = 12;
  let y = 0;
  const pos2 = pos;
  cols.forEach((list, c) => {
    const nh = c === 1 || c === 2 ? 84 : 70;
    if (list.length === 1) { pos2.set(list[0].id, { x: (W - 240) / 2, y, w: 240, h: nh }); y += nh + 54; return; }
    if (c === 4) { const w3 = (W - 2 * 8) / 3; list.forEach((n, i) => pos2.set(n.id, { x: i * (w3 + 8), y, w: w3, h: nh })); y += nh + 54; return; }
    list.forEach((n, i) => pos2.set(n.id, { x: (i % 2) * (cw + gap) + (W - 2 * cw - gap) / 2, y: y + Math.floor(i / 2) * (nh + gap), w: cw, h: nh }));
    y += Math.ceil(list.length / 2) * (nh + gap) - gap + 54;
  });
  return { pos: pos2, w: W, h: y - 40 };
}

function path(a: Box, b: Box, vertical: boolean) {
  if (!vertical) {
    const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2, mx = (x1 + x2) / 2;
    return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
  }
  const x1 = a.x + a.w / 2, y1 = a.y + a.h, x2 = b.x + b.w / 2, y2 = b.y, my = (y1 + y2) / 2;
  return `M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`;
}

function Graph({ nodes, edges, vertical }: { nodes: FlowNode[]; edges: FlowEdge[]; vertical: boolean }) {
  const { pos, w, h } = layout(nodes, vertical);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const maxW = Math.max(1, ...edges.map((e) => e.weight));
  return (
    <svg className={`flow-svg ${vertical ? 'v' : 'h'}`} viewBox={`-4 -4 ${w + 8} ${h + 8}`} role="img" aria-label="Elemzési folyamat">
      <defs>
        <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        <linearGradient id="nodeFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="rgba(255,255,255,0.06)" /><stop offset="1" stopColor="rgba(255,255,255,0.015)" /></linearGradient>
      </defs>
      {edges.map((e, i) => {
        const a = pos.get(e.from), b = pos.get(e.to);
        if (!a || !b) return null;
        const d = path(a, b, vertical);
        const live = byId.get(e.to)!.state !== 'idle' && byId.get(e.from)!.state === 'done';
        const sw = 1 + (Math.log1p(e.weight) / Math.log1p(maxW)) * 3;
        return (
          <g key={i} className={`edge ${live ? 'live' : ''}`}>
            <path d={d} className="e-base" style={{ strokeWidth: sw }} />
            {live && <path d={d} className="e-pulse" filter="url(#glow)" style={{ strokeWidth: Math.max(1.4, sw * 0.7), animationDelay: `${(i % 5) * 0.23}s` } as CSSProperties} />}
          </g>
        );
      })}
      {nodes.map((n) => {
        const b = pos.get(n.id)!;
        const big = n.col === 1 || n.col === 2;
        return (
          <g key={n.id} className={`node ${n.state} t-${n.tone ?? 'plain'} ${n.onClick ? 'click' : ''}`} transform={`translate(${b.x},${b.y})`} onClick={n.onClick} tabIndex={n.onClick ? 0 : -1} onKeyDown={(ev) => { if (n.onClick && (ev.key === 'Enter' || ev.key === ' ')) n.onClick(); }}>
            {n.state === 'run' && <rect className="ring" x={-4} y={-4} width={b.w + 8} height={b.h + 8} rx={16} />}
            <rect className="box" width={b.w} height={b.h} rx={12} />
            <rect className="bar" x={0} y={12} width={2.5} height={b.h - 24} rx={1} />
            <circle className="dot" cx={b.w - 14} cy={15} r={3.5} />
            <text className="lbl" x={14} y={22}>{n.label}</text>
            <text className={`val ${big ? 'big' : ''}`} x={14} y={big ? 58 : 50}>{n.state === 'idle' ? '—' : n.value}</text>
            {n.sub && n.state !== 'idle' && <text className="sub" x={14} y={big ? 80 : 64}>{n.sub}</text>}
          </g>
        );
      })}
    </svg>
  );
}

export function FlowGraph(props: { nodes: FlowNode[]; edges: FlowEdge[] }) {
  return (
    <div className="flow">
      <div className="flow-h"><Graph {...props} vertical={false} /></div>
      <div className="flow-v"><Graph {...props} vertical={true} /></div>
    </div>
  );
}
