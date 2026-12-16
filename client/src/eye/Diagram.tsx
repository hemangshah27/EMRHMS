import { useRef, useState, type PointerEvent as RPE } from 'react';
import type { DiagramMark } from '@avc/shared';
import { labelOf } from '../lists';
import type { Eye } from './common';

export type Tool = { kind: 'stamp'; code: string } | { kind: 'pen' | 'arrow' | 'circle' | 'text'; code: string } | { kind: 'erase' };
export type PlacedMark = { code: string; mark: DiagramMark; key: number };

/** Colour and shape of a stamp, from words in its name (the names come from the masters). */
function stampStyle(code: string): { color: string; shape: 'dot' | 'dots' | 'flame' | 'blob' | 'ring' | 'star' | 'lines' | 'cross' | 'moon' | 'hatch' | 'tri' | 'squiggle' | 'arc' } {
  const l = labelOf(code).toLowerCase();
  if (/flame/.test(l)) return { color: '#c0392b', shape: 'flame' };
  if (/dot|blot|h(a)?emorrhage/.test(l)) return { color: '#c0392b', shape: 'dot' };
  if (/hyph/.test(l)) return { color: '#c0392b', shape: 'moon' };
  if (/hypopyon/.test(l)) return { color: '#d4a017', shape: 'moon' };
  if (/hard exudate|drusen/.test(l)) return { color: '#d4a017', shape: 'dots' };
  if (/cotton/.test(l)) return { color: '#9aa5b1', shape: 'blob' };
  if (/nv|neovasc|vessel/.test(l)) return { color: '#c0392b', shape: 'squiggle' };
  if (/laser/.test(l)) return { color: '#555', shape: 'ring' };
  if (/pigment/.test(l)) return { color: '#3b2a1a', shape: 'dots' };
  if (/break|tear/.test(l)) return { color: '#c0392b', shape: 'arc' };
  if (/detach/.test(l)) return { color: '#2563eb', shape: 'hatch' };
  if (/lattice/.test(l)) return { color: '#1f2937', shape: 'hatch' };
  if (/congestion/.test(l)) return { color: '#e74c3c', shape: 'lines' };
  if (/foreign/.test(l)) return { color: '#111', shape: 'star' };
  if (/punctate|stain|cells/.test(l)) return { color: /stain/.test(l) ? '#16a34a' : '#64748b', shape: 'dots' };
  if (/filament/.test(l)) return { color: '#475569', shape: 'lines' };
  if (/oedema|edema/.test(l)) return { color: '#2563eb', shape: 'dots' };
  if (/pteryg/.test(l)) return { color: '#e67e22', shape: 'tri' };
  if (/suture/.test(l)) return { color: '#111', shape: 'cross' };
  if (/ulcer/.test(l)) return { color: '#ca8a04', shape: 'ring' };
  return { color: '#6b7280', shape: 'blob' };
}

