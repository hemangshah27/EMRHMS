import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { say } from '../keys';

/**
 * Arranged boxes (user 17 Dec, Settings > Rules RUL-021). A screen's boxes sit in 1 to 4 columns that fill the
 * width. Each user presses "Arrange", drags a box by its blue bar into another column or place (or uses the
 * arrow buttons), widens or narrows the columns, then presses "Lock". Saved on the server for that user, so it
 * follows them to any PC; "Default" puts the screen back. On a phone the boxes stay in one column.
 */
export type Box = { id: string; title: string; node: ReactNode };
export type BoardLayout = { cols: { w: number; boxes: string[] }[] };

const useLayouts = () =>
  useQuery({ queryKey: ['me-layouts'], staleTime: 5 * 60_000, queryFn: () => api<{ layouts: Record<string, BoardLayout>; allowed: boolean }>('/api/me/layouts') });

/** The saved layout made to fit today's boxes: unknown ids dropped, new boxes added to the shortest column. */
function fit(saved: BoardLayout | undefined, def: BoardLayout, ids: string[]): BoardLayout {
  const base = saved?.cols?.length ? saved : def;
  const known = new Set(ids);
  const cols = base.cols.map((c) => ({ w: c.w, boxes: c.boxes.filter((b) => known.has(b)) }));
  const placed = new Set(cols.flatMap((c) => c.boxes));
  for (const id of ids)
    if (!placed.has(id)) {
      const home = def.cols.findIndex((c) => c.boxes.includes(id));
      (cols[home >= 0 && home < cols.length ? home : cols.length - 1] ?? cols[0]!).boxes.push(id);
    }
  return { cols };
}

export function Board({ screen, boxes, defaultLayout }: { screen: string; boxes: Box[]; defaultLayout: BoardLayout }) {
  const q = useLayouts();
  const qc = useQueryClient();
  const ids = boxes.map((b) => b.id);
  const saved = q.data?.layouts[screen];
  const [draft, setDraft] = useState<BoardLayout | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const arranging = !!draft;
  const layout = fit(draft ?? saved, defaultLayout, ids);
  const byId = new Map(boxes.map((b) => [b.id, b]));
  useEffect(() => setDraft(null), [screen]);

  const persist = async (l: BoardLayout | null) => {
    try {
      await api(`/api/me/layouts/${screen}`, { method: 'PUT', body: { layout: l } });
      await qc.invalidateQueries({ queryKey: ['me-layouts'] });
      setDraft(null);
      say(l ? 'Boxes locked in place.' : 'Boxes back to the default.');
    } catch (e) {
      say(errorText(e));
    }
  };
  const edit = (fn: (l: BoardLayout) => void) => {
    const next: BoardLayout = { cols: layout.cols.map((c) => ({ w: c.w, boxes: [...c.boxes] })) };
    fn(next);
    setDraft(next);
  };
  const where = (l: BoardLayout, id: string) => {
    const c = l.cols.findIndex((x) => x.boxes.includes(id));
    return { c, i: c >= 0 ? l.cols[c]!.boxes.indexOf(id) : -1 };
  };
  const moveTo = (id: string, col: number, index?: number) =>
    edit((l) => {
      const at = where(l, id);
      if (at.c >= 0) l.cols[at.c]!.boxes.splice(at.i, 1);
      const target = l.cols[col]!.boxes;
      target.splice(index ?? target.length, 0, id);
    });
  const nudge = (id: string, dc: number, di: number) => {
    const at = where(layout, id);
    if (dc) {
      const c = at.c + dc;
      if (c >= 0 && c < layout.cols.length) moveTo(id, c, Math.min(at.i, layout.cols[c]!.boxes.length));
    } else {
      const i = at.i + di;
      if (i >= 0 && i < layout.cols[at.c]!.boxes.length) moveTo(id, at.c, i);
    }
  };
  const widen = (c: number, d: number) =>
    edit((l) => {
      const col = l.cols[c]!;
      col.w = Math.min(10, Math.max(2, col.w + d));
    });
  const columns = (n: number) =>
    edit((l) => {
      while (l.cols.length < n) l.cols.push({ w: 4, boxes: [] });
      while (l.cols.length > n) {
        const gone = l.cols.pop()!;
        l.cols[l.cols.length - 1]!.boxes.push(...gone.boxes);
      }
    });

  const allowed = q.data?.allowed ?? false;
  return (
    <>
      {allowed && (
        <div className="board-bar">
          {arranging ? (
            <>
              <span className="muted">Drag a box by its blue bar, or use the arrows. Columns:</span>
              {[1, 2, 3, 4].map((n) => (
                <button key={n} className={layout.cols.length === n ? 'primary' : ''} onClick={() => columns(n)}>
                  {n}
                </button>
              ))}
              <button onClick={() => void persist(null)}>Default</button>
              <button onClick={() => setDraft(null)}>Cancel</button>
              <button className="primary" onClick={() => void persist(layout)}>
                🔒 Lock
              </button>
            </>
          ) : (
            <button className="link" title="Move the boxes of this screen (only for you)" onClick={() => setDraft(layout)}>
              🔓 Arrange boxes
            </button>
          )}
        </div>
      )}
      <div className={`board ${arranging ? 'arranging' : ''}`} style={{ gridTemplateColumns: layout.cols.map((c) => `minmax(0, ${c.w}fr)`).join(' ') }}>
        {layout.cols.map((col, ci) => (
          <div
            key={ci}
            className={`board-col ${arranging && over === ci ? 'drop' : ''}`}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              setOver(ci);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              e.preventDefault();
              if (!drag) return;
              // drop above the box under the pointer, or at the end of the column
              const frames = Array.from((e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(':scope > .box-frame'));
              const idx = frames.findIndex((f) => e.clientY < f.getBoundingClientRect().top + f.getBoundingClientRect().height / 2);
              moveTo(drag, ci, idx < 0 ? undefined : idx);
              setDrag(null);
              setOver(null);
            }}
          >
            {arranging && (
              <div className="box-handle" style={{ background: '#5b7083', cursor: 'default' }}>
                <strong>Column {ci + 1}</strong>
                <button title="Narrower" onClick={() => widen(ci, -1)}>
                  −
                </button>
                <button title="Wider" onClick={() => widen(ci, 1)}>
                  +
                </button>
              </div>
            )}
            {col.boxes.map((id) => {
              const b = byId.get(id);
              if (!b) return null;
              return (
                <div key={id} className="box-frame">
                  {arranging && (
                    <div className="box-handle" draggable onDragStart={() => setDrag(id)} onDragEnd={() => (setDrag(null), setOver(null))}>
                      <strong>⠿ {b.title}</strong>
                      <button title="Move left" onClick={() => nudge(id, -1, 0)}>
                        ◀
                      </button>
                      <button title="Move up" onClick={() => nudge(id, 0, -1)}>
                        ▲
                      </button>
                      <button title="Move down" onClick={() => nudge(id, 0, 1)}>
                        ▼
                      </button>
                      <button title="Move right" onClick={() => nudge(id, 1, 0)}>
                        ▶
                      </button>
                    </div>
                  )}
                  <div className="box-body">{b.node}</div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </>
  );
}
