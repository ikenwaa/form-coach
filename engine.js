// FormCoach engine: rep counting and form checks from pose landmarks.
// Pure logic (no DOM), so it can be unit-tested in Node.
//
// Landmarks follow the MediaPipe Pose 33-point layout, in normalized image
// coordinates: x grows to the right, y grows downward, plus `visibility`.

export const LM = {
  NOSE: 0,
  L_SHOULDER: 11, R_SHOULDER: 12,
  L_ELBOW: 13, R_ELBOW: 14,
  L_WRIST: 15, R_WRIST: 16,
  L_HIP: 23, R_HIP: 24,
  L_KNEE: 25, R_KNEE: 26,
  L_ANKLE: 27, R_ANKLE: 28,
};

const SIDE = {
  left: { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27 },
  right: { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28 },
};

// ---------- geometry ----------

/** Angle at point b (degrees) formed by a-b-c. */
export function angle(a, b, c) {
  const abx = a.x - b.x, aby = a.y - b.y;
  const cbx = c.x - b.x, cby = c.y - b.y;
  const dot = abx * cbx + aby * cby;
  const mag = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (mag === 0) return 180;
  return (Math.acos(Math.max(-1, Math.min(1, dot / mag))) * 180) / Math.PI;
}

/** Angle (degrees) of the segment from->to measured from vertical. 0 = straight up/down. */
export function fromVertical(from, to) {
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  return (Math.atan2(dx, dy) * 180) / Math.PI;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, visibility: Math.min(a.visibility ?? 1, b.visibility ?? 1) });
const vis = (p) => p?.visibility ?? 1;

function sideScore(lm, side, keys) {
  return keys.reduce((s, k) => s + vis(lm[SIDE[side][k]]), 0);
}

/** Pick the body side the camera sees best for the given joints. */
export function bestSide(lm, keys) {
  return sideScore(lm, 'left', keys) >= sideScore(lm, 'right', keys) ? 'left' : 'right';
}

function pts(lm, side) {
  const s = SIDE[side];
  return Object.fromEntries(Object.entries(s).map(([k, i]) => [k, lm[i]]));
}

function allVisible(lm, idx, min = 0.5) {
  return idx.every((i) => vis(lm[i]) >= min);
}

/** True when the person faces the camera (shoulders wide relative to torso). */
export function isFrontView(lm) {
  if (!allVisible(lm, [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP, LM.L_KNEE, LM.R_KNEE], 0.6)) return false;
  const sw = dist(lm[LM.L_SHOULDER], lm[LM.R_SHOULDER]);
  const torso = dist(mid(lm[LM.L_SHOULDER], lm[LM.R_SHOULDER]), mid(lm[LM.L_HIP], lm[LM.R_HIP]));
  return torso > 0 && sw / torso > 0.45;
}

// ---------- exercise definitions ----------
//
// Each exercise maps a frame to one driving angle. `rest` is that angle at the
// start/end of a rep and `peak` is the target at full range of motion.
// Checks return a fault id when form breaks on that frame.

export const FAULTS = {
  shallow_squat: { cue: 'Squat deeper: hips down to knee height', short: 'Not deep enough' },
  chest_up: { cue: 'Keep your chest up', short: 'Leaning forward' },
  knees_in: { cue: 'Push your knees out over your toes', short: 'Knees caving in' },
  shallow_pushup: { cue: 'Lower your chest until elbows reach 90°', short: 'Not low enough' },
  hips_sag: { cue: 'Squeeze your glutes, hips are sagging', short: 'Hips sagging' },
  hips_high: { cue: 'Lower your hips into a straight line', short: 'Hips too high' },
  partial_curl: { cue: 'Curl all the way up', short: 'Partial curl' },
  elbow_drift: { cue: 'Keep your elbow pinned to your side', short: 'Elbow drifting' },
  body_swing: { cue: "Stand still, don't swing your body", short: 'Swinging' },
  no_lockout: { cue: 'Press all the way overhead', short: 'No lockout' },
  lean_back: { cue: "Brace your core, don't lean back", short: 'Leaning back' },
  uneven_press: { cue: 'Press both arms evenly', short: 'Uneven arms' },
  shallow_lunge: { cue: 'Drop lower: front knee to 90°', short: 'Not deep enough' },
  torso_lunge: { cue: 'Keep your torso upright', short: 'Torso leaning' },
  incomplete_return: { cue: 'Return fully to the start between reps', short: 'Incomplete return' },
  too_fast: { cue: 'Slow down and control the movement', short: 'Too fast' },
};