function Glyph({ code, x, y }: { code: string; x: number; y: number }) {
  const { color, shape } = stampStyle(code);
  const s = 22;
  switch (shape) {
    case 'dot':
      return <circle cx={x} cy={y} r={s * 0.7} fill={color} />;
    case 'dots':
      return (
        <g fill={color}>
          {[[-12, -8], [10, -12], [0, 6], [-14, 14], [14, 12], [2, -22]].map(([dx, dy], i) => (
            <circle key={i} cx={x + dx!} cy={y + dy!} r={5} />
          ))}
        </g>
      );
    case 'flame':
      return <ellipse cx={x} cy={y} rx={s * 1.3} ry={s * 0.45} fill={color} transform={`rotate(-30 ${x} ${y})`} />;
    case 'blob':
      return <path d={`M${x - s} ${y} q ${s * 0.5} ${-s} ${s} ${-s * 0.6} q ${s} ${s * 0.2} ${s} ${s * 0.8} q ${-s * 0.4} ${s} ${-s} ${s * 0.6} q ${-s} 0 ${-s} ${-s * 0.8}z`} fill={color} fillOpacity={0.6} stroke={color} />;
    case 'ring':
      return (
        <g fill="none" stroke={color} strokeWidth={3}>
          {[[-14, -10], [12, -12], [0, 10], [-16, 16], [16, 14]].map(([dx, dy], i) => (
            <circle key={i} cx={x + dx!} cy={y + dy!} r={6} />
          ))}
        </g>
      );
    case 'star':
      return <path d={`M${x} ${y - s} L${x + 6} ${y - 6} L${x + s} ${y} L${x + 6} ${y + 6} L${x} ${y + s} L${x - 6} ${y + 6} L${x - s} ${y} L${x - 6} ${y - 6}Z`} fill={color} />;
    case 'lines':
      return (
        <g stroke={color} strokeWidth={4}>
          <path d={`M${x - s} ${y - 10} q ${s} -12 ${s * 2} 0 M${x - s} ${y + 4} q ${s} -12 ${s * 2} 0 M${x - s} ${y + 18} q ${s} -12 ${s * 2} 0`} fill="none" />
        </g>
      );
    case 'cross':
      return <path d={`M${x - 12} ${y - 12} L${x + 12} ${y + 12} M${x + 12} ${y - 12} L${x - 12} ${y + 12}`} stroke={color} strokeWidth={4} />;
    case 'moon':
      return <path d={`M${x - s * 1.5} ${y} A ${s * 1.5} ${s * 1.5} 0 0 0 ${x + s * 1.5} ${y} Z`} fill={color} fillOpacity={0.85} />;
    case 'hatch':
      return (
        <g stroke={color} strokeWidth={3}>
          <ellipse cx={x} cy={y} rx={s * 1.6} ry={s * 0.8} fill={color} fillOpacity={0.15} />
          <path d={`M${x - 24} ${y - 8} L${x - 12} ${y + 12} M${x - 6} ${y - 14} L${x + 6} ${y + 14} M${x + 12} ${y - 12} L${x + 24} ${y + 8}`} />
        </g>
      );
    case 'tri':
      return <path d={`M${x - s * 1.4} ${y} L${x + s} ${y - s * 0.7} L${x + s} ${y + s * 0.7} Z`} fill={color} fillOpacity={0.7} />;
    case 'squiggle':
      return <path d={`M${x - s} ${y} q 8 -18 16 0 t 16 0 t 16 0`} stroke={color} strokeWidth={4} fill="none" />;
    case 'arc':
      return <path d={`M${x - s} ${y + 8} A ${s} ${s} 0 1 1 ${x + s} ${y + 8}`} stroke={color} strokeWidth={6} fill="none" />;
  }
}

/** Front view of the eye (lids, limbus, iris, pupil) with clock hours; nasal side marked. */
function AnteriorBackground({ eye }: { eye: Eye }) {
  const nasalRight = eye === 'RE';
  return (
    <g>
      <path d="M40 500 Q 500 40 960 500 Q 500 960 40 500 Z" fill="#fff" stroke="#94a3b8" strokeWidth={4} />
      <circle cx={500} cy={500} r={225} fill="#f8fafc" stroke="#64748b" strokeWidth={4} />
      <circle cx={500} cy={500} r={175} fill="#e2ecf3" stroke="#94a3b8" strokeWidth={2} />
      <circle cx={500} cy={500} r={70} fill="#475569" />
      {Array.from({ length: 12 }, (_, i) => {
        const h = i + 1;
        const a = (h / 12) * 2 * Math.PI - Math.PI / 2;
        return (
          <text key={h} x={500 + 255 * Math.cos(a)} y={500 + 255 * Math.sin(a) + 10} textAnchor="middle" fontSize={26} fill="#94a3b8">
            {h}
          </text>
        );
      })}
      <text x={nasalRight ? 930 : 70} y={520} textAnchor="middle" fontSize={34} fill="#64748b" fontWeight={700}>
        N
      </text>
      <text x={nasalRight ? 70 : 930} y={520} textAnchor="middle" fontSize={34} fill="#64748b" fontWeight={700}>
        T
      </text>
    </g>
  );
}

