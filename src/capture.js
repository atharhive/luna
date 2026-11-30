/**
 * Luna capture: the SOP copilot.
 *
 * The reconstruction is only as good as the take, so the take is gated here,
 * on the device, before anything is uploaded. Three numbers decide whether a
 * frame is worth keeping: Laplacian variance (is it sharp), mean luminance
 * (is it exposed) and frame-to-frame difference (did the operator stop moving
 * long enough to avoid rolling-shutter smear).
 *
 * No pose estimation happens here. That is the reconstruction's job. This page
 * guides the walk, refuses bad frames, and hands the pipeline a clean take.
 */

const STEPS = [
  {
    id: "perimeter",
    title: "Perimeter walk",
    body: "Back to the wall, camera level at chest height. Walk the full edge of the room, keeping the opposite wall in frame. Overlap each pass by half.",
    target: 40,
  },
  {
    id: "corners",
    title: "Corners and openings",
    body: "Stop at each corner and each doorway. Pan slowly across the opening so the jambs and the floor threshold are both seen.",
    target: 24,
  },
  {
    id: "detail",
    title: "Detail pass",
    body: "Walk a slow figure-eight through the middle. Hold on furniture, signage and anything a visitor would ask for by name.",
    target: 30,
  },
  {
    id: "ceiling",
    title: "Height pass",
    body: "Tilt up for the ceiling and any soffit, beam or duct. Headroom is an audit rule, so it has to be captured.",
    target: 12,
  },
];

const SAMPLE_MS = 700;
const SHARPNESS_MIN = 55;
const LUMA_MIN = 0.16;
const LUMA_MAX = 0.88;
const MOTION_MAX = 0.22;

const $ = (id) => document.getElementById(id);

const state = {
  stream: null,
  recorder: null,
  chunks: [],
  running: false,
  startedAt: 0,
  step: 0,
  stepAccepted: 0,
  accepted: 0,
  rejected: 0,
  byReason: { blur: 0, exposure: 0, motion: 0 },
  frames: [],
  lastGray: null,
  lastSample: 0,
  timer: null,
  blob: null,
};

const video = $("preview");
const overlay = $("overlay");
const ctx = overlay.getContext("2d");
const scratch = document.createElement("canvas");
scratch.width = 320;
scratch.height = 240;
const sctx = scratch.getContext("2d", { willReadFrequently: true });

/* ---------------------------------------------------------------- camera */

async function openCamera() {
  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      audio: false,
    });
    video.srcObject = state.stream;
    await video.play();
    $("cap-status").textContent = "camera ready";
    $("btn-record").disabled = false;
  } catch (err) {
    $("cap-status").textContent = "no camera";
    $("cap-note").innerHTML =
      `Camera unavailable: <b>${err.name}</b>. This page needs HTTPS (or localhost) and camera permission. ` +
      `You can still record with the phone's native camera and feed the file to the pipeline.`;
    $("btn-record").disabled = true;
  }
}

/* ------------------------------------------------------------ frame math */

function grayFromScratch() {
  const { width, height } = scratch;
  const data = sctx.getImageData(0, 0, width, height).data;
  const gray = new Float32Array(width * height);
  let sum = 0;
  for (let i = 0; i < gray.length; i += 1) {
    const p = i * 4;
    const v = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255;
    gray[i] = v;
    sum += v;
  }
  return { gray, luma: sum / gray.length, width, height };
}

function laplacianVariance(gray, width, height) {
  let mean = 0;
  const inner = (width - 2) * (height - 2);
  const lap = new Float32Array(inner);
  let k = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const v = gray[i - width] + gray[i + width] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
      lap[k] = v;
      mean += v;
      k += 1;
    }
  }
  mean /= inner;
  let variance = 0;
  for (let i = 0; i < inner; i += 1) variance += (lap[i] - mean) ** 2;
  return (variance / inner) * 255 * 255;
}

