import {
  Input, Output, Conversion, BlobSource, BufferTarget, Mp4OutputFormat, WebMOutputFormat,
  ALL_FORMATS, Quality, canEncodeVideo, canEncodeAudio,
} from './mediabunny.min.js';
import { cleanBox, isActive, cropAround } from './clean.js';

const $ = id => document.getElementById(id);
const video = $('video'), overlay = $('overlay'), octx = overlay.getContext('2d');
let file = null, srcUrl = null, outUrl = null, boxes = [], sel = -1, job = null, busy = false, drag = null;

const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function say(text, bad = false) { $('msg').textContent = text; $('msg').className = bad ? 'bad' : ''; }
const cropBoxes = () => boxes.filter(b => b.mode === 'crop');
const patchBoxes = () => boxes.filter(b => b.mode !== 'crop');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ---------- loading ---------- */
function load(f) {
  if (!f || busy) return;
  dropResult();
  if (srcUrl) URL.revokeObjectURL(srcUrl);
  file = f; boxes = []; sel = -1; say('');
  srcUrl = URL.createObjectURL(f);
  video.src = srcUrl;
  $('drop').hidden = true; $('editor').hidden = false;
  refresh();
}
$('file').onchange = e => { load(e.target.files[0]); e.target.value = ''; };
$('again').onclick = () => $('file').click();
addEventListener('dragover', e => { e.preventDefault(); $('drop').classList.add('over'); });
addEventListener('dragleave', () => $('drop').classList.remove('over'));
addEventListener('drop', e => { e.preventDefault(); $('drop').classList.remove('over'); load(e.dataTransfer.files[0]); });

video.onloadedmetadata = () => {
  $('seek').max = video.duration;
  if (!video.videoWidth) return video.onerror();
  overlay.width = video.videoWidth; overlay.height = video.videoHeight;
  paint();
};
video.onerror = () => {
  if (!file) return;
  $('drop').hidden = false; $('editor').hidden = true; file = null;
  say('This browser cannot play that video. Try Chrome, or convert the file to MP4 first.', true);
};
for (const ev of ['loadeddata', 'seeked']) video.addEventListener(ev, paint);
video.ontimeupdate = () => { $('seek').value = video.currentTime; $('time').textContent = `${fmt(video.currentTime)} / ${fmt(video.duration || 0)}`; };
video.onplay = () => { $('play').textContent = 'Pause'; loop(); };
video.onpause = () => { $('play').textContent = 'Play'; paint(); };
$('play').onclick = () => video.paused ? video.play() : video.pause();
$('seek').oninput = e => { video.currentTime = +e.target.value; };
function loop() { paint(); if (!video.paused) requestAnimationFrame(loop); }

/* ---------- live preview ---------- */
function paint() {
  const W = overlay.width, H = overlay.height;
  octx.clearRect(0, 0, W, H);
  if (video.readyState < 2) return;
  const draw = (c, x, y, w, h) => c.drawImage(video, x, y, w, h, 0, 0, w, h);
  for (const b of patchBoxes()) if (isActive(b, video.currentTime)) cleanBox(octx, W, H, b, draw);
  const crop = cropAround(cropBoxes());
  $('crop').hidden = !cropBoxes().length;
  $('crop').textContent = crop
    ? `The darkened edges will be cut off. You keep ${Math.round(crop.s * 100)}% of the width and height, enlarged to the original size.`
    : 'Cropping leaves no picture here. Use another method for this box.';
  if (crop) {
    const x = crop.x * W, y = crop.y * H, w = crop.s * W, h = crop.s * H;
    octx.fillStyle = 'rgba(0,0,0,.72)';
    octx.beginPath(); octx.rect(0, 0, W, H); octx.rect(x, y, w, h); octx.fill('evenodd');
  }
  if (!$('outline').checked) return;
  const px = W / (overlay.clientWidth || W);
  boxes.forEach((b, i) => {
    const r = [b.x * W, b.y * H, b.w * W, b.h * H];
    octx.lineWidth = 3 * px; octx.strokeStyle = '#000'; octx.setLineDash([]); octx.strokeRect(...r);
    octx.lineWidth = 1.5 * px; octx.strokeStyle = i === sel ? '#7fe3c5' : '#fff'; octx.strokeRect(...r);
    if (i === sel) {
      const s = 10 * px;
      octx.fillStyle = '#7fe3c5';
      octx.fillRect(r[0] + r[2] - s / 2, r[1] + r[3] - s / 2, s, s);
    }
  });
}
$('outline').onchange = paint;

