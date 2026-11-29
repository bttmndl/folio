import { applyH, type Pt } from "./homography";
import { hitTest, KEYS, type KeySpec } from "./keyboard-layout";
import { previewPathPrefix } from "./preview-path-prefix";
import { findSheet } from "./sheet-find";
import { chordLabel, createGuitarPlay, drawGuitar, updateGuitar, type GuitarPlay, type Point, type TrackedHand } from "./guitar";
import { createPianoPlay, drawPiano, noteName, updatePiano, type PianoPlay } from "./piano";

export type PressStyle = "tap" | "rest";
export type PressDirection = "above" | "facing";

export type TrackerBridge = {
  getToBoard: () => number[] | null;
  getToVideo: () => number[] | null;
  getSensitivity: () => number;
  getDirection: () => PressDirection;
  getStyle: () => PressStyle;
  getLit: () => Set<string>;
  getFlags: () => { numlock: boolean; fn: boolean };
  getCalib: () => Pt[];
  onLive: (text: string) => void;
  onEvent: (id: string, phase: "down" | "up") => void;
  onSheet: (points: Pt[] | null) => void;
  onReshape: () => void;
  onGuitar: (plucks: { midi: number; velocity: number }[], label: string) => void;
  getInstrument: () => "keys" | "guitar" | "piano";
  getPitch: () => number;
  getMirrored: () => boolean;
  sheetLocked: () => boolean;
};

type LM = { x: number; y: number; z?: number };

type FingerMem = {
  streak: number;
  downId: string | null;
  dwellId: string | null;
  dwellMs: number;
  fired: boolean;
  x: number;
  y: number;
  armed: string | null;
  zHist: number[];
  yHist: number[];
  sx: number;
  sy: number;
  travel: number;
};

const FINGERS = [
  { name: "thumb", tip: 4, pip: 3 },
  { name: "index", tip: 8, pip: 6 },
  { name: "middle", tip: 12, pip: 10 },
  { name: "ring", tip: 16, pip: 14 },
  { name: "pinky", tip: 20, pip: 18 },
] as const;

const CHAINS = [
  [0, 1, 2, 3, 4],
  [0, 5, 6, 7, 8],
  [0, 9, 10, 11, 12],
  [0, 13, 14, 15, 16],
  [0, 17, 18, 19, 20],
];

function assetRoot(): string {
  if (typeof window === "undefined") return "";
  return previewPathPrefix(window.location.hostname, window.location.pathname) ?? "";
}