/** Fundus as in a photograph: disc on the nasal side, macula at the centre, vessel arcades. */
function FundusBackground({ eye }: { eye: Eye }) {
  const dx = eye === 'RE' ? 1 : -1;
  const disc = { x: 500 + dx * 210, y: 490 };
  const mac = { x: 500 - dx * 40, y: 510 };
  const arc = (sy: number) => `M${disc.x} ${disc.y} C ${disc.x - dx * 120} ${disc.y + sy * 260}, ${mac.x - dx * 280} ${mac.y + sy * 260}, ${mac.x - dx * 400} ${mac.y + sy * 60}`;
  return (
    <g>
      <circle cx={500} cy={500} r={470} fill="#fbe3d3" stroke="#d6a389" strokeWidth={4} />
      <circle cx={500} cy={500} r={300} fill="none" stroke="#e8c2ac" strokeDasharray="10 10" />
      <path d={arc(-1)} stroke="#c0392b" strokeWidth={8} fill="none" opacity={0.55} />
      <path d={arc(1)} stroke="#c0392b" strokeWidth={8} fill="none" opacity={0.55} />
      <path d={`M${disc.x} ${disc.y} l ${dx * 260} -200 M${disc.x} ${disc.y} l ${dx * 260} 200`} stroke="#c0392b" strokeWidth={6} fill="none" opacity={0.45} />
      <circle cx={disc.x} cy={disc.y} r={60} fill="#fff4d6" stroke="#e0b44c" strokeWidth={4} />
      <circle cx={disc.x} cy={disc.y} r={22} fill="#fffbe8" />
      <circle cx={mac.x} cy={mac.y} r={70} fill="#e9b9a0" opacity={0.6} />
      <circle cx={mac.x} cy={mac.y} r={6} fill="#a55b3e" />
      <text x={500 + dx * 440} y={60} textAnchor="middle" fontSize={30} fill="#a87c66" fontWeight={700}>
        N
      </text>
      <text x={500 - dx * 440} y={60} textAnchor="middle" fontSize={30} fill="#a87c66" fontWeight={700}>
        T
      </text>
    </g>
  );
}

/**
 * One eye's drawing. Mouse first: click to place the chosen stamp, drag to draw with the pen,
 * drag for an arrow or a circle, click to place text, and with "Remove" click a mark to delete.
 * Works with a touch screen or pen too (pointer events).
 */