/* ---------- boxes ---------- */
const newBox = (x, y, w, h) => ({ x, y, w, h, mode: 'fill', from: 0, to: null });
function changed() { dropResult(); paint(); }
function dropResult() {
  if (outUrl) URL.revokeObjectURL(outUrl);
  outUrl = null; $('download').hidden = true;
}
function refresh() {
  $('go').disabled = !boxes.length || busy;
  $('hint').hidden = boxes.length > 0;
  $('add').disabled = $('again').disabled = busy;
  $('boxes').replaceChildren(...boxes.map((b, i) => {
    const li = document.createElement('li');
    li.className = i === sel ? 'on' : '';
    li.innerHTML = `<div class="row"><strong>Box ${i + 1}</strong><button type="button">Delete</button></div>
      <label>Method <select><option value="crop">Crop it out</option><option value="fill">Fill from surroundings</option><option value="blur">Blur</option></select></label>
      <label>From (seconds) <input type="number" min="0" step="0.1"></label>
      <label>To (seconds) <input type="number" min="0" step="0.1" placeholder="End"></label>`;
    const [del] = li.getElementsByTagName('button'), [mode] = li.getElementsByTagName('select'), [from, to] = li.getElementsByTagName('input');
    mode.value = b.mode; from.value = b.from; to.value = b.to ?? '';
    for (const el of [del, mode, from, to]) el.disabled = busy;
    from.parentElement.hidden = to.parentElement.hidden = b.mode === 'crop'; // a crop applies to the whole video
    del.onclick = () => remove(i);
    mode.onchange = () => { b.mode = mode.value; changed(); refresh(); };
    from.onchange = () => { b.from = Math.max(0, +from.value || 0); changed(); };
    to.onchange = () => { b.to = to.value === '' ? null : +to.value; changed(); };
    li.onpointerdown = () => {
      sel = i; paint();
      [...$('boxes').children].forEach((n, k) => n.classList.toggle('on', k === i));
    };
    return li;
  }));
}
function remove(i) { boxes.splice(i, 1); sel = boxes.length - 1; changed(); refresh(); }
// Near an edge cropping loses little and removes the logo completely, so it is the first choice there.
function suggest(b) { b.mode = (cropAround([...cropBoxes(), b])?.s ?? 0) >= 0.78 ? 'crop' : 'fill'; }
$('add').onclick = () => { boxes.push(newBox(0.72, 0.84, 0.24, 0.11)); sel = boxes.length - 1; suggest(boxes[sel]); changed(); refresh(); };

const at = e => { const r = overlay.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, 14 / r.width, 14 / r.height]; };
overlay.onpointerdown = e => {
  if (busy) return;
  const [x, y, tx, ty] = at(e), s = boxes[sel];
  overlay.setPointerCapture(e.pointerId);
  if (s && Math.abs(x - s.x - s.w) < tx && Math.abs(y - s.y - s.h) < ty) drag = { kind: 'size', b: s };
  else {
    const hit = boxes.findLastIndex(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    if (hit >= 0) { sel = hit; drag = { kind: 'move', b: boxes[hit], dx: x - boxes[hit].x, dy: y - boxes[hit].y }; }
    else { boxes.push(newBox(x, y, 0, 0)); sel = boxes.length - 1; drag = { kind: 'new', b: boxes[sel], x, y }; }
  }
  paint();
};
overlay.onpointermove = e => {
  if (!drag) return;
  let [x, y] = at(e); const b = drag.b;
  if (drag.kind === 'move') { b.x = clamp(x - drag.dx, 0, 1 - b.w); b.y = clamp(y - drag.dy, 0, 1 - b.h); }
  else {
    x = clamp(x, 0, 1); y = clamp(y, 0, 1);
    if (drag.kind === 'size') { b.w = Math.max(0.01, x - b.x); b.h = Math.max(0.01, y - b.y); }
    else { b.x = Math.min(x, drag.x); b.y = Math.min(y, drag.y); b.w = Math.abs(x - drag.x); b.h = Math.abs(y - drag.y); }
  }
  changed();
};
overlay.onpointerup = overlay.onpointercancel = () => {
  if (!drag) return;
  if (drag.kind === 'new' && (drag.b.w < 0.008 || drag.b.h < 0.008)) { boxes.pop(); sel = boxes.length - 1; }
  else if (drag.kind === 'new') suggest(drag.b);
  drag = null; paint(); refresh();
};
overlay.onkeydown = e => {
  const b = boxes[sel];
  if (!b || busy) return;
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (d) {
    e.preventDefault();
    const dx = d[0] * 0.004, dy = d[1] * 0.004;
    if (e.shiftKey) { b.w = clamp(b.w + dx, 0.01, 1 - b.x); b.h = clamp(b.h + dy, 0.01, 1 - b.y); }
    else { b.x = clamp(b.x + dx, 0, 1 - b.w); b.y = clamp(b.y + dy, 0, 1 - b.h); }
    changed();
  } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(sel); }
};

