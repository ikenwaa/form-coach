import { FilesetResolver, PoseLandmarker } from './vendor/vision_bundle.mjs';
import { RepTracker, EXERCISES, FAULTS } from './engine.js';

const $ = (id) => document.getElementById(id);
const els = {
  stage: $('stage'), video: $('video'), canvas: $('overlay'), intro: $('intro'), hud: $('hud'),
  status: $('status'), statusText: $('statusText'), repCount: $('repCount'), repTarget: $('repTarget'),
  goodCount: $('goodCount'), romFill: $('romFill'), cue: $('cue'), flash: $('flash'),
  startBtn: $('startBtn'), fileInput: $('fileInput'), flipBtn: $('flipBtn'), endBtn: $('endBtn'),
  error: $('error'), chips: $('exerciseChips'), setupTip: $('setupTip'), minusBtn: $('minusBtn'),
  plusBtn: $('plusBtn'), targetOut: $('targetOut'), repLog: $('repLog'), summary: $('summary'),
  qualityRing: $('qualityRing'), qualityPct: $('qualityPct'), sumGood: $('sumGood'), sumTotal: $('sumTotal'),
  sumTip: $('sumTip'), nextSetBtn: $('nextSetBtn'), history: $('history'), soundBtn: $('soundBtn'),
};
const ctx = els.canvas.getContext('2d');

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

const state = {
  exercise: store.get('fc.exercise', 'squat'),
  target: store.get('fc.target', 10),
  voice: store.get('fc.voice', true),
  facing: 'user',
  source: null,          // 'camera' | 'file'
  stream: null,
  landmarker: null,
  tracker: null,
  running: false,
  lastVideoTime: -1,
  liveFaultFrames: {},
  lastSpoken: {},
  wakeLock: null,
};
if (!EXERCISES[state.exercise]) state.exercise = 'squat';

// ---------- exercise picker & settings ----------

function renderChips() {
  els.chips.replaceChildren(...Object.entries(EXERCISES).map(([id, ex]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.role = 'radio';
    b.textContent = ex.name;
    b.setAttribute('aria-checked', String(id === state.exercise));
    b.disabled = state.running;
    b.addEventListener('click', () => {
      state.exercise = id;
      store.set('fc.exercise', id);
      renderChips();
    });
    return b;
  }));
  els.setupTip.textContent = EXERCISES[state.exercise].setup;
}

function setTarget(n) {
  state.target = Math.max(1, Math.min(50, n));
  store.set('fc.target', state.target);
  els.targetOut.textContent = state.target;
  els.repTarget.textContent = state.target;
}
els.minusBtn.addEventListener('click', () => setTarget(state.target - 1));
els.plusBtn.addEventListener('click', () => setTarget(state.target + 1));

function renderVoice() {
  els.soundBtn.setAttribute('aria-pressed', String(state.voice));
  els.soundBtn.title = state.voice ? 'Voice cues on' : 'Voice cues off';
}
els.soundBtn.addEventListener('click', () => {
  state.voice = !state.voice;
  store.set('fc.voice', state.voice);
  if (!state.voice) speechSynthesis?.cancel();
  renderVoice();
});

// ---------- voice ----------

function say(text, { key = text, gap = 4000, interrupt = false } = {}) {
  if (!state.voice || !('speechSynthesis' in window)) return;
  const now = performance.now();
  if (state.lastSpoken[key] && now - state.lastSpoken[key] < gap) return;
  state.lastSpoken[key] = now;
  if (interrupt) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 1.1;
  speechSynthesis.speak(u);
}

// ---------- model ----------

async function loadModel() {
  if (state.landmarker) return state.landmarker;
  setStatus('loading', 'Loading pose model');
  const vision = await FilesetResolver.forVisionTasks(new URL('./vendor/wasm', import.meta.url).href);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: new URL('./models/pose_landmarker_lite.task', import.meta.url).href, delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  try {
    state.landmarker = await PoseLandmarker.createFromOptions(vision, options('GPU'));
  } catch {
    state.landmarker = await PoseLandmarker.createFromOptions(vision, options('CPU'));
  }
  return state.landmarker;
}

// ---------- sources ----------

