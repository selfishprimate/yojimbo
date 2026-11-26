"use client";

import React, { useEffect, useRef } from "react";

const STYLE_ID = "yojimbo-keyframes";
const TRAIL_OFFSET = 4;

function injectKeyframes() {
  if (typeof document === "undefined") return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
@keyframes yojimbo-trail {
  0% { offset-distance: 0%; }
  100% { offset-distance: 100%; }
}
@keyframes yojimbo-trail-offset {
  0% { offset-distance: 50%; }
  100% { offset-distance: 150%; }
}
@keyframes yojimbo-trail-tail {
  0% { offset-distance: -${TRAIL_OFFSET}%; }
  100% { offset-distance: ${100 - TRAIL_OFFSET}%; }
}
@keyframes yojimbo-trail-offset-tail {
  0% { offset-distance: ${50 - TRAIL_OFFSET}%; }
  100% { offset-distance: ${150 - TRAIL_OFFSET}%; }
}
@keyframes yojimbo-glow {
  0% { offset-distance: ${TRAIL_OFFSET}%; }
  100% { offset-distance: ${100 + TRAIL_OFFSET}%; }
}
@keyframes yojimbo-glow-offset {
  0% { offset-distance: ${50 + TRAIL_OFFSET}%; }
  100% { offset-distance: ${150 + TRAIL_OFFSET}%; }
}`;
  document.head.appendChild(style);
}

/*
 * The beam moves on the compositor.
 *
 * Each blob is drawn with `offset-path: border-box` and sent round it by
 * `offset-distance` keyframes, which Chrome cannot run off the main thread:
 * every frame of the beam was the page's own work, and the browser restyled
 * everything animated on the page with it, 60 times a second. So once the
 * component is mounted, the same path is drawn with `transform: translate`
 * keyframes instead, which the compositor runs by itself. The box is
 * measured, its corners read from its own border-radius (lengths,
 * percentages, elliptical and pill radii, scaled down as the browser scales
 * them), and the outline is laid out as straight edges and corner arcs, split
 * so that no chord strays more than a quarter of a pixel from the curve, with
 * keyframes spaced by length so the beam keeps one speed all the way round.
 * Against the browser's own offset-path it is never more than about a
 * quarter of a pixel off. Measured again when the box changes size, and
 * picked up where it was.
 *
 * Until then, and in a browser without the Web Animations API or
 * ResizeObserver, the blobs keep their offset-path and the CSS keyframes
 * below.
 */

/** How far a chord may stray from a corner's arc, in px. */
const ARC_TOLERANCE = 0.25;

/** Where on the lap each animation starts, as a share of it. */
const START: Record<string, number> = {
  "yojimbo-trail": 0,
  "yojimbo-trail-offset": 0.5,
  "yojimbo-trail-tail": -TRAIL_OFFSET / 100,
  "yojimbo-trail-offset-tail": (50 - TRAIL_OFFSET) / 100,
  "yojimbo-glow": TRAIL_OFFSET / 100,
  "yojimbo-glow-offset": (50 + TRAIL_OFFSET) / 100,
};

type Radius = [number, number];

/** The box's corner radii as drawn: top-left, top-right, bottom-right,
 *  bottom-left, each [horizontal, vertical], scaled down together when they
 *  do not fit, as CSS does. */
function usedRadii(box: HTMLElement, w: number, h: number): Radius[] {
  const cs = getComputedStyle(box);
  const read = (value: string): Radius => {
    const [a, b = a] = value.trim().split(/\s+/);
    const len = (v: string, of: number) => (v.endsWith("%") ? (parseFloat(v) / 100) * of : parseFloat(v) || 0);
    return [len(a, w), len(b, h)];
  };
  const corners = [
    read(cs.borderTopLeftRadius),
    read(cs.borderTopRightRadius),
    read(cs.borderBottomRightRadius),
    read(cs.borderBottomLeftRadius),
  ];
  const [tl, tr, br, bl] = corners;
  const fit = (room: number, a: number, b: number) => (a + b > room ? room / (a + b) : 1);
  const f = Math.min(1, fit(w, tl[0], tr[0]), fit(w, bl[0], br[0]), fit(h, tl[1], bl[1]), fit(h, tr[1], br[1]));
  return corners.map(([x, y]) => [x * f, y * f] as Radius);
}

/** The box's border-box size as laid out, unrounded and before any
 *  transform. */
function borderBox(box: HTMLElement): [number, number] {
  const cs = getComputedStyle(box);
  const px = (v: string) => parseFloat(v) || 0;
  if (cs.boxSizing === "border-box") return [px(cs.width), px(cs.height)];
  return [
    px(cs.width) + px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth),
    px(cs.height) + px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth),
  ];
}

/** The outline as points, clockwise from the left end of the top edge, as
 *  offset-path: border-box runs; it ends where it began. */
function outline(w: number, h: number, [tl, tr, br, bl]: Radius[]): [number, number][] {
  const points: [number, number][] = [[tl[0], 0]];
  const arc = (cx: number, cy: number, [rx, ry]: Radius, from: number) => {
    const r = Math.max(rx, ry);
    const steps = r <= ARC_TOLERANCE ? 1 : Math.ceil(Math.PI / 2 / (2 * Math.acos(1 - ARC_TOLERANCE / r)));
    for (let i = 1; i <= steps; i++) {
      const a = from + ((Math.PI / 2) * i) / steps;
      points.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
    }
  };
  points.push([w - tr[0], 0]);
  arc(w - tr[0], tr[1], tr, -Math.PI / 2);
  points.push([w, h - br[1]]);
  arc(w - br[0], h - br[1], br, 0);
  points.push([bl[0], h]);
  arc(bl[0], h - bl[1], bl, Math.PI / 2);
  points.push([0, tl[1]]);
  arc(tl[0], tl[1], tl, Math.PI);
  return points;
}

/** One lap of the outline from `start` (a share of the way round), as
 *  transform keyframes for a blob of the given size, one on every point, each
 *  at its share of the length. */
function lap(points: [number, number][], start: number, bw: number, bh: number): Keyframe[] {
  const at = [0];
  for (let i = 1; i < points.length; i++) {
    at.push(at[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const total = at[at.length - 1];
  const from = (((start % 1) + 1) % 1) * total;
  const pointAt = (d: number): [number, number] => {
    let i = 1;
    while (i < at.length - 1 && at[i] < d) i++;
    const t = (d - at[i - 1]) / (at[i] - at[i - 1] || 1);
    return [points[i - 1][0] + t * (points[i][0] - points[i - 1][0]), points[i - 1][1] + t * (points[i][1] - points[i - 1][1])];
  };
  const stops = [from, ...at.filter((d) => d > from), ...at.filter((d) => d > 0 && d < from).map((d) => d + total), from + total];
  return stops.map((d, i) => {
    const [x, y] = pointAt(d > total ? d - total : d);
    // The ends exactly 0 and 1: a last offset a rounding short of 1 makes
    // the browser add a keyframe of its own at 1, with no transform, and the
    // blob blinks to the corner there, where a reversed beam starts.
    const offset = i === 0 ? 0 : i === stops.length - 1 ? 1 : Math.min(1, (d - from) / total);
    return { transform: `translate(${x - bw / 2}px, ${y - bh / 2}px)`, offset };
  });
}

export interface YojimboProps {
  /** Start color of the beam (leading edge). Default: "#3B82F6" */
  colorFrom?: string;
  /** End color of the beam (trailing edge). Default: "#8B5CF6" */
  colorTo?: string;
  /** Size of the overall beam in px. Default: 250 */
  size?: number;
  /** Size of the leading color blob in px. Defaults to size / 3 */
  colorFromSize?: number;
  /** Size of the trailing color blob in px. Defaults to size / 3 */
  colorToSize?: number;
  /** Speed of the animation. Higher = faster. Default: 20 */
  speed?: number;
  /** Border thickness visible through the mask in px. Default: 1 */
  thickness?: number;
  /** Blur amount for the beam in px. Default: 12 */
  blur?: number;
  /** Blur amount for the outer glow in px. Default: 30 */
  glowBlur?: number;
  /** Opacity of the outer glow orbs. Default: 0.7 */
  glowOpacity?: number;
  /** Whether to show the outer glow orbs. Default: true */
  glow?: boolean;
  /** Number of beams (1 or 2). Default: 2 */
  beams?: 1 | 2;
  /** Direction of the beam. Default: "clockwise" */
  direction?: "clockwise" | "counterclockwise";
  /** Additional class name for the frame */
  className?: string;
}

export function Yojimbo({
  colorFrom = "#3B82F6",
  colorTo = "#8B5CF6",
  size = 250,
  colorFromSize,
  colorToSize,
  speed = 20,
  thickness = 1,
  blur = 12,
  glowBlur = 30,
  glowOpacity = 0.7,
  glow = true,
  beams = 2,
  direction = "clockwise",
  className,
}: YojimboProps) {
  const duration = 400 / speed;
  const isReverse = direction === "counterclockwise";
  const animDir = isReverse ? "reverse" as const : "normal" as const;
  const defaultBlobSize = size / 3;
  const fromSize = colorFromSize ?? defaultBlobSize;
  const toSize = colorToSize ?? defaultBlobSize;

  // Each animated blob's CSS animation, by role: what React writes on it,
  // and where on the lap the compositor's copy starts it.
  const names: Record<string, string> = {
    glow1: isReverse ? "yojimbo-trail-tail" : "yojimbo-glow",
    glow2: isReverse ? "yojimbo-trail-offset-tail" : "yojimbo-glow-offset",
    tail1: "yojimbo-trail-tail",
    lead1: "yojimbo-trail",
    tail2: "yojimbo-trail-offset-tail",
    lead2: "yojimbo-trail-offset",
  };
  // The latest of them, for the effect's clean-up: it runs after React has
  // written the new render's styles, so what it puts back has to be those.
  const latest = useRef(names);
  latest.current = names;
  const nodes = useRef<Record<string, HTMLDivElement | null>>({});
  const bind = (role: string) => (el: HTMLDivElement | null) => {
    nodes.current[role] = el;
  };

  useEffect(() => {
    const kept: { role: string; el: HTMLDivElement; start: number }[] = [];
    for (const role of Object.keys(nodes.current)) {
      const el = nodes.current[role];
      if (el) kept.push({ role, el, start: START[names[role]] ?? 0 });
    }
    const blobs = kept.map(({ el }) => el);
    if (!blobs.length) return;
    if (typeof blobs[0].animate !== "function" || typeof ResizeObserver === "undefined" || !("borderBoxSize" in ResizeObserverEntry.prototype)) {
      injectKeyframes();
      return;
    }
    let running: Animation[] = [];
    // Each box's border-box size, unrounded: offsetWidth rounds to whole
    // pixels, and half a pixel off at the box's edge is half a pixel off
    // all the way round.
    const sizes = new Map<Element, [number, number]>();
    const place = () => {
      const time = running[0]?.currentTime ?? 0;
      running.forEach((a) => a.cancel());
      running = [];
      for (const { el, start } of kept) {
        const box = el.parentElement;
        const [w, h] = (box && sizes.get(box)) || [0, 0];
        if (!box || !w || !h) continue;
        el.style.animationName = "none";
        el.style.offsetPath = "none";
        const own = getComputedStyle(el);
        const frames = lap(outline(w, h, usedRadii(box, w, h)), start, parseFloat(own.width), parseFloat(own.height));
        const a = el.animate(frames, { duration: duration * 1000, iterations: Infinity, easing: "linear", direction: animDir });
        a.currentTime = time;
        running.push(a);
      }
    };
    // Placed at once, from the box's used size; then again whenever the
    // observer reports a box at a new size.
    const boxes = new Set(blobs.map((el) => el.parentElement).filter((b): b is HTMLElement => !!b));
    boxes.forEach((box) => sizes.set(box, borderBox(box)));
    place();
    const ro = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const [size] = entry.borderBoxSize;
        const was = sizes.get(entry.target);
        if (was && Math.abs(was[0] - size.inlineSize) < 0.01 && Math.abs(was[1] - size.blockSize) < 0.01) continue;
        sizes.set(entry.target, [size.inlineSize, size.blockSize]);
        changed = true;
      }
      if (changed) place();
    });
    boxes.forEach((box) => ro.observe(box, { box: "border-box" }));
    return () => {
      ro.disconnect();
      running.forEach((a) => a.cancel());
      kept.forEach(({ el, role }) => {
        el.style.animationName = latest.current[role];
        el.style.offsetPath = "border-box";
      });
    };
    // `names` follows `animDir`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duration, animDir, beams, glow, thickness, fromSize, toSize, className]);
  const leadColor = isReverse ? colorTo : colorFrom;
  const tailColor = isReverse ? colorFrom : colorTo;
  const frameStyle: React.CSSProperties = {
    position: "absolute",
    inset: `${-thickness}px`,
    borderRadius: "inherit",
    pointerEvents: "none",
    overflow: "hidden",
    padding: `${thickness}px`,
    WebkitMask:
      "linear-gradient(#fff 0, #fff 0) content-box exclude, linear-gradient(#fff 0, #fff 0)",
    mask: "linear-gradient(#fff 0, #fff 0) content-box exclude, linear-gradient(#fff 0, #fff 0)",
  };

  const blobBase: React.CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    borderRadius: "50%",
    offsetPath: "border-box",
    offsetAnchor: "50% 50%",
    offsetRotate: "0deg",
    mixBlendMode: "screen",
    pointerEvents: "none",
  };

  const animBase: React.CSSProperties = {
    animationDuration: `${duration}s`,
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
    animationDirection: animDir,
  };

  const leadStyle1: React.CSSProperties = {
    ...blobBase,
    ...animBase,
    width: `${fromSize}px`,
    height: `${fromSize}px`,
    background: `radial-gradient(circle, ${leadColor} 0%, ${leadColor} 20%, transparent 70%)`,
    filter: `blur(${blur}px)`,
    animationName: "yojimbo-trail",
  };

  const tailStyle1: React.CSSProperties = {
    ...blobBase,
    ...animBase,
    width: `${toSize}px`,
    height: `${toSize}px`,
    background: `radial-gradient(circle, ${tailColor} 0%, ${tailColor} 20%, transparent 70%)`,
    filter: `blur(${blur * 1.2}px)`,
    animationName: "yojimbo-trail-tail",
  };

  const leadStyle2: React.CSSProperties = {
    ...leadStyle1,
    animationName: "yojimbo-trail-offset",
  };

  const tailStyle2: React.CSSProperties = {
    ...tailStyle1,
    animationName: "yojimbo-trail-offset-tail",
  };

  const glowOrbStyle: React.CSSProperties = {
    position: "absolute",
    inset: `${-thickness}px`,
    width: `calc(100% + ${thickness * 2}px)`,
    height: `calc(100% + ${thickness * 2}px)`,
    borderRadius: "inherit",
    pointerEvents: "none",
    mixBlendMode: "screen",
  };

  const glowDot: React.CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    width: "30px",
    height: "30px",
    borderRadius: "50%",
    background: `radial-gradient(circle, ${colorFrom} 0%, ${colorFrom} 30%, transparent 100%)`,
    offsetPath: "border-box",
    offsetAnchor: "50% 50%",
    offsetRotate: "0deg",
    filter: `blur(${glowBlur}px)`,
    opacity: glowOpacity,
    mixBlendMode: "screen",
  };

  return (
    <>
      {glow && (
        <>
          <div style={glowOrbStyle} className={className}>
            <div ref={bind("glow1")} style={{ ...glowDot, ...animBase, animationName: names.glow1 }} />
          </div>
          {beams === 2 && (
            <div style={glowOrbStyle} className={className}>
              <div ref={bind("glow2")} style={{ ...glowDot, ...animBase, animationName: names.glow2 }} />
            </div>
          )}
        </>
      )}
      <div style={frameStyle} className={className}>
        <div ref={bind("tail1")} style={tailStyle1} />
        <div ref={bind("lead1")} style={leadStyle1} />
        {beams === 2 && (
          <>
            <div ref={bind("tail2")} style={tailStyle2} />
            <div ref={bind("lead2")} style={leadStyle2} />
          </>
        )}
      </div>
    </>
  );
}
