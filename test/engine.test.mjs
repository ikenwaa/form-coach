// Run with: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RepTracker, angle, EXERCISES } from '../engine.js';

const rad = (d) => (d * Math.PI) / 180;
const P = (x, y, visibility = 0.99) => ({ x, y, visibility });

function blank() {
  // 33 landmarks, all hidden; tests fill in the visible (left) side.
  return Array.from({ length: 33 }, () => P(0.5, 0.5, 0.05));
}

/** Side-on squat. kneeDeg = knee angle, leanDeg = torso angle from vertical. */
function squatPose(kneeDeg, leanDeg = 10) {
  const lm = blank();
  const ankle = P(0.5, 0.9);
  const knee = P(0.55, 0.7); // shin leaning slightly forward
  // Rotate the knee→ankle direction by the knee angle to get knee→hip.
  const sx = ankle.x - knee.x, sy = ankle.y - knee.y;
  const len = Math.hypot(sx, sy);
  const a = Math.atan2(sy, sx) + rad(kneeDeg);
  const hip = P(knee.x + Math.cos(a) * len, knee.y + Math.sin(a) * len);
  const shoulder = P(hip.x + Math.sin(rad(leanDeg)) * 0.3, hip.y - Math.cos(rad(leanDeg)) * 0.3);
  Object.assign(lm, { 11: shoulder, 23: hip, 25: knee, 27: ankle });
  lm[13] = P(shoulder.x, shoulder.y + 0.15);
  lm[15] = P(shoulder.x, shoulder.y + 0.3);
  return lm;
}

/** Side-on curl. elbowDeg = elbow angle, driftDeg = upper arm angle away from torso. */
function curlPose(elbowDeg, driftDeg = 5, swayDeg = 0) {
  const lm = blank();
  const hip = P(0.5, 0.7);
  const shoulder = P(hip.x + Math.sin(rad(swayDeg)) * 0.35, hip.y - Math.cos(rad(swayDeg)) * 0.35);
  const elbow = P(shoulder.x + Math.sin(rad(driftDeg)) * 0.17, shoulder.y + Math.cos(rad(driftDeg)) * 0.17);
  const ux = shoulder.x - elbow.x, uy = shoulder.y - elbow.y;
  const a = Math.atan2(uy, ux) - rad(elbowDeg);
  const wrist = P(elbow.x + Math.cos(a) * 0.15, elbow.y + Math.sin(a) * 0.15);
  Object.assign(lm, { 11: shoulder, 13: elbow, 15: wrist, 23: hip, 25: P(0.5, 0.85), 27: P(0.5, 0.98) });
  return lm;
}

/** Side-on push-up. hipOffset > 0 = hips below the shoulder→ankle line. */
function pushupPose(elbowDeg, hipOffset = 0) {
  const lm = blank();
  const shoulderY = 0.5 + (1 - (elbowDeg - 70) / 100) * 0.12;
  const shoulder = P(0.3, shoulderY);
  const ankle = P(0.85, 0.75);
  const hip = P(0.57, (shoulder.y + ankle.y) / 2 + hipOffset);
  const wrist = P(0.3, 0.8);
  // Place the elbow so the shoulder-elbow-wrist angle matches.
  const mx = (shoulder.x + wrist.x) / 2, my = (shoulder.y + wrist.y) / 2;
  const half = Math.hypot(wrist.x - shoulder.x, wrist.y - shoulder.y) / 2;
  const off = half / Math.tan(rad(elbowDeg / 2));
  const elbow = P(mx - off, my);
  Object.assign(lm, { 11: shoulder, 13: elbow, 15: wrist, 23: hip, 25: P(0.71, 0.75), 27: ankle });
  return lm;
}

/** Run one rep: rest → peak → rest over `frames` frames at 30 fps. */
function runRep(tracker, poseAt, rest, peak, frames, t0 = 0) {
  const results = [];
  for (let i = 0; i <= frames; i++) {
    const phase = Math.sin((Math.PI * i) / frames); // 0 → 1 → 0
    const value = rest + (peak - rest) * phase;
    results.push(tracker.update(poseAt(value), t0 + i * 33));
  }
  // Hold at rest so smoothing settles.
  for (let i = 1; i <= 5; i++) results.push(tracker.update(poseAt(rest), t0 + (frames + i) * 33));
  return results.map((r) => r.completed).filter(Boolean);
}

test('pose builders produce the angles they claim', () => {
  const s = squatPose(100);
  assert.ok(Math.abs(angle(s[23], s[25], s[27]) - 100) < 0.5);
  const c = curlPose(60);
  assert.ok(Math.abs(angle(c[11], c[13], c[15]) - 60) < 0.5);
  const p = pushupPose(90);
  assert.ok(Math.abs(angle(p[11], p[13], p[15]) - 90) < 0.5);
});