/* ---------- export ---------- */
async function run() {
  if (typeof VideoEncoder === 'undefined') throw new Error('This browser cannot process video. Use an up-to-date Chrome, Edge or Safari.');
  const crop = cropAround(cropBoxes());
  if (!crop && cropBoxes().length) throw new Error('Cropping leaves no picture. Choose another method for one of the boxes.');
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('No video was found in that file.');
    // Encoders need even dimensions.
    const W = await track.getDisplayWidth() & ~1, H = await track.getDisplayHeight() & ~1;
    const stats = await track.computePacketStats(200);
    const quality = new Quality({ bitrate: Math.round(clamp(stats.averageBitrate * 1.5, 1e6, 60e6)) });
    const mp4 = await canEncodeVideo('avc', { width: W, height: H, quality });
    // QuickTime wants AAC sound in MP4 files; AAC sources are copied untouched.
    const aac = mp4 && await canEncodeAudio('aac');
    const output = new Output({ format: mp4 ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat(), target: new BufferTarget() });
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { alpha: false });
    const cut = document.createElement('canvas');
    cut.width = W; cut.height = H;
    const cctx = cut.getContext('2d', { alpha: false });
    cctx.imageSmoothingQuality = 'high';
    const conv = await Conversion.init({
      input, output, tracks: 'primary',
      ...(aac && { audio: { codec: 'aac' } }),
      video: {
        ...(mp4 && { codec: 'avc' }),
        width: W, height: H, fit: 'fill', processedWidth: W, processedHeight: H,
        quality, forceTranscode: true, allowTransformationMetadata: false,
        process(sample) {
          sample.draw(ctx, 0, 0, W, H);
          const draw = (c, x, y, w, h) => c.drawImage(canvas, x, y, w, h, 0, 0, w, h);
          for (const b of patchBoxes()) if (isActive(b, sample.timestamp)) cleanBox(ctx, W, H, b, draw);
          if (!crop) return canvas;
          cctx.drawImage(canvas, crop.x * W, crop.y * H, crop.s * W, crop.s * H, 0, 0, W, H);
          return cut;
        },
      },
    });
    if (!conv.isValid || !conv.utilizedTracks.some(t => t.type === 'video')) {
      if (conv.discardedTracks.some(d => d.reason === 'no_encodable_target_codec' && d.track.type === 'video')) {
        throw new Error('This browser cannot save a video of this size. Try the latest Chrome.');
      }
      throw new Error('This browser cannot decode that video format. Try Chrome or Safari, or convert the file to MP4 first.');
    }
    const lostAudio = conv.discardedTracks.some(d => d.track.type === 'audio' && d.reason !== 'max_track_count_of_type_reached' && d.reason !== 'discarded_by_user');
    job = conv;
    conv.onProgress = p => { $('bar').value = p; $('pct').textContent = `${Math.floor(p * 100)}%`; };
    await conv.execute();
    return { blob: new Blob([output.target.buffer], { type: mp4 ? 'video/mp4' : 'video/webm' }), ext: mp4 ? 'mp4' : 'webm', lostAudio };
  } finally { input.dispose(); }
}

let cancelled = false;
$('cancel').onclick = () => { cancelled = true; job?.cancel(); };
$('go').onclick = async () => {
  video.pause(); dropResult(); say('');
  busy = true; cancelled = false; refresh();
  $('bar').value = 0; $('pct').textContent = '0%';
  $('go').hidden = true; $('working').hidden = false;
  try {
    const { blob, ext, lostAudio } = await run();
    if (cancelled) throw new Error('cancelled');
    outUrl = URL.createObjectURL(blob);
    const a = $('download');
    a.href = outUrl; a.download = `${file.name.replace(/\.[^.]+$/, '')}-clean.${ext}`; a.hidden = false;
    say(`Done. ${(blob.size / 1e6).toFixed(1)} MB.${lostAudio ? ' The sound could not be kept: this browser cannot read its format.' : ''}`);
  } catch (err) {
    if (cancelled) say('Cancelled.');
    else { console.error(err); say(err.message || 'Something went wrong while processing.', true); }
  } finally {
    job = null; busy = false;
    $('go').hidden = false; $('working').hidden = true; refresh();
  }
};