async function startCamera() {
  showError('');
  if (!navigator.mediaDevices?.getUserMedia) {
    showError('This browser cannot open the camera here. Open FormCoach over https:// (or on localhost) in Chrome, Safari or Firefox.');
    return;
  }
  try {
    stopSource();
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: state.facing, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch (err) {
    showError(err.name === 'NotAllowedError'
      ? 'Camera permission was blocked. Allow camera access for this site in your browser settings, then try again.'
      : `Could not start the camera (${err.name}). Check no other app is using it.`);
    return;
  }
  els.video.srcObject = state.stream;
  els.video.loop = false;
  els.stage.classList.toggle('mirror', state.facing === 'user');
  state.source = 'camera';
  await begin();
}

async function startFile(file) {
  showError('');
  stopSource();
  els.video.srcObject = null;
  els.video.src = URL.createObjectURL(file);
  els.stage.classList.remove('mirror');
  state.source = 'file';
  await begin();
}

function stopSource() {
  state.stream?.getTracks().forEach((t) => t.stop());
  state.stream = null;
  if (els.video.src?.startsWith('blob:')) URL.revokeObjectURL(els.video.src);
  els.video.removeAttribute('src');
  els.video.srcObject = null;
}

async function begin() {
  newSet();
  state.running = true;
  els.intro.hidden = true;
  els.hud.hidden = false;
  els.summary.hidden = true;
  els.startBtn.hidden = true;
  els.endBtn.hidden = false;
  els.flipBtn.hidden = state.source !== 'camera';
  renderChips();
  try {
    await loadModel();
  } catch (err) {
    console.error(err);
    showError('The pose model failed to load. Check the app files are being served from a web server, then reload.');
    endSet();
    return;
  }
  await els.video.play().catch(() => {});
  try { state.wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
  setStatus('lost', 'Step into frame');
  say(`${EXERCISES[state.exercise].name}. Get into position.`, { interrupt: true });
  requestAnimationFrame(loop);
}

function newSet() {
  state.tracker = new RepTracker(state.exercise);
  state.liveFaultFrames = {};
  state.lastVideoTime = -1;
  els.repCount.textContent = '0';
  els.goodCount.textContent = '0';
  els.repLog.replaceChildren(emptyItem('Reps appear here as you go. Green is a quality rep; amber shows what to fix.'));
  els.cue.hidden = true;
}

function endSet() {
  if (!state.running && !state.tracker) return;
  state.running = false;
  stopSource();
  state.wakeLock?.release?.().catch(() => {});
  state.wakeLock = null;
  els.hud.hidden = true;
  els.intro.hidden = false;
  els.startBtn.hidden = false;
  els.endBtn.hidden = true;
  els.flipBtn.hidden = true;
  ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
  renderChips();
  if (state.tracker?.total) showSummary(state.tracker.summary());
  state.tracker = null;
}

els.startBtn.addEventListener('click', startCamera);
els.endBtn.addEventListener('click', endSet);
els.nextSetBtn.addEventListener('click', startCamera);
els.flipBtn.addEventListener('click', () => {
  state.facing = state.facing === 'user' ? 'environment' : 'user';
  startCamera();
});
els.fileInput.addEventListener('change', () => {
  const f = els.fileInput.files?.[0];
  if (f) startFile(f);
  els.fileInput.value = '';
});
els.video.addEventListener('loadedmetadata', () => {
  const { videoWidth: w, videoHeight: h } = els.video;
  if (w && h) els.stage.style.aspectRatio = `${w} / ${h}`;
});
els.video.addEventListener('ended',() => { if (state.source === 'file') endSet(); });

// ---------- main loop ----------

function loop() {
  if (!state.running) return;
  const v = els.video;
  if (v.readyState >= 2 && v.currentTime !== state.lastVideoTime && state.landmarker) {
    state.lastVideoTime = v.currentTime;
    if (els.canvas.width !== v.videoWidth) { els.canvas.width = v.videoWidth; els.canvas.height = v.videoHeight; }
    const now = performance.now();
    const res = state.landmarker.detectForVideo(v, now);
    handleFrame(res.landmarks?.[0], now);
  }
  requestAnimationFrame(loop);
}

function handleFrame(lm, now) {
  ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
  const tracker = state.tracker;
  if (!lm) {
    setStatus('lost', 'Step into frame');
    els.cue.hidden = true;
    return;
  }
  const r = tracker.update(lm, now);
  if (r.status === 'not_visible') {
    drawSkeleton(lm, []);
    setStatus('lost', 'Show your whole body');
    els.cue.hidden = true;
    return;
  }
  setStatus('tracking', 'Tracking');
  drawSkeleton(lm, r.live);

  const pct = Math.max(0, Math.min(1, r.progress)) * 100;
  els.romFill.style.height = `${pct}%`;
  els.romFill.classList.toggle('full', r.progress >= 0.95);

  // Live cue: show a fault once it persists for a few frames.
  const active = new Set(r.live.map((f) => f.fault));
  for (const k of Object.keys(state.liveFaultFrames)) if (!active.has(k)) delete state.liveFaultFrames[k];
  let shown = null;
  for (const f of active) {
    state.liveFaultFrames[f] = (state.liveFaultFrames[f] || 0) + 1;
    if (state.liveFaultFrames[f] >= 5 && !shown) shown = f;
  }
  if (shown) {
    els.cue.textContent = FAULTS[shown].cue;
    els.cue.hidden = false;
    say(FAULTS[shown].cue, { key: shown, gap: 5000 });
  } else {
    els.cue.hidden = true;
  }

  if (r.completed) onRep(r.completed);
}

function onRep(rep) {
  const t = state.tracker;
  els.repCount.textContent = t.total;
  els.goodCount.textContent = t.good;
  flash(rep.good ? 'Good rep' : FAULTS[rep.faults[0]].short, rep.good);
  say(rep.good ? `${rep.n}` : `${rep.n}. ${FAULTS[rep.faults[0]].short}`, { key: 'rep', gap: 0, interrupt: true });
  addRepRow(rep);
  if (t.total >= state.target) {
    setTimeout(() => {
      say(`Set complete. ${t.good} of ${t.total} quality reps.`, { key: 'done', gap: 0 });
      endSet();
    }, 900);
  }
}

// ---------- drawing ----------

const BONES = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32],
];