export async function startHandLoop(opts: {
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  facing: "user" | "environment";
  bridge: { current: TrackerBridge };
}): Promise<() => void> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("This browser has no camera.");
  }

  let running = true;
  let raf = 0;
  let stream: MediaStream | null = null;
  let landmarker: { close: () => void; detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks?: LM[][]; handedness?: { categoryName?: string }[][] } } | null =
    null;
  let poser: { close: () => void; detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks?: LM[][] } } | null = null;

  const teardown = () => {
    running = false;
    cancelAnimationFrame(raf);
    landmarker?.close();
    poser?.close();
    landmarker = null;
    poser = null;
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    if (opts.video.srcObject) opts.video.srcObject = null;
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: opts.facing },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });
    if (!running) {
      teardown();
      return teardown;
    }
    opts.video.srcObject = stream;
    await opts.video.play();
    if (!running) {
      teardown();
      return teardown;
    }

    const { FilesetResolver, HandLandmarker, PoseLandmarker } = await import("@mediapipe/tasks-vision");
    const root = assetRoot();
    const wasm = await FilesetResolver.forVisionTasks(`${root}/mediapipe`);
    const model = `${root}/mediapipe/hand_landmarker.task`;
    const common = {
      numHands: 2,
      runningMode: "VIDEO" as const,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    };
    try {
      landmarker = await HandLandmarker.createFromOptions(wasm, {
        ...common,
        baseOptions: { modelAssetPath: model, delegate: "GPU" },
      });
    } catch {
      landmarker = await HandLandmarker.createFromOptions(wasm, {
        ...common,
        baseOptions: { modelAssetPath: model, delegate: "CPU" },
      });
    }
    try {
      poser = await PoseLandmarker.createFromOptions(wasm, {
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
        baseOptions: { modelAssetPath: `${root}/mediapipe/pose_landmarker_lite.task`, delegate: "CPU" },
      });
    } catch {
      poser = null;
    }
    if (!running) {
      teardown();
      return teardown;
    }

    const mem = new Map<string, FingerMem>();
    const holders = new Map<string, number>();
    let lastTs = -1;
    let lastFrame = performance.now();
    let lastLive = "";
    let probeTick = 0;
    const probe = document.createElement("canvas");
    const probeCtx = probe.getContext("2d", { willReadFrequently: true });

    const emit = (id: string, phase: "down" | "up") => opts.bridge.current.onEvent(id, phase);

    const setDown = (fingerKey: string, keyId: string | null) => {
      const row = mem.get(fingerKey);
      if (!row || row.downId === keyId) return;
      if (row.downId) {
        const left = (holders.get(row.downId) ?? 1) - 1;
        if (left <= 0) {
          holders.delete(row.downId);
          emit(row.downId, "up");
        } else holders.set(row.downId, left);
      }
      row.downId = keyId;
      if (keyId) {
        const count = (holders.get(keyId) ?? 0) + 1;
        holders.set(keyId, count);
        if (count === 1) emit(keyId, "down");
      }
    };

    const live = (text: string) => {
      if (text === lastLive) return;
      lastLive = text;
      opts.bridge.current.onLive(text);
    };

    const guitar = createGuitarPlay();
    const piano = createPianoPlay();
    let poseMarks: LM[] | null = null;
    let seenW = 0;
    let seenH = 0;
    const frame = () => {
      if (!running || !landmarker) return;
      const video = opts.video;
      const canvas = opts.canvas;
      if (video.readyState >= 2 && video.videoWidth > 0) {
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
        }
        if (seenW !== 0 && (video.videoWidth !== seenW || video.videoHeight !== seenH)) {
          opts.bridge.current.onReshape();
        }
        seenW = video.videoWidth;
        seenH = video.videoHeight;
        const now = performance.now();
        const ts = now <= lastTs ? lastTs + 1 : now;
        lastTs = ts;
        const dt = Math.min(50, now - lastFrame);
        lastFrame = now;
        try {
          const bridge = opts.bridge.current;
          if (bridge.getInstrument() === "keys" && !bridge.sheetLocked() && probeCtx && probeTick++ % 3 === 0) {
            const long = Math.max(video.videoWidth, video.videoHeight);
            const scale = 240 / long;
            const pw = Math.max(32, Math.round(video.videoWidth * scale));
            const ph = Math.max(32, Math.round(video.videoHeight * scale));
            if (probe.width !== pw || probe.height !== ph) {
              probe.width = pw;
              probe.height = ph;
            }
            probeCtx.drawImage(video, 0, 0, pw, ph);
            const shot = probeCtx.getImageData(0, 0, pw, ph);
            const found = findSheet(shot.data, pw, ph);
            bridge.onSheet(found?.points ?? null);
          }
          const result = landmarker.detectForVideo(video, ts);
          if (bridge.getInstrument() === "guitar" && poser) {
            try {
              const posed = poser.detectForVideo(video, ts);
              poseMarks = posed.landmarks?.[0] ?? poseMarks;
            } catch {
              /* keep the last body pose */
            }
          }
          paint(canvas, result.landmarks ?? [], dt, {
            mem,
            holders,
            setDown,
            live,
            guitar,
            piano,
            pose: poseMarks,
            handed: result.handedness ?? [],
            bridge: opts.bridge,
          });
        } catch {
          /* keep the camera up if a single frame fails */
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return teardown;
  } catch (error) {
    teardown();
    throw error;
  }
}