test('squat: a deep, upright, controlled rep counts as a quality rep', () => {
  const t = new RepTracker('squat');
  const reps = runRep(t, (a) => squatPose(a, 15), 170, 85, 60);
  assert.equal(reps.length, 1);
  assert.deepEqual(reps[0].faults, []);
  assert.equal(t.good, 1);
});

test('squat: three reps in a row are counted separately', () => {
  const t = new RepTracker('squat');
  let all = [];
  for (let k = 0; k < 3; k++) all = all.concat(runRep(t, (a) => squatPose(a, 15), 170, 85, 60, k * 3000));
  assert.equal(all.length, 3);
  assert.equal(t.total, 3);
});

test('squat: half squat is counted but flagged as not deep enough', () => {
  const t = new RepTracker('squat');
  const reps = runRep(t, (a) => squatPose(a, 15), 170, 118, 60);
  assert.equal(reps.length, 1);
  assert.ok(reps[0].faults.includes('shallow_squat'));
});

test('squat: a small knee bend is ignored', () => {
  const t = new RepTracker('squat');
  const reps = runRep(t, (a) => squatPose(a, 15), 170, 140, 60);
  assert.equal(reps.length, 0);
});

test('squat: excessive forward lean is flagged', () => {
  const t = new RepTracker('squat');
  const reps = runRep(t, (a) => squatPose(a, 15 + (170 - a) * 0.6), 170, 85, 60);
  assert.ok(reps[0].faults.includes('chest_up'));
});

test('squat: rushed rep is flagged as too fast', () => {
  const t = new RepTracker('squat');
  const reps = runRep(t, (a) => squatPose(a, 15), 170, 85, 20);
  assert.ok(reps[0].faults.includes('too_fast'));
});

test('curl: strict full curl is a quality rep', () => {
  const t = new RepTracker('curl');
  const reps = runRep(t, (a) => curlPose(a), 165, 40, 60);
  assert.equal(reps.length, 1);
  assert.deepEqual(reps[0].faults, []);
});

test('curl: elbow swinging forward is flagged', () => {
  const t = new RepTracker('curl');
  const reps = runRep(t, (a) => curlPose(a, 5 + (165 - a) * 0.4), 165, 40, 60);
  assert.ok(reps[0].faults.includes('elbow_drift'));
});

test('curl: body swing is flagged', () => {
  const t = new RepTracker('curl');
  const reps = runRep(t, (a) => curlPose(a, 5, (165 - a) * 0.2), 165, 40, 60);
  assert.ok(reps[0].faults.includes('body_swing'));
});

test('curl: not extending between reps is flagged as incomplete return', () => {
  const t = new RepTracker('curl');
  const frames = [];
  // Full rep down, then oscillate between 40° and 110° without straightening.
  const seq = [];
  for (let i = 0; i <= 30; i++) seq.push(165 - (125 * i) / 30);
  for (let k = 0; k < 2; k++) {
    for (let i = 0; i <= 20; i++) seq.push(40 + (70 * i) / 20);
    for (let i = 0; i <= 20; i++) seq.push(110 - (70 * i) / 20);
  }
  for (let i = 0; i <= 30; i++) seq.push(40 + (125 * i) / 30);
  seq.forEach((a, i) => frames.push(t.update(curlPose(a), i * 40)));
  const reps = frames.map((r) => r.completed).filter(Boolean);
  assert.equal(reps.length, 3);
  assert.ok(reps[0].faults.includes('incomplete_return'));
});

test('push-up: straight body to 90° is a quality rep', () => {
  const t = new RepTracker('pushup');
  const reps = runRep(t, (a) => pushupPose(a), 165, 80, 60);
  assert.equal(reps.length, 1);
  assert.deepEqual(reps[0].faults, []);
});

test('push-up: sagging hips are flagged', () => {
  const t = new RepTracker('pushup');
  const reps = runRep(t, (a) => pushupPose(a, 0.08), 165, 80, 60);
  assert.ok(reps[0].faults.includes('hips_sag'));
});

test('push-up: piked hips are flagged', () => {
  const t = new RepTracker('pushup');
  const reps = runRep(t, (a) => pushupPose(a, -0.08), 165, 80, 60);
  assert.ok(reps[0].faults.includes('hips_high'));
});

test('hidden joints pause tracking', () => {
  const t = new RepTracker('squat');
  assert.equal(t.update(blank(), 0).status, 'not_visible');
});

test('summary reports quality percentage and most common fault', () => {
  const t = new RepTracker('squat');
  runRep(t, (a) => squatPose(a, 15), 170, 85, 60, 0);
  runRep(t, (a) => squatPose(a, 15), 170, 118, 60, 3000);
  const s = t.summary();
  assert.equal(s.total, 2);
  assert.equal(s.good, 1);
  assert.equal(s.quality, 50);
  assert.equal(s.topFaults[0].id, 'shallow_squat');
});

test('every exercise has the fields the UI needs', () => {
  for (const [id, ex] of Object.entries(EXERCISES)) {
    assert.ok(ex.name && ex.setup && ex.measure && ex.checks, id);
  }
});
