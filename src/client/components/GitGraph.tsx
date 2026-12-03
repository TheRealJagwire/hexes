import { useState } from "preact/hooks";

/** One commit in the graph. List commits newest first. */
export interface GraphCommit {
  id: string;
  /** Short hash shown in the hash column; falls back to `id`. */
  hash?: string;
  /** Column the commit sits in: 0 is the leftmost lane (usually main). */
  lane: number;
  message: string;
  /** Parent ids. The first is the first parent; any others are branches merged in. */
  parents: string[];
  /** Branch or tag names drawn as pills before the message. */
  refs?: string[];
  /** Draws the refs as tags (with a diamond) instead of branches. */
  tag?: boolean;
  /** Marks the checked-out commit with a ring. */
  head?: boolean;
  /** Initials shown in the avatar dot. */
  author?: string;
  /** Relative time, e.g. "2h ago". */
  time?: string;
}

/** Lane colors, from the theme tokens so they follow the light/dark switch. */
export const LANES = [
  { line: "var(--blessed)", bg: "var(--blessed-bg)" },
  { line: "var(--verified)", bg: "var(--verified-bg)" },
  { line: "var(--blocked)", bg: "var(--blocked-bg)" },
  { line: "var(--published)", bg: "var(--published-bg)" },
  { line: "var(--ready)", bg: "var(--ready-bg)" },
  { line: "var(--accent)", bg: "var(--accent-bg)" },
  { line: "var(--draft)", bg: "var(--draft-bg)" },
] as const;

/** A lane's line and pill colors; lanes past the last color reuse them from the start. */
export const laneColor = (lane: number) => LANES[lane % LANES.length] ?? LANES[0];

/** Pill text is monospace, so its width is known without measuring the DOM. */
const MONO_CHAR = 7.2;

interface Placed extends GraphCommit {
  x: number;
  y: number;
}

/**
 * A git history graph: colored lanes, curved branch and merge lines, ref pills and a commit
 * table. Hovering a row fades every lane but that row's.
 */