export const EXERCISES = {
  squat: {
    name: 'Squat',
    setup: 'Stand side-on to the camera, about 2–3 m away, with your whole body in view.',
    required: [LM.L_HIP, LM.R_HIP, LM.L_KNEE, LM.R_KNEE, LM.L_ANKLE, LM.R_ANKLE],
    rest: 165, peak: 95, depthFault: 'shallow_squat',
    measure(lm) {
      const side = bestSide(lm, ['hip', 'knee', 'ankle']);
      const p = pts(lm, side);
      return { value: angle(p.hip, p.knee, p.ankle), side, joints: [p.hip, p.knee, p.ankle] };
    },
    checks: [
      (lm, m, progress) => {
        const p = pts(lm, m.side);
        return progress > 0.3 && fromVertical(p.hip, p.shoulder) > 50 ? { fault: 'chest_up', joints: [p.shoulder, p.hip] } : null;
      },
      (lm, m, progress) => {
        if (progress < 0.6 || !isFrontView(lm)) return null;
        const kneeW = dist(lm[LM.L_KNEE], lm[LM.R_KNEE]);
        const ankleW = dist(lm[LM.L_ANKLE], lm[LM.R_ANKLE]);
        return kneeW < ankleW * 0.8 ? { fault: 'knees_in', joints: [lm[LM.L_KNEE], lm[LM.R_KNEE]] } : null;
      },
    ],
  },

  pushup: {
    name: 'Push-up',
    setup: 'Place the camera at floor level, side-on, so shoulders to feet are in view.',
    required: [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_ELBOW, LM.R_ELBOW, LM.L_WRIST, LM.R_WRIST],
    rest: 155, peak: 90, depthFault: 'shallow_pushup',
    measure(lm) {
      const side = bestSide(lm, ['shoulder', 'elbow', 'wrist']);
      const p = pts(lm, side);
      return { value: angle(p.shoulder, p.elbow, p.wrist), side, joints: [p.shoulder, p.elbow, p.wrist] };
    },
    checks: [
      (lm, m) => {
        const p = pts(lm, m.side);
        if (vis(p.ankle) < 0.4 && vis(p.knee) < 0.4) return null;
        const foot = vis(p.ankle) >= 0.4 ? p.ankle : p.knee;
        const line = angle(p.shoulder, p.hip, foot);
        if (line >= 160) return null;
        // Where is the hip relative to the shoulder→foot line? (y grows downward)
        const t = (p.hip.x - p.shoulder.x) / ((foot.x - p.shoulder.x) || 1e-6);
        const lineY = p.shoulder.y + t * (foot.y - p.shoulder.y);
        return { fault: p.hip.y > lineY ? 'hips_sag' : 'hips_high', joints: [p.shoulder, p.hip, foot] };
      },
    ],
  },

  curl: {
    name: 'Bicep curl',
    setup: 'Stand side-on with your working arm closest to the camera.',
    required: [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_ELBOW, LM.R_ELBOW, LM.L_WRIST, LM.R_WRIST],
    rest: 150, peak: 55, depthFault: 'partial_curl',
    measure(lm) {
      const side = bestSide(lm, ['shoulder', 'elbow', 'wrist']);
      const p = pts(lm, side);
      return { value: angle(p.shoulder, p.elbow, p.wrist), side, joints: [p.shoulder, p.elbow, p.wrist] };
    },
    checks: [
      (lm, m) => {
        const p = pts(lm, m.side);
        return angle(p.elbow, p.shoulder, p.hip) > 30 ? { fault: 'elbow_drift', joints: [p.shoulder, p.elbow] } : null;
      },
      (lm, m) => {
        const p = pts(lm, m.side);
        return fromVertical(p.hip, p.shoulder) > 15 ? { fault: 'body_swing', joints: [p.shoulder, p.hip] } : null;
      },
    ],
  },

  press: {
    name: 'Shoulder press',
    setup: 'Face the camera with your head, arms and hips in view. Start with hands at shoulder height.',
    required: [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_ELBOW, LM.R_ELBOW, LM.L_WRIST, LM.R_WRIST],
    rest: 90, peak: 160, depthFault: 'no_lockout',
    measure(lm) {
      const l = angle(lm[LM.L_SHOULDER], lm[LM.L_ELBOW], lm[LM.L_WRIST]);
      const r = angle(lm[LM.R_SHOULDER], lm[LM.R_ELBOW], lm[LM.R_WRIST]);
      const side = bestSide(lm, ['shoulder', 'elbow', 'wrist']);
      return { value: (l + r) / 2, side, joints: [lm[LM.L_ELBOW], lm[LM.R_ELBOW]] };
    },
    checks: [
      (lm, m) => {
        if (!allVisible(lm, [LM.L_HIP, LM.R_HIP], 0.4)) return null;
        const sh = mid(lm[LM.L_SHOULDER], lm[LM.R_SHOULDER]);
        const hp = mid(lm[LM.L_HIP], lm[LM.R_HIP]);
        return fromVertical(hp, sh) > 15 ? { fault: 'lean_back', joints: [lm[LM.L_SHOULDER], lm[LM.R_SHOULDER], lm[LM.L_HIP], lm[LM.R_HIP]] } : null;
      },
      (lm, m, progress) => {
        if (progress < 0.4) return null;
        const torso = dist(mid(lm[LM.L_SHOULDER], lm[LM.R_SHOULDER]), mid(lm[LM.L_HIP], lm[LM.R_HIP]));
        const diff = Math.abs(lm[LM.L_WRIST].y - lm[LM.R_WRIST].y);
        return torso > 0 && diff > torso * 0.15 ? { fault: 'uneven_press', joints: [lm[LM.L_WRIST], lm[LM.R_WRIST]] } : null;
      },
    ],
  },

  lunge: {
    name: 'Lunge',
    setup: 'Stand side-on to the camera with your whole body in view.',
    required: [LM.L_HIP, LM.R_HIP, LM.L_KNEE, LM.R_KNEE, LM.L_ANKLE, LM.R_ANKLE],
    rest: 165, peak: 100, depthFault: 'shallow_lunge',
    measure(lm) {
      // The front knee bends most, so drive the rep from the smaller knee angle.
      const l = angle(lm[LM.L_HIP], lm[LM.L_KNEE], lm[LM.L_ANKLE]);
      const r = angle(lm[LM.R_HIP], lm[LM.R_KNEE], lm[LM.R_ANKLE]);
      const side = l <= r ? 'left' : 'right';
      const p = pts(lm, side);
      return { value: Math.min(l, r), side, joints: [p.hip, p.knee, p.ankle] };
    },
    checks: [
      (lm, m, progress) => {
        if (progress < 0.3) return null;
        const sh = mid(lm[LM.L_SHOULDER], lm[LM.R_SHOULDER]);
        const hp = mid(lm[LM.L_HIP], lm[LM.R_HIP]);
        return fromVertical(hp, sh) > 25 ? { fault: 'torso_lunge', joints: [lm[LM.L_SHOULDER], lm[LM.R_SHOULDER], lm[LM.L_HIP], lm[LM.R_HIP]] } : null;
      },
    ],
  },
};

