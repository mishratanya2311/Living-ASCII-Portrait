(() => {
  'use strict';

  const canvas = document.getElementById('artCanvas');
  const canvasWrap = document.getElementById('canvasWrap');
  const ctx = canvas.getContext('2d', { alpha: false });
  const input = document.getElementById('imageInput');
  const dropZone = document.getElementById('dropZone');
  const emptyState = document.getElementById('emptyState');
  const sampleBtn = document.getElementById('sampleBtn');
  const imageName = document.getElementById('imageName');
  const dimensions = document.getElementById('dimensions');

  const density = document.getElementById('density');
  const densityValue = document.getElementById('densityValue');
  const palette = document.getElementById('palette');
  const colorMode = document.getElementById('colorMode');
  const bloomToggle = document.getElementById('bloom');
  const animateToggle = document.getElementById('animate');
  const ambientToggle = document.getElementById('ambientMotion');
  const interactionToggle = document.getElementById('interaction');
  const motion = document.getElementById('motion');
  const motionValue = document.getElementById('motionValue');
  const replayBtn = document.getElementById('replayBtn');
  const resetBtn = document.getElementById('resetBtn');
  const downloadBtn = document.getElementById('downloadBtn');

  // Offscreen 0.28x bloom canvases (pre-blurred on small surface for speed)
  const glowSrcCanvas = document.createElement('canvas');
  const glowSrcCtx = glowSrcCanvas.getContext('2d', { alpha: true });
  const glowBlurCanvas = document.createElement('canvas');
  const glowBlurCtx = glowBlurCanvas.getContext('2d', { alpha: true });

  const BUCKETS = 16;
  const FALL_GLYPHS = ['.', ':', ',', ';', '-', '~', '+', '*', '!', '?'];
  const INTRO_PARTICLES = 110;
  const MAX_RIPPLES = 8;
  const REVEAL_END = 4.2;

  // Precomputed 16-step luminance palettes (no per-frame rgb() string allocation)
  const PALETTES = {
    silver: Array.from({ length: BUCKETS }, (_, i) => {
      const t = i / (BUCKETS - 1);
      const v = Math.round(32 + t * 223);
      const r = Math.min(255, Math.round(v * (0.97 + 0.03 * t)));
      const g = Math.min(255, Math.round(v * (0.985 + 0.015 * t)));
      const b = Math.min(255, Math.round(v + (t > 0.65 ? (t - 0.65) * 10 : 0)));
      return `rgb(${r},${g},${b})`;
    }),
    warm: Array.from({ length: BUCKETS }, (_, i) => {
      const t = i / (BUCKETS - 1);
      return `rgb(${Math.round(52 + 203 * t)},${Math.round(40 + 162 * t)},${Math.round(24 + 102 * t)})`;
    }),
    green: Array.from({ length: BUCKETS }, (_, i) => {
      const t = i / (BUCKETS - 1);
      return `rgb(${Math.round(14 + 58 * t)},${Math.round(52 + 203 * t)},${Math.round(24 + 88 * t)})`;
    }),
  };

  const BLOOM_TINTS = {
    silver: 'rgba(236, 244, 255, 0.85)',
    original: 'rgba(245, 248, 255, 0.82)',
    warm: 'rgba(255, 224, 170, 0.86)',
    green: 'rgba(145, 255, 175, 0.85)',
  };

  let image = null;
  let grid = null;
  let raf = 0;
  let startTime = performance.now();
  let lastTime = startTime;
  let viewW = 0;
  let viewH = 0;
  let dpr = 1;
  let vignette = null;

  const ripples = [];
  const cursor = {
    x: -9999,
    y: -9999,
    prevX: -9999,
    prevY: -9999,
    vx: 0,
    vy: 0,
    speed: 0,
    active: false,
    rippleCooldown: 0,
  };

  const introParticles = Array.from({ length: INTRO_PARTICLES }, (_, k) => ({
    nx: hash01(k * 9.1 + 1.3),
    ny: -hash01(k * 5.7 + 0.7) * 0.45,
    speed: 0.18 + hash01(k * 3.3) * 0.28,
    swayAmp: 3 + hash01(k * 7.9) * 8,
    swayFreq: 1.2 + hash01(k * 2.1) * 1.8,
    phase: hash01(k * 13.7) * Math.PI * 2,
    glyphStep: hash01(k * 17.3),
    lum: 75 + Math.floor(hash01(k * 19.1) * 115),
  }));

  function hash01(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function smoothstep(a, b, x) {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function smootherstep(a, b, x) {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  function buildVignette() {
    if (!viewW || !viewH) return;
    const grad = ctx.createRadialGradient(
      viewW / 2, viewH / 2, Math.min(viewW, viewH) * 0.22,
      viewW / 2, viewH / 2, Math.max(viewW, viewH) * 0.74
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.52)');
    vignette = grad;
  }

  function fitCanvas() {
    const rect = canvasWrap.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    viewW = rect.width;
    viewH = rect.height;
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const gw = Math.max(1, Math.round(viewW * 0.28));
    const gh = Math.max(1, Math.round(viewH * 0.28));
    glowSrcCanvas.width = gw;
    glowSrcCanvas.height = gh;
    glowBlurCanvas.width = gw;
    glowBlurCanvas.height = gh;

    buildVignette();
    if (image) buildGrid();
    draw(performance.now());
    scheduleLoop();
  }

  function buildGrid() {
    if (!image || !viewW || !viewH) return;

    const level = Number(density.value);
    const fontSize = level === 1 ? 11 : level === 2 ? 8 : 6;
    const cellW = fontSize * 0.62;
    const cellH = fontSize * 1.05;
    const cols = Math.max(1, Math.floor(viewW / cellW));
    const rows = Math.max(1, Math.floor(viewH / cellH));

    const off = document.createElement('canvas');
    off.width = cols;
    off.height = rows;
    const oc = off.getContext('2d', { willReadFrequently: true });
    oc.fillStyle = '#000';
    oc.fillRect(0, 0, cols, rows);

    const scale = Math.min(cols / image.width, rows / image.height);
    const dw = image.width * scale;
    const dh = image.height * scale;
    oc.drawImage(image, (cols - dw) / 2, (rows - dh) / 2, dw, dh);

    const pixels = oc.getImageData(0, 0, cols, rows).data;
    const activeIndices = [];
    const activeLums = [];

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const idx = (y * cols + x) * 4;
        const lum = 0.2126 * pixels[idx] + 0.7152 * pixels[idx + 1] + 0.0722 * pixels[idx + 2];
        if (lum >= 9) {
          activeIndices.push(y * cols + x);
          activeLums.push(lum);
        }
      }
    }

    const N = activeIndices.length;
    const baseX = new Float32Array(N);
    const baseY = new Float32Array(N);
    const baseR = new Uint8Array(N);
    const baseG = new Uint8Array(N);
    const baseB = new Uint8Array(N);
    const baseLum = new Uint8Array(N);
    const edgeWeight = new Float32Array(N);
    const seedA = new Float32Array(N);
    const seedB = new Float32Array(N);
    const seedC = new Float32Array(N);
    const spawnTime = new Float32Array(N);
    const lockTime = new Float32Array(N);
    const fallStartY = new Float32Array(N);
    const fallDriftX = new Float32Array(N);
    const floatHold = new Float32Array(N);
    const curOffX = new Float32Array(N);
    const curOffY = new Float32Array(N);
    const curVelX = new Float32Array(N);
    const curVelY = new Float32Array(N);

    const ox = (viewW - cols * cellW) / 2;
    const oy = (viewH - rows * cellH) / 2;
    const rowSpan = Math.max(1, rows - 1);
    const cxMid = viewW * 0.5;
    const cyMid = viewH * 0.5;
    const maxRad = Math.max(1, Math.hypot(cxMid, cyMid));

    for (let i = 0; i < N; i++) {
      const flat = activeIndices[i];
      const col = flat % cols;
      const row = (flat - col) / cols;
      const pIdx = flat * 4;

      const px = ox + (col + 0.5) * cellW;
      const py = oy + (row + 0.5) * cellH;

      baseX[i] = px;
      baseY[i] = py;
      baseR[i] = pixels[pIdx];
      baseG[i] = pixels[pIdx + 1];
      baseB[i] = pixels[pIdx + 2];
      baseLum[i] = Math.round(activeLums[i]);

      // Structural freedom: outer pixels sway more while central anchor features remain crisp
      const radial = Math.hypot(px - cxMid, py - cyMid) / maxRad;
      edgeWeight[i] = 0.35 + 0.65 * clamp(radial * 1.25, 0, 1);

      const r1 = hash01(i * 1.13 + row * 7.3 + col * 3.1);
      const r2 = hash01(i * 2.71 + col * 11.9 + row * 1.7);
      const r3 = hash01(i * 4.37 + row * 5.9 + col * 13.3);
      seedA[i] = r1;
      seedB[i] = r2;
      seedC[i] = r3;

      const rowFrac = row / rowSpan;
      const colWave = Math.sin(col * 0.08 + row * 0.04) * 0.14 + (r1 - 0.5) * 0.22;
      const targetT = 0.42 + rowFrac * 3.25 + colWave;
      const fallDur = 0.52 + r2 * 0.62;

      lockTime[i] = clamp(targetT, 0.28, REVEAL_END - 0.06);
      spawnTime[i] = Math.max(0.02, lockTime[i] - fallDur);
      fallStartY[i] = -(85 + r3 * 175 + (1 - rowFrac) * 45);
      fallDriftX[i] = (r1 - 0.5) * 44;
      floatHold[i] = r3 > 0.76 ? 0.14 + (r3 - 0.76) * 0.72 : 0;
    }

    const cap = N + INTRO_PARTICLES;
    const bucketChar = Array.from({ length: BUCKETS }, () => new Uint8Array(cap));
    const bucketX = Array.from({ length: BUCKETS }, () => new Float32Array(cap));
    const bucketY = Array.from({ length: BUCKETS }, () => new Float32Array(cap));
    const bucketCnt = new Int32Array(BUCKETS);

    const glowChar = new Uint8Array(cap);
    const glowX = new Float32Array(cap);
    const glowY = new Float32Array(cap);

    grid = {
      N,
      cols,
      rows,
      fontSize,
      baseX,
      baseY,
      baseR,
      baseG,
      baseB,
      baseLum,
      edgeWeight,
      seedA,
      seedB,
      seedC,
      spawnTime,
      lockTime,
      fallStartY,
      fallDriftX,
      floatHold,
      curOffX,
      curOffY,
      curVelX,
      curVelY,
      bucketChar,
      bucketX,
      bucketY,
      bucketCnt,
      glowChar,
      glowX,
      glowY,
    };

    dimensions.textContent = `${cols} × ${rows} CHARACTER GRID · ${N.toLocaleString()} CELLS`;
  }

  function loadImageUrl(url, displayLabel, isObjectUrl) {
    const next = new Image();
    next.onload = () => {
      if (image && image._objectUrl) URL.revokeObjectURL(image._objectUrl);
      next._objectUrl = isObjectUrl ? url : null;
      image = next;
      imageName.textContent = displayLabel.toUpperCase().slice(0, 34);
      emptyState.style.display = 'none';
      ripples.length = 0;
      startTime = performance.now();
      lastTime = startTime;
      buildGrid();
      draw(startTime);
      scheduleLoop();
    };
    next.onerror = () => {
      if (isObjectUrl) URL.revokeObjectURL(url);
      dimensions.textContent = 'COULD NOT OPEN IMAGE · TRY JPG, PNG, OR WEBP';
    };
    next.src = url;
  }

  function setImage(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      dimensions.textContent = 'UNSUPPORTED FILE · USE JPG, PNG, WEBP, OR GIF';
      return;
    }
    const url = URL.createObjectURL(file);
    loadImageUrl(url, file.name, true);
  }

  /**
   * Generates a high-contrast procedural portrait/celestial study so users can
   * test all Living ASCII effects immediately without uploading a file.
   */
  function loadSampleArtwork() {
    const w = 640;
    const h = 480;
    const sc = document.createElement('canvas');
    sc.width = w;
    sc.height = h;
    const sctx = sc.getContext('2d');

    sctx.fillStyle = '#000';
    sctx.fillRect(0, 0, w, h);

    // Soft celestial halo
    const halo = sctx.createRadialGradient(w * 0.5, h * 0.44, 24, w * 0.5, h * 0.44, 225);
    halo.addColorStop(0, 'rgba(255,255,255,0.92)');
    halo.addColorStop(0.38, 'rgba(185,195,215,0.45)');
    halo.addColorStop(0.75, 'rgba(95,105,130,0.14)');
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    sctx.fillStyle = halo;
    sctx.fillRect(0, 0, w, h);

    // Layered flowing wave ribbons
    for (let band = 0; band < 7; band++) {
      sctx.beginPath();
      const baseY = 160 + band * 42;
      for (let x = 40; x <= w - 40; x += 8) {
        const y = baseY + Math.sin(x * 0.016 + band * 0.8) * 32 + Math.cos(x * 0.008 - band) * 18;
        if (x === 40) sctx.moveTo(x, y);
        else sctx.lineTo(x, y);
      }
      sctx.strokeStyle = `rgba(240,245,255,${0.25 + (band % 3) * 0.22})`;
      sctx.lineWidth = 6 + (band % 2) * 5;
      sctx.stroke();
    }

    // Illuminated silhouette bust + rim highlight
    const rim = sctx.createRadialGradient(w * 0.48, h * 0.38, 12, w * 0.5, h * 0.42, 130);
    rim.addColorStop(0, '#ffffff');
    rim.addColorStop(0.55, '#a8b0be');
    rim.addColorStop(1, '#101218');
    sctx.fillStyle = rim;
    sctx.beginPath();
    sctx.ellipse(w * 0.5, h * 0.4, 72, 92, 0, 0, Math.PI * 2);
    sctx.fill();

    // Shoulders
    const sh = sctx.createLinearGradient(0, h * 0.56, 0, h);
    sh.addColorStop(0, '#c8d0dc');
    sh.addColorStop(1, '#14171f');
    sctx.fillStyle = sh;
    sctx.beginPath();
    sctx.ellipse(w * 0.5, h * 0.86, 175, 130, 0, Math.PI, Math.PI * 2);
    sctx.fill();

    // Expressive eyes & catchlights
    sctx.fillStyle = '#090a0e';
    sctx.beginPath();
    sctx.ellipse(w * 0.455, h * 0.39, 13, 6.5, -0.06, 0, Math.PI * 2);
    sctx.ellipse(w * 0.545, h * 0.39, 13, 6.5, 0.06, 0, Math.PI * 2);
    sctx.fill();

    sctx.fillStyle = '#ffffff';
    sctx.beginPath();
    sctx.arc(w * 0.458, h * 0.388, 2.6, 0, Math.PI * 2);
    sctx.arc(w * 0.548, h * 0.388, 2.6, 0, Math.PI * 2);
    sctx.fill();

    loadImageUrl(sc.toDataURL('image/png'), 'SAMPLE · LIVING PORTRAIT', false);
  }

  function updateCursor(dt) {
    cursor.rippleCooldown = Math.max(0, cursor.rippleCooldown - dt);

    if (cursor.active) {
      if (cursor.prevX < -5000) {
        cursor.prevX = cursor.x;
        cursor.prevY = cursor.y;
      }
      const rawVx = (cursor.x - cursor.prevX) / Math.max(dt, 0.008);
      const rawVy = (cursor.y - cursor.prevY) / Math.max(dt, 0.008);
      const damp = 1 - Math.exp(-dt * 12);
      cursor.vx += (clamp(rawVx, -900, 900) - cursor.vx) * damp;
      cursor.vy += (clamp(rawVy, -900, 900) - cursor.vy) * damp;
      cursor.speed = Math.hypot(cursor.vx, cursor.vy);
      cursor.prevX = cursor.x;
      cursor.prevY = cursor.y;

      if (interactionToggle.checked && Number(motion.value) > 0 && cursor.speed > 55 && cursor.rippleCooldown <= 0) {
        if (ripples.length >= MAX_RIPPLES) ripples.shift();
        ripples.push({
          x: cursor.x,
          y: cursor.y,
          radius: 10,
          maxRadius: 90 + Math.min(90, cursor.speed * 0.14),
          strength: Math.min(1.0, 0.35 + cursor.speed / 480),
          age: 0,
          life: 0.95,
        });
        cursor.rippleCooldown = 0.11;
      }
    } else {
      const decay = Math.exp(-dt * 7);
      cursor.vx *= decay;
      cursor.vy *= decay;
      cursor.speed *= decay;
      cursor.prevX = -9999;
      cursor.prevY = -9999;
    }

    for (let r = ripples.length - 1; r >= 0; r--) {
      const rp = ripples[r];
      rp.age += dt;
      const p = rp.age / rp.life;
      if (p >= 1) {
        ripples.splice(r, 1);
      } else {
        rp.radius = 10 + (rp.maxRadius - 10) * (1 - (1 - p) * (1 - p));
      }
    }
  }

  function hasActivePhysics() {
    if (!grid) return false;
    const { N, curOffX, curOffY } = grid;
    for (let i = 0; i < N; i++) {
      if (Math.abs(curOffX[i]) > 0.05 || Math.abs(curOffY[i]) > 0.05) return true;
    }
    return false;
  }

  function shouldAnimate(now) {
    if (!grid) return false;
    const elapsed = (now - startTime) * 0.001;
    if (animateToggle.checked && elapsed < REVEAL_END + 0.5) return true;
    if (ambientToggle.checked && Number(motion.value) > 0) return true;
    if (ripples.length > 0) return true;
    if (interactionToggle.checked && cursor.active && Number(motion.value) > 0) return true;
    return hasActivePhysics();
  }

  function draw(now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#030405';
    ctx.fillRect(0, 0, viewW, viewH);

    if (!grid) return;

    const rawDt = (now - lastTime) * 0.001;
    const dt = clamp(rawDt, 0.001, 0.05);
    lastTime = now;

    const elapsed = (now - startTime) * 0.001;
    const revealOn = animateToggle.checked;
    const ambientOn = ambientToggle.checked;
    const interactOn = interactionToggle.checked;
    const bloomOn = bloomToggle.checked;
    const strength = Number(motion.value) / 100;
    const ambientStrength = ambientOn ? strength : 0;
    const interactStrength = interactOn ? strength : 0;

    updateCursor(dt);

    const {
      N, fontSize, baseX, baseY, baseR, baseG, baseB, baseLum, edgeWeight,
      seedA, seedB, seedC, spawnTime, lockTime, fallStartY, fallDriftX, floatHold,
      curOffX, curOffY, curVelX, curVelY,
      bucketChar, bucketX, bucketY, bucketCnt,
      glowChar, glowX, glowY,
    } = grid;

    const chars = palette.value;
    const charMax = chars.length - 1;
    const mode = colorMode.value;
    const isOriginal = mode === 'original';

    bucketCnt.fill(0);
    let glowCnt = 0;

    const gust = 0.72 + 0.28 * Math.sin(elapsed * 0.45) + 0.16 * Math.sin(elapsed * 0.78 + 1.2);
    const springK = 28.0;
    const damping = Math.exp(-dt * 7.8);
    const curRadius = Math.max(85, Math.min(viewW, viewH) * 0.18);
    const curRadiusSq = curRadius * curRadius;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `500 ${fontSize}px "DM Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;

    for (let i = 0; i < N; i++) {
      const tSpawn = spawnTime[i];
      if (revealOn && elapsed < tSpawn) continue;

      let px = baseX[i];
      let py = baseY[i];
      let lum = baseLum[i];
      let charIdx = clamp(Math.round((lum / 255) * charMax), 1, charMax);
      let extraGlow = 0;
      const tLock = lockTime[i];
      const settled = !revealOn || elapsed >= tLock;

      // Phase 1: Drop-in materialization
      if (!settled) {
        const dur = Math.max(0.05, tLock - tSpawn);
        const p = clamp((elapsed - tSpawn) / dur, 0, 1);
        const hold = floatHold[i];
        let matAlpha = 1;

        if (hold > 0 && p > 1 - hold) {
          const hp = (p - (1 - hold)) / hold;
          const hoverEase = 1 - smootherstep(0, 1, hp);
          px += Math.sin(elapsed * 9.5 + seedA[i] * 20) * 3.6 * hoverEase;
          py += Math.cos(elapsed * 7.5 + seedB[i] * 20) * 3.0 * hoverEase - 5.0 * hoverEase;
          matAlpha = 0.72 + 0.28 * hp;
        } else {
          const fp = hold > 0 ? p / (1 - hold) : p;
          const inv = 1 - fp;
          const fallEase = inv * inv * inv;
          py += fallStartY[i] * fallEase;
          px += fallDriftX[i] * fallEase + Math.sin(fp * Math.PI * 2 + seedA[i] * 6.28) * 4.5 * inv;
          matAlpha = smoothstep(0, 0.22, fp) * (0.45 + 0.55 * fp);
        }

        if (p < 0.82 && charMax > 1) {
          const gStep = Math.floor(elapsed * 14 + seedB[i] * 10) % FALL_GLYPHS.length;
          charIdx = clamp(Math.round(1 + (gStep / FALL_GLYPHS.length) * Math.max(2, charIdx)), 1, charMax);
        }
        lum = Math.max(lum, 145) * matAlpha;
      } else if (revealOn) {
        const sinceLock = elapsed - tLock;
        if (sinceLock < 0.42) {
          const gleam = 1 - sinceLock / 0.42;
          const g2 = gleam * gleam;
          lum = Math.min(255, lum + g2 * 65);
          extraGlow += g2 * 0.45;
        }
      }

      // Ambient organic wave & shimmer (independent of cursor toggle)
      let shimmer = 1;
      if (settled && ambientStrength > 0) {
        const ew = edgeWeight[i];
        const wave = Math.sin(py * 0.018 - elapsed * 1.65 + seedA[i] * 2.4);
        const cross = Math.cos(px * 0.014 + elapsed * 1.15 + seedB[i] * 2.1);
        px += wave * 3.4 * ew * ambientStrength * gust;
        py += cross * 2.1 * ew * ambientStrength;

        const flicker = Math.sin(elapsed * (1.8 + seedA[i] * 2.9) + seedB[i] * 62.8);
        const hiWeight = lum > 155 ? 1.0 : 0.45;
        lum = clamp(lum + flicker * 14 * hiWeight * ambientStrength, 18, 255);
        shimmer = 0.88 + 0.12 * flicker * ambientStrength;

        if (seedC[i] > 0.86 && lum > 135 && flicker > 0.82 && charMax > 1) {
          charIdx = clamp(charIdx + (seedA[i] > 0.5 ? 1 : -1), 1, charMax);
        }
      }

      // Interactive cursor spring-damper + ripples
      let forceX = 0;
      let forceY = 0;
      let rippleGlint = 0;

      if (settled && interactStrength > 0) {
        if (cursor.active) {
          const dx = px - cursor.x;
          const dy = py - cursor.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < curRadiusSq && d2 > 0.001) {
            const dist = Math.sqrt(d2);
            const falloff = 1 - dist / curRadius;
            const smoothF = falloff * falloff * (3 - 2 * falloff);
            const nx = dx / dist;
            const ny = dy / dist;
            const push = 260 * smoothF * interactStrength;

            forceX += nx * push - ny * push * 0.16;
            forceY += ny * push + nx * push * 0.16;

            if (cursor.speed > 12) {
              const drag = smoothF * 0.48 * edgeWeight[i] * interactStrength;
              forceX += cursor.vx * drag;
              forceY += cursor.vy * drag;
            }
            rippleGlint += smoothF * 36 * interactStrength;
          }
        }

        for (let r = 0; r < ripples.length; r++) {
          const rp = ripples[r];
          const dx = px - rp.x;
          const dy = py - rp.y;
          const dist = Math.hypot(dx, dy);
          const band = Math.abs(dist - rp.radius);
          if (band < 26 && dist > 1) {
            const wave = Math.cos((band / 26) * Math.PI * 0.5);
            const env = (1 - rp.age / rp.life) * rp.strength * wave * wave;
            const nx = dx / dist;
            const ny = dy / dist;
            const rPush = 220 * env * interactStrength;
            forceX += nx * rPush;
            forceY += ny * rPush;
            rippleGlint += env * 42;
          }
        }
      }

      let vx = (curVelX[i] + (forceX - curOffX[i] * springK) * dt) * damping;
      let vy = (curVelY[i] + (forceY - curOffY[i] * springK) * dt) * damping;
      let ox = curOffX[i] + vx * dt;
      let oy = curOffY[i] + vy * dt;

      const maxDisp = 28;
      const dMag = Math.hypot(ox, oy);
      if (dMag > maxDisp) {
        const s = maxDisp / dMag;
        ox *= s;
        oy *= s;
      }

      curVelX[i] = vx;
      curVelY[i] = vy;
      curOffX[i] = ox;
      curOffY[i] = oy;

      px += ox;
      py += oy;

      if (rippleGlint > 0.5) {
        lum = clamp(lum + rippleGlint, 0, 255);
        extraGlow += Math.min(0.45, rippleGlint / 90);
      }

      if (lum < 14 || px < -20 || px > viewW + 20 || py < -20 || py > viewH + 20) continue;

      if (isOriginal) {
        const scaleColor = shimmer * (settled ? 1 : lum / Math.max(1, baseLum[i]));
        const r = Math.min(255, Math.round(baseR[i] * scaleColor + rippleGlint));
        const g = Math.min(255, Math.round(baseG[i] * scaleColor + rippleGlint));
        const b = Math.min(255, Math.round(baseB[i] * scaleColor + rippleGlint));
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillText(chars[charIdx], px, py);
      } else {
        const bIdx = clamp(Math.floor(((lum - 14) / 241) * (BUCKETS - 1)), 0, BUCKETS - 1);
        const pos = bucketCnt[bIdx]++;
        bucketChar[bIdx][pos] = charIdx;
        bucketX[bIdx][pos] = px;
        bucketY[bIdx][pos] = py;
      }

      if (bloomOn && (lum > 188 || extraGlow > 0.16)) {
        glowChar[glowCnt] = charIdx;
        glowX[glowCnt] = px;
        glowY[glowCnt] = py;
        glowCnt++;
      }
    }

    // Falling ambient digital dust ahead of reveal frontier
    if (revealOn && elapsed < REVEAL_END + 0.35) {
      const dustFade = smoothstep(0, 0.4, elapsed) * (1 - smoothstep(REVEAL_END - 0.85, REVEAL_END + 0.2, elapsed));
      const frontierY = clamp(elapsed / (REVEAL_END - 0.2), 0, 1) * viewH;

      for (let k = 0; k < INTRO_PARTICLES; k++) {
        const p = introParticles[k];
        const py = ((p.ny * viewH + elapsed * p.speed * viewH) % (viewH + 100)) - 50;
        const distAhead = py - frontierY;
        if (distAhead > 100 || py < -25) continue;

        const localFade = dustFade * (1 - smoothstep(15, 100, distAhead));
        const lum = p.lum * localFade;
        if (lum < 22) continue;

        const px = p.nx * viewW + Math.sin(elapsed * p.swayFreq + p.phase) * p.swayAmp;
        const gIdx = clamp(Math.floor(p.glyphStep * Math.max(1, charMax)), 1, Math.max(1, charMax));

        if (isOriginal) {
          const v = Math.round(lum);
          ctx.fillStyle = `rgb(${v},${v},${Math.min(255, v + 10)})`;
          ctx.fillText(chars[gIdx], px, py);
        } else {
          const bIdx = clamp(Math.floor(((lum - 14) / 241) * (BUCKETS - 1)), 0, BUCKETS - 1);
          const pos = bucketCnt[bIdx]++;
          bucketChar[bIdx][pos] = gIdx;
          bucketX[bIdx][pos] = px;
          bucketY[bIdx][pos] = py;
        }
      }
    }

    // Batch render monochrome buckets (at most 16 fillStyle calls)
    if (!isOriginal) {
      const pal = PALETTES[mode] || PALETTES.silver;
      for (let b = 0; b < BUCKETS; b++) {
        const cnt = bucketCnt[b];
        if (cnt === 0) continue;
        ctx.fillStyle = pal[b];
        const cArr = bucketChar[b];
        const xArr = bucketX[b];
        const yArr = bucketY[b];
        for (let j = 0; j < cnt; j++) {
          ctx.fillText(chars[cArr[j]], xArr[j], yArr[j]);
        }
      }
    }

    // Pass 2: Offscreen highlight bloom (blurred at 0.28x resolution)
    if (bloomOn && glowCnt > 0) {
      const gw = glowSrcCanvas.width;
      const gh = glowSrcCanvas.height;
      const gsx = gw / viewW;
      const gsy = gh / viewH;

      glowSrcCtx.clearRect(0, 0, gw, gh);
      const gFontSize = Math.max(2.5, fontSize * gsy * 1.16);
      glowSrcCtx.font = `600 ${gFontSize.toFixed(2)}px "DM Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      glowSrcCtx.textAlign = 'center';
      glowSrcCtx.textBaseline = 'middle';
      glowSrcCtx.fillStyle = BLOOM_TINTS[mode] || BLOOM_TINTS.silver;

      for (let j = 0; j < glowCnt; j++) {
        glowSrcCtx.fillText(chars[glowChar[j]], glowX[j] * gsx, glowY[j] * gsy);
      }

      glowBlurCtx.clearRect(0, 0, gw, gh);
      if ('filter' in glowBlurCtx) {
        glowBlurCtx.filter = 'blur(1.4px)';
      }
      glowBlurCtx.drawImage(glowSrcCanvas, 0, 0);
      if ('filter' in glowBlurCtx) {
        glowBlurCtx.filter = 'none';
      }

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.30;
      ctx.drawImage(glowBlurCanvas, 0, 0, viewW, viewH);
      ctx.restore();
    }

    if (vignette) {
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, viewW, viewH);
    }
  }

  function loop(now) {
    draw(now);
    if (shouldAnimate(now)) {
      raf = requestAnimationFrame(loop);
    } else {
      raf = 0;
    }
  }

  function scheduleLoop() {
    if (!raf && shouldAnimate(performance.now())) {
      lastTime = performance.now();
      raf = requestAnimationFrame(loop);
    }
  }

  function syncLabels() {
    densityValue.textContent = ['Low', 'Medium', 'High'][Number(density.value) - 1];
    motionValue.textContent = `${motion.value}%`;
  }

  function onDensityChange() {
    syncLabels();
    if (image) {
      buildGrid();
      draw(performance.now());
      scheduleLoop();
    }
  }

  function onVisualSettingChange() {
    syncLabels();
    draw(performance.now());
    scheduleLoop();
  }

  function replayReveal() {
    animateToggle.checked = true;
    startTime = performance.now();
    lastTime = startTime;
    draw(startTime);
    scheduleLoop();
  }

  // Event wiring
  input.addEventListener('change', (e) => setImage(e.target.files[0]));
  ['dragenter', 'dragover'].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropZone.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
    });
  });
  dropZone.addEventListener('drop', (e) => setImage(e.dataTransfer.files[0]));

  sampleBtn.addEventListener('click', loadSampleArtwork);

  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    cursor.x = e.clientX - r.left;
    cursor.y = e.clientY - r.top;
    cursor.active = true;
    scheduleLoop();
  }, { passive: true });

  canvas.addEventListener('pointerdown', (e) => {
    const r = canvas.getBoundingClientRect();
    cursor.x = e.clientX - r.left;
    cursor.y = e.clientY - r.top;
    cursor.active = true;
    if (interactionToggle.checked && Number(motion.value) > 0 && grid) {
      if (ripples.length >= MAX_RIPPLES) ripples.shift();
      ripples.push({
        x: cursor.x,
        y: cursor.y,
        radius: 8,
        maxRadius: 155,
        strength: 1.0,
        age: 0,
        life: 1.05,
      });
      scheduleLoop();
    }
  }, { passive: true });

  canvas.addEventListener('pointerleave', () => {
    cursor.active = false;
  }, { passive: true });
  window.addEventListener('blur', () => {
    cursor.active = false;
  }, { passive: true });

  density.addEventListener('input', onDensityChange);
  [palette, colorMode, motion].forEach((el) => el.addEventListener('input', onVisualSettingChange));
  [bloomToggle, ambientToggle, interactionToggle].forEach((el) => el.addEventListener('change', onVisualSettingChange));

  animateToggle.addEventListener('change', () => {
    if (animateToggle.checked) {
      startTime = performance.now();
      lastTime = startTime;
    }
    draw(performance.now());
    scheduleLoop();
  });

  replayBtn.addEventListener('click', replayReveal);

  resetBtn.addEventListener('click', () => {
    const prevDensity = density.value;
    density.value = '2';
    palette.selectedIndex = 0;
    colorMode.value = 'silver';
    bloomToggle.checked = true;
    animateToggle.checked = true;
    ambientToggle.checked = true;
    interactionToggle.checked = true;
    motion.value = '50';
    syncLabels();
    if (image && prevDensity !== '2') buildGrid();
    startTime = performance.now();
    lastTime = startTime;
    draw(startTime);
    scheduleLoop();
  });

  downloadBtn.addEventListener('click', () => {
    if (!grid) {
      dimensions.textContent = 'UPLOAD AN IMAGE OR LOAD SAMPLE FIRST';
      return;
    }
    draw(performance.now());
    const a = document.createElement('a');
    a.download = 'ascii-artwork.png';
    a.href = canvas.toDataURL('image/png');
    a.click();
  });

  if ('ResizeObserver' in window) {
    let resizeRaf = 0;
    new ResizeObserver(() => {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        fitCanvas();
      });
    }).observe(canvasWrap);
  }
  window.addEventListener('resize', fitCanvas);

  syncLabels();
  fitCanvas();
})();
