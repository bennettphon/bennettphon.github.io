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
    pump: 0,  // larynx piston: >0 raises (ejectives), <0 lowers (implosives)
    fk: 1,    // frication loudness for this consonant (set per symbol, by level measurements)
    clk: 0,   // velaric (click) rarefaction between two closures
    ckt: 0,   // click type (1 ʘ, 2 ǀ, 3 ǃ, 4 ǂ, 5 ǁ): picks the release-noise profile of a velaric click
    len: 1,   // acoustic tract length factor: larynx height plus lip spreading (<1) or protrusion (>1)
  };
  const ART_KEYS = Object.keys(REST);
  // natural angular frequency (rad/s) of each articulator's critically damped response
  const SPEED = {
    jaw: 55, tbX: 60, tbY: 60, ttX: 150, ttY: 150, lipAp: 130, round: 60,
    root: 50, velum: 45, glot: 80, press: 120, lat: 90, sib: 90, trill: 120, ld: 90, curl: 70, Ps: 70, len: 40, pump: 120, clk: 200, fk: 90, ckt: 300,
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
    let lo = 5.5, hi = 11; // search above the pharynx: low y meets the back wall, not the roof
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
  const CAL = {"i":{"tbX":4.384,"tbY":8.142,"jaw":0.863,"lipAp":2.062,"round":0.098,"root":1.083,"ttX":6.764,"ttY":8.175,"len":0.95},"y":{"tbX":4.068,"tbY":8.199,"jaw":0.356,"lipAp":1.046,"round":0.9,"root":-1.094,"ttX":6.976,"ttY":8.587,"len":1},"ɨ":{"tbX":4.254,"tbY":7.469,"jaw":0.167,"lipAp":0.279,"round":0.1,"root":0.841,"ttX":7.072,"ttY":8.678,"len":1},"ʉ":{"tbX":3.007,"tbY":4.689,"jaw":0.266,"lipAp":0.464,"round":0.9,"root":-0.398,"ttX":6.862,"ttY":8.095,"len":1},"ɯ":{"tbX":3.823,"tbY":5.561,"jaw":0.527,"lipAp":0.199,"round":0.101,"root":1.194,"ttX":6.833,"ttY":8.218,"len":1.015},"u":{"tbX":3.363,"tbY":8.045,"jaw":1.099,"lipAp":0.277,"round":0.9,"root":-1.013,"ttX":6.504,"ttY":7.613,"len":1},"ɪ":{"tbX":4.119,"tbY":7.743,"jaw":0.795,"lipAp":1.789,"round":0.099,"root":-0.269,"ttX":6.761,"ttY":7.879,"len":0.986},"ʏ":{"tbX":3.738,"tbY":7.907,"jaw":0.388,"lipAp":1.726,"round":0.899,"root":-1.181,"ttX":6.92,"ttY":8.562,"len":1.005},"ʊ":{"tbX":2.417,"tbY":4.804,"jaw":0.24,"lipAp":1.229,"round":0.9,"root":0.425,"ttX":6.805,"ttY":8.19,"len":1},"e":{"tbX":3.966,"tbY":7.858,"jaw":1,"lipAp":2.147,"round":0.107,"root":0.215,"ttX":6.629,"ttY":9.186,"len":0.895},"ø":{"tbX":3.037,"tbY":3.833,"jaw":0.23,"lipAp":1.427,"round":0.94,"root":-0.938,"ttX":6.879,"ttY":9.014,"len":1.03},"ɘ":{"tbX":4.166,"tbY":5.009,"jaw":0.304,"lipAp":0.636,"round":0.105,"root":-1.042,"ttX":6.985,"ttY":8.698,"len":1.013},"ɵ":{"tbX":3.576,"tbY":7.398,"jaw":0.434,"lipAp":0.635,"round":0.9,"root":-1.106,"ttX":6.874,"ttY":8.242,"len":1},"ɤ":{"tbX":2.869,"tbY":5.897,"jaw":0.281,"lipAp":0.397,"round":0.1,"root":0.302,"ttX":6.847,"ttY":8.508,"len":1},"o":{"tbX":2.337,"tbY":5.81,"jaw":0.33,"lipAp":0.858,"round":0.9,"root":1.124,"ttX":6.759,"ttY":8.222,"len":1},"ə":{"tbX":3.964,"tbY":5.961,"jaw":0.485,"lipAp":1.214,"round":0.1,"root":-0.985,"ttX":6.878,"ttY":8.086,"len":1},"ɛ":{"tbX":3.865,"tbY":7.386,"jaw":1.087,"lipAp":2.185,"round":0.097,"root":-1.2,"ttX":6.552,"ttY":8.037,"len":0.966},"œ":{"tbX":3.446,"tbY":7.075,"jaw":0.419,"lipAp":2.19,"round":0.899,"root":-1.191,"ttX":6.862,"ttY":8.063,"len":0.998},"ɜ":{"tbX":3.638,"tbY":5.549,"jaw":0.876,"lipAp":2.021,"round":0.1,"root":-0.257,"ttX":6.609,"ttY":7.165,"len":1},"ɞ":{"tbX":2.827,"tbY":6.068,"jaw":0.51,"lipAp":1.612,"round":0.9,"root":-0.846,"ttX":6.73,"ttY":8.019,"len":1},"ʌ":{"tbX":2.407,"tbY":7.107,"jaw":0.583,"lipAp":1.782,"round":0.1,"root":-1.127,"ttX":6.657,"ttY":8.147,"len":1},"ɔ":{"tbX":2.247,"tbY":5.417,"jaw":0.285,"lipAp":2.105,"round":0.9,"root":-1.087,"ttX":6.767,"ttY":8.508,"len":1},"æ":{"tbX":3.176,"tbY":7.388,"jaw":0.947,"lipAp":2.165,"round":0.105,"root":-1.2,"ttX":6.555,"ttY":7.581,"len":0.909},"ɐ":{"tbX":2.823,"tbY":6.631,"jaw":0.725,"lipAp":2.194,"round":0.1,"root":-0.996,"ttX":6.623,"ttY":8.49,"len":0.998},"a":{"tbX":2.81,"tbY":6.739,"jaw":1.188,"lipAp":2.189,"round":0.112,"root":-1.19,"ttX":6.344,"ttY":8.516,"len":0.925},"ɶ":{"tbX":2.74,"tbY":6.907,"jaw":1.199,"lipAp":2.198,"round":0.833,"root":-1.2,"ttX":6.334,"ttY":7.889,"len":0.968},"ɑ":{"tbX":2.446,"tbY":6.25,"jaw":0.896,"lipAp":2.166,"round":0.101,"root":-1.128,"ttX":6.471,"ttY":8.04,"len":0.995},"ɒ":{"tbX":2.341,"tbY":6.523,"jaw":0.587,"lipAp":1.495,"round":0.9,"root":-1.122,"ttX":6.638,"ttY":8.091,"len":1},"ɝ":{"tbX":2.791,"tbY":5.786,"jaw":1.2,"lipAp":1.216,"round":0.755,"root":-1.001,"ttX":5.4,"ttY":10.818}};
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
    dental: { k: 'tip', x: 7.35, bodyMix: [3.9, 7.5, 0.8] },
    alveolar: { k: 'tip', x: 6.75, bodyMix: [3.9, 7.5, 0.8] },
    postalveolar: { k: 'tip', x: 6.2, body: [3.6, 7.4] },
    retroflex: { k: 'tip', x: 5.7, curl: 1 },
    alveolopalatal: { k: 'tip', x: 6.0, body: [4.2, 8.0] },
    palatal: { k: 'body', x: 4.5 },
    velar: { k: 'body', x: 2.9 },
    uvular: { k: 'body', x: 1.7 },
    pharyngeal: { k: 'phar' },
    glottal: { k: 'glot' },
  };
  const PHAR_FRIC_GAP = 0.3;
  // manner gap (cm) between articulator and roof; negative = pressed closed
  const MANNER = { click: -0.35, stop: -0.35, nasal: -0.35, fric: 0.075, approx: 0.42, tap: -0.25, trill: 0.03, lat: -0.35, latfric: -0.35, latapprox: -0.35, affr: -0.35 };

  // symbol -> [place, manner, voiced, extra]
  const CONS = {};
  function cons(sym, place, manner, voiced, extra) { CONS[sym] = Object.assign({ place, manner, voiced }, extra || {}); }
  cons('p', 'bilabial', 'stop', 0); cons('b', 'bilabial', 'stop', 1); cons('m', 'bilabial', 'nasal', 1);
  cons('ʙ', 'bilabial', 'trill', 1); cons('ɸ', 'bilabial', 'fric', 0); cons('β', 'bilabial', 'fric', 1);
  cons('ɱ', 'labiodental', 'nasal', 1); cons('f', 'labiodental', 'fric', 0); cons('v', 'labiodental', 'fric', 1);
  cons('ʋ', 'labiodental', 'approx', 1); cons('ⱱ', 'labiodental', 'tap', 1);
  cons('θ', 'dental', 'fric', 0, { fk: 0.25 }); cons('ð', 'dental', 'fric', 1, { fk: 0.25 });
  cons('t', 'alveolar', 'stop', 0); cons('d', 'alveolar', 'stop', 1); cons('n', 'alveolar', 'nasal', 1);
  cons('r', 'alveolar', 'trill', 1); cons('ɾ', 'alveolar', 'tap', 1); cons('s', 'alveolar', 'fric', 0, { sib: 1.1, dx: 0.25, spread: 1.4, fk: 0.4 });
  cons('z', 'alveolar', 'fric', 1, { sib: 1.1, dx: 0.25, spread: 1.4, fk: 0.4 }); cons('ɹ', 'alveolar', 'approx', 1, { rhotic: 1 });
  cons('l', 'alveolar', 'lat', 1); cons('ɫ', 'alveolar', 'lat', 1, { velz: 1 }); cons('ɬ', 'alveolar', 'latfric', 0); cons('ɮ', 'alveolar', 'latfric', 1);
  cons('ʃ', 'postalveolar', 'fric', 0, { sib: 0.75, round: 0.6 }); cons('ʒ', 'postalveolar', 'fric', 1, { sib: 0.75, round: 0.6 });
  cons('ʈ', 'retroflex', 'stop', 0); cons('ɖ', 'retroflex', 'stop', 1); cons('ɳ', 'retroflex', 'nasal', 1);
  cons('ɽ', 'retroflex', 'tap', 1); cons('ʂ', 'retroflex', 'fric', 0, { sib: 0.7 }); cons('ʐ', 'retroflex', 'fric', 1, { sib: 0.7 });
  cons('ɻ', 'retroflex', 'approx', 1); cons('ɭ', 'retroflex', 'lat', 1);
  cons('ɕ', 'alveolopalatal', 'fric', 0, { sib: 0.8 }); cons('ʑ', 'alveolopalatal', 'fric', 1, { sib: 0.8 });
  cons('c', 'palatal', 'stop', 0); cons('ɟ', 'palatal', 'stop', 1); cons('ɲ', 'palatal', 'nasal', 1);
  cons('ç', 'palatal', 'fric', 0, { fk: 3 }); cons('ʝ', 'palatal', 'fric', 1, { fk: 3 }); cons('j', 'palatal', 'approx', 1); cons('ʎ', 'palatal', 'lat', 1);
  cons('k', 'velar', 'stop', 0); cons('ɡ', 'velar', 'stop', 1); cons('g', 'velar', 'stop', 1); cons('ŋ', 'velar', 'nasal', 1);
  cons('x', 'velar', 'fric', 0, { fk: 6 }); cons('ɣ', 'velar', 'fric', 1, { fk: 6 }); cons('ɰ', 'velar', 'approx', 1); cons('ʟ', 'velar', 'lat', 1);
  cons('w', 'velar', 'approx', 1, { lab: 1 }); cons('ʍ', 'velar', 'fric', 0, { lab: 1, gap: 0.2 }); cons('ɥ', 'palatal', 'approx', 1, { lab: 1 });
  cons('q', 'uvular', 'stop', 0); cons('ɢ', 'uvular', 'stop', 1); cons('ɴ', 'uvular', 'nasal', 1);
  cons('χ', 'uvular', 'fric', 0, { fk: 3 }); cons('ʁ', 'uvular', 'fric', 1, { fk: 3 }); cons('ʀ', 'uvular', 'trill', 1);
  cons('ħ', 'pharyngeal', 'fric', 0, { fk: 12 }); cons('ʕ', 'pharyngeal', 'fric', 1);
  cons('h', 'glottal', 'fric', 0); cons('ɦ', 'glottal', 'fric', 1); cons('ʔ', 'glottal', 'stop', 0);
  // epiglottals, lateral flap, sj-sound
  cons('ʜ', 'pharyngeal', 'fric', 0, { epi: 1 }); cons('ʢ', 'pharyngeal', 'fric', 1, { epi: 1 }); cons('ʡ', 'pharyngeal', 'stop', 0, { epi: 1 });
  cons('ɺ', 'alveolar', 'tap', 1, { latflap: 1 }); cons('ɧ', 'postalveolar', 'fric', 0, { sib: 0.6, round: 0.6, back: 1 });
  // non-pulmonic: implosives (larynx lowers while voicing), clicks (velaric ingressive)
  cons('ɓ', 'bilabial', 'stop', 1, { impl: 1 }); cons('ɗ', 'alveolar', 'stop', 1, { impl: 1 }); cons('ʄ', 'palatal', 'stop', 1, { impl: 1 });
  cons('ɠ', 'velar', 'stop', 1, { impl: 1 }); cons('ʛ', 'uvular', 'stop', 1, { impl: 1 });
  // clkAmp: loudness of the pop (set by ear and level against the vowel)
  cons('ʘ', 'bilabial', 'click', 0, { clkAmp: 0.25, ck: 1 }); cons('ǀ', 'dental', 'click', 0, { clkAmp: 0.04, ck: 2 }); cons('ǃ', 'postalveolar', 'click', 0, { clickX: 6.4, clkAmp: 0.06, ck: 3 });
  cons('ǂ', 'alveolopalatal', 'click', 0, { clickX: 6.1, clkAmp: 0.006, ck: 4 }); cons('ǁ', 'alveolar', 'click', 0, { latclick: 1, clkAmp: 1, ck: 5 });

  const AFFRICATES = { 'ʦ': ['t', 's'], 'ʣ': ['d', 'z'], 'ʧ': ['t', 'ʃ'], 'ʤ': ['d', 'ʒ'], 'ʨ': ['t', 'ɕ'], 'ʥ': ['d', 'ʑ'] };

  // ------------------------------------------------------------- IPA parser
  const STRESS1 = 'ˈ\'', STRESS2 = 'ˌ';
  const TIE = '͜͡';
  const MODS = { 'ʰ': 'asp', 'ː': 'long', 'ˑ': 'half', '̃': 'nas', 'ʷ': 'labz', 'ʲ': 'pal', '̥': 'vl', '̊': 'vl', '̩': 'syl', '̬': 'vd', '̹': 'round', '̜': 'unround', '̝': 'raised', '̞': 'lowered', '̠': 'retr', '̟': 'adv', '̈': 'cent', '˞': 'rhot', '̪': 'dent', 'ˀ': 'glottalized', 'ʼ': 'eject', '̆': 'short', '̯': 'nonsyl', 'ⁿ': 'nrel', 'ˡ': 'lrel', '\u033C': 'linglab', 'ˠ': 'velz', '\u0334': 'velz', '\u0324': 'breathy', '\u0330': 'creaky', 'ˤ': 'phz', '\u031A': 'unrel' };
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
    // English-style diphthongs written as two vowels (aɪ aʊ eɪ oʊ ɔɪ əʊ): the second is an offglide
    for (let k = 1; k < segs.length; k++) {
      const p0 = segs[k - 1], p1 = segs[k];
      if (p0.sym && p1.sym && 'aeoɔəɑ'.includes(p0.sym) && 'ɪʊ'.includes(p1.sym) && p0.word === p1.word && !p1.stress && !p1.mods.long) p1.mods.nonsyl = 1;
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
      const x = P.x + (c.dx || 0) + (s.mods.dent ? 0.5 : 0) + (s.mods.retr ? -0.4 : 0);
      if (c.spread) { t.lipAp = Math.max(t.lipAp || 0, c.spread); t.round = 0; }
      t.ttX = x; t.ttY = roofY(x) - gap;
      if (P.curl) flags.curl = 1;
      if (P.body) { t.tbX = P.body[0]; t.tbY = P.body[1]; }
      // coronals hold the tongue body part-way toward a fronted locus (F2 onset near 1800 Hz whatever the vowel)
      else if (P.bodyMix) { const V = (nextV || prevV) ? VOWELS[(nextV || prevV).sym].t : REST, m = P.bodyMix[2]; t.tbX = m * P.bodyMix[0] + (1 - m) * V.tbX; t.tbY = m * P.bodyMix[1] + (1 - m) * V.tbY; }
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
      t.tbX = 0.4 + gap * 0.5 + G.tongueR - 1.0 + (man === 'fric' ? PHAR_FRIC_GAP : 0); t.tbY = 5.2; t.jaw = 0.5;
    } else if (P.k === 'glot') {
      if (c.manner === 'stop') flags.press = 1;
    }
    // glides take the rest of their vowel's posture (tongue root, jaw, tract length) so the pharynx widens as for [i u y ɯ]
    const GLIDE = { j: 'i', w: 'u', 'ɥ': 'y', 'ɰ': 'ɯ', l: 'o' }; // [l]: jaw and root of [o] keep F1 low (~380 Hz between [a]s)
    if ((man === 'approx' || s.sym === 'l') && GLIDE[s.sym] && VOWELS[GLIDE[s.sym]]) { const V = VOWELS[GLIDE[s.sym]].t; for (const q of ['jaw', 'root', 'len']) if (V[q] !== undefined) t[q] = V[q]; }
    if (c.velz || s.mods.velz) { t.tbX = 2.3; t.tbY = bodyYFor(2.3, 0.55); }
    if (s.mods.phz) { t.tbX = 1.9; t.tbY = 5.4; }
    // linguolabial: tongue tip reaches forward to the upper lip, lips stay apart
    if (s.mods.linglab) { t.ttX = 8.2; t.ttY = man === 'fric' ? 9.55 : 9.9; if (P.k === 'lab' || P.k === 'ld') t.lipAp = man === 'fric' ? 0.3 : 0.4; }
    if (c.lab) { t.lipAp = c.manner === 'fric' ? 0.12 : 0.14; t.round = 1; }
    if (c.round) { t.round = c.round; }
    // labialised lingual fricatives: lips round but stay open, so the tongue stays the main constriction
    // (full lip closure-rounding turned [ɕʷ] into a muffled [h]-like hiss)
    if (s.mods.labz) { const fr = man === 'fric' && P.k !== 'lab' && P.k !== 'ld' && P.k !== 'glot'; t.round = fr ? 0.5 : 1; const la = fr ? 0.6 : 0.3; t.lipAp = Math.min(t.lipAp === undefined ? la : t.lipAp, la); }
    if (s.mods.pal && t.tbX === undefined) { t.tbX = 4.0; t.tbY = 7.8; }
    if (c.epi) { t.tbX = 0.4 + (man === 'stop' ? -0.3 : 0.05) + G.tongueR - 1.0; t.tbY = 4.6; t.root = -1.2; t.jaw = 0.5; }
    if (c.latflap) flags.lat = 1;
    if (c.fk) flags.fk = c.fk;
    if (c.back) { t.tbX = 2.4; t.tbY = bodyYFor(2.4, 0.25); }
    if (man === 'click') {
      // front closure at the place, and the back of the tongue sealed against the soft palate
      if (c.clickX) { t.ttX = c.clickX; t.ttY = roofY(c.clickX) + 0.35; }
      t.tbX = 2.2; t.tbY = bodyYFor(2.2, -0.3);
      if (c.latclick) flags.lat = 1;
      flags.clk = c.clkAmp || 1; flags.press = 1; if (c.ck) flags.ckt = c.ck;
    }
    if (c.impl) flags.pump = -0.6;
    if (s.mods.eject) { flags.press = 1; flags.pump = 1.1; }
    // velum and larynx
    t.velum = man === 'nasal' ? 1 : 0;
    const voiced = s.mods.vl ? 0 : s.mods.vd ? 1 : c.voiced;
    if (P.k === 'glot') t.glot = c.manner === 'stop' ? 0 : voiced ? 0.35 : 0.9;
    else if (s.mods.eject) t.glot = 0;
    else if (man === 'click') t.glot = 0;
    else t.glot = voiced ? (man === 'fric' || man === 'latfric' ? 0.15 : 0) : (man === 'stop' || man === 'affr' ? 0.85 : 1);
    if (s.mods.breathy && voiced) t.glot = 0.24;
    return { t, flags };
  }

  // durations (s) by kind before speed scaling
  const DUR = { V: 0.12, stop: 0.075, nasal: 0.075, fric: 0.1, approx: 0.07, tap: 0.025, trill: 0.09, click: 0.09, lat: 0.07, latfric: 0.1, glot: 0.07 };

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
        // unstressed function words (no stress mark, inside a longer phrase) are reduced
        else if (!lastInPhrase && segs.some(z => z.stress === 1) && !segs.some(z => z.word === s.word && z.stress)) dur *= 0.75;
        if (s.mods.long) dur *= 1.7; if (s.mods.half) dur *= 1.3; if (s.mods.short) dur *= 0.6;
        const pvS = segs[i - 1], offglide = s.mods.nonsyl && pvS && pvS.sym && VOWELS[pvS.sym] && pvS.word === s.word;
        if (s.mods.nonsyl) dur *= offglide ? 1.0 : 0.6;
        if (segs[i + 1] && segs[i + 1].sym && VOWELS[segs[i + 1].sym] && segs[i + 1].mods.nonsyl && segs[i + 1].word === s.word) dur *= 0.8;
        const nx = segs[i + 1];
        if (nx && isVowel(nx)) dur *= 0.85;
        // intrinsic duration: open vowels are longer, lax vowels shorter; unstressed schwa is short
        if (!s.mods.long) dur *= 0.85 + 0.3 * (1 - V.h);
        if ('ɪʊʏɛʌə'.includes(s.sym) && !s.mods.long) dur *= 0.82;
        if (s.sym === 'ə' && s.stress !== 1) dur *= 0.75;
        // vowels are longer before a voiced coda and shorter before a voiceless one (English-like)
        const cod = nx && !nx.pause && CONS[nx.sym] && !isVowel(segs[i + 2]) ? CONS[nx.sym] : null;
        if (cod && ['stop', 'fric', 'affr'].includes(cod.manner)) dur *= (nx.mods.vl ? 0 : cod.voiced) ? 1.25 : 0.85;
        if (lastInPhrase || (segs[i + 1] && segs[i + 1].pause && segs[i + 1].pause > 0)) dur *= 1.45;
        else if (!s.mods.nonsyl && (() => { for (let j = i + 1; j < segs.length; j++) { if (segs[j].pause && segs[j].pause > 0) return true; if (isVowel(segs[j]) && !segs[j].mods.nonsyl) return false; } return true; })()) dur *= 1.3; // phrase-final syllable with a coda
        dur /= opt.rate;
        if (opt.timing && opt.timing[i]) { t = opt.timing[i][0]; dur = opt.timing[i][1]; rec.start = t; }
        const vt = V.t;
        for (const k of ['tbX', 'tbY', 'jaw', 'lipAp', 'round', 'root', 'len']) {
          let v = vt[k] !== undefined ? vt[k] : REST[k];
          if (k === 'round' && s.mods.round) v = Math.min(1, v + 0.4);
          if (k === 'round' && s.mods.unround) v = Math.max(0, v - 0.4);
          if (k === 'tbY' && s.mods.raised) v += 0.25;
          if (k === 'tbY' && s.mods.lowered) v -= 0.25;
          if (k === 'tbX' && s.mods.retr) v -= 0.3;
          if (k === 'tbX' && s.mods.adv) v += 0.3;
          if (k === 'tbX' && s.mods.cent) v = 0.5 * v + 0.5 * 3.3;
          if (k === 'tbY' && s.mods.cent) v = 0.7 * v + 0.3 * 6.6;
          tracks[k].push([t + 0.1 * dur, t + 0.85 * dur, v]);
        }
        if (V.t.ttX !== undefined) { tracks.ttX.push([t, t + dur, V.t.ttX]); tracks.ttY.push([t, t + dur, V.t.ttY]); }
        else { tracks.ttX.push([t, t + dur, 'rel']); tracks.ttY.push([t, t + dur, 'rel']); }
        if (V.rhotic || s.mods.rhot) tracks.curl.push([t, t + dur, 0.24]);
        // oral vowels raise the velum in their middle; it may open in the second half before a nasal
        // (anticipatory nasalisation) and closes early in the vowel after one (carryover)
        if (s.mods.nas) tracks.velum.push([t + 0.1 * dur, t + dur, 0.75]);
        else tracks.velum.push([t + 0.2 * dur, t + 0.5 * dur, 0]);
        tracks.glot.push([t, t + dur, s.mods.vl ? 0.9 : s.mods.breathy ? 0.24 : 0.04]);
        if (s.mods.creaky) tracks.press.push([t + 0.1 * dur, t + 0.9 * dur, 0.3]);
        if (s.mods.phz) { tracks.tbX.push([t + 0.1 * dur, t + 0.85 * dur, 1.9]); tracks.tbY.push([t + 0.1 * dur, t + 0.85 * dur, 5.4]); }
        // f0 keypoint at vowel middle
        const pos = nVow > 1 ? vIdx / (nVow - 1) : 0;
        let st = 1.5 - 3.0 * pos; // declination in semitones
        if (s.stress === 1) st += 2.5; else if (s.stress === 2) st += 1.0;
        // microprosody: f0 starts higher after a voiceless obstruent and lower after a voiced one
        const pc = i > 0 && segs[i - 1] && !segs[i - 1].pause && CONS[segs[i - 1].sym];
        // accented syllables rise into their peak (L+H*) instead of sitting on a plateau
        const st0 = s.stress === 1 ? st - 1.5 : st;
        if (pc && ['stop', 'fric', 'affr', 'latfric'].includes(pc.manner)) f0pts.push([t + 0.015, st0 + ((segs[i - 1].mods.vl ? 0 : pc.voiced) ? -0.8 : 1.3), 0]);
        else if (s.stress === 1) f0pts.push([t + 0.15 * dur, st0, 0]);
        f0pts.push([t + (s.stress === 1 ? 0.6 : 0.5) * dur, st, s.stress]);
        vIdx++;
        rec.kind = 'V';
      } else {
        const c = CONS[s.sym];
        const kind = c.place === 'glottal' ? 'glot' : c.manner === 'affr' ? 'stop' : c.manner;
        dur = DUR[kind] || 0.08;
        if (s.affr === 1) dur *= 0.65; if (s.affr === 2) dur *= 0.8;
        if (s.mods.long) dur *= 1.8;
        if (s.mods.syl) dur *= 2.2;
        // voiced fricatives are shorter than voiceless ones; [ð] in an unstressed function word is very short
        if (c.manner === 'fric' && c.voiced && !s.mods.vl) { dur *= 0.75; if (s.sym === 'ð' && !segs.some(z => z.word === s.word && z.stress)) dur *= 0.65; }
        // consonant clusters are compressed: each consonant in a run is shorter than a singleton
        if (!s.affr) { let a = i, b = i; const isC = z => z && z.pause === undefined && !isVowel(z);
          while (isC(segs[a - 1])) a--; while (isC(segs[b + 1])) b++;
          const run = b - a + 1; if (run >= 3) dur *= 0.7; else if (run === 2) dur *= 0.82; }
        if (lastInPhrase) dur *= 1.3;
        dur /= opt.rate;
        if (opt.timing && opt.timing[i]) { t = opt.timing[i][0]; dur = opt.timing[i][1]; rec.start = t; }
        const nv = nextVowel(i), pv = prevVowel(i);
        const { t: tg, flags } = consTargets(c, s, nv, pv);
        // phrase-initial consonants are in place before the lungs start pushing (no stray [ə] onset)
        const phraseInit = i === 0 || (segs[i - 1] && segs[i - 1].pause !== undefined);
        const t0 = t - lead - (phraseInit ? 0.08 : 0), t1 = t + dur - (c.manner === 'stop' ? 0.004 : 0.0);
        for (const k in tg) {
          let a0 = t0, a1 = t1;
          if (k === 'velum' && tg.velum === 0) { a0 = t - 0.03; }
          if (k === 'glot') {
            // aspiration: voiceless stops keep the glottis open past the release
            if (c.manner === 'stop' && !c.voiced && c.place !== 'glottal') {
              const nextIsV = segs[i + 1] && isVowel(segs[i + 1]);
              const plc = PLACES[c.place] && PLACES[c.place].k === 'body' ? 0.014 : PLACES[c.place] && PLACES[c.place].k === 'lab' ? -0.008 : 0; // VOT grows with place: p < t < k
              const asp = (s.mods.asp ? 0.03 : (nextIsV ? -0.012 : 0.01)) + plc;
              a1 = t + dur + asp / opt.rate;
              a0 = t + 0.2 * dur;
            }
            if (s.affr === 1) a0 = t + 0.1 * dur;
          }
          tracks[k].push([a0, a1, tg[k], 1]);
        }
        for (const k in flags) {
          let a0 = t0, a1 = t1;
          // ejective: glottis stays shut and the larynx keeps pushing a little past the oral release
          if (s.mods.eject && k === 'press') a1 = t + dur + 0.07 / opt.rate;
          if (s.mods.eject && k === 'pump') { a0 = t + 0.1 * dur; a1 = t + dur + 0.012; }
          if (c.impl && k === 'pump') { a0 = t + 0.15 * dur; a1 = t + dur + 0.01; }
          if (k === 'clk' || k === 'ckt') { a0 = t + 0.1 * dur; a1 = t + dur + 0.03 / opt.rate; }
          if (c.latclick && k === 'lat') { a0 = t + 0.88 * dur; a1 = t + dur + 0.03 / opt.rate; }
          tracks[k].push([a0, a1, flags[k]]);
        }
        // a phrase-final lip closure is released (otherwise a final [p] or a lone [ʘ] would never open)
        if (lastInPhrase && !s.mods.unrel && tg.lipAp !== undefined && tg.lipAp <= 0) tracks.lipAp.push([t + dur + 0.004, t + dur + 0.2, REST.lipAp]);
        if (c.manner === 'stop' && (s.mods.nrel || s.mods.lrel || s.mods.unrel)) {
          // nasal release: velum opens while the mouth stays shut; lateral release: the sides open;
          // unreleased: the closure fades with no burst (lungs off for a moment)
          const r0 = t + dur - 0.01, r1 = t + dur + 0.05 / opt.rate;
          if (s.mods.nrel) tracks.velum.push([r0, r1, 1]);
          if (s.mods.lrel) tracks.lat.push([r0, r1, 1]);
          if (s.mods.unrel) tracks.glot.push([r0, r1, 0.0]), tracks.press.push([t + 0.5 * dur, t + dur + 0.06, 1]);
          for (const k in tg) if (k !== 'velum' && k !== 'glot') { const tr = tracks[k]; if (tr.length) tr[tr.length - 1][1] = r1; }
        }
        // clicks: the back closure releases a little after the front one
        if (c.manner === 'click') for (const k of ['tbX', 'tbY']) { const tr = tracks[k]; if (tr.length) tr[tr.length - 1][1] = t + dur + 0.025 / opt.rate; }
        rec.kind = c.manner;
      }
      rec.end = t + dur; rec.idx = i;
      out.push(rec);
      t += dur;
    }
    if (phraseStart < t) phrases.push({ t0: phraseStart, t1: t, q: 0 });
    const end = t;
    // lung pressure on during each phrase
    // lung pressure: declines over the phrase (about 3 dB) with a push on primary-stressed vowels
    for (const p of phrases) {
      const a = p.t0 - 0.05, b = p.t1 + 0.02, n = Math.max(1, Math.round((b - a) / 0.04));
      for (let k = 0; k < n; k++) {
        const c0 = a + (b - a) * k / n, c1 = a + (b - a) * (k + 1) / n, mid = (c0 + c1) / 2, u = (mid - p.t0) / Math.max(0.05, p.t1 - p.t0);
        const str = out.some(g => g.stress === 1 && VOWELS[g.sym] && mid >= g.start && mid <= g.end);
        tracks.Ps.push([c0, k === n - 1 ? b : c1 - 1e-6, (1.08 - 0.22 * Math.max(0, Math.min(1, u))) * (str ? 1.12 : 1)]);
      }
    }
    // f0 contour: phrase-final fall or rise
    const f0 = [];
    for (const p of phrases) {
      const pts = f0pts.filter(q => q[0] >= p.t0 && q[0] <= p.t1 + 0.01).map(q => q.slice());
      // nuclear accent = last primary stress. Statements: H* then the voice falls and stays low (post-nuclear
      // syllables are deaccented). Questions: a low nucleus (L*) and a rise to the end (H-H%).
      let nuc = -1; pts.forEach((q, k) => { if (q[2] === 1) nuc = k; });
      if (nuc >= 0 && pts.filter(q => q[2] === 1).length) {
        const nv = pts[nuc][1];
        for (let k = nuc + 1; k < pts.length; k++) pts[k][1] = p.q ? nv - 2 + (k - nuc) * 1.5 : Math.min(pts[k][1], nv - 3.5);
        if (p.q) pts[nuc][1] = nv - 3;
        else pts[nuc][1] = nv + 1;
      }
      f0.push([p.t0 - 0.05, 0.5]);
      for (const q of pts) f0.push([q[0], q[1]]);
      f0.push([p.t1, p.q ? 5 : -4]);
    }
    if (opt.f0pts) { f0.length = 0; for (const q of opt.f0pts) f0.push(q); }
    if (!f0.length) f0.push([0, 0]);
    for (const k in tracks) tracks[k].sort((a, b) => a[0] - b[0]);
    return { segs: out, tracks, f0, phrases, dur: end + 0.15, opt };
  }

  const INTERP = { len: 1, root: 1, jaw: 1, tbX: 1, tbY: 1, ttX: 1, ttY: 1, lipAp: 1, round: 1, velum: 1, glot: 1 };
  const STEP = { lipAp: 1, ttX: 1, ttY: 1, glot: 1 };

  // Smooth vowel space (tools/grid.js): 9x9 postures per set, fitted to formants interpolated between
  // the cardinals with a continuity prior. Rows: close->open; columns: front->back. K = tbX,tbY,jaw,lipAp,round,root,tipUp,len.
  const VOWEL_GRID = { u0: [[[4.343,8.201,0.579,2.048,0.101,-0.165,-0.3,0.949],[4.466,8.111,0.665,2.031,0.153,-0.53,-0.3,1.002],[4.684,7.951,0.629,1.896,0.136,-0.613,-0.213,1.049],[5.02,7.652,0.725,1.821,0.109,-0.67,-0.244,1.079],[5.43,7.153,0.595,1.171,0.134,-0.346,0.024,1.08],[4.38,7.249,0.278,0.303,0.157,0.204,0.198,1.035],[4.276,7.102,0.279,0.268,0.141,0.453,0.294,1.034],[4.122,7.022,0.375,0.196,0.123,0.565,0.346,1.026],[3.888,7.016,0.491,0.177,0.123,0.666,0.315,1.026]],[[4.322,8.1,0.629,2.051,0.11,-0.148,-0.247,0.936],[4.451,7.968,0.663,2.054,0.111,-0.348,-0.281,0.987],[4.672,7.772,0.675,2.002,0.132,-0.516,-0.205,1.029],[4.903,7.495,0.733,1.872,0.124,-0.595,-0.144,1.073],[5.384,6.925,0.721,1.378,0.137,-0.318,-0.004,1.08],[5.172,6.49,0.562,0.758,0.146,0.146,0.126,1.065],[4.626,6.272,0.444,0.41,0.117,0.471,0.223,1.034],[3.967,6.65,0.503,0.306,0.139,0.681,0.306,1.027],[3.559,6.855,0.563,0.279,0.12,0.862,0.299,1.026]],[[4.241,7.969,0.705,2.161,0.139,-0.192,-0.152,0.912],[4.391,7.811,0.702,2.14,0.109,-0.3,-0.206,0.963],[4.594,7.584,0.69,2.055,0.107,-0.395,-0.168,1.01],[4.818,7.236,0.729,1.957,0.122,-0.341,-0.149,1.049],[5.249,6.687,0.746,1.659,0.125,-0.142,-0.023,1.079],[5.381,6.112,0.69,1.232,0.14,0.139,0.063,1.075],[4.428,5.937,0.577,0.942,0.126,0.576,0.268,1.072],[3.702,6.329,0.547,0.673,0.132,0.826,0.297,1.058],[3.212,6.761,0.569,0.452,0.134,0.883,0.33,1.036]],[[4.06,7.809,0.797,2.2,0.101,-0.117,-0.084,0.903],[4.211,7.667,0.756,2.168,0.102,-0.208,-0.142,0.956],[4.409,7.379,0.733,2.154,0.105,-0.237,-0.126,0.995],[4.631,6.98,0.767,2.037,0.107,-0.156,-0.087,1.029],[5.059,6.276,0.802,1.926,0.112,-0.081,-0.015,1.058],[5.578,5.089,0.839,1.889,0.11,0.097,0.106,1.06],[3.341,5.488,0.281,0.683,0.064,0.086,0.238,1.013],[3.229,6.191,0.442,0.657,0.085,0.627,0.292,1.024],[2.956,6.319,0.617,0.719,0.092,0.899,0.298,1.024]],[[3.853,7.597,0.932,2.2,0.127,-0.406,-0.02,0.92],[3.773,7.508,0.864,2.2,0.125,-0.292,0.001,0.955],[4.067,7.131,0.875,2.2,0.122,-0.315,-0.007,0.987],[4.133,6.786,0.849,2.136,0.1,-0.235,-0.011,1.011],[4.306,6.142,0.909,2.167,0.119,0.09,0.036,1.036],[3.885,5.632,0.911,2.135,0.11,0.464,0.206,1.035],[3.3,5.85,0.627,1.46,0.105,0.303,0.229,1.019],[2.997,5.931,0.67,1.206,0.103,0.32,0.258,1.011],[2.768,5.907,0.762,1.16,0.097,0.305,0.376,1.008]],[[3.694,7.44,1.048,2.2,0.099,-0.787,-0.022,0.953],[3.594,7.344,1.03,2.2,0.135,-0.699,0.079,0.968],[3.597,7.113,0.955,2.2,0.126,-0.629,0.084,0.988],[3.622,6.787,0.96,2.2,0.117,-0.417,0.094,1.006],[3.546,6.449,1.064,2.2,0.105,-0.158,0.095,1.013],[3.306,6.052,1.088,2.2,0.108,0.199,0.232,1.003],[3.048,5.89,0.983,1.955,0.092,0.015,0.29,1.008],[2.846,5.946,1.011,1.704,0.112,-0.124,0.274,1.008],[2.661,5.937,1.029,1.589,0.113,-0.386,0.367,1.009]],[[3.445,7.234,1.086,2.2,0.14,-1.076,0.127,0.941],[3.419,7.075,1.088,2.2,0.116,-0.883,0.143,0.963],[3.404,6.889,1.053,2.2,0.095,-0.797,0.124,0.98],[3.173,6.952,1.069,2.2,0.106,-0.588,0.108,0.991],[3.178,6.681,1.073,2.19,0.103,-0.356,0.1,1.003],[3.035,6.423,1.183,2.2,0.104,-0.204,0.203,1.003],[2.844,6.157,1.111,2.189,0.115,-0.201,0.271,1.004],[2.698,6.03,1.142,2.045,0.11,-0.34,0.298,1.008],[2.557,6.002,1.167,1.883,0.107,-0.511,0.345,1.008]],[[3.296,6.688,1.2,2.2,0.139,-1.196,0.128,0.935],[3.198,6.766,1.153,2.199,0.099,-0.984,0.163,0.954],[3.129,6.749,1.153,2.2,0.106,-0.873,0.185,0.97],[2.959,6.878,1.166,2.2,0.116,-0.708,0.184,0.983],[2.925,6.743,1.154,2.2,0.109,-0.571,0.17,0.995],[2.837,6.47,1.193,2.2,0.097,-0.464,0.263,1],[2.692,6.338,1.2,2.2,0.108,-0.525,0.286,1.005],[2.574,6.133,1.188,2.127,0.107,-0.545,0.309,1.006],[2.461,6.161,1.2,2.009,0.107,-0.737,0.344,1.005]],[[2.869,6.657,1.2,2.2,0.12,-1.175,0.207,0.921],[2.806,6.756,1.2,2.2,0.094,-1.06,0.216,0.938],[2.839,6.684,1.2,2.2,0.128,-0.938,0.225,0.959],[2.817,6.719,1.2,2.2,0.113,-0.854,0.216,0.973],[2.803,6.725,1.199,2.2,0.109,-0.759,0.213,0.988],[2.71,6.484,1.2,2.2,0.13,-0.709,0.255,0.997],[2.56,6.45,1.2,2.2,0.114,-0.735,0.274,1.001],[2.468,6.345,1.2,2.2,0.11,-0.86,0.337,0.997],[2.4,6.239,1.2,2.2,0.114,-0.997,0.372,0.996]]], r1: [[[3.845,8.187,0.199,0.737,0.849,-1.2,1.2,0.997],[3.724,8.146,0.237,0.758,0.889,-1.141,1.2,0.999],[3.679,8.114,0.309,0.738,0.915,-1.077,1.2,1.002],[3.566,8.077,0.377,0.687,0.918,-0.993,1.2,1.009],[3.417,8.058,0.447,0.686,0.914,-0.951,1.2,1.012],[3.369,8.041,0.528,0.527,0.926,-0.899,1.2,1.018],[3.217,8.034,0.529,0.401,0.944,-0.924,1.2,1.013],[3.251,8,0.611,0.291,0.941,-0.922,1.2,1.018],[3.094,7.992,0.663,0.233,0.933,-0.925,1.2,1.015]],[[3.802,8.064,0.243,0.778,0.877,-1.2,1.2,1.001],[3.697,8.001,0.275,0.782,0.905,-1.144,1.2,1.005],[3.603,7.997,0.347,0.739,0.915,-1.048,1.2,1.005],[3.57,7.907,0.434,0.671,0.918,-1.014,1.195,1.008],[3.428,7.934,0.52,0.672,0.92,-0.939,1.2,1.009],[3.324,7.923,0.593,0.523,0.933,-0.857,1.2,1.015],[3.071,7.915,0.61,0.44,0.921,-0.821,1.169,1.014],[2.899,7.897,0.615,0.325,0.909,-0.849,1.18,1.01],[2.799,7.871,0.727,0.281,0.911,-0.831,1.2,1.009]],[[3.71,7.931,0.301,0.831,0.895,-1.2,1.2,1.004],[3.627,7.874,0.324,0.857,0.925,-1.134,1.177,1.01],[3.482,7.875,0.42,0.816,0.924,-1.044,1.2,1.01],[3.439,7.751,0.453,0.696,0.931,-1.02,1.2,1.011],[3.31,7.761,0.53,0.697,0.937,-0.926,1.2,1.013],[3.122,7.804,0.627,0.596,0.922,-0.793,1.175,1.016],[2.924,7.763,0.718,0.495,0.925,-0.755,1.2,1.018],[2.698,7.791,0.708,0.414,0.91,-0.787,1.2,1.012],[2.607,7.717,0.836,0.312,0.92,-0.815,1.2,1.007]],[[3.543,7.8,0.406,0.924,0.898,-1.2,1.2,0.998],[3.512,7.657,0.422,0.922,0.925,-1.16,1.2,1.008],[3.403,7.679,0.506,0.883,0.923,-1.064,1.2,1.005],[3.344,7.636,0.552,0.788,0.919,-0.984,1.177,1.006],[3.215,7.607,0.627,0.799,0.915,-0.882,1.2,1.01],[2.947,7.644,0.715,0.694,0.918,-0.769,1.2,1.014],[2.71,7.667,0.761,0.611,0.917,-0.768,1.2,1.019],[2.578,7.622,0.856,0.515,0.928,-0.786,1.2,1.016],[2.423,7.579,0.9,0.408,0.938,-0.892,1.193,1.008]],[[3.37,7.547,0.478,1.07,0.862,-1.2,1.2,0.99],[3.323,7.462,0.493,1.058,0.894,-1.126,1.2,1.001],[3.244,7.42,0.583,1.075,0.913,-1.059,1.199,1.001],[3.071,7.433,0.578,0.987,0.907,-0.967,1.2,1],[3.007,7.436,0.657,0.921,0.913,-0.865,1.2,1.004],[2.786,7.44,0.748,0.847,0.912,-0.797,1.2,1.008],[2.617,7.466,0.854,0.732,0.92,-0.825,1.193,1.011],[2.47,7.453,0.952,0.666,0.927,-0.874,1.2,1.018],[2.348,7.469,1.089,0.573,0.923,-1.019,1.2,0.999]],[[3.082,7.481,0.59,1.21,0.852,-1.175,1.2,0.964],[3.099,7.298,0.618,1.26,0.884,-1.116,1.2,0.98],[3.027,7.225,0.646,1.283,0.897,-1.034,1.2,0.991],[2.92,7.337,0.683,1.242,0.917,-0.973,1.15,0.986],[2.853,7.25,0.723,1.185,0.917,-0.879,1.2,0.99],[2.651,7.296,0.778,1.052,0.93,-0.866,1.2,1.002],[2.503,7.274,0.864,0.939,0.911,-0.926,1.2,1.006],[2.391,7.232,1.02,0.91,0.931,-1.005,1.2,1.01],[2.286,6.852,1.182,1.021,0.935,-1.032,1.2,1.012]],[[2.935,7.344,0.684,1.298,0.852,-1.2,1.2,0.957],[2.927,7.27,0.687,1.371,0.893,-1.175,1.2,0.965],[2.884,7.219,0.693,1.418,0.884,-1.072,1.2,0.982],[2.847,7.248,0.719,1.398,0.889,-1.028,1.189,0.975],[2.789,7.209,0.74,1.396,0.89,-0.965,1.196,0.98],[2.617,7.176,0.782,1.275,0.91,-0.921,1.2,0.993],[2.467,7.151,0.846,1.156,0.905,-0.964,1.2,1.004],[2.399,7.006,1.017,1.043,0.926,-0.996,1.2,1.003],[2.302,6.88,1.1,1.037,0.91,-1.037,1.197,1.009]],[[2.76,7.248,0.791,1.447,0.807,-1.2,1.2,0.952],[2.757,7.239,0.775,1.55,0.846,-1.2,1.2,0.955],[2.807,7.153,0.786,1.571,0.872,-1.165,1.2,0.961],[2.814,7.083,0.791,1.622,0.873,-1.125,1.2,0.962],[2.771,7.119,0.801,1.661,0.866,-1.068,1.2,0.96],[2.601,7.068,0.848,1.505,0.9,-0.985,1.2,0.98],[2.465,7.029,0.848,1.337,0.898,-0.997,1.2,0.995],[2.379,6.975,0.954,1.208,0.907,-1.025,1.192,0.999],[2.305,6.817,1.099,1.178,0.912,-1.074,1.19,1.001]],[[2.643,7.046,0.889,1.782,0.802,-1.2,1.147,0.958],[2.65,7.104,0.86,1.886,0.829,-1.2,1.132,0.953],[2.714,7.07,0.884,1.885,0.838,-1.2,1.147,0.948],[2.754,7.03,0.84,1.906,0.873,-1.193,1.2,0.948],[2.797,7,0.87,1.929,0.86,-1.167,1.2,0.942],[2.631,6.997,0.899,1.756,0.903,-1.05,1.2,0.961],[2.477,6.912,0.905,1.62,0.901,-1.018,1.2,0.982],[2.385,6.865,0.947,1.43,0.908,-1.016,1.194,0.994],[2.31,6.752,1.066,1.377,0.914,-1.087,1.2,0.996]]] };
  const VG_K = ['tbX', 'tbY', 'jaw', 'lipAp', 'round', 'root', 'tipUp', 'len'];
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
  // Liljencrants-Fant glottal flow, one period tabulated for a given Rd (Fant 1995 parameterisation).
  // Rd ~0.3 is pressed/tense, ~1 modal, ~2.5 breathy/lax. The table is the flow (integral of the
  // LF flow derivative), normalised to a peak of 1, over 1024 phase points.
  const LF_CACHE = new Map();
  function lfTable(Rd) {
    Rd = Math.max(0.3, Math.min(2.5, Math.round(Rd * 20) / 20));
    if (LF_CACHE.has(Rd)) return LF_CACHE.get(Rd);
    const Rap = (-1 + 4.8 * Rd) / 100, Rkp = (22.4 + 11.8 * Rd) / 100;
    const Rgp = Rkp / (4 * (0.11 * Rd / (0.5 + 1.2 * Rkp) - Rap));
    const tp = 1 / (2 * Rgp), te = Math.min(0.97, tp * (1 + Rkp)), ta = Math.max(1e-3, Rap), wg = Math.PI / tp;
    let eps = 1 / ta; for (let i = 0; i < 40; i++) eps = (1 - Math.exp(-eps * (1 - te))) / ta;
    const ret = -(1 / (eps * ta)) * ((1 - Math.exp(-eps * (1 - te))) / eps - (1 - te) * Math.exp(-eps * (1 - te)));
    const bal = al => { const E0 = -1 / (Math.exp(al * te) * Math.sin(wg * te)); const I1 = (Math.exp(al * te) * (al * Math.sin(wg * te) - wg * Math.cos(wg * te)) + wg) / (al * al + wg * wg); return E0 * I1 + ret; };
    let lo = -30, hi = 400; const flo = bal(lo);
    for (let i = 0; i < 80; i++) { const m = 0.5 * (lo + hi); if ((bal(m) > 0) === (flo > 0)) lo = m; else hi = m; }
    const al = 0.5 * (lo + hi), E0 = -1 / (Math.exp(al * te) * Math.sin(wg * te));
    const n = 1024, tab = new Float32Array(n + 1); let u = 0, pk = 1e-9;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const E = t < te ? E0 * Math.exp(al * t) * Math.sin(wg * t) : -(1 / (eps * ta)) * (Math.exp(-eps * (t - te)) - Math.exp(-eps * (1 - te)));
      u += E / n; tab[i + 1] = u; if (u > pk) pk = u;
    }
    const drift = tab[n];
    for (let i = 0; i <= n; i++) tab[i] = Math.max(0, (tab[i] - drift * i / n) / pk);
    LF_CACHE.set(Rd, tab);
    return tab;
  }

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
    this.gain = 1; this.jit = 1; this.jitF = 1; this.shim = 1; this.vb = 0; this.env = 0; this.lipLP = 0; this.noseLP = 0; this.lipC = 0.5; this.noseC = 0.5; this.lipR = 0.97; this.glotR = 0.8; this.loss0 = 0.0004; this.loss1 = 0.0002; this.radK = 0.7; this.gl = 0; this.PoPrev = 0; this.burst = 0; this.Pc = 0; this.glK = 0.4; this.relBoost = 1.8; this.burstK = 6; this.frLP = 0; this.frLP2 = 0; this.sibK = 0.035; this.relK = 0.3; this.clkK = 6; this.clkQ = 0; this.uPrev = 0; this.frPrev = 0; this.sibPrev = 0; this.vbPrev = 0; this.nDamp = 0.98; this.gR = 0.8; this.glotRc = 0.97; this.glotRo = 0.6; this.ampExp = 1.0; this.ckN = 0; this.ckK = 0.08; this.relQ = 0; this.relAt = 0; this.relSm = 0.3; this.bLP = 0; this.bLP2 = 0; this.bnPrev = 0; this.bIn = 0; this.bAt = 0; this.burstG = 0.005; this.burstE = 9.5; this.burstW = 0.9; this.RdPs = 1.0; // louder (higher pressure) = more abrupt closure, brighter
    this.w0 = 0; this.w1 = 0; this.wl = 0; this.tau = 0; this.tc = 0;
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
    // starting from silence: the mouth is already in place for the first sound before any air flows,
    // as a speaker would be (avoids a stray vowel onset before a word-initial consonant)
    if (this.art.Ps < 0.05 && Math.abs(this.Po) < 50) {
      const s0 = score.segs.find(z => z.sym !== undefined);
      if (s0) for (const k of ART_KEYS) if (k !== 'Ps') { this.art[k] = targetAt(score, k, s0.start + 0.3 * (s0.end - s0.start), this.art); this.vel[k] = 0; }
      this.computeAreas(); this.Aold.set(this.Anew); for (let i = 0; i < this.N; i++) this.A[i] = Math.max(1e-3, this.Anew[i]);
    }
  };
  // Velaric click release: the front closure opens on a rarefied pocket. Abrupt clicks (ǃ ǂ) are a sharp pop
  // ringing at the pocket's resonance (ǃ low and hollow, ǂ higher); affricated clicks (ǀ ǁ) open slowly, so
  // the inrush is turbulent: tens of ms of hiss (ǀ high and sibilant-like, ǁ lower, lateral). ʘ is a weak kiss.
  // [res Hz, bandwidth Hz, weight] x2, impulse, noise, noise decay (ms), gain
  const CLICKS = {
    1: { r: [[1100, 700, 1], [2600, 1200, 0.3]], imp: 1, nz: 0.35, nd: 7, g: 0.056 },
    2: { r: [[5200, 2600, 1], [7800, 3000, 0.5]], imp: 0.1, nz: 1, nd: 24, g: 0.7 },
    3: { r: [[1700, 260, 1], [3300, 500, 0.3]], imp: 1, nz: 0.06, nd: 2, g: 0.4 },
    4: { r: [[3000, 380, 1], [4400, 700, 0.35]], imp: 1, nz: 0.12, nd: 2.5, g: 0.4 },
    5: { r: [[2700, 1600, 1], [4600, 2200, 0.5]], imp: 0.1, nz: 1, nd: 30, g: 0.85 },
  };
  Synth.prototype.ckStart = function (type, depth) {
    const P = CLICKS[type]; if (!P) return;
    const sr = this.sr;
    this.ckP = P; this.ckT = 0; this.ckN = Math.round(sr * (P.nd * 4 + 12) / 1000); this.ckDepth = depth;
    this.ckR = P.r.map(([f, bw, w]) => { const r = Math.exp(-Math.PI * bw / sr); return { a1: -2 * r * Math.cos(2 * Math.PI * f / sr), a2: r * r, g: (1 - r) * w, y1: 0, y2: 0 }; });
    this.ckHP = 0;
  };
  Synth.prototype.ckStep = function () {
    const P = this.ckP, t = this.ckT++, sr = this.sr; this.ckN--;
    const ms = t * 1000 / sr;
    // impulse spread over 0.15 ms, then noise with a 0.5 ms rise and an exponential fall
    let x = (t < sr * 0.00015 ? P.imp * 40 * (1 - t / (sr * 0.00015)) : 0);
    const wn = this.noise(); this.ckHP += 0.5 * (wn - this.ckHP);
    x += P.nz * (wn - this.ckHP) * Math.min(1, ms / 0.5) * Math.exp(-ms / P.nd) * 3;
    let y = 0;
    for (const R of this.ckR) { const v = R.g * x - R.a1 * R.y1 - R.a2 * R.y2; R.y2 = R.y1; R.y1 = v; y += v; }
    return y * P.g * this.ckK * Math.sqrt(Math.max(0.2, this.ckDepth));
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
      const T = tgt[k] === undefined ? REST[k] : tgt[k];
      // releases are ballistic: the tongue body drops away from a closure faster than it forms one
      const w = SPEED[k] * ((k === 'tbY' || k === 'tbX') && this.Amin < 0.1 && this.Imin < this.teethIdx - 4 && (k === 'tbY' ? T < this.art[k] - 0.05 : Math.abs(T - this.art[k]) > 0.05) ? this.relBoost : 1), x = this.art[k], v = this.vel[k];
      // exact critically damped step (stable at any control rate; the old explicit step blew up
      // for fast articulators when the sample rate was low, e.g. the tongue tip at 22.05 kHz)
      const e = x - T, c = v + w * e, ex = Math.exp(-w * dt);
      this.vel[k] = (v - w * c * dt) * ex;
      this.art[k] = T + (e + c * dt) * ex;
    }
    this.art.Ps = Math.max(0, this.art.Ps);
    this.f0 = this.f0 ? this.f0 + (f0 - this.f0) * Math.min(1, dt * 30) : f0;
    this.Aold.set(this.Anew);
    this.computeAreas();
    this.setDamp();
  };
  // Pressure behind the main constriction: implicit solve of the quasi-static airflow
  Synth.prototype.aero = function (Ps, Ag, Ae, dt, Q) {
    const Cc = 1.5e-3 * (this.art.glot < 0.3 && this.Amin < 0.05 ? 4 : 1);
    Q = Q || 0;
    if (Ps <= 1 && Math.abs(Q) < 1) { this.Po *= 0.99; if (Math.abs(this.Po) < 1) this.Po = 0; return this.Po; }
    // signed orifice flow, so air can also flow inward (implosives) or be pushed out by the larynx (ejectives)
    const ss = x => x >= 0 ? Math.sqrt(2 * x / RHO) : -Math.sqrt(-2 * x / RHO);
    let lo = -3 * PS_FULL, hi = 3 * PS_FULL, P = this.Po;
    for (let it = 0; it < 20; it++) {
      P = 0.5 * (lo + hi);
      const f = Cc * (P - this.Po) / dt - Ag * ss(Ps - P) + Ae * ss(P) - Q;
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
      const Po = this.aero(Ps, Ag, Math.max(0, Ae), dt, (a.pump || 0) * 1200 * this.scale * this.scale);
      const aPo = Math.abs(Po);
      const trans = Math.max(0, Ps - Po) / PS_FULL;
      // --- glottal source
      const vib = Math.max(0, Math.min(1, (trans - 0.12) / 0.25)) * Math.max(0, 1 - glot * 1.8) * (1 - press);
      let f0 = this.f0 * (1 + this.vibrato * 0.012 * Math.sin(2 * Math.PI * 5.2 * this.time));
      // slow flutter plus per-cycle jitter and shimmer keep the voice from sounding mechanical
      const tt = this.time;
      f0 *= (1 + 0.006 * (Math.sin(2 * Math.PI * 0.7 * tt) * 0.5 + Math.sin(2 * Math.PI * 1.9 * tt + 1) * 0.3 + Math.sin(2 * Math.PI * 4.3 * tt + 2) * 0.2)) * this.jitF;
      this.phase += f0 * dt;
      if (this.phase >= 1) { this.phase -= 1; this.newCycle = true; this.jitF = 1 + 0.006 * this.noise(); this.shim = 1 + 0.05 * this.noise(); }
      const ph = this.phase;
      // voice quality: tension and breathiness set Rd; weak voicing (low pressure, part-open glottis) is laxer
      const Rd = Math.max(0.3, 0.3 + 1.2 * (1 - this.tense) + 0.5 * this.breath + 0.6 * (1 - vib) + 1.2 * Math.max(0, glot - 0.1) + this.RdPs * (1 - Math.max(0.6, Math.min(1.4, trans))));
      // switch the pulse shape only at the start of a cycle, so the flow never jumps mid-pulse
      if (!this.lf || (this.newCycle && Math.abs(Rd - this.RdNow) > 0.02)) { this.RdNow = Rd; this.lf = lfTable(Rd); }
      this.newCycle = false;
      const lf = this.lf, fi2 = ph * 1024, i2 = Math.min(1023, fi2 | 0), g = lf[i2] + (lf[i2 + 1] - lf[i2]) * (fi2 - i2);
      const vAmp = Math.pow(trans, this.ampExp) * vib * this.shim;
      this.gl += this.glK * (g * vAmp - this.gl);
      const glotIn = this.gl * 1.1;
      this.glotOut = glotIn;
      // glottal reflection follows the glottal opening: near-total while the folds are shut, lower while
      // they are open (or abducted), so formant bandwidths widen only in the open phase, as in real voices
      this.gR = this.glotRc - (this.glotRc - this.glotRo) * Math.min(1, g * vib + 1.5 * Math.max(0, glot - 0.05) + 0.3 * (1 - vib));
      // --- noise sources
      const wn = this.noise();
      // aspiration: turbulence at the glottis; more when abducted, pulsed when voicing
      const aspAmt = Math.pow(trans, 1.5) * Math.sqrt(Math.min(1, Ag / (0.3 * this.scale * this.scale))) * (0.25 + 0.75 * (1 - vib * 0.7));
      this.hp[0] += 0.35 * (wn - this.hp[0]);
      const asp = (wn - this.hp[0]) * aspAmt * 0.0075 * (vib > 0.2 ? (0.4 + g) : 1);
      // frication at the constriction (includes bursts)
      const gate = Math.max(0, Math.min(1, (0.55 - this.Amin) / 0.4));
      const fricAmt = (aPo / PS_FULL) * Math.sqrt(Math.min(1, Math.max(0, this.Amin) / 0.25)) * gate;
      const wn2 = this.noise();
      this.hp[1] += 0.5 * (wn2 - this.hp[1]);
      const dP = (Math.abs(this.PoPrev) - aPo) / PS_FULL * sr / 60; this.PoPrev = Po;
      this.burst = Math.max(this.burst * 0.9985, Math.min(1, Math.max(0, dP)) * Math.min(1.5, aPo / PS_FULL));
      // a burst excites the cavity in front of the closure: longer front cavities (velars) give stronger bursts
      const frontFrac = Math.max(0, (N - 1 - (this.lastCl === undefined ? N - 1 : this.lastCl)) / N);
      // turbulence noise is shaped by where it is made: further back = lower and more compact
      // (front-cavity resonance), so dorsal fricatives are not a flat hiss
      const cpos = Math.min(1, this.Imin / N), fcN = 1200 + 9000 * cpos * cpos * cpos;
      this.frLP += (1 - Math.exp(-2 * Math.PI * fcN / sr)) * (wn2 - this.frLP);
      this.frLP2 += (1 - Math.exp(-2 * Math.PI * fcN / sr)) * (this.frLP - this.frLP2);
      const frN = this.frLP2 * (1.8 + 2 * (1 - cpos));
      const fk = (a.fk === undefined ? 1 : a.fk) * (vib > 0.2 ? 0.55 + 0.6 * g : 1);
      let fr = frN * fk * fricAmt * (0.013 + 0.03 * a.ld);
      // the release burst is made just in front of the closure that opened (not wherever the tract is
      // narrowest a moment later), shaped by that place, and fades as the opening widens
      const bpos = Math.min(1, (this.lastCl === undefined ? N - 1 : this.lastCl) / N), fcB = 1200 + 9000 * bpos * bpos * bpos;
      this.bLP += (1 - Math.exp(-2 * Math.PI * fcB / sr)) * (wn2 - this.bLP);
      this.bLP2 += (1 - Math.exp(-2 * Math.PI * fcB / sr)) * (this.bLP - this.bLP2);
      const bGate = Math.max(0, Math.min(1, (this.burstW - this.Amin) / this.burstW));
      const bn = this.bLP2 * (1.8 + 2 * (1 - bpos)) * fk * this.burst * bGate * this.burstG * Math.exp(this.burstE * frontFrac) * (1 + 3 * Math.max(0, a.pump || 0));
      const bAt = Math.min(N - 2, (this.lastCl === undefined ? N - 3 : this.lastCl) + 2);
      // sibilant jet hitting the teeth
      const wn3 = this.noise();
      this.hp[2] += 0.75 * (wn3 - this.hp[2]);
      const sib = (wn3 - this.hp[2]) * fricAmt * a.sib * this.sibK * (vib > 0.2 ? 0.6 + 0.5 * g : 1);
      const fi = Math.min(N - 2, this.Imin + 1);
      // velaric airstream (clicks): the tongue body lowers between a back and a front closure, then the
      // front closure opens and the rarefied pocket fills in a fraction of a millisecond: a sharp pop
      // release transient: the pressure held behind a closure is let go into the tube at the closure
      let clickIn = 0, clickAt = N - 2;
      if (this.Amin < 0.01) { this.lastCl = this.Imin; this.closed = true; }
      else if (this.closed) { this.closed = false; this.relQ += Po / PS_FULL * this.relK; this.relAt = Math.min(N - 2, this.lastCl + 1); }
      // the release transient is spread over a fraction of a millisecond (a one-sample spike is heard as a click)
      if (Math.abs(this.relQ) > 1e-6) { const q = this.relQ * this.relSm; this.relQ -= q; clickIn = q; clickAt = this.relAt; }
      if ((a.clk || 0) > 0.003 || this.Pc < -1 || this.clkQ > 1e-5) {
        const i0 = Math.round(0.72 * N); let Af = 9, iF = N - 2;
        for (let i = i0; i < N; i++) if (A[i] < Af) { Af = A[i]; iF = i; }
        if (Af < 0.004) this.clkFront = iF;
        const old = this.Pc;
        if (a.clk <= 0.003) { this.clkDone = false; this.ckFired = false; }
        if (Af >= 0.004 && this.Pc < -50) this.clkDone = true;   // one pop per click
        if (Af < 0.004 && a.clk > 0.003 && !this.clkDone) this.clkG = a.clk;
        if (Af < 0.004 && a.clk > 0.003 && !this.clkDone) this.Pc += (-1.5 * PS_FULL - this.Pc) * (1 - Math.exp(-dt / 0.025));
        else { const U = Math.max(0, Af) * Math.sqrt(2 * -this.Pc / RHO); this.Pc = Math.min(0, this.Pc + Math.min(-this.Pc, U * dt / 1e-6)); }
        // the inrush is spread over a fraction of a millisecond, as it is in a real click
        this.clkQ += (old < -50 && this.Pc > old ? (this.Pc - old) / PS_FULL : 0);
        if (old < -50 && this.Pc > old && !this.ckFired) { this.ckFired = true; this.ckStart(Math.round(a.ckt || 0), Math.min(1.5, -old / PS_FULL)); }
        const q = this.clkQ * 0.3; this.clkQ -= q;
        if (q > 1e-5) { clickIn = -q * this.clkK * (this.clkG || 1); clickAt = Math.min(N - 2, (this.clkFront || iF) + 1); }
      }
      if (this.dbg) { this.dbg.asp += asp * asp; this.dbg.fr += fr * fr; this.dbg.sib += sib * sib; this.dbg.g += glotIn * glotIn; this.dbg.n++; }
      const ti = this.teethIdx;
      // variable tract length: the fixed-N waveguide runs at 2*sr/len internal steps per second
      // (a shorter tract = a faster-running tube), read back by linear interpolation
      const lam = Math.max(0.8, Math.min(1.2, a.len || 1));
      this.tau += 2 / lam; let ns = 0; while (this.tc < this.tau) { ns++; this.tc++; }
      this.clickIn = clickIn * 0.9 / ns; this.clickAt = clickAt;
      const dbn = bn - this.bnPrev; this.bnPrev = bn; this.bIn = dbn * 0.5; this.bAt = bAt;
      // sources enter as their first difference (radiation is a differentiator, and the tube is linear),
      // so a closed tract can't trap the DC part of the glottal flow and pop it out at the release
      const uIn = glotIn + asp, du = uIn - this.uPrev; this.uPrev = uIn;
      const dfr = fr - this.frPrev; this.frPrev = fr; const dsib = sib - this.sibPrev; this.sibPrev = sib;
      this.wave(du * 2.0 / A[0], dfr, Math.min(N - 2, this.Imin + 1), dsib, this.teethIdx, port, ns);
      const fq = this.tau - (this.tc - 1);
      let y0 = 2 * (this.w0 + (this.w1 - this.w0) * fq);
      if (this.tc > 1e6) { this.tc -= 1e6; this.tau -= 1e6; }
      // voice bar: during an oral closure the throat walls and skin still radiate the low part of the voice
      this.vb += 0.015 * (glotIn - this.vb);
      const vbT = this.Amin < 0.02 && port < 0.05 ? this.vb * 0.45 * (1 - this.Amin / 0.02) : 0;
      y0 += vbT - this.vbPrev; this.vbPrev = vbT;
      // radiation (already differentiated at the sources), then gentle lowpass and DC block
      const d = y0;
      this.lp += 0.6 * (d - this.lp);
      let y = this.lp * 3.0 * this.gain;
      this.dc[1] = 0.995 * this.dc[1] + 0.005 * y; y -= this.dc[1];
      // gentle limiter so loud high notes are turned down instead of clipped
      const ay = Math.abs(y); this.env = ay > this.env ? this.env + 0.02 * (ay - this.env) : this.env * 0.99995;
      if (this.env > 0.55) y *= 0.55 / this.env;
      // click release noise is added after the limiter: a loud 5 ms pop must not duck the vowel after it
      if (this.ckN > 0) y += this.ckStep() * this.gain;
      out[s] = Math.tanh(y);
      if ((s & 15) === 0) {
        for (let i = 0; i < N; i++) { const p = Math.abs(R[i] + L[i]); amp[i] = amp[i] * 0.97 + p * 0.03; }
      }
      this.time += dt;
    }
  };

  // Two waveguide steps (internal rate = 2x output). Returns radiated volume velocity.
  Synth.prototype.wave = function (exc, fr, fi, sib, ti, port, steps) {
    const N = this.N, NN = this.NN, R = this.R, L = this.L, jR = this.jR, jL = this.jL, A = this.A, k = this.k, dm = this.damp;
    const nR = this.nR, nL = this.nL, njR = this.njR, njL = this.njL, nA = this.nA, nk = this.nk;
    const ni = this.noseIdx, lc = this.lipC, rl = this.lipR;
    let lipOut = 0, noseOut = 0;
    if (steps === undefined) steps = 2;
    for (let st = 0; st < steps; st++) {
      jR[0] = L[0] * this.gR + exc;
      const lo0 = lipOut + noseOut;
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
      if (this.clickIn) { jR[this.clickAt] += this.clickIn; jL[this.clickAt] += this.clickIn; }
      if (this.bIn) { jR[this.bAt] += this.bIn; jL[this.bAt] += this.bIn; }
      for (let i = 0; i < N; i++) { R[i] = jR[i] * dm[i]; L[i] = jL[i + 1] * dm[i]; }
      lipOut += (R[N - 1] - jL[N]) * A[N - 1];
      this.noseLP += this.noseC * (nR[NN - 1] - this.noseLP);
      njL[NN] = -rl * this.noseLP;
      for (let i = 1; i < NN; i++) {
        const w = nk[i] * (nR[i - 1] - nL[i]);
        njR[i] = nR[i - 1] + w; njL[i] = nL[i] + w;
      }
      for (let i = 0; i < NN; i++) { nR[i] = njR[i] * this.nDamp; nL[i] = njL[i + 1] * this.nDamp; }
      noseOut += (nR[NN - 1] - njL[NN]) * nA[NN - 1];
      const so = lipOut + noseOut - lo0;
      this.w0 = this.w1; this.w1 = 0.5 * (so + this.wl); this.wl = so;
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
    this.gR = this.glotR;
    for (let s = 0; s < n; s++) { const y = this.wave(s === 0 ? 2 / this.A[0] : 0, 0, 1, 0, 1, port || 0); h[s] = y - prev; prev = y; }
    return h;
  };
  // state for the display
  Synth.prototype.telemetry = function () {
    return {
      art: Object.assign({}, this.art), A: Array.from(this.Anew), amp: Array.from(this.amp),
      Po: this.Po / PS_FULL, Pc: this.Pc / PS_FULL, f0: this.f0, t: this.scoreTime === undefined ? -1 : this.scoreTime,
      mode: this.mode, N: this.N, secLen: this.secLen * Math.max(0.8, Math.min(1.2, this.art.len || 1)), scale: this.scale, Imin: this.Imin,
    };
  };

  return {
    G, REST, ART_KEYS, VOWELS, CONS, PLACES, AFFRICATES, contours, distances, tubeAreas, centre,
    formants, transfer, parseIPA, plan, singScore, makeMelody, merge, isVowel, bodyYFor, consTargets, STEP, targetAt, Synth, bodyParams, roofY, relTip, vowelAt, VOWEL_GRID, tipPos, jawPt, lipYs,
  };
})();
if (typeof module !== 'undefined') module.exports = VT;