// ---------- rep tracker ----------

const REST_ZONE = 0.2;     // progress below this = back at the start position
const START_ZONE = 0.3;    // progress above this = a rep has begun
const COUNT_MIN = 0.55;    // reps that never get this far are ignored as noise
const FULL_ROM = 0.95;     // progress needed for full range of motion
const FAULT_FRAMES = 4;    // a fault must persist this many frames to count
const MIN_REP_MS = 1000;   // faster than this is flagged as rushed
const SMOOTHING = 0.5;     // exponential smoothing of the driving angle

export class RepTracker {
  constructor(exerciseId) {
    this.ex = EXERCISES[exerciseId];
    if (!this.ex) throw new Error(`Unknown exercise: ${exerciseId}`);
    this.exerciseId = exerciseId;
    this.reps = [];
    this.reset();
  }

  reset() {
    this.phase = 'rest';
    this.smoothed = null;
    this.rep = null;
  }

  get total() { return this.reps.length; }
  get good() { return this.reps.filter((r) => r.faults.length === 0).length; }

  progressOf(value) {
    const p = (this.ex.rest - value) / (this.ex.rest - this.ex.peak);
    return Math.max(-0.2, Math.min(1.3, p));
  }

  /**
   * Feed one frame. Returns
   *   { status: 'not_visible' } when the key joints are out of view, or
   *   { status: 'tracking', progress, angle, live: [{fault, joints}], completed: rep|null }.
   */
  update(lm, t) {
    if (!lm || !this.sideVisible(lm)) {
      return { status: 'not_visible' };
    }
    const m = this.ex.measure(lm);
    this.smoothed = this.smoothed == null ? m.value : this.smoothed + SMOOTHING * (m.value - this.smoothed);
    const progress = this.progressOf(this.smoothed);

    const live = [];
    for (const check of this.ex.checks) {
      const r = check(lm, m, progress);
      if (r) live.push(r);
    }

    let completed = null;
    if (this.phase === 'rest') {
      if (progress > START_ZONE) {
        this.phase = 'moving';
        this.rep = this.newRep(t, progress);
      }
    } else {
      const rep = this.rep;
      for (const f of live) rep.faultFrames[f.fault] = (rep.faultFrames[f.fault] || 0) + 1;
      if (progress > rep.maxProgress) {
        rep.maxProgress = progress;
        rep.minAfterPeak = progress;
        rep.peakAngle = this.smoothed;
      } else if (progress < rep.minAfterPeak) {
        rep.minAfterPeak = progress;
      }

      if (progress < REST_ZONE) {
        completed = this.finish(t, false);
        this.phase = 'rest';
      } else if (
        rep.maxProgress >= COUNT_MIN &&
        rep.minAfterPeak < rep.maxProgress - 0.25 &&
        progress > rep.minAfterPeak + 0.15
      ) {
        // Turned around for another rep without returning to the start.
        completed = this.finish(t, true);
        this.rep = this.newRep(t, progress);
      }
    }

    return { status: 'tracking', progress, angle: this.smoothed, live, completed };
  }