function paint(
  canvas: HTMLCanvasElement,
  hands: LM[][],
  dt: number,
  ctx: {
    mem: Map<string, FingerMem>;
    holders: Map<string, number>;
    setDown: (finger: string, keyId: string | null) => void;
    live: (text: string) => void;
    guitar: GuitarPlay;
    piano: PianoPlay;
    pose: LM[] | null;
    handed: { categoryName?: string }[][];
    bridge: { current: TrackerBridge };
  },
) {
  const g = canvas.getContext("2d");
  if (!g) return;
  const w = canvas.width;
  const h = canvas.height;
  g.clearRect(0, 0, w, h);
  const b = ctx.bridge.current;
  if (b.getInstrument() !== "piano" && ctx.piano.ready) {
    ctx.piano.ready = false;
    ctx.piano.locked = false;
    ctx.piano.tap = null;
    ctx.piano.pinch = null;
    ctx.piano.last.clear();
    ctx.piano.held.clear();
    ctx.piano.down.clear();
    ctx.piano.aimed.clear();
    ctx.piano.aim.clear();
    ctx.piano.aimAt.clear();
    ctx.piano.bend.clear();
    ctx.piano.heldAngle.clear();
  }
  if (b.getInstrument() === "guitar") {
    const tracked: TrackedHand[] = hands.map((points, index) => {
      const hinted = ctx.handed[index]?.[0]?.categoryName;
      const wrist = points[0];
      const leftWrist = pose?.[15];
      const rightWrist = pose?.[16];
      let side: "Left" | "Right" =
        hinted === "Left" || hinted === "Right" ? hinted : wrist && wrist.x > 0.5 ? "Left" : "Right";
      if (wrist && leftWrist && rightWrist && Number.isFinite(leftWrist.x) && Number.isFinite(rightWrist.x)) {
        const dL = Math.hypot(wrist.x - leftWrist.x, wrist.y - leftWrist.y);
        const dR = Math.hypot(wrist.x - rightWrist.x, wrist.y - rightWrist.y);
        side = dL <= dR ? "Left" : "Right";
      }
      return { side, points };
    });
    if (tracked.length === 2 && tracked[0]!.side === tracked[1]!.side) {
      tracked[1] = { side: tracked[0]!.side === "Left" ? "Right" : "Left", points: tracked[1]!.points };
    }
    const pose: Point[] | null = ctx.pose
      ? ctx.pose.map((point) => {
          const visibility = (point as LM & { visibility?: number }).visibility;
          return visibility !== undefined && visibility < 0.35 ? { x: Number.NaN, y: Number.NaN } : point;
        })
      : null;
    const plucks = updateGuitar(ctx.guitar, tracked, pose, performance.now(), w, h);
    drawGuitar(g, ctx.guitar, w, h, performance.now());
    for (const hand of hands) drawHand(g, hand, w, h);
    b.onGuitar(plucks, ctx.guitar.hold ? chordLabel(ctx.guitar.frets) : "Step into frame");
    const notes = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
    ctx.live(
      plucks.length
        ? plucks.map((pluck) => notes[pluck.midi % 12]).join(" ")
        : ctx.guitar.hold
          ? "Sweep a fingertip across the strings."
          : "Step back so your shoulders and hands are in frame.",
    );
    return;
  }
  if (b.getInstrument() === "piano") {
    const screenW = typeof window === "undefined" ? w : window.innerWidth || w;
    const screenH = typeof window === "undefined" ? h : window.innerHeight || h;
    ctx.piano.shift = Math.max(0, Math.min(36, b.getPitch()));
    const played = updatePiano(
      ctx.piano,
      hands.map((points) => ({ points })),
      performance.now(),
      w,
      h,
      screenW,
      screenH,
    );
    drawPiano(g, ctx.piano, w, h, screenW, screenH);
    for (const hand of hands) drawHand(g, hand, w, h);
    const label = played.length
      ? played.map((note) => noteName(note.midi)).join(" ")
      : ctx.piano.locked
        ? "Locked"
        : "Pinch to size";
    b.onGuitar(played, label);
    ctx.live(
      played.length
        ? played.map((note) => noteName(note.midi)).join(" ")
        : ctx.piano.locked
          ? "Locked. Curl a fingertip onto a wide key."
          : "Two hands stretch the piano. Double-tap a finger to lock it.",
    );
    return;
  }
  const toBoard = b.getToBoard();
  const toVideo = b.getToVideo();
  const flags = b.getFlags();
  const lit = b.getLit();
  const hot = new Set<string>();
  const seen = new Set<string>();

  if (toBoard && toVideo) {
    for (let hi = 0; hi < hands.length; hi++) {
      const hand = hands[hi]!;
      for (const finger of FINGERS) {
        const id = `${hi}:${finger.name}`;
        seen.add(id);
        const tip = hand[finger.tip];
        const pip = hand[finger.pip];
        if (!tip || !pip) continue;
        let row = ctx.mem.get(id);
        if (!row) {
          row = {
            streak: 0,
            downId: null,
            dwellId: null,
            dwellMs: 0,
            fired: false,
            x: tip.x,
            y: tip.y,
            armed: null,
            zHist: [],
            yHist: [],
            sx: tip.x,
            sy: tip.y,
            travel: 0,
          };
          ctx.mem.set(id, row);
        }
        const jump = Math.hypot(tip.x - row.x, tip.y - row.y);
        row.x = tip.x;
        row.y = tip.y;
        row.sx = row.sx * 0.55 + tip.x * 0.45;
        row.sy = row.sy * 0.55 + tip.y * 0.45;
        const board = applyH(toBoard, { x: row.sx, y: row.sy });
        let key = jump > 0.28 ? null : hitTest(board.x, board.y);
        if (finger.name === "thumb" && key && key.id !== "space") key = null;
        if (key) hot.add(key.id);
        trackFinger(b, row, id, finger.name, tip, pip, key, jump, dt, ctx.setDown);
      }
    }
  }

  for (const [id, row] of ctx.mem) {
    if (seen.has(id)) continue;
    ctx.setDown(id, null);
    ctx.mem.delete(id);
  }

  if (toVideo) {
    const pressed = new Set(ctx.holders.keys());
    for (const key of KEYS) drawKey(g, key, toVideo, w, h, flags, lit.has(key.id), hot.has(key.id), pressed.has(key.id));
  }

  for (const hand of hands) drawHand(g, hand, w, h);

  const calib = b.getCalib();
  calib.forEach((pt, index) => {
    const x = pt.x * w;
    const y = pt.y * h;
    g.beginPath();
    g.arc(x, y, Math.max(10, w / 90), 0, Math.PI * 2);
    g.strokeStyle = "#e09a3e";
    g.lineWidth = 3;
    g.stroke();
    g.fillStyle = "#141311";
    g.font = `600 ${Math.max(14, w / 70)}px "Public Sans", sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(index + 1), x, y);
  });

  if (!toBoard) return;
  if (hands.length === 0) {
    ctx.live("Sheet aligned. Bring a hand into the frame.");
    return;
  }
  const names = [...hot].map((id) => KEYS.find((key) => key.id === id)?.label).filter(Boolean);
  ctx.live(names.length ? `Over ${names.join(", ")}` : "Fingertips are off the keys.");
}

function trackFinger(
  b: TrackerBridge,
  row: FingerMem,
  id: string,
  name: string,
  tip: LM,
  pip: LM,
  key: KeySpec | null,
  jump: number,
  dt: number,
  setDown: (finger: string, keyId: string | null) => void,
) {
  if (b.getStyle() === "rest") {
    if (row.downId) setDown(id, null);
    if (!key) {
      row.dwellId = null;
      row.dwellMs = 0;
      row.fired = false;
      return;
    }
    if (row.dwellId !== key.id) {
      row.dwellId = key.id;
      row.dwellMs = 0;
      row.fired = false;
      return;
    }
    row.dwellMs += dt;
    if (!row.fired && row.dwellMs >= 280) {
      b.onEvent(key.id, "down");
      b.onEvent(key.id, "up");
      row.fired = true;
    }
    return;
  }

  if (jump > 0.012) row.travel = Math.min(0.4, row.travel + jump);
  else row.travel *= 0.86;

  if (key) {
    if (row.dwellId !== key.id) {
      row.dwellId = key.id;
      row.dwellMs = 0;
    } else {
      row.dwellMs += dt;
    }
  } else {
    row.dwellMs = 0;
    row.dwellId = null;
    if (row.armed) row.armed = null;
  }

  if (row.armed && row.dwellId !== row.armed) row.armed = null;
  if (!key || row.armed === key.id) {
    row.streak = 0;
    return;
  }
  if (row.dwellMs >= 80 && row.travel > 0.02) {
    setDown(id, key.id);
    setDown(id, null);
    row.armed = key.id;
    row.travel = 0;
  }
}

function drawKey(
  g: CanvasRenderingContext2D,
  key: KeySpec,
  toVideo: number[],
  w: number,
  h: number,
  flags: { numlock: boolean; fn: boolean },
  lit: boolean,
  hot: boolean,
  pressed: boolean,
) {
  const inset = Math.min(key.w, key.h) * 0.08;
  const quad = [
    { x: key.x + inset, y: key.y + inset },
    { x: key.x + key.w - inset, y: key.y + inset },
    { x: key.x + key.w - inset, y: key.y + key.h - inset },
    { x: key.x + inset, y: key.y + key.h - inset },
  ].map((p) => {
    const n = applyH(toVideo, p);
    return { x: n.x * w, y: n.y * h };
  });
  g.beginPath();
  g.moveTo(quad[0]!.x, quad[0]!.y);
  for (let i = 1; i < 4; i++) g.lineTo(quad[i]!.x, quad[i]!.y);
  g.closePath();
  if (pressed || lit) {
    g.fillStyle = pressed ? "rgba(224,154,62,0.78)" : "rgba(224,154,62,0.4)";
    g.fill();
  } else if (hot) {
    g.fillStyle = "rgba(243,239,228,0.16)";
    g.fill();
  }
  g.strokeStyle = pressed || lit || hot ? "#e09a3e" : "rgba(243,239,228,0.28)";
  g.lineWidth = pressed || hot ? Math.max(2, w / 420) : Math.max(1, w / 900);
  g.stroke();

  if (!pressed && !lit && !hot) return;

  const cx = (quad[0]!.x + quad[1]!.x + quad[2]!.x + quad[3]!.x) / 4;
  const cy = (quad[0]!.y + quad[1]!.y + quad[2]!.y + quad[3]!.y) / 4;
  const kh = (Math.hypot(quad[3]!.x - quad[0]!.x, quad[3]!.y - quad[0]!.y) + Math.hypot(quad[2]!.x - quad[1]!.x, quad[2]!.y - quad[1]!.y)) / 2;
  if (kh < 12) return;
  const label = capLabel(key, flags);
  if (!label) return;
  g.fillStyle = pressed || lit ? "#2a1c08" : "#f3efe4";
  g.font = `600 ${Math.max(9, kh * 0.38)}px "Public Sans", sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(label, cx, cy);
}

function capLabel(key: KeySpec, flags: { numlock: boolean; fn: boolean }): string {
  if (key.kind.t === "num" && !flags.numlock) return key.sub || key.legend;
  if (key.kind.t === "fn" && flags.fn) return key.sub || key.legend;
  return key.legend;
}

function drawHand(g: CanvasRenderingContext2D, hand: LM[], w: number, h: number) {
  g.strokeStyle = "rgba(243,239,228,0.7)";
  g.lineWidth = Math.max(2, w / 520);
  g.lineJoin = "round";
  g.lineCap = "round";
  for (const chain of CHAINS) {
    g.beginPath();
    chain.forEach((index, n) => {
      const p = hand[index];
      if (!p) return;
      const x = p.x * w;
      const y = p.y * h;
      if (n === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.stroke();
  }
  for (const finger of FINGERS) {
    const tip = hand[finger.tip];
    if (!tip) continue;
    g.beginPath();
    g.arc(tip.x * w, tip.y * h, Math.max(5, w / 180), 0, Math.PI * 2);
    g.fillStyle = "#e09a3e";
    g.fill();
  }
}