export function Diagram({ kind, eye, marks, tool, text, editable, onAdd, onRemove }: {
  kind: 'AS' | 'PS';
  eye: Eye;
  marks: PlacedMark[];
  tool: Tool | null;
  text: string;
  editable: boolean;
  onAdd: (code: string, mark: DiagramMark) => void;
  onRemove: (key: number) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<{ x: number; y: number; pts: [number, number][]; x2: number; y2: number } | null>(null);
  const at = (e: RPE) => {
    const p = svg.current!.createSVGPoint();
    p.x = e.clientX;
    p.y = e.clientY;
    const q = p.matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return [Math.round(Math.max(0, Math.min(1000, q.x))), Math.round(Math.max(0, Math.min(1000, q.y)))] as [number, number];
  };
  const down = (e: RPE<SVGSVGElement>) => {
    if (!editable || !tool || tool.kind === 'erase') return;
    const [x, y] = at(e);
    if (tool.kind === 'stamp') return onAdd(tool.code, { x, y });
    if (tool.kind === 'text') return text.trim() ? onAdd(tool.code, { x, y, t: text.trim().slice(0, 80) }) : undefined;
    svg.current!.setPointerCapture(e.pointerId);
    setDraft({ x, y, pts: [[x, y]], x2: x, y2: y });
  };
  const move = (e: RPE<SVGSVGElement>) => {
    if (!draft) return;
    const [x, y] = at(e);
    const last = draft.pts[draft.pts.length - 1]!;
    const pts = tool?.kind === 'pen' && Math.hypot(x - last[0], y - last[1]) > 8 ? [...draft.pts, [x, y] as [number, number]] : draft.pts;
    setDraft({ ...draft, pts, x2: x, y2: y });
  };
  const up = () => {
    if (!draft || !tool || tool.kind === 'erase' || tool.kind === 'stamp') return setDraft(null);
    const len = Math.hypot(draft.x2 - draft.x, draft.y2 - draft.y);
    if (tool.kind === 'pen' && draft.pts.length > 1) {
      const step = Math.ceil(draft.pts.length / 150);
      const pts = draft.pts.filter((_, i) => i % step === 0 || i === draft.pts.length - 1);
      onAdd(tool.code, { x: draft.x, y: draft.y, d: pts.map((p) => p.join(',')).join(' ') });
    } else if (tool.kind === 'arrow' && len > 15) onAdd(tool.code, { x: draft.x, y: draft.y, x2: draft.x2, y2: draft.y2 });
    else if (tool.kind === 'circle' && len > 10) onAdd(tool.code, { x: draft.x, y: draft.y, x2: Math.round(len) });
    setDraft(null);
  };
  const erasing = editable && tool?.kind === 'erase';

  return (
    <svg
      ref={svg}
      className={`diagram ${tool && editable ? `tool-${tool.kind}` : ''}`}
      viewBox="0 0 1000 1000"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      role="img"
      aria-label={`${kind === 'AS' ? 'Anterior segment' : 'Fundus'} ${eye}`}
    >
      <defs>
        <marker id={`arrowhead-${kind}-${eye}`} markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto">
          <path d="M0,0 L10,5 L0,10 z" fill="#1d4ed8" />
        </marker>
      </defs>
      {kind === 'AS' ? <AnteriorBackground eye={eye} /> : <FundusBackground eye={eye} />}
      {marks.map(({ code, mark, key }) => {
        const tk = { onPointerDown: erasing ? (e: RPE) => (e.stopPropagation(), onRemove(key)) : undefined, className: erasing ? 'erasable' : undefined };
        if (mark.d) return <polyline key={key} {...tk} points={mark.d} fill="none" stroke="#1d4ed8" strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />;
        if (mark.t) return <text key={key} {...tk} x={mark.x} y={mark.y} fontSize={34} fill="#1d4ed8" fontWeight={600}>{mark.t}</text>;
        if (mark.y2 != null && mark.x2 != null) return <line key={key} {...tk} x1={mark.x} y1={mark.y} x2={mark.x2} y2={mark.y2} stroke="#1d4ed8" strokeWidth={5} markerEnd={`url(#arrowhead-${kind}-${eye})`} />;
        if (mark.x2 != null) return <circle key={key} {...tk} cx={mark.x} cy={mark.y} r={mark.x2} fill="none" stroke="#1d4ed8" strokeWidth={5} />;
        return (
          <g key={key} {...tk}>
            <Glyph code={code} x={mark.x} y={mark.y} />
          </g>
        );
      })}
      {draft && tool?.kind === 'pen' && <polyline points={draft.pts.map((p) => p.join(',')).join(' ')} fill="none" stroke="#1d4ed8" strokeWidth={5} />}
      {draft && tool?.kind === 'arrow' && <line x1={draft.x} y1={draft.y} x2={draft.x2} y2={draft.y2} stroke="#1d4ed8" strokeWidth={5} />}
      {draft && tool?.kind === 'circle' && <circle cx={draft.x} cy={draft.y} r={Math.hypot(draft.x2 - draft.x, draft.y2 - draft.y)} fill="none" stroke="#1d4ed8" strokeWidth={5} />}
    </svg>
  );
}

/** Small read-only copy for prints. */
export function DiagramPrint({ kind, eye, marks }: { kind: 'AS' | 'PS'; eye: Eye; marks: PlacedMark[] }) {
  return <Diagram kind={kind} eye={eye} marks={marks} tool={null} text="" editable={false} onAdd={() => {}} onRemove={() => {}} />;
}