function meanAbsDiff(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/* --------------------------------------------------------------- sampling */

function sampleFrame(now) {
  if (!state.running || now - state.lastSample < SAMPLE_MS) return;
  state.lastSample = now;

  sctx.drawImage(video, 0, 0, scratch.width, scratch.height);
  const { gray, luma } = grayFromScratch();
  const sharpness = laplacianVariance(gray, scratch.width, scratch.height);
  const motion = state.lastGray ? meanAbsDiff(gray, state.lastGray) : 0;
  state.lastGray = gray;

  let reason = null;
  if (sharpness < SHARPNESS_MIN) reason = "blur";
  else if (luma < LUMA_MIN || luma > LUMA_MAX) reason = "exposure";
  else if (motion > MOTION_MAX) reason = "motion";

  const t = (now - state.startedAt) / 1000;
  if (reason) {
    state.rejected += 1;
    state.byReason[reason] += 1;
    log(`t+${t.toFixed(1)}s  reject  ${reason}`, "bad");
  } else {
    state.accepted += 1;
    state.stepAccepted += 1;
    state.frames.push({ t: Number(t.toFixed(2)), sharpness: Math.round(sharpness), luma: Number(luma.toFixed(3)), motion: Number(motion.toFixed(3)) });
    log(`t+${t.toFixed(1)}s  accept  sharp ${Math.round(sharpness)}  luma ${luma.toFixed(2)}`, "ok");
    pulse();
  }

  updateHud();
  paintOverlay(motion, sharpness);
  advanceIfReady();
  requestAnimationFrame(sampleFrame);
}

let pulseTimer = null;
function pulse() {
  const el = $("flash");
  el.classList.add("pulse");
  clearTimeout(pulseTimer);
  pulseTimer = setTimeout(() => el.classList.remove("pulse"), 120);
}

function paintOverlay(motion, sharpness) {
  const { width, height } = overlay;
  ctx.clearRect(0, 0, width, height);
  if (!state.running) return;

  const barW = 120;
  const barH = 4;
  const x = 16;
  const y = height - 58;

  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.fillRect(x, y, barW, barH);
  const q = Math.min(1, sharpness / 220);
  ctx.fillStyle = q > 0.5 ? "#35d3a4" : q > 0.25 ? "#f2b455" : "#ff5d63";
  ctx.fillRect(x, y, barW * q, barH);

  ctx.font = "10px JetBrains Mono, monospace";
  ctx.fillStyle = "rgba(255,255,255,0.55)";
  ctx.fillText("sharpness", x, y - 6);
}

/* ------------------------------------------------------------------- HUD */

function updateHud() {
  $("hud-accepted").textContent = String(state.accepted);
  $("hud-rejected").textContent = String(state.rejected);
  const elapsed = state.running ? (performance.now() - state.startedAt) / 1000 : 0;
  $("hud-time").textContent = `${Math.floor(elapsed / 60)}:${String(Math.floor(elapsed % 60)).padStart(2, "0")}`;
  $("hud-rate").textContent = elapsed > 1 ? (state.accepted / (elapsed / 60)).toFixed(0) : "0";

  const warn = $("cap-warning");
  if (state.byReason.motion > state.byReason.blur && state.byReason.motion > 4) {
    warn.textContent = "slow down: motion is rejecting frames";
    warn.classList.remove("hidden");
  } else if (state.byReason.blur > 6) {
    warn.textContent = "hold still: frames are blurry";
    warn.classList.remove("hidden");
  } else if (state.byReason.exposure > 6) {
    warn.textContent = "exposure is clipping: turn away from the window";
    warn.classList.remove("hidden");
  } else {
    warn.classList.add("hidden");
  }
}

/* ------------------------------------------------------------------ steps */

function renderSteps() {
  const list = $("steps");
  list.innerHTML = STEPS.map(
    (s, i) => `
    <li class="${i === state.step ? "current" : i < state.step ? "done" : ""}">
      <span class="idx">${String(i + 1).padStart(2, "0")}</span>
      <span><b>${s.title}</b><br>${s.body}</span>
    </li>`,
  ).join("");
  $("step-title").textContent = STEPS[state.step]?.title ?? "Complete";
  $("step-body").textContent = STEPS[state.step]?.body ?? "Export the take and run the pipeline.";
}

function advanceIfReady() {
  const step = STEPS[state.step];
  if (!step) return;
  if (state.stepAccepted >= step.target) {
    state.step += 1;
    state.stepAccepted = 0;
    renderSteps();
    log(`step complete: ${step.title}`, "ok");
    if (state.step >= STEPS.length) finish();
  }
}

/* ------------------------------------------------------------- recording */

function log(text, cls = "") {
  const row = document.createElement("div");
  row.className = cls;
  row.textContent = text;
  const box = $("cap-log");
  box.prepend(row);
  while (box.children.length > 60) box.lastChild.remove();
}

function pickMime() {
  const candidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
  return candidates.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) ?? "";
}