  sideVisible(lm) {
    // Side-on views hide the far limb, so one fully visible side is enough.
    const req = this.ex.required;
    const left = req.filter((i) => i % 2 === 1);
    const right = req.filter((i) => i % 2 === 0);
    return allVisible(lm, left, 0.5) || allVisible(lm, right, 0.5);
  }

  newRep(t, progress) {
    return { start: t, maxProgress: progress, minAfterPeak: progress, peakAngle: this.smoothed, faultFrames: {} };
  }

  finish(t, incompleteReturn) {
    const rep = this.rep;
    this.rep = null;
    if (rep.maxProgress < COUNT_MIN) return null; // a twitch, not a rep
    const faults = Object.entries(rep.faultFrames)
      .filter(([, n]) => n >= FAULT_FRAMES)
      .map(([f]) => f);
    if (rep.maxProgress < FULL_ROM) faults.unshift(this.ex.depthFault);
    if (incompleteReturn) faults.push('incomplete_return');
    const duration = t - rep.start;
    if (duration < MIN_REP_MS) faults.push('too_fast');
    const done = {
      n: this.reps.length + 1,
      faults,
      good: faults.length === 0,
      duration,
      peakAngle: Math.round(rep.peakAngle),
      rom: Math.min(100, Math.round(rep.maxProgress * 100)),
    };
    this.reps.push(done);
    return done;
  }

  summary() {
    const counts = {};
    for (const r of this.reps) for (const f of r.faults) counts[f] = (counts[f] || 0) + 1;
    const topFaults = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ id, n, ...FAULTS[id] }));
    return {
      exercise: this.exerciseId,
      total: this.total,
      good: this.good,
      quality: this.total ? Math.round((this.good / this.total) * 100) : 0,
      topFaults,
      reps: this.reps,
    };
  }
}