function drawSkeleton(lm, live) {
  const w = els.canvas.width, h = els.canvas.height;
  const scale = Math.max(2, w / 320);
  // Checks return the landmark objects involved; map them back to indices.
  const bad = new Set(live.flatMap((f) => f.joints.map((j) => lm.indexOf(j))).filter((i) => i >= 0));
  const isBad = (i) => bad.has(i);

  ctx.lineCap = 'round';
  for (const [a, b] of BONES) {
    const pa = lm[a], pb = lm[b];
    if ((pa.visibility ?? 1) < 0.4 || (pb.visibility ?? 1) < 0.4) continue;
    ctx.strokeStyle = isBad(a) && isBad(b) ? '#ff6b5b' : 'rgba(233,239,245,0.85)';
    ctx.lineWidth = (isBad(a) && isBad(b) ? 3 : 2) * scale;
    ctx.beginPath();
    ctx.moveTo(pa.x * w, pa.y * h);
    ctx.lineTo(pb.x * w, pb.y * h);
    ctx.stroke();
  }
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
    const p = lm[i];
    if ((p.visibility ?? 1) < 0.4) continue;
    ctx.fillStyle = isBad(i) ? '#ff6b5b' : '#ffb347';
    ctx.beginPath();
    ctx.arc(p.x * w, p.y * h, (isBad(i) ? 5 : 3.5) * scale, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---------- UI helpers ----------

function setStatus(s, text) {
  els.status.dataset.state = s;
  if (els.statusText.textContent !== text) els.statusText.textContent = text;
}

function showError(msg) {
  els.error.textContent = msg;
  els.error.hidden = !msg;
}

function flash(text, good) {
  els.flash.hidden = true;
  els.flash.textContent = text;
  els.flash.className = `flash ${good ? 'good' : 'bad'}`;
  void els.flash.offsetWidth; // restart the animation
  els.flash.hidden = false;
}

function emptyItem(text) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  return li;
}

function addRepRow(rep) {
  els.repLog.querySelector('.empty')?.remove();
  const li = document.createElement('li');
  const n = document.createElement('span');
  n.className = 'rep-n';
  n.textContent = rep.n;
  const tag = document.createElement('span');
  tag.className = `rep-tag ${rep.good ? 'good' : 'bad'}`;
  tag.textContent = rep.good ? 'Quality rep' : rep.faults.map((f) => FAULTS[f].short).join(' · ');
  const meta = document.createElement('span');
  meta.className = 'rep-meta';
  meta.textContent = `${(rep.duration / 1000).toFixed(1)}s · ${rep.rom}% ROM`;
  li.append(n, tag, meta);
  els.repLog.prepend(li);
}

function showSummary(s) {
  els.summary.hidden = false;
  els.qualityRing.style.setProperty('--p', s.quality);
  els.qualityPct.textContent = `${s.quality}%`;
  els.sumGood.textContent = s.good;
  els.sumTotal.textContent = s.total;
  els.sumTip.textContent = s.topFaults.length
    ? `Focus next set: ${s.topFaults[0].cue.toLowerCase()} (${s.topFaults[0].n} of ${s.total} reps).`
    : 'Every rep was clean. Consider adding load or reps.';
  const hist = store.get('fc.history', []);
  hist.unshift({ at: Date.now(), exercise: s.exercise, total: s.total, good: s.good, quality: s.quality });
  store.set('fc.history', hist.slice(0, 30));
  renderHistory();
  els.summary.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderHistory() {
  const hist = store.get('fc.history', []);
  if (!hist.length) return;
  els.history.replaceChildren(...hist.slice(0, 8).map((h) => {
    const li = document.createElement('li');
    const left = document.createElement('div');
    const name = document.createElement('div');
    name.textContent = EXERCISES[h.exercise]?.name ?? h.exercise;
    const when = document.createElement('div');
    when.className = 'h-when';
    when.textContent = new Date(h.at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    left.append(name, when);
    const score = document.createElement('div');
    score.className = 'h-score';
    score.textContent = `${h.good}/${h.total} · ${h.quality}%`;
    li.append(left, score);
    return li;
  }));
}

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && state.running && !state.wakeLock) {
    try { state.wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
  }
});

renderChips();
setTarget(state.target);
renderVoice();
renderHistory();
