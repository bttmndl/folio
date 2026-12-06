/** Guitar strings the player draws. A thumb-index pinch places each end. */

export type Point = { x: number; y: number };

export type Hand = { points: Point[] };

export type Pluck = { midi: number; velocity: number };

export type DrawnString = {
  a: Point;
  b: Point;
  midi: number;
  vibe: number;
  hot: boolean;
};

export type StringDraw = {
  strings: DrawnString[];
  live: { a: Point; b: Point } | null;
  armed: boolean;
  still: number;
  /** Which string each thumb is already touching, so one touch plays one string. */
  thumb: Map<number, number>;
};

const OPENS = [40, 45, 50, 55, 59, 64];
const NEON = ["#39f3ff", "#ff3df0", "#b6ff3a", "#ffb020", "#8a7dff", "#ff4d6a"];

export function createStringDraw(): StringDraw {
  return { strings: [], live: null, armed: true, still: 0, thumb: new Map() };
}

export function neonColor(index: number): string {
  return NEON[index % NEON.length]!;
}

function pinchPoint(hand: Hand): Point | null {
  const thumb = hand.points[4];
  const index = hand.points[8];
  const wrist = hand.points[0];
  const palm = hand.points[9] ?? hand.points[5];
  if (!thumb || !index || !wrist || !palm) return null;
  const scale = Math.max(0.05, Math.hypot(palm.x - wrist.x, palm.y - wrist.y));
  const gap = Math.hypot(thumb.x - index.x, thumb.y - index.y);
  const others = [12, 16, 20]
    .map((index) => hand.points[index])
    .filter((point): point is Point => !!point);
  const otherGap = others.length
    ? Math.min(...others.map((point) => Math.hypot(thumb.x - point.x, thumb.y - point.y)))
    : scale;
  if (gap > scale * 0.42) return null;
  if (otherGap < gap * 1.8) return null;
  return { x: (thumb.x + index.x) / 2, y: (thumb.y + index.y) / 2 };
}

function near(a: Point, b: Point): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < 0.03;
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const abx = bx - ax;
  const aby = by - ay;
  const denom = abx * abx + aby * aby || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / denom));
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t));
}

export function updateStrings(
  play: StringDraw,
  hands: Hand[],
  dt: number,
  viewW: number,
  viewH: number,
  shift = 0,
): Pluck[] {
  const notes: Pluck[] = [];
  const pinches = hands.map(pinchPoint).filter((p): p is Point => !!p);
  for (const string of play.strings) string.vibe = Math.max(0, string.vibe * 0.9);

  if (pinches.length < 2) {
    play.live = null;
    play.still = 0;
    play.armed = true;
  } else {
    const a = pinches[0]!;
    const b = pinches[1]!;
    const longEnough = Math.hypot(a.x - b.x, a.y - b.y) > 0.14;
    if (!longEnough) {
      play.live = null;
      play.still = 0;
    } else if (play.live && near(play.live.a, a) && near(play.live.b, b)) {
      play.still += dt;
    } else {
      play.live = { a, b };
      play.still = 0;
    }
    const duplicate = play.strings.some(
      (string) =>
        (near(string.a, a) && near(string.b, b)) || (near(string.a, b) && near(string.b, a)),
    );
    if (play.armed && play.live && play.still > 320 && play.strings.length < 6 && !duplicate) {
      play.strings.push({
        a: play.live.a,
        b: play.live.b,
        midi: OPENS[play.strings.length] ?? 64,
        vibe: 0,
        hot: false,
      });
      play.armed = false;
      play.live = null;
      play.still = 0;
    }
  }

  if (pinches.length >= 2) return notes;
  hands.forEach((hand, hi) => {
    const thumb = hand.points[4];
    if (!thumb || pinchPoint(hand)) {
      play.thumb.delete(hi);
      return;
    }
    const px = thumb.x * viewW;
    const py = thumb.y * viewH;
    const distOf = (string: DrawnString) =>
      segDist(px, py, string.a.x * viewW, string.a.y * viewH, string.b.x * viewW, string.b.y * viewH);
    const held = play.thumb.get(hi);
    if (held !== undefined) {
      const string = play.strings[held];
      if (string && distOf(string) < 36) return;
      play.thumb.delete(hi);
      return;
    }
    let best = -1;
    let bestDist = 22;
    play.strings.forEach((string, index) => {
      const dist = distOf(string);
      if (dist < bestDist) {
        bestDist = dist;
        best = index;
      }
    });
    if (best < 0) return;
    const string = play.strings[best]!;
    play.thumb.set(hi, best);
    string.vibe = 1;
    notes.push({ midi: string.midi + shift, velocity: 0.9 });
  });
  return notes;
}

export function drawStrings(g: CanvasRenderingContext2D, play: StringDraw, viewW: number, viewH: number, time: number) {
  const stroke = (a: Point, b: Point, color: string, vibe: number, dashed: boolean) => {
    const ax = a.x * viewW;
    const ay = a.y * viewH;
    const bx = b.x * viewW;
    const by = b.y * viewH;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    g.beginPath();
    const steps = 28;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const wave = Math.sin(t * Math.PI) * Math.sin(t * 16 + time * 0.045) * vibe * 22;
      const x = ax + dx * t + nx * wave;
      const y = ay + dy * t + ny * wave;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = color;
    g.shadowColor = color;
    g.shadowBlur = 12 + vibe * 22;
    g.lineWidth = dashed ? 3 : 2.5 + vibe * 5;
    g.setLineDash(dashed ? [12, 10] : []);
    g.lineCap = "round";
    g.stroke();
    g.setLineDash([]);
  };

  play.strings.forEach((string, index) => stroke(string.a, string.b, neonColor(index), string.vibe, false));
  if (play.live) stroke(play.live.a, play.live.b, "#ffffff", 0.15, true);
  g.shadowColor = "transparent";
}
