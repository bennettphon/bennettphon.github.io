// Glossa core: vocal tract geometry, IPA front end, gestural planner and synthesizer.
// Shared verbatim by the page (drawing, planning) and the AudioWorklet (sound).
// Units: cm, seconds, CGS for aerodynamics. x points forward (toward the lips), y up.
var VT = (function () {
  'use strict';
  const C = 35000;          // speed of sound, cm/s
  const RHO = 1.14e-3;      // air density, g/cm^3
  const PS_FULL = 8000;     // lung pressure, dyn/cm^2 (about 8 cmH2O)

  // ---------------------------------------------------------------- geometry
  // Fixed male reference frame. The airway centreline runs up the pharynx,
  // bends round a quarter circle and runs forward to the lips.
  const G = {
    phar: 7.0,               // straight pharynx length above the glottis
    bendC: [2.5, 7.0], bendR: 2.5,
    oralY: 9.5, oralEnd: 8.0, lipEnd: 8.8,
    tongueR: 2.4, tongueRx: 3.0,
    condyle: [-0.8, 11.0],   // jaw hinge
    jawMax: 10 * Math.PI / 180,
  };
  G.bendLen = Math.PI / 2 * G.bendR;
  G.oralStart = G.phar + G.bendLen;
  G.oralLen = G.oralEnd - G.bendC[0];
  G.lipStart = G.oralStart + G.oralLen;
  G.length = G.lipStart + (G.lipEnd - G.oralEnd);

  // Rest posture (schwa-like). Every articulator has a value here.
  const REST = {
    jaw: 0.3, tbX: 2.7, tbY: 6.4, ttX: 6.3, ttY: 8.0, lipAp: 0.8, round: 0.15,
    root: 0, velum: 0.0, glot: 0.05, press: 0, lat: 0, sib: 0, trill: 0, ld: 0, curl: 0, Ps: 0,
  };
  const ART_KEYS = Object.keys(REST);
  // natural angular frequency (rad/s) of each articulator's critically damped response
  const SPEED = {
    jaw: 55, tbX: 60, tbY: 60, ttX: 150, ttY: 150, lipAp: 130, round: 60,
    root: 50, velum: 45, glot: 80, press: 120, lat: 90, sib: 90, trill: 120, ld: 90, curl: 70, Ps: 70,
  };

  function rot(p, c, a) {
    const s = Math.sin(a), co = Math.cos(a), x = p[0] - c[0], y = p[1] - c[1];
    return [c[0] + x * co - y * s, c[1] + x * s + y * co];
  }
  function jawPt(p, jaw) { return rot(p, G.condyle, -jaw * G.jawMax); }

  // Upper (outer) wall: posterior pharynx, velum, hard palate, upper incisor.
  const OUTER_FIXED = (function () {
    const pts = [[-0.55, -0.3], [-0.55, 1.6], [-1.0, 2.6], [-1.0, 7.0]];
    for (let i = 1; i <= 10; i++) {
      const a = Math.PI - i * (55 * Math.PI / 180) / 10;
      pts.push([G.bendC[0] + 3.5 * Math.cos(a), G.bendC[1] + 3.5 * Math.sin(a)]);
    }
    pts.push([1.2, 10.15], [2.2, 10.55], [3.3, 10.85], [4.4, 11.05], [5.4, 11.05], [6.2, 10.8],
      [6.75, 10.45], [7.15, 10.1], [7.45, 9.85], [7.62, 9.72], [7.85, 9.95], [8.0, 10.05]);
    return pts;
  })();
  // y of the roof (palate) above x, for x in the oral region
  function roofY(x) {
    const p = OUTER_FIXED;
    for (let i = 14; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      if (x >= a[0] && x <= b[0]) return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0] || 1);
    }
    return x < 1.2 ? 10.15 : 10.0;
  }

  function segDist(px, py, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
  }
  // tongue-body centre height that leaves a given gap to the roof at x
  function clearance(cx, cy) {
    let m = 1e9;
    for (let i = 0; i <= 40; i++) {
      const t = Math.PI * i / 40, px = cx + G.tongueRx * Math.cos(t), py = cy + G.tongueR * Math.sin(t);
      let c;
      if (px >= 1.2) c = roofY(Math.min(px, 7.6)) - py;
      else c = 3.5 - Math.hypot(px - G.bendC[0], py - G.bendC[1]);
      if (px < -0.9) c = Math.min(c, px + 1.0);
      if (c < m) m = c;
    }
    return m;
  }
  // tongue-body centre height that leaves a given gap to the roof near x
  function bodyYFor(x, gap) {
    let lo = 3, hi = 11;
    for (let it = 0; it < 30; it++) {
      const y = 0.5 * (lo + hi);
      if (clearance(x, y) > gap) lo = y; else hi = y;
    }
    return 0.5 * (lo + hi);
  }
  function lipYs(a) {
    const ap = Math.max(0, a.lipAp);
    return [G.oralY + 0.45 * ap, G.oralY - 0.55 * ap];
  }

  // tangent from external point p to the tongue ellipse (rx = G.tongueRx, ry = r), solved in a space where it is a circle
  function tangentAngle(c, r, p, upper) {
    const dx = (p[0] - c[0]) * r / G.tongueRx, dy = p[1] - c[1];
    let d = Math.hypot(dx, dy);
    if (d < r * 1.03) d = r * 1.03;
    const phi = Math.atan2(dy, dx), t = Math.acos(r / d);
    return upper ? phi + t : phi - t;
  }

  // Tongue tip as actually placed (curl and trill applied, kept outside the body circle)
  function tipPos(a) {
    let x = a.ttX, y = a.ttY;
    const cx = a.tbX, cy = a.tbY, R = G.tongueR, q = R / G.tongueRx;
    const dx = (x - cx) * q, dy = y - cy, d = Math.hypot(dx, dy);
    if (d < R + 0.4) { const k = (R + 0.4) / (d || 1); x = cx + dx * k / q; y = cy + dy * k; }
    return [x, y];
  }

  // Full midsagittal contours for a posture.
  function contours(a) {
    const [yU, yL] = lipYs(a);
    const outer = OUTER_FIXED.slice();
    const prot = 0.5 * a.round;
    outer.push([8.05, yU], [G.lipEnd + prot, yU]);
    const cx = a.tbX, cy = a.tbY, R = G.tongueR;
    const root = [Math.max(-0.6, 0.75 + 0.75 * (cx - 2.7) + (a.root || 0)), 2.2 + 0.3 * (cy - 6.4)];
    const tip = tipPos(a);
    const aBack = tangentAngle([cx, cy], R, root, false) + 2 * Math.PI * 0; // back tangent
    let a0 = aBack; if (a0 < 0) a0 += 2 * Math.PI;           // ~200 deg
    let a1 = tangentAngle([cx, cy], R, tip, true);            // front-upper tangent
    while (a1 > a0) a1 -= 2 * Math.PI;
    while (a1 < a0 - 2 * Math.PI) a1 += 2 * Math.PI;
    const inner = [[0.55, -0.3], [0.55, 1.6], root];
    const surf = [];
    const n = 28;
    for (let i = 0; i <= n; i++) {
      const t = a0 + (a1 - a0) * i / n;
      surf.push([cx + G.tongueRx * Math.cos(t), cy + R * Math.sin(t)]);
    }
    for (const p of surf) inner.push(p);
    // blade to tip, with a rounded tip; curl lifts the underside (retroflex)
    const last = surf[surf.length - 1];
    const bx = tip[0] - last[0], by = tip[1] - last[1], bl = Math.hypot(bx, by) || 1;
    const ux = bx / bl, uy = by / bl;
    inner.push([tip[0] - 0.5 * ux, tip[1] - 0.5 * uy]);
    inner.push([tip[0] - 0.3, tip[1] - 0.04]);
    inner.push(tip);
    const curl = a.curl;
    inner.push([tip[0] + 0.05 * ux + 0.12 * uy * (1 - curl), tip[1] - 0.18 + 0.1 * curl]);
    inner.push([tip[0] - 0.35 - 0.3 * curl, tip[1] - 0.45 + 0.1 * curl]);
    const floor = [tip[0] - 0.9, tip[1] - 0.9];
    const lb = jawPt([7.0, 8.1], a.jaw);
    if (floor[0] < lb[0]) inner.push(floor);
    const lingual = jawPt([7.3, 8.95], a.jaw), edge = jawPt([7.5, 9.33], a.jaw), lab = jawPt([7.72, 8.95], a.jaw);
    inner.push(lb, lingual, edge, lab);
    inner.push([7.95, Math.min(yL, lab[1] + 0.3)], [8.05, yL], [G.lipEnd + prot, yL]);
    const tongue = [root].concat(surf, [[tip[0] - 0.5 * ux, tip[1] - 0.5 * uy], [tip[0] - 0.3, tip[1] - 0.04], tip,
      [tip[0] + 0.05 * ux + 0.12 * uy * (1 - curl), tip[1] - 0.18 + 0.1 * curl], [tip[0] - 0.35 - 0.3 * curl, tip[1] - 0.45 + 0.1 * curl],
      floor, jawPt([5.6, 6.7], a.jaw), jawPt([3.6, 5.6], a.jaw), [1.2 + 0.2 * (cx - 2.7), 3.0]]);
    const lowTeeth = [lb, lingual, edge, lab, jawPt([7.6, 8.0], a.jaw)];
    return { outer, inner, surf, root, tip, lips: [yU, yL], prot, jawEdge: edge, tongue, lowTeeth };
  }

  // Centreline point and outward unit normal at arc length s (cm from glottis).
  function centre(s) {
    if (s <= G.phar) return [0, s, -1, 0];
    if (s <= G.oralStart) {
      const th = Math.PI - (s - G.phar) / G.bendR;
      const c = Math.cos(th), sn = Math.sin(th);
      return [G.bendC[0] + G.bendR * c, G.bendC[1] + G.bendR * sn, c, sn];
    }
    return [G.bendC[0] + (s - G.oralStart), G.oralY, 0, 1];
  }

  // intersections of the segment p + n*t (t in [t0,t1]) with a polyline; returns list of t
  function hits(px, py, nx, ny, t0, t1, poly, out) {
    out.length = 0;
    const ex = nx * (t1 - t0), ey = ny * (t1 - t0);
    const sx = px + nx * t0, sy = py + ny * t0;
    for (let i = 0; i < poly.length - 1; i++) {
      const ax = poly[i][0], ay = poly[i][1], bx = poly[i + 1][0], by = poly[i + 1][1];
      const dx = bx - ax, dy = by - ay;
      const den = ex * dy - ey * dx;
      if (Math.abs(den) < 1e-12) continue;
      const qx = ax - sx, qy = ay - sy;
      const u = (qx * dy - qy * dx) / den, v = (qx * ey - qy * ex) / den;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) out.push(t0 + u * (t1 - t0));
    }
    return out;
  }

  const GRID = 0.1;
  const NG = Math.ceil((G.length + 0.5) / GRID) + 1;
  // midsagittal distance d(s) on a fine grid; also returns half-widths for drawing
  function distances(a, cont) {
    cont = cont || contours(a);
    const len = G.length + cont.prot;
    const n = Math.ceil(len / GRID) + 1;
    const d = new Float64Array(n), up = new Float64Array(n), lo = new Float64Array(n);
    const tmp = [];
    for (let i = 0; i < n; i++) {
      const s = Math.min(i * GRID, len);
      const [px, py, nx, ny] = centre(Math.min(s, G.lipStart + 5));
      const tIn = s > G.phar && s <= G.oralStart ? -G.bendR + 0.01 : -3;
      hits(px, py, nx, ny, -3, 4, cont.outer, tmp);
      let o = 3.0;
      for (const t of tmp) if (t > -0.5 && t < o) o = t;
      hits(px, py, nx, ny, tIn, 3, cont.inner, tmp);
      let q = tIn;
      for (const t of tmp) if (t > q) q = t;
      up[i] = o; lo[i] = q;
      d[i] = Math.max(0, o - q);
    }
    return { d, up, lo, len, n };
  }

  // Area (cm^2) from midsagittal distance; lips use width, lateral adds side channels
  function areaFrom(dist, a, scale) {
    const { d, len, n } = dist;
    const A = new Float64Array(n);
    const tip = tipPos(a);
    const lipW = 2.6 - 1.7 * a.round;
    for (let i = 0; i < n; i++) {
      const s = i * GRID, dd = d[i] * scale;
      let v;
      if (s < 2.0) v = 1.15 * Math.pow(dd, 1.3);
      else if (s < G.oralStart) v = 1.7 * Math.pow(dd, 1.5);
      else if (s < G.lipStart) v = 1.6 * Math.pow(dd, 1.45);
      else v = dd * lipW * scale;
      if (a.lat > 0 && s >= G.oralStart) {
        const x = G.bendC[0] + (s - G.oralStart);
        if (x > tip[0] - 1.2 && x < tip[0] + 0.3) v = Math.max(v, a.lat * 0.35 * scale * scale);
      }
      // curled tip opens a sublingual cavity behind the tip constriction (lowers F3 in rhotics)
      if (a.curl > 0 && s >= G.oralStart) {
        const x = G.bendC[0] + (s - G.oralStart);
        if (x > tip[0] - 1.6 && x < tip[0] - 0.2) v += a.curl * 1.8 * scale * scale;
      }
      A[i] = 9 * Math.tanh(v / 9);
    }
    return A;
  }

  // Resample to N tube sections of equal length
  function tubeAreas(a, N, scale, out) {
    const cont = contours(a);
    const dist = distances(a, cont);
    const A = areaFrom(dist, a, scale);
    out = out || new Float64Array(N);
    const len = dist.len;
    for (let k = 0; k < N; k++) {
      const s0 = k * len / N, s1 = (k + 1) * len / N;
      // harmonic-ish mean over the section keeps narrow constrictions
      let acc = 0, cnt = 0, mn = 1e9;
      for (let s = s0; s < s1; s += GRID * 0.5) {
        const f = s / GRID, i = Math.min(dist.n - 2, Math.floor(f)), t = f - i;
        const v = A[i] * (1 - t) + A[i + 1] * t;
        acc += 1 / (v + 1e-4); cnt++; if (v < mn) mn = v;
      }
      out[k] = mn < 1e-4 ? 0 : cnt / acc;
    }
    return { A: out, cont, dist };
  }

  function sectionOf(s, N, len) { return Math.max(0, Math.min(N - 1, Math.floor(s / len * N))); }
  const NOSE_S = 8.0;              // velopharyngeal port position along the tract (male cm)
  function teethS() { return G.oralStart + (7.55 - G.bendC[0]); }

  // ------------------------------------------------------- acoustic analysis
  // Transfer function U_lips/U_glottis from an area function by chain matrices.
  function transfer(A, secLen, fmax, df) {
    const out = [];
    for (let f = df; f <= fmax; f += df) {
      const w = 2 * Math.PI * f, k = w / C;
      // [P;U]_in = M [P;U]_out, M = prod of sections (glottis -> lips)
      let a = [1, 0], b = [0, 0], c = [0, 0], d = [1, 0]; // complex [re, im]
      for (let i = 0; i < A.length; i++) {
        const Ai = Math.max(A[i], 1e-4);
        const Z = RHO * C / Ai;
        const alpha = 0.0003 * Math.sqrt(f / Ai) + 0.3 / (f * Ai + 50);
        // cosh / sinh of (alpha + jk) * L
        const gr = alpha * secLen, gi = k * secLen;
        const ch = [Math.cosh(gr) * Math.cos(gi), Math.sinh(gr) * Math.sin(gi)];
        const sh = [Math.sinh(gr) * Math.cos(gi), Math.cosh(gr) * Math.sin(gi)];
        const m11 = ch, m12 = [sh[0] * Z, sh[1] * Z], m21 = [sh[0] / Z, sh[1] / Z], m22 = ch;
        const na = cadd(cmul(a, m11), cmul(b, m21)), nb = cadd(cmul(a, m12), cmul(b, m22));
        const nc = cadd(cmul(c, m11), cmul(d, m21)), nd = cadd(cmul(c, m12), cmul(d, m22));
        a = na; b = nb; c = nc; d = nd;
      }
      const Al = Math.max(A[A.length - 1], 1e-3), ka = k * Math.sqrt(Al / Math.PI);
      const Zr = [RHO * C / Al * ka * ka / 2, RHO * C / Al * 0.8 * ka];
      const den = cadd(cmul(c, Zr), d);
      out.push([f, 1 / Math.hypot(den[0], den[1])]);
    }
    return out;
  }
  function cmul(x, y) { return [x[0] * y[0] - x[1] * y[1], x[0] * y[1] + x[1] * y[0]]; }
  function cadd(x, y) { return [x[0] + y[0], x[1] + y[1]]; }
  function formants(A, secLen, count) {
    const H = transfer(A, secLen, 5000, 10);
    const F = [];
    for (let i = 1; i < H.length - 1 && F.length < (count || 4); i++)
      if (H[i][1] > H[i - 1][1] && H[i][1] >= H[i + 1][1] && H[i][0] > 120) F.push(H[i][0]);
    return F;
  }

  // ------------------------------------------------------------ inventory
  // Vowel postures (male frame). Calibrated offline against reference formants
  // (tools/calibrate.js); values below are overwritten by the calibrated table.
  const VOWELS = {
    i: { F: [270, 2290, 3010], back: 0, h: 1, r: 0 },
    y: { F: [280, 1900, 2250], back: 0, h: 1, r: 1 },
    ɨ: { F: [320, 1550, 2450], back: .5, h: 1, r: 0 },
    ʉ: { F: [320, 1400, 2250], back: .5, h: 1, r: 1 },
    ɯ: { F: [320, 1250, 2350], back: 1, h: 1, r: 0 },
    u: { F: [300, 870, 2240], back: 1, h: 1, r: 1 },
    ɪ: { F: [390, 1990, 2550], back: .1, h: .85, r: 0 },
    ʏ: { F: [390, 1700, 2250], back: .1, h: .85, r: 1 },
    ʊ: { F: [440, 1020, 2240], back: .9, h: .85, r: 1 },
    e: { F: [390, 2300, 2800], back: 0, h: .7, r: 0 },
    ø: { F: [390, 1600, 2250], back: 0, h: .7, r: 1 },
    ɘ: { F: [400, 1500, 2500], back: .5, h: .7, r: 0 },
    ɵ: { F: [420, 1300, 2300], back: .5, h: .7, r: 1 },
    ɤ: { F: [450, 1150, 2450], back: 1, h: .7, r: 0 },
    o: { F: [420, 800, 2450], back: 1, h: .7, r: 1 },
    ə: { F: [500, 1500, 2500], back: .5, h: .5, r: 0 },
    ɛ: { F: [530, 1840, 2480], back: 0, h: .4, r: 0 },
    œ: { F: [550, 1450, 2350], back: 0, h: .4, r: 1 },
    ɜ: { F: [550, 1450, 2450], back: .5, h: .4, r: 0 },
    ɞ: { F: [550, 1250, 2400], back: .5, h: .4, r: 1 },
    ʌ: { F: [640, 1190, 2390], back: .8, h: .35, r: 0 },
    ɔ: { F: [570, 840, 2410], back: 1, h: .4, r: 1 },
    æ: { F: [660, 1720, 2410], back: 0, h: .15, r: 0 },
    ɐ: { F: [680, 1350, 2450], back: .5, h: .2, r: 0 },
    a: { F: [770, 1450, 2500], back: .2, h: 0, r: 0 },
    ɶ: { F: [700, 1250, 2300], back: 0, h: 0, r: 1 },
    ɑ: { F: [730, 1090, 2440], back: 1, h: 0, r: 0 },
    ɒ: { F: [620, 920, 2450], back: 1, h: 0, r: 1 },
    ɚ: { F: [480, 1350, 1700], back: .5, h: .5, r: 0, rhotic: 1 },
    ɝ: { F: [480, 1350, 1700], back: .5, h: .5, r: 0, rhotic: 1 },
  };
  // CALIBRATED_VOWELS_BEGIN
  const CAL = {"i":{"tbX":4.345,"tbY":8.094,"jaw":0.723,"lipAp":2.058,"round":0.047,"root":1.029,"ttX":6.833,"ttY":8.276},"y":{"tbX":4.035,"tbY":8.206,"jaw":0.205,"lipAp":1.092,"round":0.938,"root":-1.051,"ttX":7.034,"ttY":8.738},"ɨ":{"tbX":4.254,"tbY":7.47,"jaw":0.149,"lipAp":0.278,"round":0.098,"root":0.603,"ttX":7.079,"ttY":8.705},"ʉ":{"tbX":3,"tbY":4.687,"jaw":0.17,"lipAp":0.436,"round":0.863,"root":-0.347,"ttX":6.908,"ttY":8.272},"ɯ":{"tbX":3.741,"tbY":5.628,"jaw":0.363,"lipAp":0.239,"round":0.279,"root":1.18,"ttX":6.909,"ttY":8.085},"u":{"tbX":3.343,"tbY":8.048,"jaw":1.059,"lipAp":0.267,"round":0.881,"root":-0.944,"ttX":6.525,"ttY":7.567},"ɪ":{"tbX":4.223,"tbY":7.723,"jaw":0.616,"lipAp":1.608,"round":0.106,"root":-0.333,"ttX":6.867,"ttY":8.159},"ʏ":{"tbX":3.725,"tbY":7.915,"jaw":0.267,"lipAp":1.76,"round":0.929,"root":-1.183,"ttX":6.97,"ttY":8.623},"ʊ":{"tbX":2.417,"tbY":4.804,"jaw":0.24,"lipAp":1.229,"round":0.9,"root":0.425,"ttX":6.805,"ttY":8.19},"e":{"tbX":4.083,"tbY":7.753,"jaw":0.942,"lipAp":2.086,"round":0.087,"root":0.108,"ttX":6.674,"ttY":8.833},"ø":{"tbX":3.059,"tbY":3.8,"jaw":0.347,"lipAp":1.535,"round":0.999,"root":-0.025,"ttX":6.819,"ttY":8.274},"ɘ":{"tbX":4.423,"tbY":5.315,"jaw":0.395,"lipAp":0.508,"round":0.116,"root":-1.193,"ttX":6.971,"ttY":8.192},"ɵ":{"tbX":3.566,"tbY":7.422,"jaw":0.389,"lipAp":0.614,"round":0.878,"root":-1.074,"ttX":6.894,"ttY":8.394},"ɤ":{"tbX":2.869,"tbY":5.896,"jaw":0.265,"lipAp":0.386,"round":0.101,"root":0.278,"ttX":6.854,"ttY":8.377},"o":{"tbX":2.337,"tbY":5.81,"jaw":0.33,"lipAp":0.858,"round":0.9,"root":1.124,"ttX":6.759,"ttY":8.222},"ə":{"tbX":3.971,"tbY":6.009,"jaw":0.451,"lipAp":1.151,"round":0.105,"root":-1.023,"ttX":6.897,"ttY":8.083},"ɛ":{"tbX":3.912,"tbY":7.313,"jaw":0.86,"lipAp":2.19,"round":0.12,"root":-1.181,"ttX":6.691,"ttY":8.224},"œ":{"tbX":3.455,"tbY":6.95,"jaw":0.507,"lipAp":1.749,"round":0.742,"root":-1.193,"ttX":6.818,"ttY":8.078},"ɜ":{"tbX":3.411,"tbY":6.603,"jaw":0.618,"lipAp":2.133,"round":0.132,"root":-0.394,"ttX":6.751,"ttY":7.865},"ɞ":{"tbX":2.827,"tbY":6.068,"jaw":0.51,"lipAp":1.612,"round":0.9,"root":-0.846,"ttX":6.73,"ttY":8.019},"ʌ":{"tbX":2.403,"tbY":7.132,"jaw":0.571,"lipAp":1.7,"round":0.114,"root":-1.118,"ttX":6.663,"ttY":8.083},"ɔ":{"tbX":2.249,"tbY":5.371,"jaw":0.357,"lipAp":2.068,"round":0.894,"root":-1.1,"ttX":6.731,"ttY":8.184},"æ":{"tbX":3.22,"tbY":7.148,"jaw":0.645,"lipAp":2.152,"round":0.091,"root":-1.13,"ttX":6.723,"ttY":8.054},"ɐ":{"tbX":2.869,"tbY":6.622,"jaw":0.686,"lipAp":2.191,"round":0.127,"root":-1.028,"ttX":6.65,"ttY":8.132},"a":{"tbX":2.878,"tbY":6.51,"jaw":1.085,"lipAp":2.196,"round":0.052,"root":-1.087,"ttX":6.412,"ttY":8.241},"ɶ":{"tbX":2.73,"tbY":6.856,"jaw":1.115,"lipAp":2.182,"round":0.715,"root":-1.164,"ttX":6.385,"ttY":8.189},"ɑ":{"tbX":2.436,"tbY":6.341,"jaw":0.75,"lipAp":2.197,"round":0.1,"root":-1.076,"ttX":6.557,"ttY":7.753},"ɒ":{"tbX":2.334,"tbY":6.263,"jaw":0.61,"lipAp":1.493,"round":0.817,"root":-1.166,"ttX":6.621,"ttY":7.915},"ɝ":{"tbX":2.791,"tbY":5.786,"jaw":1.2,"lipAp":1.216,"round":0.755,"root":-1.001,"ttX":5.4,"ttY":10.818}};
  // CALIBRATED_VOWELS_END
  for (const k in VOWELS) {
    const v = VOWELS[k];
    v.t = CAL[k] || {
      tbX: 2.9 + 1.3 * (0.5 - v.back) * 2 * 0.7, tbY: 6.2 + 1.8 * v.h - 0.6 * (1 - v.back) * 0,
      jaw: 0.75 - 0.6 * v.h, lipAp: v.r ? 0.35 + 0.4 * (1 - v.h) : 0.6 + 1.2 * (1 - v.h), round: v.r ? 0.9 : 0.1,
    };
  }

  VOWELS['ɚ'].t = VOWELS['ɝ'].t;
  // Consonants: place -> how to reach it; manner -> how tight.
  // place kinds: lab (lips), ld (labiodental), tip (tongue tip at x), body (tongue body), glot
  const PLACES = {
    bilabial: { k: 'lab' },
    labiodental: { k: 'ld' },
    dental: { k: 'tip', x: 7.35 },
    alveolar: { k: 'tip', x: 6.75 },
    postalveolar: { k: 'tip', x: 6.2, body: [3.6, 7.4] },
    retroflex: { k: 'tip', x: 5.7, curl: 1 },
    alveolopalatal: { k: 'tip', x: 6.0, body: [4.2, 8.0] },
    palatal: { k: 'body', x: 4.5 },
    velar: { k: 'body', x: 2.9 },
    uvular: { k: 'body', x: 1.7 },
    pharyngeal: { k: 'phar' },
    glottal: { k: 'glot' },
  };
  // manner gap (cm) between articulator and roof; negative = pressed closed
  const MANNER = { stop: -0.35, nasal: -0.35, fric: 0.075, approx: 0.42, tap: -0.25, trill: 0.03, lat: -0.35, latfric: -0.35, latapprox: -0.35, affr: -0.35 };

  // symbol -> [place, manner, voiced, extra]
  const CONS = {};
  function cons(sym, place, manner, voiced, extra) { CONS[sym] = Object.assign({ place, manner, voiced }, extra || {}); }
  cons('p', 'bilabial', 'stop', 0); cons('b', 'bilabial', 'stop', 1); cons('m', 'bilabial', 'nasal', 1);
  cons('ʙ', 'bilabial', 'trill', 1); cons('ɸ', 'bilabial', 'fric', 0); cons('β', 'bilabial', 'fric', 1);
  cons('ɱ', 'labiodental', 'nasal', 1); cons('f', 'labiodental', 'fric', 0); cons('v', 'labiodental', 'fric', 1);
  cons('ʋ', 'labiodental', 'approx', 1); cons('ⱱ', 'labiodental', 'tap', 1);
  cons('θ', 'dental', 'fric', 0); cons('ð', 'dental', 'fric', 1);
  cons('t', 'alveolar', 'stop', 0); cons('d', 'alveolar', 'stop', 1); cons('n', 'alveolar', 'nasal', 1);
  cons('r', 'alveolar', 'trill', 1); cons('ɾ', 'alveolar', 'tap', 1); cons('s', 'alveolar', 'fric', 0, { sib: 1 });
  cons('z', 'alveolar', 'fric', 1, { sib: 1 }); cons('ɹ', 'alveolar', 'approx', 1, { rhotic: 1 });
  cons('l', 'alveolar', 'lat', 1); cons('ɫ', 'alveolar', 'lat', 1, { velz: 1 }); cons('ɬ', 'alveolar', 'latfric', 0); cons('ɮ', 'alveolar', 'latfric', 1);
  cons('ʃ', 'postalveolar', 'fric', 0, { sib: 1.4, round: 0.6 }); cons('ʒ', 'postalveolar', 'fric', 1, { sib: 1.4, round: 0.6 });
  cons('ʈ', 'retroflex', 'stop', 0); cons('ɖ', 'retroflex', 'stop', 1); cons('ɳ', 'retroflex', 'nasal', 1);
  cons('ɽ', 'retroflex', 'tap', 1); cons('ʂ', 'retroflex', 'fric', 0, { sib: 0.7 }); cons('ʐ', 'retroflex', 'fric', 1, { sib: 0.7 });
  cons('ɻ', 'retroflex', 'approx', 1); cons('ɭ', 'retroflex', 'lat', 1);
  cons('ɕ', 'alveolopalatal', 'fric', 0, { sib: 0.8 }); cons('ʑ', 'alveolopalatal', 'fric', 1, { sib: 0.8 });
  cons('c', 'palatal', 'stop', 0); cons('ɟ', 'palatal', 'stop', 1); cons('ɲ', 'palatal', 'nasal', 1);
  cons('ç', 'palatal', 'fric', 0); cons('ʝ', 'palatal', 'fric', 1); cons('j', 'palatal', 'approx', 1); cons('ʎ', 'palatal', 'lat', 1);
  cons('k', 'velar', 'stop', 0); cons('ɡ', 'velar', 'stop', 1); cons('g', 'velar', 'stop', 1); cons('ŋ', 'velar', 'nasal', 1);
  cons('x', 'velar', 'fric', 0); cons('ɣ', 'velar', 'fric', 1); cons('ɰ', 'velar', 'approx', 1); cons('ʟ', 'velar', 'lat', 1);
  cons('w', 'velar', 'approx', 1, { lab: 1 }); cons('ʍ', 'velar', 'fric', 0, { lab: 1, gap: 0.2 }); cons('ɥ', 'palatal', 'approx', 1, { lab: 1 });
  cons('q', 'uvular', 'stop', 0); cons('ɢ', 'uvular', 'stop', 1); cons('ɴ', 'uvular', 'nasal', 1);
  cons('χ', 'uvular', 'fric', 0); cons('ʁ', 'uvular', 'fric', 1); cons('ʀ', 'uvular', 'trill', 1);
  cons('ħ', 'pharyngeal', 'fric', 0); cons('ʕ', 'pharyngeal', 'fric', 1);
  cons('h', 'glottal', 'fric', 0); cons('ɦ', 'glottal', 'fric', 1); cons('ʔ', 'glottal', 'stop', 0);

  const AFFRICATES = { 'ʦ': ['t', 's'], 'ʣ': ['d', 'z'], 'ʧ': ['t', 'ʃ'], 'ʤ': ['d', 'ʒ'], 'ʨ': ['t', 'ɕ'], 'ʥ': ['d', 'ʑ'] };

  // ------------------------------------------------------------- IPA parser
  const STRESS1 = 'ˈ\'', STRESS2 = 'ˌ';
  const TIE = '͜͡';
  const MODS = { 'ʰ': 'asp', 'ː': 'long', 'ˑ': 'half', '̃': 'nas', 'ʷ': 'labz', 'ʲ': 'pal', '̥': 'vl', '̊': 'vl', '̩': 'syl', '̬': 'vd', '̹': 'round', '̜': 'unround', '̝': 'raised', '̞': 'lowered', '̠': 'retr', '̟': 'adv', '̈': 'cent', '˞': 'rhot', '̪': 'dent', 'ˀ': 'glottalized', 'ʼ': 'eject', '̆': 'short', '̯': 'nonsyl', 'ⁿ': 'nrel', 'ˡ': 'lrel', '\u033C': 'linglab', 'ˠ': 'velz', '\u0334': 'velz' };
  const PAUSE = { ',': 0.22, '|': 0.25, '‖': 0.45, '.': 0.0, '!': 0.4, '?': 0.4, ';': 0.3, ':': 0.0 };

  function parseIPA(text) {
    const segs = [], unknown = [];
    let stress = 0, word = 0, wordStart = true;
    const chars = Array.from(text.normalize('NFD').replace(/c\u0327/g, 'ç').replace(/[\/\[\]]/g, ''));
    for (let i = 0; i < chars.length; i++) {
      let ch = chars[i];
      if (ch === ' ' || ch === '\n' || ch === '\t') { word++; wordStart = true; continue; }
      if (STRESS1.includes(ch)) { stress = 1; continue; }
      if (STRESS2.includes(ch)) { stress = 2; continue; }
      if (ch === '.' && chars[i + 1] && !/\s/.test(chars[i + 1])) continue; // syllable break
      if (ch in PAUSE && ch !== '.' && ch !== ':') { segs.push({ pause: PAUSE[ch], q: ch === '?' }); word++; wordStart = true; continue; }
      if (ch === '.') { segs.push({ pause: 0.3 }); word++; wordStart = true; continue; }
      if (ch === 'ɝ' || ch === 'ɚ' || VOWELS[ch] || CONS[ch] || AFFRICATES[ch]) {
        // ties: t͡ʃ
        let sym = ch;
        if (chars[i + 1] && TIE.includes(chars[i + 1]) && chars[i + 2]) { sym = ch + chars[i + 2]; i += 2; }
        const mods = {};
        while (i + 1 < chars.length && MODS[chars[i + 1]]) { mods[MODS[chars[i + 1]]] = 1; i++; }
        const parts = sym.length > 1 ? Array.from(sym) : AFFRICATES[sym] ? AFFRICATES[sym] : [sym];
        if (parts.length === 2 && CONS[parts[0]] && CONS[parts[1]]) {
          segs.push({ sym: parts[0], affr: 1, mods: {}, stress: 0, word, wordStart });
          segs.push({ sym: parts[1], affr: 2, mods, stress: 0, word, wordStart: false });
        } else if (VOWELS[parts[0]] || CONS[parts[0]]) {
          const isV = !!VOWELS[parts[0]];
          segs.push({ sym: parts[0], mods, stress: isV ? stress : 0, word, wordStart, pendStress: isV ? 0 : stress });
          if (isV) stress = 0;
        } else unknown.push(sym);
        wordStart = false;
        continue;
      }
      if (MODS[ch]) continue; // stray modifier
      if (/[0-9]/.test(ch)) continue;
      unknown.push(ch);
    }
    // carry stress marks written before onset consonants onto the next vowel
    let pend = 0;
    for (const s of segs) {
      if (s.pause !== undefined) { pend = 0; continue; }
      if (s.pendStress) pend = s.pendStress;
      if (VOWELS[s.sym]) { if (!s.stress && pend) s.stress = pend; pend = 0; }
    }
    return { segs, unknown: Array.from(new Set(unknown)) };
  }

  // ------------------------------------------------------------- planner
  function isVowel(s) { return s && !s.pause && VOWELS[s.sym] && !s.mods.nonsyl; }

  function consTargets(c, s, nextV, prevV) {
    const P = PLACES[c.place], t = {};
    const man = c.manner;
    let gap = c.gap !== undefined ? c.gap : MANNER[man];
    if (man === 'fric' && c.sib) gap = 0.035;
    else if (man === 'fric' && (P.k === 'tip')) gap = 0.045;
    if (P.k === 'body' && man === 'fric') gap = c.place === 'uvular' ? 0.2 : 0.12;
    if (P.k === 'body' && man === 'approx') gap = 0.3;
    const flags = {};
    if (P.k === 'lab') {
      t.lipAp = man === 'fric' ? 0.06 : man === 'approx' ? 0.3 : man === 'trill' ? 0.05 : -0.5;
      if (man === 'trill') flags.trill = 1;
    } else if (P.k === 'ld') {
      t.lipAp = man === 'approx' ? 0.25 : man === 'nasal' || man === 'stop' || man === 'tap' ? -0.2 : 0.05; flags.ld = 1;
    } else if (P.k === 'tip') {
      const x = P.x + (s.mods.dent ? 0.5 : 0) + (s.mods.retr ? -0.4 : 0);
      t.ttX = x; t.ttY = roofY(x) - gap;
      if (P.curl) flags.curl = 1;
      if (P.body) { t.tbX = P.body[0]; t.tbY = P.body[1]; }
      if (man === 'trill') flags.trill = 1;
      if (man === 'lat') flags.lat = 1;
      if (man === 'latfric') flags.lat = 0.35;
      if (c.sib) flags.sib = c.sib;
      if (c.rhotic) { const R = VOWELS['ɝ'].t; for (const q of ['tbX', 'tbY', 'jaw', 'ttX', 'ttY', 'round', 'root']) t[q] = R[q]; t.lipAp = Math.min(R.lipAp, 0.9); flags.curl = 0.24; }
    } else if (P.k === 'body') {
      let x = P.x;
      if (c.place === 'velar' && nextV) x += 0.6 * (VOWELS[nextV.sym].t.tbX - 2.7);
      if (c.place === 'uvular') x = 2.35;
      t.tbX = x; t.tbY = bodyYFor(x, gap);
      if (man === 'trill') flags.trill = 1;
      if (man === 'lat') flags.lat = 1;
    } else if (P.k === 'phar') {
      t.tbX = 0.4 + gap * 0.5 + G.tongueR - 1.0; t.tbY = 5.2; t.jaw = 0.5;
    } else if (P.k === 'glot') {
      if (c.manner === 'stop') flags.press = 1;
    }
    if (c.velz || s.mods.velz) { t.tbX = 2.3; t.tbY = bodyYFor(2.3, 0.55); }
    // linguolabial: tongue tip reaches forward to the upper lip, lips stay apart
    if (s.mods.linglab) { t.ttX = 8.2; t.ttY = man === 'fric' ? 9.55 : 9.9; if (P.k === 'lab' || P.k === 'ld') t.lipAp = man === 'fric' ? 0.3 : 0.4; }
    if (c.lab) { t.lipAp = c.manner === 'fric' ? 0.12 : 0.22; t.round = 1; }
    if (c.round) { t.round = c.round; }
    if (s.mods.labz) { t.round = 1; t.lipAp = Math.min(t.lipAp === undefined ? 0.3 : t.lipAp, 0.3); }
    if (s.mods.pal && t.tbX === undefined) { t.tbX = 4.0; t.tbY = 7.8; }
    // velum and larynx
    t.velum = man === 'nasal' ? 1 : 0;
    const voiced = s.mods.vl ? 0 : s.mods.vd ? 1 : c.voiced;
    if (P.k === 'glot') t.glot = c.manner === 'stop' ? 0 : voiced ? 0.35 : 0.9;
    else t.glot = voiced ? (man === 'fric' || man === 'latfric' ? 0.15 : 0) : (man === 'stop' || man === 'affr' ? 0.85 : 1);
    return { t, flags };
  }

  // durations (s) by kind before speed scaling
  const DUR = { V: 0.12, stop: 0.075, nasal: 0.075, fric: 0.1, approx: 0.06, tap: 0.025, trill: 0.09, lat: 0.07, latfric: 0.1, glot: 0.07 };

  // Build the gestural score: per-articulator plateaus, f0 and lung-pressure keypoints.
  function plan(parsed, opt) {
    opt = Object.assign({ rate: 1, f0: 110, range: 1 }, opt || {});
    const segs = parsed.segs;
    const out = [];
    let t = 0.08;
    const tracks = {}; for (const k of ART_KEYS) tracks[k] = [];
    const f0pts = [];
    const lead = 0.022;
    // index helpers
    const nextVowel = i => { for (let j = i + 1; j < segs.length; j++) { if (segs[j].pause) return null; if (isVowel(segs[j])) return segs[j]; } return null; };
    const prevVowel = i => { for (let j = i - 1; j >= 0; j--) { if (segs[j].pause) return null; if (isVowel(segs[j])) return segs[j]; } return null; };
    const nVow = segs.filter(isVowel).length;
    let vIdx = 0, phraseStart = 0;
    const phrases = [];
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.pause !== undefined) {
        if (s.pause > 0) {
          phrases.push({ t0: phraseStart, t1: t, q: s.q });
          t += s.pause / opt.rate; phraseStart = t;
        } else if (s.q) phrases.push({ t0: phraseStart, t1: t, q: 1 });
        continue;
      }
      const lastInPhrase = (() => { for (let j = i + 1; j < segs.length; j++) { if (segs[j].pause && segs[j].pause > 0) return true; if (!segs[j].pause) return false; } return true; })();
      const V = VOWELS[s.sym];
      let dur, rec = { sym: s.sym, start: t, mods: s.mods, stress: s.stress };
      if (V) {
        dur = DUR.V;
        const hasStressInWord = segs.some(z => z.word === s.word && z.stress === 1);
        if (s.stress === 1) dur *= 1.35; else if (s.stress === 2) dur *= 1.1; else if (hasStressInWord) dur *= 0.75;
        if (s.mods.long) dur *= 1.7; if (s.mods.half) dur *= 1.3; if (s.mods.short) dur *= 0.6;
        if (s.mods.nonsyl) dur *= 0.6;
        const nx = segs[i + 1];
        if (nx && isVowel(nx)) dur *= 0.85;
        if (lastInPhrase || (segs[i + 1] && segs[i + 1].pause && segs[i + 1].pause > 0)) dur *= 1.45;
        dur /= opt.rate;
        if (opt.timing && opt.timing[i]) { t = opt.timing[i][0]; dur = opt.timing[i][1]; rec.start = t; }
        const vt = V.t;
        for (const k of ['tbX', 'tbY', 'jaw', 'lipAp', 'round', 'root']) {
          let v = vt[k];
          if (k === 'round' && s.mods.round) v = Math.min(1, v + 0.4);
          if (k === 'round' && s.mods.unround) v = Math.max(0, v - 0.4);
          if (k === 'tbY' && s.mods.raised) v += 0.25;
          if (k === 'tbY' && s.mods.lowered) v -= 0.25;
          if (k === 'tbX' && s.mods.retr) v -= 0.3;
          if (k === 'tbX' && s.mods.adv) v += 0.3;
          tracks[k].push([t + 0.1 * dur, t + 0.85 * dur, v]);
        }
        if (V.t.ttX !== undefined) { tracks.ttX.push([t, t + dur, V.t.ttX]); tracks.ttY.push([t, t + dur, V.t.ttY]); }
        else { tracks.ttX.push([t, t + dur, 'rel']); tracks.ttY.push([t, t + dur, 'rel']); }
        if (V.rhotic || s.mods.rhot) tracks.curl.push([t, t + dur, 0.24]);
        if (s.mods.nas) tracks.velum.push([t + 0.1 * dur, t + dur, 0.75]);
        tracks.glot.push([t, t + dur, s.mods.vl ? 0.9 : 0.04]);
        // f0 keypoint at vowel middle
        const pos = nVow > 1 ? vIdx / (nVow - 1) : 0;
        let st = 1.5 - 3.0 * pos; // declination in semitones
        if (s.stress === 1) st += 2.5; else if (s.stress === 2) st += 1.0;
        f0pts.push([t + 0.5 * dur, st, s.stress]);
        vIdx++;
        rec.kind = 'V';
      } else {
        const c = CONS[s.sym];
        const kind = c.place === 'glottal' ? 'glot' : c.manner === 'affr' ? 'stop' : c.manner;
        dur = DUR[kind] || 0.08;
        if (s.affr === 1) dur *= 0.65; if (s.affr === 2) dur *= 0.8;
        if (s.mods.long) dur *= 1.8;
        if (lastInPhrase) dur *= 1.3;
        dur /= opt.rate;
        if (opt.timing && opt.timing[i]) { t = opt.timing[i][0]; dur = opt.timing[i][1]; rec.start = t; }
        const nv = nextVowel(i), pv = prevVowel(i);
        const { t: tg, flags } = consTargets(c, s, nv, pv);
        const t0 = t - lead, t1 = t + dur - (c.manner === 'stop' ? 0.004 : 0.0);
        for (const k in tg) {
          let a0 = t0, a1 = t1;
          if (k === 'velum' && tg.velum === 0) { a0 = t - 0.03; }
          if (k === 'glot') {
            // aspiration: voiceless stops keep the glottis open past the release
            if (c.manner === 'stop' && !c.voiced && c.place !== 'glottal') {
              const nextIsV = segs[i + 1] && isVowel(segs[i + 1]);
              const asp = s.mods.asp ? 0.045 : (nextIsV ? 0.018 : 0.01);
              a1 = t + dur + asp / opt.rate;
              a0 = t + 0.2 * dur;
            }
            if (s.affr === 1) a0 = t + 0.1 * dur;
          }
          tracks[k].push([a0, a1, tg[k], 1]);
        }
        for (const k in flags) tracks[k].push([t0, t1, flags[k]]);
        rec.kind = c.manner;
      }
      rec.end = t + dur; rec.idx = i;
      out.push(rec);
      t += dur;
    }
    if (phraseStart < t) phrases.push({ t0: phraseStart, t1: t, q: 0 });
    const end = t;
    // lung pressure on during each phrase
    for (const p of phrases) tracks.Ps.push([p.t0 - 0.05, p.t1 + 0.02, 1]);
    // f0 contour: phrase-final fall or rise
    const f0 = [];
    for (const p of phrases) {
      const pts = f0pts.filter(q => q[0] >= p.t0 && q[0] <= p.t1 + 0.01);
      f0.push([p.t0 - 0.05, 0.5]);
      for (const q of pts) f0.push([q[0], q[1]]);
      f0.push([p.t1, p.q ? 5 : -4]);
    }
    if (opt.f0pts) { f0.length = 0; for (const q of opt.f0pts) f0.push(q); }
    if (!f0.length) f0.push([0, 0]);
    for (const k in tracks) tracks[k].sort((a, b) => a[0] - b[0]);
    return { segs: out, tracks, f0, phrases, dur: end + 0.15, opt };
  }

  const INTERP = { root: 1, jaw: 1, tbX: 1, tbY: 1, ttX: 1, ttY: 1, lipAp: 1, round: 1, velum: 1, glot: 1 };
  const STEP = { lipAp: 1, ttX: 1, ttY: 1, glot: 1 };

  // Smooth vowel space (tools/grid.js): 9x9 postures per set, fitted to formants interpolated between
  // the cardinals with a continuity prior. Rows: close->open; columns: front->back. K = tbX,tbY,jaw,lipAp,round,root,tipUp.
  const VOWEL_GRID = { u0: [[[4.349,8.094,0.723,2.183,0.067,1.026,0.256],[4.487,8.019,0.722,2.181,0.089,1.024,0.256],[4.819,7.788,0.543,2.2,0.08,0.931,0.537],[4.787,7.451,0.562,0.409,0.106,0.944,0.537],[4.668,7.201,0.613,0.27,0.102,0.983,0.526],[4.473,7.203,0.662,0.226,0.114,1.085,0.579],[4.425,6.938,0.751,0.216,0.121,1.183,0.607],[4.149,7.046,0.777,0.186,0.139,1.2,0.685],[3.851,7.171,0.813,0.179,0.118,1.2,0.735]],[[4.237,7.942,0.777,2.2,0.095,1.019,0.304],[4.342,7.871,0.789,2.2,0.071,1.098,0.367],[4.624,7.643,0.649,2.2,0.117,1.08,0.58],[4.689,7.3,0.661,0.875,0.219,1.2,0.657],[4.576,7.081,0.692,0.39,0.123,1.2,0.595],[4.406,6.952,0.682,0.306,0.102,1.125,0.587],[4.158,6.819,0.727,0.292,0.105,1.2,0.62],[3.948,6.796,0.747,0.26,0.107,1.2,0.654],[3.637,6.77,0.868,0.249,0.109,1.2,0.688]],[[4.102,7.84,0.891,2.2,0.102,0.84,0.37],[4.183,7.713,0.924,2.2,0.098,0.894,0.432],[4.374,7.51,0.786,2.177,0.105,0.996,0.526],[4.557,7.19,0.819,1.238,0.252,1.2,0.683],[4.57,6.859,0.901,0.577,0.129,1.2,0.708],[4.394,6.542,0.845,0.493,0.12,1.2,0.73],[3.805,6.728,0.79,0.446,0.12,1.2,0.717],[3.493,6.805,0.858,0.393,0.111,1.2,0.731],[3.217,6.777,0.931,0.377,0.115,1.2,0.688]],[[4.033,7.666,1.023,2.2,0.004,0.086,0.944],[4.044,7.572,1.078,2.2,0.047,0.36,0.813],[4.117,7.416,0.977,2.2,0.115,0.73,0.685],[4.246,7.061,0.958,1.735,0.196,1.023,0.824],[4.489,6.442,1.051,0.934,0.17,1.197,0.836],[4.009,6.442,0.963,0.785,0.108,1.2,0.797],[3.429,6.635,0.927,0.725,0.121,1.2,0.813],[3.138,6.7,0.972,0.635,0.122,1.2,0.803],[2.947,6.489,1.041,0.667,0.11,1.2,0.757]],[[3.922,7.664,1.174,2.2,0.055,-1.192,1.2],[3.879,7.477,1.199,2.2,0.098,-0.556,1.139],[3.979,7.138,1.171,2.2,0.121,0.011,0.985],[3.931,6.837,1.115,2.091,0.121,0.567,0.977],[3.862,6.428,1.144,1.611,0.126,0.967,1.019],[3.618,6.274,1.161,1.324,0.101,1.004,0.927],[3.284,6.175,1.161,1.271,0.094,0.965,0.865],[3.013,6.04,1.196,1.291,0.103,0.938,0.86],[2.796,5.941,1.2,1.269,0.105,1.038,0.852]],[[3.927,7.338,1.18,2.2,0.112,-1.166,1.2],[3.898,7.198,1.2,2.2,0.132,-1.2,1.2],[3.693,7.042,1.2,2.2,0.136,-0.762,1.142],[3.603,6.766,1.2,2.186,0.129,-0.222,1.055],[3.487,6.247,1.2,2.071,0.107,0.199,1.097],[3.333,6.151,1.185,1.864,0.115,0.451,0.998],[2.995,6.035,1.2,1.874,0.092,0.186,1.022],[2.836,5.819,1.2,1.863,0.097,0.088,0.898],[2.66,5.816,1.2,1.876,0.118,-0.053,0.913]],[[3.54,7.124,1.2,2.2,0.134,-1.12,1.2],[3.535,6.969,1.2,2.2,0.101,-1.2,1.2],[3.536,6.744,1.2,2.2,0.116,-1.053,1.2],[3.264,6.76,1.2,2.2,0.109,-0.625,1.2],[3.249,6.372,1.188,2.132,0.106,-0.27,1.136],[3.044,6.037,1.2,2.2,0.12,-0.187,1.137],[2.82,6.121,1.2,2.122,0.125,-0.179,1.066],[2.665,5.96,1.2,2.029,0.132,-0.298,1.049],[2.53,5.947,1.2,2.052,0.133,-0.449,1.001]],[[3.193,6.773,1.2,2.2,0.138,-1.2,1.2],[3.192,6.789,1.2,2.2,0.056,-1.2,1.2],[3.188,6.706,1.19,2.2,0.11,-1.086,1.2],[2.997,6.749,1.2,2.2,0.112,-0.833,1.2],[2.904,6.703,1.2,2.2,0.116,-0.606,1.177],[2.823,6.199,1.2,2.2,0.129,-0.524,1.2],[2.679,6.073,1.2,2.2,0.111,-0.509,1.141],[2.548,5.909,1.2,2.2,0.118,-0.532,1.123],[2.439,5.932,1.2,2.183,0.124,-0.704,1.081]],[[2.928,6.79,1.2,2.2,0.126,-1.2,1.2],[2.859,6.734,1.2,2.2,0.103,-1.2,1.2],[2.901,6.577,1.2,2.2,0.068,-1.2,1.2],[2.843,6.599,1.2,2.2,0.104,-1.039,1.2],[2.799,6.645,1.2,2.2,0.1,-0.831,1.199],[2.676,6.502,1.2,2.2,0.128,-0.797,1.2],[2.56,6.292,1.2,2.2,0.122,-0.79,1.2],[2.473,6.201,1.2,2.2,0.107,-0.905,1.179],[2.424,6.176,1.2,2.2,0.107,-1.078,1.113]]], r1: [[[4.453,8.084,0.769,0.701,0.837,-0.938,-0.3],[4.361,8.041,0.774,0.669,0.888,-0.906,-0.292],[4.263,8.018,0.808,0.621,0.895,-0.898,-0.3],[4.195,7.97,0.887,0.578,0.931,-0.873,-0.288],[4.012,7.961,0.914,0.598,0.923,-0.782,-0.258],[3.845,8.031,0.912,0.455,0.919,-0.95,-0.251],[3.662,8.049,0.959,0.427,0.94,-1.006,-0.208],[3.445,8.113,1.019,0.439,0.945,-1.02,-0.192],[3.292,8.06,1.073,0.348,0.937,-0.989,-0.127]],[[4.316,8.023,0.831,0.849,0.898,-1.124,-0.3],[4.232,7.925,0.831,0.814,0.905,-0.995,-0.197],[4.159,7.843,0.814,0.755,0.907,-0.949,-0.256],[3.983,7.902,0.901,0.753,0.92,-0.96,-0.226],[3.843,7.847,0.947,0.738,0.926,-0.826,-0.185],[3.6,7.966,0.99,0.644,0.918,-0.898,-0.222],[3.417,7.947,1.014,0.552,0.935,-0.866,-0.186],[3.186,7.967,1.026,0.492,0.924,-0.864,-0.17],[2.97,7.934,1.08,0.447,0.942,-0.856,-0.142]],[[4.216,7.837,0.888,0.944,0.898,-1.092,-0.258],[4.087,7.81,0.868,0.945,0.899,-1.003,-0.226],[3.958,7.783,0.886,0.936,0.915,-0.964,-0.224],[3.76,7.805,0.938,0.915,0.905,-0.937,-0.21],[3.7,7.649,0.967,0.862,0.923,-0.927,-0.135],[3.434,7.798,0.979,0.701,0.918,-0.856,-0.181],[3.157,7.856,0.986,0.63,0.907,-0.798,-0.192],[2.933,7.845,1.009,0.546,0.911,-0.773,-0.184],[2.695,7.819,1.082,0.509,0.923,-0.786,-0.141]],[[4.16,7.548,0.937,1.104,0.897,-1.194,-0.225],[3.981,7.552,0.967,1.1,0.898,-1.2,-0.159],[3.821,7.538,0.939,1.091,0.916,-1.071,-0.184],[3.684,7.588,1.003,1.026,0.921,-0.946,-0.177],[3.522,7.556,1.029,0.99,0.927,-0.864,-0.126],[3.239,7.607,1.056,0.86,0.932,-0.728,-0.14],[2.988,7.667,1.085,0.713,0.923,-0.734,-0.111],[2.741,7.702,1.112,0.634,0.914,-0.752,-0.142],[2.496,7.686,1.14,0.589,0.913,-0.839,-0.172]],[[3.952,7.198,1.128,1.37,0.784,-1.2,-0.252],[3.78,7.283,1.043,1.348,0.88,-1.175,-0.202],[3.63,7.173,1.083,1.337,0.893,-1.028,-0.127],[3.476,7.291,1.061,1.323,0.903,-0.894,-0.139],[3.316,7.283,1.087,1.25,0.909,-0.778,-0.093],[3.04,7.345,1.147,1.074,0.926,-0.71,-0.098],[2.757,7.533,1.154,0.927,0.92,-0.779,-0.113],[2.572,7.565,1.16,0.805,0.917,-0.859,-0.109],[2.416,7.518,1.2,0.689,0.938,-0.951,-0.147]],[[3.561,7.097,1.2,1.621,0.741,-1.2,-0.165],[3.526,6.788,1.164,1.711,0.821,-1.163,-0.114],[3.354,6.84,1.176,1.615,0.863,-0.995,-0.08],[3.232,6.904,1.172,1.595,0.867,-0.835,-0.123],[3.099,6.943,1.151,1.575,0.895,-0.683,-0.094],[2.821,7.161,1.171,1.399,0.921,-0.732,-0.048],[2.63,7.325,1.2,1.196,0.93,-0.846,-0.072],[2.451,7.371,1.2,1.012,0.914,-0.966,-0.058],[2.343,7.254,1.2,0.902,0.926,-1.128,-0.11]],[[3.275,7.021,1.2,1.796,0.718,-1.2,-0.172],[3.249,6.788,1.189,1.863,0.826,-1.126,-0.13],[3.185,6.729,1.193,1.868,0.808,-0.978,-0.058],[3.122,6.784,1.2,1.843,0.811,-0.913,-0.005],[3.031,6.823,1.175,1.931,0.848,-0.783,-0.037],[2.771,6.994,1.191,1.69,0.898,-0.707,-0.027],[2.554,7.177,1.2,1.484,0.913,-0.874,-0.018],[2.427,7.179,1.2,1.302,0.932,-0.962,-0.037],[2.335,7.026,1.2,1.13,0.936,-1.081,-0.056]],[[3.008,6.917,1.2,1.934,0.693,-1.2,-0.108],[2.997,6.633,1.2,2.05,0.725,-1.069,-0.096],[2.978,6.737,1.142,2.178,0.735,-1.006,0.021],[2.999,6.65,1.2,2.2,0.746,-0.986,0.029],[2.983,6.654,1.2,2.191,0.732,-0.841,0.027],[2.703,6.859,1.173,2.08,0.826,-0.737,-0.005],[2.538,7.005,1.194,1.801,0.903,-0.811,-0.003],[2.405,7.134,1.2,1.514,0.919,-0.975,0.008],[2.328,7.008,1.2,1.29,0.919,-1.066,-0.011]],[[2.798,6.827,1.2,2.13,0.665,-1.2,-0.046],[2.795,6.705,1.2,2.2,0.647,-1.147,0.004],[2.84,6.824,1.2,2.2,0.616,-1.106,0.116],[2.9,6.666,1.2,2.2,0.648,-1.073,0.21],[2.923,6.841,1.2,2.2,0.545,-1.043,0.174],[2.7,6.852,1.2,2.2,0.711,-0.849,0.091],[2.519,6.867,1.197,2.103,0.845,-0.822,0.071],[2.394,6.991,1.2,1.844,0.894,-0.967,0.064],[2.322,6.834,1.2,1.633,0.914,-1.039,0.073]]] };
  const VG_K = ['tbX', 'tbY', 'jaw', 'lipAp', 'round', 'root', 'tipUp'];
  function vowelAt(back, h, rnd) {
    back = Math.min(1, Math.max(0, back)); h = Math.min(1, Math.max(0, h)); rnd = Math.min(1, Math.max(0, rnd || 0));
    const n = 8, y = (1 - h) * n, x = back * n, i = Math.min(n - 1, Math.floor(y)), j = Math.min(n - 1, Math.floor(x)), u = y - i, v = x - j;
    const at = G => VG_K.map((_, k) => G[i][j][k] * (1 - u) * (1 - v) + G[i][j + 1][k] * (1 - u) * v + G[i + 1][j][k] * u * (1 - v) + G[i + 1][j + 1][k] * u * v);
    const A = at(VOWEL_GRID.u0), B = at(VOWEL_GRID.r1), a = {};
    VG_K.forEach((k, q) => a[k] = A[q] * (1 - rnd) + B[q] * rnd);
    const t = relTip(Object.assign({}, REST, a)); a.ttX = t[0]; a.ttY = t[1] + a.tipUp; delete a.tipUp;
    return a;
  }
  function relTip(a) { const p = jawPt([6.95 + 0.12 * (a.tbX - 2.7), 8.75 + 0.15 * (a.tbY - 6.4)], a.jaw); return p; }

  // target for articulator k at time t given score
  function targetAt(score, k, t, live) {
    const tr = score.tracks[k];
    const val = v => v === 'rel' ? relTip(live)[k === 'ttX' ? 0 : 1] : v;
    if (!tr.length) return k === 'ttX' || k === 'ttY' ? relTip(live)[k === 'ttX' ? 0 : 1] : REST[k];
    let prev = null, next = null;
    for (let i = 0; i < tr.length; i++) {
      const p = tr[i];
      if (t >= p[0] && t <= p[1]) return val(p[2]);
      if (p[1] < t) prev = p;
      else if (p[0] > t && !next) next = p;
    }
    if (!INTERP[k]) return k === 'Ps' ? 0 : REST[k];
    if (prev && next && STEP[k]) return prev[3] ? val(next[2]) : val(prev[2]);
    if (prev && next) {
      const u = (t - prev[1]) / (next[0] - prev[1]);
      return val(prev[2]) * (1 - u) + val(next[2]) * u;
    }
    if (k === 'glot' && (!next || !prev)) return 0.4;
    if (k === 'ttX' || k === 'ttY') return relTip(live)[k === 'ttX' ? 0 : 1];
    if (next) return val(next[2]);
    if (prev) return val(prev[2]);
    return REST[k];
  }
  function f0At(score, t) {
    const f = score.f0;
    if (t <= f[0][0]) return f[0][1];
    for (let i = 1; i < f.length; i++) if (t <= f[i][0]) {
      const u = (t - f[i - 1][0]) / (f[i][0] - f[i - 1][0] || 1);
      return f[i - 1][1] * (1 - u) + f[i][1] * u;
    }
    return f[f.length - 1][1];
  }


  // ------------------------------------------------------------- singing
  // notes: [{t0, t1, st}] (seconds, semitones from the voice's base pitch); one vowel per note
  function singScore(parsed, notes, opt) {
    opt = Object.assign({}, opt || {});
    const nat = plan(parsed, opt);
    const durOf = {}; for (const r of nat.segs) durOf[r.idx] = r.end - r.start;
    const segs = parsed.segs, vow = [];
    segs.forEach((s, i) => { if (isVowel(s)) vow.push(i); });
    if (!vow.length || !notes.length) return nat;
    const timing = {};
    const noteOf = k => notes[Math.min(k, notes.length - 1)];
    const cons = (a, b) => { const r = []; for (let i = a; i < b; i++) if (segs[i].pause === undefined) r.push(i); return r; };
    vow.forEach((vi, k) => {
      const n = noteOf(k);
      // onset: consonants after the previous vowel that belong to this syllable
      const prevV = k ? vow[k - 1] : -1;
      const between = cons(prevV + 1, vi);
      const onset = k ? between.slice(Math.floor(between.length / 2)) : between;
      let tt = n.t0;
      for (let j = onset.length - 1; j >= 0; j--) { const d = Math.min(durOf[onset[j]] || 0.06, 0.09); tt -= d; timing[onset[j]] = [tt, d]; }
      const nextV = k + 1 < vow.length ? vow[k + 1] : segs.length;
      const after = cons(vi + 1, nextV);
      const coda = k + 1 < vow.length ? after.slice(0, Math.floor(after.length / 2)) : after;
      const nextStart = k + 1 < vow.length ? noteOf(k + 1).t0 - (after.length - coda.length) * 0.07 : n.t1;
      let te = Math.min(n.t1, nextStart);
      let codaDur = 0; for (const c of coda) codaDur += Math.min(durOf[c] || 0.06, 0.09);
      te -= codaDur;
      timing[vi] = [n.t0, Math.max(0.04, te - n.t0)];
      let tc = te; for (const c of coda) { const d = Math.min(durOf[c] || 0.06, 0.09); timing[c] = [tc, d]; tc += d; }
    });
    const f0pts = [];
    notes.forEach((n, k) => { f0pts.push([n.t0 + 0.015, n.st]); f0pts.push([n.t1 - 0.035, n.st]); });
    const sc = plan(parsed, Object.assign({}, opt, { timing, f0pts }));
    // lungs on for the whole song
    sc.tracks.Ps = [[Math.max(0, notes[0].t0 - 0.35), notes[notes.length - 1].t1 + 0.05, 1]];
    sc.dur = Math.max(sc.dur, notes[notes.length - 1].t1 + 0.2);
    sc.notes = notes;
    return sc;
  }
  const SCALES = { happy: [0, 2, 4, 5, 7, 9, 11], calm: [0, 2, 4, 7, 9], sad: [0, 2, 3, 5, 7, 8, 10], dreamy: [0, 2, 4, 6, 7, 9, 11] };
  // A melody that fits the syllables: one note per vowel, lines end long on a stable degree
  function makeMelody(lines, mood, tempo, seed) {
    const sc = SCALES[mood] || SCALES.happy, beat = 60 / (tempo || 100);
    let r = (seed || 1) >>> 0; const rnd = () => (r = (r * 1664525 + 1013904223) >>> 0) / 4294967296;
    const notes = []; let t = 0.4, deg = 0;
    const pitch = d => { const o = Math.floor(d / sc.length), i = ((d % sc.length) + sc.length) % sc.length; return sc[i] + 12 * o; };
    lines.forEach((n, li) => {
      for (let k = 0; k < n; k++) {
        const last = k === n - 1;
        if (last) deg = rnd() < 0.5 ? 0 : (li % 2 ? 2 : 4);
        else { const step = [-2, -1, -1, 1, 1, 2, 0][Math.floor(rnd() * 7)]; deg = Math.max(-3, Math.min(7, deg + step)); }
        const len = last ? 2 : (rnd() < 0.2 && k < n - 2 ? 0.5 : 1);
        notes.push({ t0: t, t1: t + len * beat * 0.98, st: pitch(deg) });
        t += len * beat;
      }
      t += beat; // breath between lines
    });
    return notes;
  }
  // Put several scores on one timeline (beatbox patterns)
  function merge(items) {
    const out = { segs: [], tracks: {}, f0: [], phrases: [], dur: 0 };
    for (const k of ART_KEYS) out.tracks[k] = [];
    for (const { score, at } of items) {
      for (const sg of score.segs) out.segs.push(Object.assign({}, sg, { start: sg.start + at, end: sg.end + at }));
      for (const k of ART_KEYS) for (const p of score.tracks[k]) out.tracks[k].push([p[0] + at, p[1] + at, p[2], p[3]]);
      for (const q of score.f0) out.f0.push([q[0] + at, q[1]]);
      out.dur = Math.max(out.dur, score.dur + at);
    }
    for (const k of ART_KEYS) out.tracks[k].sort((a, b) => a[0] - b[0]);
    out.f0.sort((a, b) => a[0] - b[0]);
    out.segs.sort((a, b) => a.start - b.start);
    return out;
  }
  // ------------------------------------------------------------- bodies
  function bodyParams(female, child) {
    const scale = 1 - 0.14 * female * (1 - child) - 0.3 * child;
    const f0 = 110 * (1 - female) * (1 - child) + 205 * female * (1 - child) + 265 * child;
    return { scale, f0 };
  }

  // ------------------------------------------------------------- synthesizer
  function Synth(sr) {
    this.sr = sr;
    this.art = Object.assign({}, REST);
    this.vel = {}; for (const k of ART_KEYS) this.vel[k] = 0;
    this.manual = Object.assign({}, REST, { Ps: 0, tipRel: 1 });
    this.mode = 'manual';
    this.score = null; this.scoreT0 = 0;
    this.time = 0;
    this.f0base = 110; this.f0manual = 110; this.pitchRange = 1;
    this.tense = 0.6; this.breath = 0.15; this.vibrato = 0; this.effort = 1;
    this.phase = 0; this.Po = 0;
    this.noiseState = 12345;
    this.hp = [0, 0, 0, 0]; this.lp = 0; this.dc = [0, 0];
    this.gain = 1; this.jit = 1; this.jitF = 1; this.shim = 1; this.vb = 0; this.env = 0; this.lipLP = 0; this.noseLP = 0; this.lipC = 0.5; this.noseC = 0.5; this.lipR = 0.97; this.glotR = 0.8; this.loss0 = 0.0004; this.loss1 = 0.0002; this.radK = 0.7; this.gl = 0; this.PoPrev = 0; this.burst = 0;
    this.setBody(0, 0);
  }
  Synth.prototype.setBody = function (female, child, scale, f0) {
    const bp = scale ? { scale, f0: f0 || 110 / scale } : bodyParams(female, child);
    this.scale = bp.scale; this.f0base = bp.f0;
    const fsInt = this.sr * 2;
    const len = G.length * bp.scale;
    const N = Math.max(16, Math.round(len / (C / fsInt)));
    this.N = N;
    this.secLen = len / N;
    this.R = new Float64Array(N); this.L = new Float64Array(N);
    this.jR = new Float64Array(N + 1); this.jL = new Float64Array(N + 1);
    this.A = new Float64Array(N); this.Aold = new Float64Array(N); this.Anew = new Float64Array(N);
    this.k = new Float64Array(N + 1);
    this.amp = new Float64Array(N); this.damp = new Float64Array(N).fill(0.999);
    this.noseIdx = sectionOf(NOSE_S, N, G.length);
    this.teethIdx = sectionOf(teethS(), N, G.length);
    const NN = Math.max(8, Math.round(11 * bp.scale / (C / fsInt)));
    this.NN = NN;
    this.nR = new Float64Array(NN); this.nL = new Float64Array(NN);
    this.njR = new Float64Array(NN + 1); this.njL = new Float64Array(NN + 1);
    this.nA = new Float64Array(NN); this.nk = new Float64Array(NN + 1);
    for (let i = 0; i < NN; i++) {
      const u = i / NN;
      let d = u < 0.2 ? 0.4 + 0.6 * u / 0.2 : u < 0.6 ? 1.0 + 0.4 * Math.sin((u - 0.2) / 0.4 * Math.PI) : 1.0 - 0.45 * (u - 0.6) / 0.4;
      this.nA[i] = 2.2 * d * d * bp.scale * bp.scale;
    }
    for (let i = 1; i < NN; i++) this.nk[i] = (this.nA[i - 1] - this.nA[i]) / (this.nA[i - 1] + this.nA[i]);
    this.computeAreas();
    this.Aold.set(this.Anew); this.A.set(this.Anew);
  };
  Synth.prototype.noise = function () {
    // xorshift, uniform in [-1,1]
    let x = this.noiseState;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.noiseState = x | 0;
    return (x | 0) / 2147483648;
  };
  Synth.prototype.posture = function () {
    const a = Object.assign({}, this.art);
    a.lipAp = a.lipAp; a.velum = Math.max(0, Math.min(1, a.velum));
    if (a.trill > 0.01) {
      const ph = Math.sin(2 * Math.PI * 27 * this.time);
      a.ttY += a.trill * 0.22 * ph * (this.art.Ps > 0.3 ? 1 : 0);
      if (this.art.ld < 0.5 && Math.abs(this.art.ttX - 6.75) > 3) a.lipAp += a.trill * 0.15 * ph;
    }
    return a;
  };
  Synth.prototype.computeAreas = function () {
    const a = this.posture();
    tubeAreas(a, this.N, this.scale, this.Anew);
    // minimum oral constriction (above larynx)
    let mn = 1e9, mi = 0;
    const start = Math.floor(this.N * 2.2 / G.length);
    for (let i = start; i < this.N; i++) if (this.Anew[i] < mn) { mn = this.Anew[i]; mi = i; }
    this.Amin = mn; this.Imin = mi;
  };
  Synth.prototype.say = function (score, delay) {
    this.score = score; this.scoreT0 = this.time + (delay === undefined ? 0.03 : delay); this.mode = 'score';
  };
  Synth.prototype.stop = function () { this.mode = 'manual'; this.manual.Ps = 0; };
  Synth.prototype.control = function (dt) {
    let tgt = {};
    let f0;
    if (this.mode === 'score' && this.score) {
      const t = this.time - this.scoreT0;
      for (const k of ART_KEYS) tgt[k] = targetAt(this.score, k, t, this.art);
      tgt.Ps *= this.effort;
      f0 = this.f0base * Math.pow(2, f0At(this.score, t) * this.pitchRange / 12);
      this.scoreTime = t;
      if (t > this.score.dur) { this.mode = 'manual'; Object.assign(this.manual, this.art, { Ps: 0, tipRel: 1 }); this.scoreTime = -1; this.done = true; }
    } else {
      tgt = this.manual;
      if (this.manual.tipRel) { const r = relTip(this.art); tgt = Object.assign({}, this.manual, { ttX: r[0], ttY: r[1] }); }
      tgt = Object.assign({}, tgt, { Ps: tgt.Ps * this.effort });
      f0 = this.f0manual;
    }
    for (const k of ART_KEYS) {
      const w = SPEED[k], x = this.art[k], v = this.vel[k];
      const T = tgt[k] === undefined ? REST[k] : tgt[k];
      // semi-implicit critically damped step
      const acc = w * w * (T - x) - 2 * w * v;
      let nv = (v + acc * dt) / (1 + 0 * dt);
      this.vel[k] = nv;
      this.art[k] = x + nv * dt;
    }
    this.art.Ps = Math.max(0, this.art.Ps);
    this.f0 = this.f0 ? this.f0 + (f0 - this.f0) * Math.min(1, dt * 30) : f0;
    this.Aold.set(this.Anew);
    this.computeAreas();
    this.setDamp();
  };
  // Pressure behind the main constriction: implicit solve of the quasi-static airflow
  Synth.prototype.aero = function (Ps, Ag, Ae, dt) {
    const Cc = 1.5e-3 * (this.art.glot < 0.3 && this.Amin < 0.05 ? 4 : 1);
    let lo = 0, hi = Ps, P = this.Po;
    if (Ps <= 1) { this.Po = 0; return 0; }
    for (let it = 0; it < 14; it++) {
      P = 0.5 * (lo + hi);
      const f = Cc * (P - this.Po) / dt - Ag * Math.sqrt(2 * (Ps - P) / RHO) + Ae * Math.sqrt(2 * P / RHO);
      if (f > 0) hi = P; else lo = P;
    }
    this.Po = P;
    return P;
  };
  Synth.prototype.process = function (out, n) {
    const N = this.N, NN = this.NN, R = this.R, L = this.L, jR = this.jR, jL = this.jL, A = this.A;
    const nR = this.nR, nL = this.nL, njR = this.njR, njL = this.njL, nA = this.nA, nk = this.nk;
    const sr = this.sr, dt = 1 / sr, block = 128;
    const k = this.k, amp = this.amp;
    for (let s = 0; s < n; s++) {
      if (this.ctr === undefined || this.ctr <= 0) { this.control(block / sr); this.ctr = block; }
      const u = 1 - this.ctr / block; this.ctr--;
      for (let i = 0; i < N; i++) {
        const na = Math.max(1e-3, this.Aold[i] + (this.Anew[i] - this.Aold[i]) * u);
        // keep wave energy constant when a section's area changes (stops blow-ups at releases)
        if (na !== A[i]) { const f = Math.sqrt(A[i] / na); if (f < 1) { R[i] *= f; L[i] *= f; } }
        A[i] = na;
      }
      for (let i = 1; i < N; i++) k[i] = (A[i - 1] - A[i]) / (A[i - 1] + A[i]);
      const a = this.art;
      // --- aerodynamics
      const Ps = PS_FULL * Math.max(0, a.Ps);
      const glot = Math.max(0, Math.min(1, a.glot)), press = Math.max(0, Math.min(1, a.press));
      const Ag = (0.08 + 0.3 * glot + 0.05 * this.breath) * (1 - press) * this.scale * this.scale;
      const port = Math.max(0, a.velum) * 1.2 * this.scale * this.scale; this.port = port;
      let Ae = this.Amin;
      if (this.Imin >= this.noseIdx) Ae += port;
      const Po = this.aero(Ps, Ag, Math.max(0, Ae), dt);
      const trans = Math.max(0, Ps - Po) / PS_FULL;
      // --- glottal source
      const vib = Math.max(0, Math.min(1, (trans - 0.12) / 0.25)) * Math.max(0, 1 - glot * 1.8) * (1 - press);
      let f0 = this.f0 * (1 + this.vibrato * 0.012 * Math.sin(2 * Math.PI * 5.2 * this.time));
      // slow flutter plus per-cycle jitter and shimmer keep the voice from sounding mechanical
      const tt = this.time;
      f0 *= (1 + 0.006 * (Math.sin(2 * Math.PI * 0.7 * tt) * 0.5 + Math.sin(2 * Math.PI * 1.9 * tt + 1) * 0.3 + Math.sin(2 * Math.PI * 4.3 * tt + 2) * 0.2)) * this.jitF;
      this.phase += f0 * dt;
      if (this.phase >= 1) { this.phase -= 1; this.jitF = 1 + 0.006 * this.noise(); this.shim = 1 + 0.05 * this.noise(); }
      const ph = this.phase;
      const Oq = 0.5 + 0.3 * (1 - this.tense), tp = Oq * 0.62;
      let g = 0;
      if (ph < tp) g = 0.5 * (1 - Math.cos(Math.PI * ph / tp));
      else if (ph < Oq) g = Math.cos(0.5 * Math.PI * (ph - tp) / (Oq - tp));
      const vAmp = Math.sqrt(trans) * vib * this.shim;
      this.gl += (0.18 + 0.3 * this.tense) * (g * vAmp - this.gl);
      const glotIn = this.gl * 0.9;
      this.glotOut = glotIn;
      // --- noise sources
      const wn = this.noise();
      // aspiration: turbulence at the glottis; more when abducted, pulsed when voicing
      const aspAmt = Math.pow(trans, 1.5) * Math.sqrt(Math.min(1, Ag / (0.3 * this.scale * this.scale))) * (0.25 + 0.75 * (1 - vib * 0.7));
      this.hp[0] += 0.35 * (wn - this.hp[0]);
      const asp = (wn - this.hp[0]) * aspAmt * 0.0075 * (vib > 0.2 ? (0.4 + g) : 1);
      // frication at the constriction (includes bursts)
      const gate = Math.max(0, Math.min(1, (0.55 - this.Amin) / 0.4));
      const fricAmt = (Po / PS_FULL) * Math.sqrt(Math.min(1, Math.max(0, this.Amin) / 0.25)) * gate;
      const wn2 = this.noise();
      this.hp[1] += 0.5 * (wn2 - this.hp[1]);
      const dP = (this.PoPrev - Po) / PS_FULL * sr / 60; this.PoPrev = Po;
      this.burst = Math.max(this.burst * 0.9985, Math.min(1, Math.max(0, dP)) * Po / PS_FULL);
      let fr = (wn2 - this.hp[1]) * (fricAmt * (0.013 + 0.03 * a.ld) + this.burst * gate * 0.03) * (vib > 0.2 ? 0.55 + 0.6 * g : 1);
      // sibilant jet hitting the teeth
      const wn3 = this.noise();
      this.hp[2] += 0.75 * (wn3 - this.hp[2]);
      const sib = (wn3 - this.hp[2]) * fricAmt * a.sib * 0.1 * (vib > 0.2 ? 0.6 + 0.5 * g : 1);
      const fi = Math.min(N - 2, this.Imin + 1);
      if (this.dbg) { this.dbg.asp += asp * asp; this.dbg.fr += fr * fr; this.dbg.sib += sib * sib; this.dbg.g += glotIn * glotIn; this.dbg.n++; }
      const ti = this.teethIdx;
      let y0 = this.wave((glotIn + asp) * 2.0 / A[0], fr, Math.min(N - 2, this.Imin + 1), sib, this.teethIdx, port);
      // voice bar: during an oral closure the throat walls and skin still radiate the low part of the voice
      this.vb += 0.015 * (glotIn - this.vb);
      if (this.Amin < 0.02 && port < 0.05) y0 += this.vb * 0.25 * (1 - this.Amin / 0.02);
      // radiation: differentiate, then gentle lowpass and DC block
      const d = y0 - this.dc[0]; this.dc[0] = y0;
      this.lp += 0.6 * (d - this.lp);
      let y = this.lp * 3.0 * this.gain;
      this.dc[1] = 0.995 * this.dc[1] + 0.005 * y; y -= this.dc[1];
      // gentle limiter so loud high notes are turned down instead of clipped
      const ay = Math.abs(y); this.env = ay > this.env ? this.env + 0.02 * (ay - this.env) : this.env * 0.99995;
      if (this.env > 0.55) y *= 0.55 / this.env;
      out[s] = Math.tanh(y);
      if ((s & 15) === 0) {
        for (let i = 0; i < N; i++) { const p = Math.abs(R[i] + L[i]); amp[i] = amp[i] * 0.97 + p * 0.03; }
      }
      this.time += dt;
    }
  };

  // Two waveguide steps (internal rate = 2x output). Returns radiated volume velocity.
  Synth.prototype.wave = function (exc, fr, fi, sib, ti, port) {
    const N = this.N, NN = this.NN, R = this.R, L = this.L, jR = this.jR, jL = this.jL, A = this.A, k = this.k, dm = this.damp;
    const nR = this.nR, nL = this.nL, njR = this.njR, njL = this.njL, nA = this.nA, nk = this.nk;
    const ni = this.noseIdx, lc = this.lipC, rl = this.lipR;
    let lipOut = 0, noseOut = 0;
    for (let st = 0; st < 2; st++) {
      jR[0] = L[0] * this.glotR + exc;
      // lips: reflection falls with frequency (radiation), so the reflected wave is lowpassed
      this.lipLP += lc * (R[N - 1] - this.lipLP);
      jL[N] = -rl * this.lipLP;
      for (let i = 1; i < N; i++) {
        if (i === ni) continue;
        const w = k[i] * (R[i - 1] - L[i]);
        jR[i] = R[i - 1] + w; jL[i] = L[i] + w;
      }
      {
        const AL = A[ni - 1], AR = A[ni], AN = nA[0];
        const p = 2 * (AL * R[ni - 1] + AR * L[ni] + AN * nL[0]) / (AL + AR + AN);
        jR[ni] = p - L[ni]; jL[ni] = p - R[ni - 1]; njR[0] = p - nL[0];
      }
      jR[fi] += fr * 0.5; jL[fi] += fr * 0.5;
      jR[ti] += sib * 0.5; jL[ti] += sib * 0.5;
      for (let i = 0; i < N; i++) { R[i] = jR[i] * dm[i]; L[i] = jL[i + 1] * dm[i]; }
      lipOut += (R[N - 1] - jL[N]) * A[N - 1];
      this.noseLP += this.noseC * (nR[NN - 1] - this.noseLP);
      njL[NN] = -rl * this.noseLP;
      for (let i = 1; i < NN; i++) {
        const w = nk[i] * (nR[i - 1] - nL[i]);
        njR[i] = nR[i - 1] + w; njL[i] = nL[i] + w;
      }
      for (let i = 0; i < NN; i++) { nR[i] = njR[i] * 0.995; nL[i] = njL[i + 1] * 0.995; }
      noseOut += (nR[NN - 1] - njL[NN]) * nA[NN - 1];
    }
    return lipOut + noseOut;
  };
  Synth.prototype.setDamp = function () {
    const A = this.A, dm = this.damp;
    for (let i = 0; i < this.N; i++) dm[i] = 1 - this.loss0 - this.loss1 / Math.sqrt(Math.max(A[i], 0.05));
    // the velopharyngeal port is the first section of the nasal tube
    this.nA[0] = Math.max(1e-4, this.port || 0);
    this.nk[1] = (this.nA[0] - this.nA[1]) / (this.nA[0] + this.nA[1]);
    // radiation: reflection rolls off above f = c / (2 pi a) (piston radius a from the opening area)
    const fsI = 2 * this.sr;
    const fc = a => Math.min(0.45 * fsI, this.radK * C / (2 * Math.PI * Math.sqrt(Math.max(a, 0.01) / Math.PI)));
    this.lipC = 1 - Math.exp(-2 * Math.PI * fc(A[this.N - 1]) / fsI);
    this.noseC = 1 - Math.exp(-2 * Math.PI * fc(this.nA[this.NN - 1]) / fsI);
  };
  // Transfer function of the tube as the synth actually hears it (impulse response at the lips)
  Synth.prototype.response = function (Ain, port, n) {
    n = n || 4096; this.port = port || 0;
    this.R.fill(0); this.L.fill(0); this.nR.fill(0); this.nL.fill(0); this.lipLP = 0; this.noseLP = 0;
    for (let i = 0; i < this.N; i++) this.A[i] = Math.max(1e-3, Ain[i]);
    for (let i = 1; i < this.N; i++) this.k[i] = (this.A[i - 1] - this.A[i]) / (this.A[i - 1] + this.A[i]);
    this.setDamp();
    const h = new Float64Array(n);
    let prev = 0;
    for (let s = 0; s < n; s++) { const y = this.wave(s === 0 ? 2 / this.A[0] : 0, 0, 1, 0, 1, port || 0); h[s] = y - prev; prev = y; }
    return h;
  };
  // state for the display
  Synth.prototype.telemetry = function () {
    return {
      art: Object.assign({}, this.art), A: Array.from(this.Anew), amp: Array.from(this.amp),
      Po: this.Po / PS_FULL, f0: this.f0, t: this.scoreTime === undefined ? -1 : this.scoreTime,
      mode: this.mode, N: this.N, secLen: this.secLen, scale: this.scale, Imin: this.Imin,
    };
  };

  return {
    G, REST, ART_KEYS, VOWELS, CONS, PLACES, AFFRICATES, contours, distances, tubeAreas, centre,
    formants, transfer, parseIPA, plan, singScore, makeMelody, merge, isVowel, bodyYFor, consTargets, STEP, targetAt, Synth, bodyParams, roofY, relTip, vowelAt, VOWEL_GRID, tipPos, jawPt, lipYs,
  };
})();
if (typeof module !== 'undefined') module.exports = VT;