export function GitGraph({
  commits,
  width = 680,
  rowHeight = 40,
  onCommitClick,
}: {
  commits: GraphCommit[];
  width?: number;
  rowHeight?: number;
  onCommitClick?: (commit: GraphCommit) => void;
}) {
  const [hovered, setHovered] = useState<GraphCommit | null>(null);
  const focusLane = hovered?.lane ?? null;

  const ROW = rowHeight;
  const y0 = ROW * 0.75;
  const laneX = (lane: number) => 30 + lane * 26;
  const maxLane = commits.reduce((m, c) => Math.max(m, c.lane), 0);
  const hashX = laneX(maxLane) + 40;
  const textX = hashX + 70;
  const height = y0 * 2 + Math.max(0, commits.length - 1) * ROW;

  const placed: Placed[] = commits.map((c, i) => ({ ...c, x: laneX(c.lane), y: y0 + i * ROW }));
  const byId = new Map(placed.map((c) => [c.id, c]));
  const dim = (lane: number) => focusLane !== null && focusLane !== lane;
  const fade = { transition: "opacity .15s" };

  const edges = placed.flatMap((c) =>
    c.parents.flatMap((pid, k) => {
      const p = byId.get(pid);
      if (!p) return [];
      const lane = Math.max(c.lane, p.lane);
      let d: string;
      if (c.x === p.x) d = `M${c.x} ${c.y}L${p.x} ${p.y}`;
      // A merge bends in right under the merge commit.
      else if (k > 0) {
        d = `M${c.x} ${c.y}C${c.x} ${c.y + ROW * 0.6} ${p.x} ${c.y + ROW * 0.4} ${p.x} ${
          c.y + ROW
        }L${p.x} ${p.y}`;
      } // A new branch bends out right next to the commit it starts from.
      else {
        d = `M${c.x} ${c.y}L${c.x} ${p.y - ROW}C${c.x} ${p.y - ROW * 0.4} ${p.x} ${
          p.y - ROW * 0.6
        } ${p.x} ${p.y}`;
      }
      return [{ key: `${c.id}-${pid}`, d, lane }];
    })
  );

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Git commit graph"
      class="block h-auto w-full overflow-visible font-sans"
    >
      {placed.map((c) => (
        <g
          key={`row-${c.id}`}
          onMouseEnter={() => setHovered(c)}
          onMouseLeave={() => setHovered(null)}
          onClick={onCommitClick ? () => onCommitClick(c) : undefined}
          style={{ cursor: onCommitClick ? "pointer" : "default" }}
        >
          <rect
            x={6}
            y={c.y - ROW / 2 + 2}
            width={width - 12}
            height={ROW - 4}
            rx={8}
            fill="var(--panel2)"
            opacity={hovered?.id === c.id ? 1 : 0}
            style={fade}
          />
          <rect x={0} y={c.y - ROW / 2} width={width} height={ROW} fill="transparent" />
        </g>
      ))}

      <g pointer-events="none">
        {edges.map((e) => (
          <path
            key={e.key}
            d={e.d}
            fill="none"
            stroke={laneColor(e.lane).line}
            stroke-width={2.25}
            stroke-linecap="round"
            opacity={dim(e.lane) ? 0.18 : 1}
            style={fade}
          />
        ))}

        {placed.map((c) => {
          const color = laneColor(c.lane);
          const merge = c.parents.length > 1;
          let x = textX;
          const pills = (c.refs ?? []).map((name) => {
            const pad = c.tag ? 20 : 9;
            const w = name.length * MONO_CHAR + pad + 9;
            const pill = (
              <g key={name}>
                <rect x={x} y={c.y - 10} width={w} height={20} rx={10} fill={color.bg} />
                {c.tag && (
                  <text
                    x={x + 8}
                    y={c.y}
                    dominant-baseline="central"
                    fill={color.line}
                    font-size={11}
                  >
                    ◆
                  </text>
                )}
                <text
                  x={x + pad}
                  y={c.y}
                  dominant-baseline="central"
                  fill={color.line}
                  font-size={12}
                  class="font-mono"
                >
                  {name}
                </text>
              </g>
            );
            x += w + 6;
            return pill;
          });

          return (
            <g key={c.id}>
              <g opacity={dim(c.lane) ? 0.18 : 1} style={fade}>
                {c.head && (
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={11}
                    fill="none"
                    stroke={color.line}
                    stroke-width={1}
                    opacity={0.5}
                  />
                )}
                <circle cx={c.x} cy={c.y} r={merge ? 7 : 5.5} fill={color.line} />
                {merge && <circle cx={c.x} cy={c.y} r={2.6} fill="var(--bg)" />}
              </g>

              <text
                x={hashX}
                y={c.y}
                dominant-baseline="central"
                font-size={12}
                fill="var(--placeholder)"
                class="font-mono"
              >
                {(c.hash ?? c.id).slice(0, 7)}
              </text>
              {pills}
              <text
                x={x + (pills.length ? 4 : 0)}
                y={c.y}
                dominant-baseline="central"
                font-size={14}
                fill="var(--ink)"
              >
                {c.message}
              </text>
              {c.author && (
                <>
                  <circle cx={width - 84} cy={c.y} r={10} fill="var(--panel2)" />
                  <text
                    x={width - 84}
                    y={c.y}
                    text-anchor="middle"
                    dominant-baseline="central"
                    font-size={11}
                    fill="var(--muted)"
                  >
                    {c.author}
                  </text>
                </>
              )}
              {c.time && (
                <text
                  x={width - 16}
                  y={c.y}
                  text-anchor="end"
                  dominant-baseline="central"
                  font-size={12}
                  fill="var(--placeholder)"
                >
                  {c.time}
                </text>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