async function start() {
  if (!state.stream) return;
  state.running = true;
  state.startedAt = performance.now();
  state.step = 0;
  state.stepAccepted = 0;
  state.accepted = 0;
  state.rejected = 0;
  state.byReason = { blur: 0, exposure: 0, motion: 0 };
  state.frames = [];
  state.lastGray = null;
  state.chunks = [];
  $("cap-log").innerHTML = "";
  $("btn-record").textContent = "Stop capture";
  $("btn-record").classList.remove("primary");
  $("cap-status").textContent = "recording";
  renderSteps();

  const mimeType = pickMime();
  try {
    state.recorder = new MediaRecorder(state.stream, mimeType ? { mimeType, videoBitsPerSecond: 12_000_000 } : undefined);
    state.recorder.ondataavailable = (e) => {
      if (e.data.size) state.chunks.push(e.data);
    };
    state.recorder.onstop = () => {
      state.blob = new Blob(state.chunks, { type: state.recorder.mimeType || "video/webm" });
      $("btn-export").disabled = false;
      $("cap-status").textContent = "take ready";
      log(`take ready: ${(state.blob.size / 1e6).toFixed(1)} MB`, "ok");
    };
    state.recorder.start(1000);
  } catch (err) {
    log(`recorder failed: ${err.message}`, "bad");
  }

  requestAnimationFrame(sampleFrame);
}

function stop() {
  state.running = false;
  $("btn-record").textContent = "Start capture";
  $("btn-record").classList.add("primary");
  $("cap-status").textContent = "processing";
  if (state.recorder && state.recorder.state !== "inactive") state.recorder.stop();
  updateHud();
}

function finish() {
  stop();
  $("cap-status").textContent = "take ready";
  $("step-title").textContent = "Capture complete";
  $("step-body").textContent = "Export the take, then run: luna build --video take.webm --out packages/<venue>";
}

/* ---------------------------------------------------------------- export */

function manifest() {
  return {
    schema: "luna.capture/1",
    created: new Date().toISOString(),
    duration_s: Number(((performance.now() - state.startedAt) / 1000).toFixed(1)),
    sop: STEPS.map((s) => ({ id: s.id, title: s.title, target: s.target })),
    devices: state.stream ? state.stream.getVideoTracks().map((t) => t.getSettings()) : [],
    thresholds: { sharpness_min: SHARPNESS_MIN, luma: [LUMA_MIN, LUMA_MAX], motion_max: MOTION_MAX },
    summary: { accepted: state.accepted, rejected: state.rejected, by_reason: state.byReason },
    frames: state.frames,
  };
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ----------------------------------------------------------------- wiring */

$("btn-record").addEventListener("click", () => {
  if (state.running) stop();
  else start();
});

$("btn-skip").addEventListener("click", () => {
  state.step = Math.min(STEPS.length - 1, state.step + 1);
  state.stepAccepted = 0;
  renderSteps();
});

$("btn-export").addEventListener("click", () => {
  if (!state.blob) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  download(state.blob, `luna-take-${stamp}.webm`);
  const json = new Blob([JSON.stringify(manifest(), null, 2)], { type: "application/json" });
  download(json, `luna-capture-${stamp}.json`);
});

window.addEventListener("resize", () => {
  overlay.width = overlay.clientWidth;
  overlay.height = overlay.clientHeight;
});

overlay.width = overlay.clientWidth || 800;
overlay.height = overlay.clientHeight || 600;
renderSteps();
openCamera();
