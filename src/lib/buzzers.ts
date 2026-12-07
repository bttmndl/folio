/** Round note buttons. Draw a circle, then tap it. Left to right is low to high. */

export type Point = { x: number; y: number };

export type Hand = { points: Point[] };

export type BuzzerNote = { midi: number; velocity: number };

export type Buzzer = { x: number; y: number; r: number; vibe: number };

export type BuzzerPlay = {
  buttons: Buzzer[];
  trails: Map<number, Point[]>;
  held: Map<number, number>;
};

const NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const MAX = 16;

export function createBuzzerPlay(): BuzzerPlay {
  return { buttons: [], trails: new Map(), held: new Map() };
}

export function buzzerName(midi: number): string {
  return `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

export function midiAt(buttons: Buzzer[], index: number, shift: number): number {
  const place = buttons.filter((button) => button.x < buttons[index]!.x - 0.001).length;
  return 48 + shift + place;
}

function hypot(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function pathLength(points: Point[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += hypot(points[i]!, points[i - 1]!);
  return length;
}

function findLoop(points: Point[], viewW: number, viewH: number): Buzzer | null {
  const end = points[points.length - 1];
  if (!end || points.length < 12) return null;
  for (let start = 0; start < points.length - 11; start++) {
    if (hypot(points[start]!, end) > 0.07) continue;
    const loop = points.slice(start);
    const fitted = fitCircle(loop, viewW, viewH);
    if (fitted) return fitted;
  }
  return null;
}

function fitCircle(points: Point[], viewW: number, viewH: number): Buzzer | null {
  if (points.length < 12) return null;
  const start = points[0]!;
  const end = points[points.length - 1]!;
  if (hypot(start, end) > 0.08) return null;
  if (pathLength(points) < 0.3) return null;
  let sx = 0;
  let sy = 0;
  for (const point of points) {
    sx += point.x * viewW;
    sy += point.y * viewH;
  }
  const cx = sx / points.length;
  const cy = sy / points.length;
  const radii = points.map((point) => Math.hypot(point.x * viewW - cx, point.y * viewH - cy));
  const mean = radii.reduce((sum, radius) => sum + radius, 0) / radii.length;
  if (mean < 28 || mean > Math.min(viewW, viewH) * 0.34) return null;
  const variance = radii.reduce((sum, radius) => sum + (radius - mean) ** 2, 0) / radii.length;
  if (Math.sqrt(variance) / mean > 0.42) return null;
  return { x: cx / viewW, y: cy / viewH, r: mean, vibe: 0 };
}

export function updateBuzzers(
  play: BuzzerPlay,
  hands: Hand[],
  viewW: number,
  viewH: number,
  shift = 0,
): BuzzerNote[] {
  const notes: BuzzerNote[] = [];
  for (const button of play.buttons) button.vibe = Math.max(0, button.vibe * 0.88);
  const seen = new Set<number>();

  hands.forEach((hand, hi) => {
    const tip = hand.points[8];
    if (!tip) return;
    seen.add(hi);
    const trail = play.trails.get(hi) ?? [];
    const last = trail[trail.length - 1];
    if (!last || hypot(last, tip) > 0.012) trail.push({ x: tip.x, y: tip.y });
    if (trail.length > 64) trail.splice(0, trail.length - 48);
    const fitted = findLoop(trail, viewW, viewH);
    const crowded =
      fitted &&
      play.buttons.some((button) => Math.hypot((button.x - fitted.x) * viewW, (button.y - fitted.y) * viewH) < fitted.r * 0.7);
    if (fitted && !crowded && play.buttons.length < MAX) {
      play.buttons.push(fitted);
      trail.length = 0;
      play.held.set(hi, play.buttons.length - 1);
    }
    play.trails.set(hi, trail);

    const px = tip.x * viewW;
    const py = tip.y * viewH;
    const inside = (button: Buzzer) => Math.hypot(px - button.x * viewW, py - button.y * viewH) < button.r;
    const holding = play.held.get(hi);
    if (holding !== undefined) {
      const button = play.buttons[holding];
      if (button && inside(button)) return;
      play.held.delete(hi);
      return;
    }
    let best = -1;
    let bestDist = Infinity;
    play.buttons.forEach((button, index) => {
      const dist = Math.hypot(px - button.x * viewW, py - button.y * viewH);
      if (dist < button.r && dist < bestDist) {
        bestDist = dist;
        best = index;
      }
    });
    if (best < 0) return;
    play.held.set(hi, best);
    const button = play.buttons[best]!;
    button.vibe = 1;
    notes.push({ midi: midiAt(play.buttons, best, shift), velocity: 0.9 });
  });

  for (const id of play.trails.keys()) if (!seen.has(id)) play.trails.delete(id);
  return notes;
}

export function drawBuzzers(
  g: CanvasRenderingContext2D,
  play: BuzzerPlay,
  viewW: number,
  viewH: number,
  shift: number,
) {
  for (const trail of play.trails.values()) {
    if (trail.length < 2) continue;
    g.beginPath();
    trail.forEach((point, index) => {
      const x = point.x * viewW;
      const y = point.y * viewH;
      if (index === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.strokeStyle = "rgba(255,255,255,0.7)";
    g.lineWidth = 3;
    g.stroke();
  }

  play.buttons.forEach((button, index) => {
    const x = button.x * viewW;
    const y = button.y * viewH;
    const pulse = 1 + button.vibe * 0.08;
    g.beginPath();
    g.arc(x, y, button.r * pulse, 0, Math.PI * 2);
    g.fillStyle = button.vibe > 0.2 ? "rgba(244, 196, 96, 0.9)" : "rgba(20, 16, 12, 0.72)";
    g.strokeStyle = "#f4c460";
    g.lineWidth = 4 + button.vibe * 6;
    g.shadowColor = "#f4c460";
    g.shadowBlur = 12 + button.vibe * 18;
    g.fill();
    g.stroke();
    g.shadowColor = "transparent";
    g.fillStyle = button.vibe > 0.2 ? "#1a140c" : "#f4efe4";
    g.font = `700 ${Math.max(16, button.r * 0.42)}px sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(buzzerName(midiAt(play.buttons, index, shift)), x, y);
  });
}
