/* Formant voice: a Klatt-style cascade/parallel formant synthesizer for arbitrary IPA.
   "Acoustics to sound": every sound is specified by its acoustic targets (formants, bandwidths,
   noise spectra, burst, VOT, voicing), and transitions follow locus equations between them.
   API (browser global FormantVoice, or module.exports):
     FormantVoice.speak(ipa, { rate, sr, f0 })  -> { samples: Float32Array, sr }
     FormantVoice.parse(ipa)                    -> segments
   No dependencies; runs in the browser or Node. */
(function (root) {
  'use strict';
  var VERSION = '0.4';
  /* voices: formant scale factors (F1..F5), bandwidth scale, noise-spectrum scale, f0, source */
  var VOICES = {
    female: { k: [1.13, 1.17, 1.17, 1.15, 1.12], bw: 1.2, nz: 1.12, f0: 205, rd: 0.2, oq: 0.68, tilt: 0.38, breath: 0.075, vb: 230 },
    male:   { k: [1, 1, 1, 1, 1], bw: 1, nz: 1, f0: 118, oq: 0.6, tilt: 0.25, breath: 0.035, vb: 160 }
  };

  /* ---------------------------------------------------------------- inventory
     kind: V vowel, S stop, F fricative, A affricate, N nasal, L approximant/lateral,
           R trill, T tap, H h-like (voiceless, vowel formants), Q glottal stop
     place picks the locus equation and the burst/noise spectrum. */
  var P = {};
  function V(sym, f1, f2, f3, o) { P[sym] = Object.assign({ k: 'V', F: [f1, f2, f3] }, o || {}); }
  /* vowels: adult male values (cardinal / Hillenbrand-style), F4 F5 fixed below */
  V('i', 280, 2250, 2950); V('y', 270, 1850, 2200, { round: 1 }); V('ɨ', 310, 1600, 2450); V('ʉ', 310, 1350, 2200, { round: 1 });
  V('ɯ', 330, 1300, 2450); V('u', 300, 780, 2250, { round: 1 }); V('ɪ', 400, 1950, 2600); V('ʊ', 440, 1050, 2300, { round: 1 });
  V('e', 390, 2100, 2750); V('ø', 390, 1650, 2250, { round: 1 }); V('o', 410, 820, 2400, { round: 1 }); V('ə', 500, 1450, 2450);
  V('ɛ', 570, 1820, 2550); V('œ', 540, 1480, 2300, { round: 1 }); V('ʌ', 620, 1180, 2500); V('ɔ', 580, 900, 2450, { round: 1 });
  V('æ', 690, 1700, 2500); V('a', 760, 1550, 2550); V('ɑ', 720, 1100, 2600); V('ɒ', 680, 950, 2500, { round: 1 });
  V('ɚ', 470, 1350, 1650); V('ɝ', 480, 1350, 1650);

  function C(sym, k, place, o) { P[sym] = Object.assign({ k: k, place: place }, o || {}); }
  /* stops */
  C('p', 'S', 'lab'); C('b', 'S', 'lab', { vd: 1 });
  C('p̼', 'S', 'lingl'); C('b̼', 'S', 'lingl', { vd: 1 });
  C('t̪', 'S', 'dent'); C('d̪', 'S', 'dent', { vd: 1 });
  C('t', 'S', 'alv'); C('d', 'S', 'alv', { vd: 1 });
  C('ʈ', 'S', 'retro'); C('ɖ', 'S', 'retro', { vd: 1 });
  C('c', 'S', 'pal'); C('ɟ', 'S', 'pal', { vd: 1 });
  C('k', 'S', 'vel'); C('ɡ', 'S', 'vel', { vd: 1 }); P['g'] = P['ɡ'];
  C('q', 'S', 'uvu'); C('ɢ', 'S', 'uvu', { vd: 1 });
  C('ʔ', 'Q', 'glot');
  C('k͡p', 'S', 'labvel'); C('ɡ͡b', 'S', 'labvel', { vd: 1 });
  C('p͡t', 'S', 'labalv'); C('b͡d', 'S', 'labalv', { vd: 1 });
  /* nasals */
  C('m', 'N', 'lab'); C('ɱ', 'N', 'labdent'); C('n̪', 'N', 'dent'); C('n', 'N', 'alv'); C('ɳ', 'N', 'retro');
  C('ɲ', 'N', 'pal'); C('ŋ', 'N', 'vel'); C('ɴ', 'N', 'uvu');
  /* fricatives */
  C('ɸ', 'F', 'lab'); C('β', 'F', 'lab', { vd: 1 }); C('f', 'F', 'labdent'); C('v', 'F', 'labdent', { vd: 1 });
  C('θ', 'F', 'dent'); C('ð', 'F', 'dent', { vd: 1 }); C('s', 'F', 'alv'); C('z', 'F', 'alv', { vd: 1 });
  C('ʃ', 'F', 'post'); C('ʒ', 'F', 'post', { vd: 1 }); C('ʂ', 'F', 'retro'); C('ʐ', 'F', 'retro', { vd: 1 });
  C('ɕ', 'F', 'alvpal'); C('ʑ', 'F', 'alvpal', { vd: 1 }); C('ç', 'F', 'pal'); C('ʝ', 'F', 'pal', { vd: 1 });
  C('x', 'F', 'vel'); C('ɣ', 'F', 'vel', { vd: 1 }); C('χ', 'F', 'uvu'); C('ʁ', 'F', 'uvu', { vd: 1 });
  C('ħ', 'F', 'phar'); C('ʕ', 'L', 'phar', { vd: 1 });
  C('h', 'H', 'glot'); C('ɦ', 'H', 'glot', { vd: 1 });
  /* affricates */
  C('ts', 'A', 'alv', { fr: 's' }); C('dz', 'A', 'alv', { vd: 1, fr: 'z' });
  C('tʃ', 'A', 'post', { fr: 'ʃ' }); C('dʒ', 'A', 'post', { vd: 1, fr: 'ʒ' });
  P['t͡s'] = P['ts']; P['t͡ʃ'] = P['tʃ']; P['d͡ʒ'] = P['dʒ']; P['d͡z'] = P['dz'];
  /* approximants (own formant targets) */
  C('w', 'L', 'labvel', { F: [300, 680, 2200] });
  C('ʋ', 'L', 'labdent', { F: [340, 1350, 2350] });
  C('ɹ', 'L', 'post', { F: [350, 1150, 1600] });
  C('j', 'L', 'pal', { F: [270, 2200, 3000] });
  C('ɥ', 'L', 'pal', { F: [270, 1850, 2250] });
  C('l', 'L', 'alv', { F: [360, 1300, 2700], lat: 1 });
  C('ɫ', 'L', 'alv', { F: [400, 900, 2600], lat: 1 });
  C('ɭ', 'L', 'retro', { F: [380, 1350, 2050], lat: 1 });
  C('ʎ', 'L', 'pal', { F: [300, 2000, 2800], lat: 1 });
  C('ʕ', 'L', 'phar', { F: [800, 1250, 2500], vd: 1, creak: 1 });
  /* trills and taps */
  C('r', 'R', 'alv', { F: [400, 1450, 2550] }); C('ʙ', 'R', 'lab', { F: [350, 850, 2300] });
  C('ʀ', 'R', 'uvu', { F: [500, 1250, 2400] });
  C('ɾ', 'T', 'alv', { F: [400, 1500, 2550] }); C('ɽ', 'T', 'retro', { F: [400, 1500, 2000] });
  /* syllabic consonant: a lateral that fills a vowel slot */
  P['l̩'] = { k: 'V', F: [420, 950, 2600], lat: 1, syl: 1 };
  P['n̩'] = { k: 'V', F: [280, 1500, 2500], nas: 1, syl: 1 };
  P['m̩'] = { k: 'V', F: [280, 1100, 2300], nas: 1, syl: 1 };

  /* ---------------------------------------------------------------- parser
     longest match on the table; diacritics: ̃ nasal, ʷ labialized, ʲ palatalized, ʰ aspirated,
     ː long, ̩ syllabic. Stress marks ˈ ˌ. Unknown characters are skipped. */
  var KEYS = Object.keys(P).sort(function (a, b) { return b.length - a.length; });
  function parse(ipa) {
    var s = String(ipa).normalize('NFD').replace(/[\[\]\/]/g, '').replace(/\.(?=\S)/g, '').replace(/ɡ/g, 'ɡ'), out = [], stress = 0, i = 0, word = 0, newWord = true;
    s = s.normalize('NFC');
    /* NFC merges some combos (e.g. ã); undo for nasal vowels below by checking the decomposed char */
    while (i < s.length) {
      var ch = s[i];
      if (/\s/.test(ch)) { if (!newWord) word++; newWord = true; i++; continue; }
      /* phrase boundaries: minor (, |) and major (. ‖ ; ! ?) pauses, ? ends with a rise */
      if (',|.‖;!?'.indexOf(ch) >= 0) {
        if (out.length) { var last = out[out.length - 1]; last.pause = Math.max(last.pause || 0, ',|'.indexOf(ch) >= 0 ? 180 : 320); if (ch === '?') last.q = 1; }
        if (!newWord) word++; newWord = true; i++; continue;
      }
      if (ch === 'ˈ') { stress = 2; i++; continue; }
      if (ch === 'ˌ') { stress = 1; i++; continue; }
      var hit = null;
      for (var k = 0; k < KEYS.length; k++) { if (s.startsWith(KEYS[k], i)) { hit = KEYS[k]; break; } }
      if (!hit) {
        /* precomposed nasal vowel such as ã, õ: decompose */
        var d = ch.normalize('NFD');
        if (d.length > 1 && P[d[0]]) { s = s.slice(0, i) + d + s.slice(i + 1); continue; }
        i++; continue;
      }
      var seg = Object.assign({ sym: hit, word: word, ws: newWord ? 1 : 0 }, P[hit]);
      newWord = false;
      i += hit.length;
      /* diacritics */
      while (i < s.length) {
        var m = s[i];
        if (m === '̃') seg.nas = 1;
        else if (m === 'ʷ') seg.sec = 'w';
        else if (m === 'ʲ') seg.sec = 'j';
        else if (m === 'ʰ') seg.asp = 1;
        else if (m === 'ː') seg.long = 1;
        else if (m === '̩' || m === '̍') { seg.k = 'V'; seg.syl = 1; }
        else if (m === '̥' || m === '̊') seg.vd = 0;
        else if (m === '̬') seg.vd = 1;
        else if (/[̀-ͯ]/.test(m)) { /* other diacritics ignored */ }
        else break;
        i++;
      }
      if (stress) { seg.stress = stress; stress = 0; }
      out.push(seg);
    }
    /* stress marks sit before the syllable onset: move them onto the next vowel */
    for (var j = 0; j < out.length; j++) {
      if (out[j].stress && out[j].k !== 'V') {
        for (var n = j; n < out.length; n++) if (out[n].k === 'V') { out[n].stress = Math.max(out[n].stress || 0, out[j].stress); break; }
        out[j].stress = 0;
      }
    }
    /* words with no stress mark: monosyllables get secondary stress (unless the vowel is a reduced one),
       longer words stress their first full vowel at the secondary level */
    var byWord = {};
    out.forEach(function (sg) { (byWord[sg.word] = byWord[sg.word] || []).push(sg); });
    Object.keys(byWord).forEach(function (w) {
      var vs = byWord[w].filter(function (sg) { return sg.k === 'V' && !sg.syl; });
      if (!vs.length || vs.some(function (sg) { return sg.stress; })) return;
      var full = vs.filter(function (sg) { return 'əɚɨ'.indexOf(sg.sym) < 0; });
      if (full.length) full[0].stress = 1;
    });
    return out;
  }

  /* ---------------------------------------------------------------- acoustics tables */
  var F4 = 3500, F5 = 4500;
  /* locus equations: boundary F2 = a*F2v + b ; F3 likewise (optional) ; F1 boundary value */
  var LOCUS = {
    lab:    { a2: 0.72, b2: 180, a3: 0.8, b3: 350, f1: 250 },
    labdent:{ a2: 0.65, b2: 400, a3: 0.8, b3: 400, f1: 260 },
    lingl:  { a2: 0.55, b2: 720, a3: 0.8, b3: 450, f1: 250 },
    dent:   { a2: 0.45, b2: 1000, a3: 0.6, b3: 1050, f1: 250 },
    alv:    { a2: 0.40, b2: 1160, a3: 0.5, b3: 1400, f1: 250 },
    post:   { a2: 0.33, b2: 1380, a3: 0.6, b3: 900, f1: 260 },
    retro:  { a2: 0.38, b2: 1000, a3: 0.25, b3: 1300, f1: 280, f4: 2900 },
    alvpal: { a2: 0.25, b2: 1650, a3: 0.5, b3: 1550, f1: 240 },
    pal:    { a2: 0.22, b2: 1780, a3: 0.5, b3: 1600, f1: 240 },
    vel:    { vel: 1, f1: 260 },
    uvu:    { a2: 0.55, b2: 520, a3: 0.6, b3: 900, f1: 480 },
    phar:   { a2: 0.5, b2: 550, a3: 0.9, b3: 250, f1: 820 },
    glot:   { a2: 1, b2: 0, a3: 1, b3: 0, f1: null },
    labvel: { a2: 0.45, b2: 330, a3: 0.75, b3: 450, f1: 260 },
    labalv: { a2: 0.55, b2: 650, a3: 0.65, b3: 900, f1: 250 }
  };
  function locus(place, vF) {
    var L = LOCUS[place] || LOCUS.alv, f2, f3;
    if (L.vel) {   /* velar pinch: F2 and F3 close together; fronted before front vowels */
      if (vF[1] > 1500) { f2 = Math.min(2350, vF[1] + 120); f3 = f2 + 300; }
      else { f2 = 0.65 * vF[1] + 620; f3 = f2 + 450; }
    } else { f2 = L.a2 * vF[1] + L.b2; f3 = L.a3 * vF[2] + L.b3; }
    return [L.f1 == null ? vF[0] : L.f1, f2, Math.max(f3, f2 + 250), L.f4 || F4];
  }
  /* noise spectra: list of [freq, bw, dB]; 'flat' adds a broadband floor (dB) */
  var NOISE = {
    lab:    { pk: [[1000, 1200, -14], [2600, 2000, -20]], flat: -36 },
    labdent:{ pk: [[6500, 3000, -20], [2500, 2000, -27]], flat: -31 },
    lingl:  { pk: [[3200, 2500, -18], [1200, 1200, -18]], flat: -34 },
    dent:   { pk: [[6800, 3000, -19], [4000, 2000, -25]], flat: -31 },
    alv:    { pk: [[5600, 1500, -2], [7800, 2500, -6], [3000, 800, -24]], flat: -32 },
    post:   { pk: [[2700, 700, -2], [4300, 1600, -7], [6500, 2500, -16]], flat: -34 },
    retro:  { pk: [[2350, 500, -4], [3400, 900, -8], [5200, 2000, -18]], flat: -34 },
    alvpal: { pk: [[3700, 1000, -3], [5200, 1800, -9]], flat: -32 },
    pal:    { pk: [[3300, 900, -6], [4600, 1500, -12]], flat: -40 },
    vel:    { pk: [[1500, 500, -8], [2900, 900, -16]], flat: -46 },
    uvu:    { pk: [[1150, 400, -8], [2500, 900, -18]], flat: -48 },
    phar:   { pk: [[1100, 500, -14], [2400, 1000, -20]], flat: -44 },
    glot:   { pk: [], flat: -40 },
    labvel: { pk: [[900, 500, -12], [1600, 700, -14]], flat: -40 },
    labalv: { pk: [[1000, 1000, -14], [4000, 2000, -14]], flat: -34 }
  };
  /* burst spectra (relative to place noise): stop release */
  var BURST = {
    lab:    { pk: [[900, 1500, -10]], flat: -26, g: 1.1 },
    lingl:  { pk: [[1800, 2000, -10], [4000, 2500, -14]], flat: -26, g: 0.6 },
    dent:   { pk: [[4000, 3000, -12]], flat: -24, g: 0.55 },
    alv:    { pk: [[4200, 2000, -8], [5800, 2800, -11]], flat: -30, g: 0.5 },
    retro:  { pk: [[2500, 700, -6], [3500, 1200, -10]], flat: -24, g: 0.85 },
    pal:    { pk: [[3200, 1100, -5], [4500, 1800, -10]], flat: -24, g: 0.65 },
    post:   { pk: [[2900, 900, -4]], flat: -24, g: 0.9 },
    vel:    { vel: 1, flat: -34, g: 1.0 },
    uvu:    { pk: [[1150, 450, -4], [2400, 900, -14]], flat: -38, g: 1.0 },
    labvel: { pk: [[800, 600, -8], [1500, 800, -10]], flat: -32, g: 0.8 },
    labalv: { pk: [[1000, 1500, -10], [4200, 2000, -10]], flat: -28, g: 0.8 },
    glot:   { pk: [], flat: -30, g: 0 }
  };
  function velBurst(f2) { return { pk: [[f2, Math.max(300, f2 * 0.25), -3], [f2 * 1.9, 900, -16]], flat: -28, g: 1.0 }; }
  /* nasal murmur: formants and anti-formant by place */
  var NASAL = {
    lab: { F: [270, 1050, 2200], z: 1000 }, labdent: { F: [270, 1150, 2250], z: 1150 },
    dent: { F: [270, 1450, 2500], z: 1500 }, alv: { F: [270, 1500, 2550], z: 1750 },
    retro: { F: [270, 1450, 2150], z: 1600 }, pal: { F: [260, 2000, 2700], z: 2600 },
    vel: { F: [270, 1950, 2600], z: 3200 }, uvu: { F: [300, 1200, 2400], z: 3000 }
  };

  /* ---------------------------------------------------------------- planning
     Builds keypoint tracks (time in s) for every parameter, then samples them every millisecond. */
  var PARAMS = ['f0', 'AV', 'AVB', 'AH', 'AF', 'F1', 'F2', 'F3', 'F4', 'B1', 'B2', 'B3', 'NP', 'NZ', 'NB', 'creak', 'Rd'];
  function Track() { this.k = {}; PARAMS.forEach(function (p) { this.k[p] = []; }, this); }
  Track.prototype.at = function (p, t, v) { this.k[p].push([t, v]); };
  Track.prototype.sample = function (p, t) {
    var a = this.k[p];
    if (!a.length) return 0;
    if (t <= a[0][0]) return a[0][1];
    for (var i = 1; i < a.length; i++) {
      if (t < a[i][0]) { var t0 = a[i - 1][0], t1 = a[i][0]; return a[i - 1][1] + (a[i][1] - a[i - 1][1]) * (t1 > t0 ? (t - t0) / (t1 - t0) : 1); }
    }
    return a[a.length - 1][1];
  };

  function isVowel(s) { return s && s.k === 'V'; }
  function vowelF(s) {
    var F = s.F.slice();
    return F;
  }

  function plan(segs, opt) {
    opt = opt || {};
    var rate = opt.rate || 1, f0base = opt.f0 || (VOICES[opt.voice] || VOICES.female).f0, ms = function (x) { return x / 1000 / rate; };
    var tr = new Track(), t = ms(60), n = segs.length;
    var nVow = segs.filter(isVowel).length, hasStress = segs.some(function (s) { return s.stress; });
    var q;
    if (nVow && !segs.some(function (s) { return s.stress === 2; })) {   /* no primary stress written: promote the first stressed (else first) vowel */
      var cand = segs.filter(function (s) { return isVowel(s) && s.stress; })[0] || segs.filter(isVowel)[0];
      cand.stress = 2;
    }
    var lastV = -1; for (q = 0; q < n; q++) if (isVowel(segs[q])) lastV = q;
    /* phrase-final vowels: the last vowel before a pause or the end */
    var pf = {};
    (function () { var lv = -1; for (var j = 0; j < n; j++) { if (isVowel(segs[j])) lv = j; if ((segs[j].pause || j === n - 1) && lv >= 0) { pf[lv] = 1; lv = -1; } } })();
    /* diphthong offglides: an unstressed high or central vowel right after a vowel in the same word */
    segs.forEach(function (s, j) { var pv = segs[j - 1]; if (isVowel(s) && isVowel(pv) && !s.stress && !s.ws && !pv.pause && 'ɪʊiuəɚyʏ'.indexOf(s.sym) >= 0) s.off = 1; });
    var V_VD = function (c) { return c && !isVowel(c) && (c.vd || c.k === 'N' || c.k === 'L' || c.k === 'R' || c.k === 'T'); };
    var V_VL = function (c) { return c && !isVowel(c) && !V_VD(c) && c.k !== 'H'; };

    /* 1. durations and the internal timing of each segment */
    segs.forEach(function (s, i) {
      var vd = !!s.vd, d;
      if (s.k === 'V') {
        d = s.stress === 2 ? 175 : s.stress === 1 ? 145 : ('əɚɨ'.indexOf(s.sym) >= 0 ? 85 : 110);
        /* vowels are longer before voiced codas and shorter before voiceless ones (same word, no vowel after) */
        var nx = segs[i + 1], nn = segs[i + 2], coda = nx && !isVowel(nx) && nx.word === s.word && !(nn && isVowel(nn) && nn.word === s.word);
        if (coda && V_VD(nx)) d *= 1.2; else if (coda && V_VL(nx)) d *= 0.85;
        if (s.off) d *= 0.65;
        if (pf[i]) d += 65;
        if (nx && isVowel(nx) && nx.off) d *= 0.8;
        if (s.long) d *= 1.6;
        if (s.syl && s.lat) d *= 0.9;
        s.dur = ms(d);
      } else if (s.k === 'S') {
        s.clo = ms(vd ? 70 : 85); s.bur = ms(s.place === 'vel' || s.place === 'uvu' || s.place === 'pal' ? 14 : 9);
        /* English p t k are aspirated at the start of a word or a stressed syllable, not after s (opt.aspirate false turns this off) */
        if (!vd && !s.asp && !s.sec && opt.aspirate !== false && /^[ptk]$/.test(s.sym) && !(segs[i - 1] && segs[i - 1].sym === 's')) {
          var nv = segs[i + 1], nv2 = segs[i + 2];
          var onsetV = isVowel(nv) ? nv : (nv && nv.k === 'L' && isVowel(nv2) ? nv2 : null);
          if (onsetV && (!segs[i - 1] || segs[i - 1].word !== s.word || segs[i - 1].pause || onsetV.stress === 2)) s.asp = 1;
        }
        s.vot = ms(vd ? 6 : (s.asp ? 65 : 28));
        /* word-initial voiced stops: short lag with little prevoicing, as in English */
        s.init = !segs[i - 1] || segs[i - 1].word !== s.word || segs[i - 1].pause;
        if (s.sec === 'w' || s.sec === 'j') s.vot = ms(vd ? 10 : 30);
        s.dur = s.clo + s.bur + s.vot;
      } else if (s.k === 'A') {
        s.clo = ms(vd ? 55 : 65); s.fdur = ms(vd ? 70 : 95); s.dur = s.clo + s.fdur;
      } else if (s.k === 'F') s.dur = ms(vd ? 95 : 125);
      else if (s.k === 'N') s.dur = ms(80);
      else if (s.k === 'L') s.dur = ms(s.creak ? 110 : 75);
      else if (s.k === 'R') s.dur = ms(s.place === 'lab' ? 130 : 95);
      else if (s.k === 'T') s.dur = ms(28);
      else if (s.k === 'H') s.dur = ms(s.place === 'glot' ? 85 : 110);
      else if (s.k === 'Q') s.dur = ms(80);
      if (s.long && s.k !== 'V') s.dur *= 1.6;
      s.t0 = t; s.t1 = t + s.dur; t = s.t1;
      if (s.pause && i < n - 1) t += ms(s.pause);
    });
    var total = t + ms(80);

    /* 2. formant keypoints */
    function nearV(i, dir) { var j = i + dir; return isVowel(segs[j]) ? segs[j] : null; }
    function ctxV(i) {   /* the vowel a consonant coarticulates with: the next one, else the previous one, else schwa */
      for (var j = i + 1; j < n; j++) if (isVowel(segs[j])) return segs[j];
      for (j = i - 1; j >= 0; j--) if (isVowel(segs[j])) return segs[j];
      return P['ə'];
    }
    /* target formants a consonant presents at its edge next to vowel v */
    function edgeF(c, v) {
      var vF = vowelF(v);
      if (c.k === 'L' || c.k === 'R' || c.k === 'T') {
        var cf = c.F; return [cf[0], cf[1], cf[2], c.place === 'retro' ? 2900 : F4];
      }
      if (c.k === 'N') { var NF = (NASAL[c.place] || NASAL.alv).F, lc = locus(c.place, vF); return [300, lc[1], lc[2], lc[3]]; }
      if (c.k === 'H' || c.k === 'Q') return [vF[0], vF[1], vF[2], F4];
      var l = locus(c.place, vF);
      if (c.sec === 'w') { l[1] = Math.min(l[1], 750); l[0] = 280; }
      if (c.sec === 'j') { l[1] = Math.max(l[1], 2150); l[2] = Math.max(l[2], 2900); l[0] = 260; }
      return l;
    }
    var FS = ['F1', 'F2', 'F3', 'F4'];
    function setF(time, F) { for (var f = 0; f < 4; f++) tr.at(FS[f], time, F[f]); }

    segs.forEach(function (s, i) {
      var prev = segs[i - 1], next = segs[i + 1];
      if (s.k === 'V') {
        var VF = s.F.concat([s.lat ? 3300 : F4]);
        /* transition durations into and out of the vowel, set by the neighbouring consonant */
        function tlen(c) {
          if (!c) return 0;
          if (c.k === 'L' || c.k === 'R') return ms(75);
          if (c.k === 'T') return ms(45);
          if (c.k === 'H' || c.k === 'Q') return ms(10);
          if (c.k === 'S' && c.sec) return ms(65);
          return ms(c.k === 'N' ? 40 : 50);
        }
        var tin = Math.min(tlen(prev), s.dur * 0.45), tout = Math.min(tlen(next), s.dur * 0.4);
        var vvIn = prev && isVowel(prev) && !prev.pause, vvOut = next && isVowel(next) && !s.pause;
        if (vvIn) tin = s.off ? s.dur * 0.75 : s.dur * 0.35;   /* glide in from the previous vowel (no keypoint at the boundary) */
        if (vvOut) tout = next.off ? s.dur * 0.3 : s.dur * 0.25;
        /* inherent spectral change: lax vowels drift a little toward the centre in their second half */
        var lax = 'ɪɛæʊʌɔ'.indexOf(s.sym) >= 0 && !vvOut, VF2 = lax ? VF.map(function (f, q) { return q < 3 ? f + ([500, 1500, 2500][q] - f) * 0.18 : f; }) : VF;
        if (prev && !isVowel(prev)) setF(s.t0, edgeF(prev, s)); else if (!vvIn) setF(s.t0, VF);
        setF(s.t0 + tin, VF);
        setF(s.t1 - tout, VF2);
        if (next && !isVowel(next)) setF(s.t1, edgeF(next, s)); else if (!vvOut) setF(s.t1, VF2);
        return;
      }
      var v = ctxV(i), vF = vowelF(v);
      var leftE = prev && isVowel(prev) ? edgeF(s, prev) : edgeF(s, v);
      var rightE = next && isVowel(next) ? edgeF(s, next) : edgeF(s, v);
      if (s.k === 'N') {
        var NA = NASAL[s.place] || NASAL.alv, NF = NA.F.concat([F4]);
        setF(s.t0 + ms(1), NF); setF(s.t1 - ms(1), NF);
      } else if (s.k === 'L' || s.k === 'R' || s.k === 'T') {
        var LF = s.F.concat([s.place === 'retro' ? 2900 : F4]);
        if (s.k === 'T') { setF(s.t0 + s.dur * 0.5, LF); }
        else { setF(s.t0 + s.dur * 0.3, LF); setF(s.t1 - s.dur * 0.3, LF); }
      } else if (s.k === 'S' || s.k === 'A') {
        /* closure: hold the left edge, then jump to the right edge at the release */
        var rel = s.t0 + s.clo;
        setF(s.t0 + ms(1), leftE); setF(rel - ms(1), leftE); setF(rel, rightE);
        if (s.sec === 'w' || s.sec === 'j') setF(s.t1, rightE);
      } else {
        setF(s.t0 + ms(1), leftE);
        setF(s.t1 - ms(1), rightE);
      }
    });
    /* hold at the very edges */
    FS.forEach(function (p) { var a = tr.k[p]; a.sort(function (x, y) { return x[0] - y[0]; }); if (a.length) { a.unshift([0, a[0][1]]); a.push([total, a[a.length - 1][1]]); } });

    /* bandwidths and nasal pole-zero pair: defaults, then per segment */
    var BW = [[0, 70, 95, 160]];
    tr.at('B1', 0, 70); tr.at('B2', 0, 95); tr.at('B3', 0, 160);
    tr.at('NP', 0, 400); tr.at('NZ', 0, 400); tr.at('NB', 0, 100);
    function nasal(t0, t1, np, nz, b1, ramp) {
      ramp = ramp || ms(8);
      tr.at('NP', t0 - ramp, 400); tr.at('NZ', t0 - ramp, 400); tr.at('B1', t0 - ramp, 70);
      tr.at('NP', t0, np); tr.at('NZ', t0, nz); tr.at('B1', t0, b1);
      tr.at('NP', t1, np); tr.at('NZ', t1, nz); tr.at('B1', t1, b1);
      tr.at('NP', t1 + ramp, 400); tr.at('NZ', t1 + ramp, 400); tr.at('B1', t1 + ramp, 70);
    }
    segs.forEach(function (s) {
      if (s.k === 'N' || (s.k === 'V' && s.nas && s.syl)) {
        var NA = NASAL[s.place] || (s.sym === 'm̩' ? NASAL.lab : NASAL.alv);
        nasal(s.t0, s.t1, 250, NA.z, 110, ms(3));
        tr.at('B2', s.t0, 250); tr.at('B3', s.t0, 300); tr.at('B2', s.t1, 250); tr.at('B3', s.t1, 300);
        tr.at('B2', s.t0 - ms(3), 95); tr.at('B3', s.t0 - ms(3), 160); tr.at('B2', s.t1 + ms(3), 95); tr.at('B3', s.t1 + ms(3), 160);
      } else if (s.k === 'V' && s.nas) {
        /* nasal vowel: pole near 250 Hz and a zero just above F1, F1 damped */
        var a = s.t0 + s.dur * 0.15, b = s.t1;
        nasal(a, b, 270, Math.min(s.F[0] + 150, 900), 140, ms(25));
      } else if (s.lat) {
        tr.at('B2', s.t0, 95); tr.at('B2', s.t0 + ms(10), 180); tr.at('B2', s.t1 - ms(10), 180); tr.at('B2', s.t1, 95);
        tr.at('B3', s.t0, 160); tr.at('B3', s.t0 + ms(10), 300); tr.at('B3', s.t1 - ms(10), 300); tr.at('B3', s.t1, 160);
      }
    });
    ['B1', 'B2', 'B3', 'NP', 'NZ', 'NB'].forEach(function (p) { tr.k[p].sort(function (x, y) { return x[0] - y[0]; }); });

    /* 3. source keypoints: AV (voicing), AVB (voice bar during closures), AH (aspiration), AF (frication) */
    var noiseEv = [];   /* [t0, t1, spectrum] for the parallel branch */
    function amp(p, t0, t1, v, up, down) {
      up = up == null ? ms(8) : up; down = down == null ? up : down;
      tr.at(p, t0, 0); tr.at(p, t0 + up, v); tr.at(p, t1 - down, v); tr.at(p, t1, 0);
    }
    segs.forEach(function (s, i) {
      var prev = segs[i - 1], next = segs[i + 1], vd = !!s.vd;
      if (s.k === 'V') {
        var g = s.stress === 2 ? 1 : s.stress === 1 ? 0.85 : 0.78;
        if (s.syl && s.lat) g *= 0.75;
        if (s.syl && s.nas) g *= 0.55;
        var up = prev ? ms(3) : ms(25), dn = next ? ms(3) : ms(45);
        if (s.pause) dn = ms(40);
        if (i > 0 && segs[i - 1].pause) up = ms(20);
        var vin = isVowel(prev) && !prev.pause, vout = isVowel(next) && !s.pause;
        amp('AV', s.t0 - (vin ? ms(12) : 0), s.t1 + (vout ? ms(12) : 0), g, vin ? ms(12) : up, vout ? ms(12) : dn);
        /* anticipatory nasalization before a nasal consonant */
        if (next && next.k === 'N' && !s.nas) { tr.at('NP', s.t1 - s.dur * 0.35, 400); tr.at('NZ', s.t1 - s.dur * 0.35, 400); tr.at('NP', s.t1 - ms(2), 290); tr.at('NZ', s.t1 - ms(2), Math.min(s.F[0] + 200, 1000)); }
        if (!next) { tr.at('AH', s.t1 - ms(60), 0); tr.at('AH', s.t1, 0.06); tr.at('AH', s.t1 + ms(40), 0); }
        return;
      }
      if (s.k === 'S' || s.k === 'A') {
        var rel = s.t0 + s.clo;
        if (vd) {
          /* voice bar through the closure; voicing continues into the next segment */
          if (s.init && s.k === 'S') amp('AVB', rel - ms(18), rel + ms(2), 0.2, ms(10), ms(2));
          else amp('AVB', s.t0, rel + ms(2), 0.35, ms(10), ms(2));
          amp('AV', rel, s.t1 + ms(1), 0.55, ms(3), ms(1));
        }
        if (s.k === 'S') {
          var BS = s.place === 'vel' ? velBurst(edgeF(s, ctxV(i))[1]) : (BURST[s.place] || BURST.alv);
          var bg = vd ? 0.55 : 1;
          if (s.sec === 'j' && s.place !== 'pal') BS = { pk: (BS.pk || []).concat([[3200, 900, -8]]), flat: BS.flat, g: BS.g };
          noiseEv.push([rel, rel + s.bur + ms(vd ? 0 : 6), BS, BS.g * bg, 'burst']);
          if (!vd) {
            tr.at('AH', rel + s.bur * 0.3, 0); tr.at('AH', rel + s.bur, 0.32); tr.at('AH', s.t1 - ms(4), 0.22); tr.at('AH', s.t1 + ms(4), 0);
          }
        } else {
          var FR = P[s.fr];
          noiseEv.push([rel, s.t1, NOISE[FR.place], vd ? 0.4 : 0.9, 'fric', ms(6), ms(20)]);
        }
        return;
      }
      if (s.k === 'F') {
        var spec = NOISE[s.place] || NOISE.alv, sib = /alv|post|retro|alvpal/.test(s.place);
        var gain = sib ? 1 : (s.place === 'vel' || s.place === 'uvu' || s.place === 'pal' || s.place === 'phar') ? 1.8 : 1.1;
        gain *= { retro: 1.6, post: 1.25, alvpal: 0.8 }[s.place] || 1;
        if (vd) {
          amp('AV', s.t0, s.t1, sib ? 0.3 : 0.5, ms(15), ms(15));
          amp('AVB', s.t0, s.t1, 0.25, ms(15), ms(15));
          gain *= sib ? 0.45 : 0.22;
        }
        noiseEv.push([s.t0, s.t1, spec, gain, 'fric', ms(22), ms(22)]);
        if (s.place === 'phar') { amp('AH', s.t0, s.t1, 0.45, ms(20), ms(20)); }
        return;
      }
      if (s.k === 'H') {
        if (vd) { amp('AV', s.t0, s.t1, 0.3, ms(10), ms(10)); amp('AH', s.t0, s.t1, 0.25, ms(20), ms(20)); }
        else amp('AH', s.t0, s.t1, 0.5, ms(25), ms(20));
        return;
      }
      if (s.k === 'N') { amp('AV', s.t0, s.t1, 0.4, ms(4), ms(4)); return; }
      if (s.k === 'L') {
        amp('AV', s.t0, s.t1, s.creak ? 0.6 : 0.75, ms(4), ms(4));
        if (s.creak) { amp('creak', s.t0, s.t1, 1, ms(25), ms(25)); amp('AH', s.t0, s.t1, 0.08, ms(20), ms(20)); }
        return;
      }
      if (s.k === 'R') {
        /* trill: open-close cycles of about 25 Hz (lips a little slower) */
        var per = ms(s.place === 'lab' ? 38 : 30), tt = s.t0;
        tr.at('AV', s.t0, 0); tr.at('AV', s.t0 + ms(5), 0.6);
        while (tt + per <= s.t1 + 1e-6) {
          tr.at('AV', tt + per * 0.25, 0.6); tr.at('AV', tt + per * 0.45, 0.18); tr.at('AV', tt + per * 0.7, 0.18); tr.at('AV', tt + per * 0.9, 0.6);
          if (s.place === 'lab') noiseEv.push([tt + per * 0.7, tt + per * 0.78, BURST.lab, 0.05, 'burst']);
          tt += per;
        }
        tr.at('AV', s.t1 - ms(1), 0.6); tr.at('AV', s.t1, 0);
        return;
      }
      if (s.k === 'T') {
        tr.at('AV', s.t0, 0); tr.at('AV', s.t0 + ms(2), 0.6); tr.at('AV', s.t0 + s.dur * 0.35, 0.15);
        tr.at('AV', s.t1 - s.dur * 0.3, 0.15); tr.at('AV', s.t1 - ms(2), 0.6); tr.at('AV', s.t1, 0);
        noiseEv.push([s.t1 - s.dur * 0.3, s.t1 - s.dur * 0.3 + ms(4), BURST.alv, 0.15, 'burst']);
        return;
      }
      if (s.k === 'Q') {
        /* glottal stop: creaky edges, a silent hold */
        amp('creak', s.t0 - ms(35), s.t1 + ms(35), 1, ms(30), ms(30));
        return;
      }
    });
    /* AV is summed from overlapping ramps: convert keypoints into one track by summing contributions */
    ['AV', 'AVB', 'AH', 'creak'].forEach(function (p) { tr.k[p] = mergeSum(tr.k[p]); });

    /* nasal pole/zero: keep the anticipatory ramp into a nasal consonant smooth */
    ['NP', 'NZ'].forEach(function (p) {
      tr.k[p].sort(function (x, y) { return x[0] - y[0]; });
      segs.forEach(function (sg, j) { if (sg.k === 'N' && isVowel(segs[j - 1])) tr.k[p] = tr.k[p].filter(function (k) { return !(k[1] === 400 && k[0] > sg.t0 - ms(6) && k[0] < sg.t0); }); });
    });

    /* 4. f0 (v0.3): per phrase, a declining baseline with a pitch accent on every stressed vowel (later
       accents downstepped), a final fall (or rise before ?), plus microprosody: raised onset after voiceless
       obstruents, lowered after voiced ones, and intrinsic pitch (high vowels higher). Sampled every 5 ms. */
    var phrases = [], ph0 = 0;
    segs.forEach(function (sg, j) { if (sg.pause || j === n - 1) { phrases.push({ a: segs[ph0].t0, b: sg.t1, q: !!sg.q, segs: segs.slice(ph0, j + 1) }); ph0 = j + 1; } });
    var bumps = [];
    phrases.forEach(function (P) {
      var k = 0, vs = P.segs.filter(isVowel), lastVow = vs[vs.length - 1];
      vs.forEach(function (v) {
        if (!v.stress || v === lastVow && P.q) return;
        var amp = (v.stress === 2 ? 0.2 : 0.09) * Math.pow(0.82, k); k++;
        bumps.push({ t: v.t0 + v.dur * 0.45, w: Math.max(ms(90), v.dur * 0.9), a: amp });
      });
      P.last = lastVow;
    });
    var micro = [];
    segs.forEach(function (v, j) {
      if (!isVowel(v)) return;
      var c = segs[j - 1], ih = v.F[0] < 400 ? 0.03 : v.F[0] > 650 ? -0.02 : 0;
      micro.push({ a: v.t0, b: v.t1, ih: ih, on: c && !isVowel(c) ? (V_VL(c) || c.k === 'H' ? 0.05 : c.vd && (c.k === 'S' || c.k === 'F' || c.k === 'A') ? -0.03 : 0) : 0 });
    });
    function f0at(t) {
      var P = phrases[0];
      for (var j = 0; j < phrases.length; j++) if (t >= phrases[j].a - ms(40)) P = phrases[j];
      var u = Math.max(0, Math.min(1, (t - P.a) / Math.max(1e-3, P.b - P.a)));
      var line = f0base * (1.04 - 0.14 * u) * Math.pow(0.97, phrases.indexOf(P));
      var m = 1;
      bumps.forEach(function (B) { var d = (t - B.t) / B.w; if (Math.abs(d) < 1) m += B.a * 0.5 * (1 + Math.cos(Math.PI * d)); });
      micro.forEach(function (M) { if (t >= M.a && t <= M.b) { m += M.ih; if (M.on) m += M.on * Math.max(0, 1 - (t - M.a) / ms(45)); } });
      /* boundary tone over the last vowel of the phrase */
      var L = P.last;
      if (L && t > L.t0) { var x = Math.min(1, (t - L.t0) / Math.max(1e-3, P.b - L.t0)); m *= P.q ? 1 + 0.3 * x * x : 1 - 0.14 * x; }
      return line * m;
    }
    for (var tt = 0; tt <= total + 1e-9; tt += 0.005) tr.at('f0', tt, f0at(tt));
    /* 5. voice quality (LF Rd): tenser on stressed vowels, laxer when unstressed, breathy at phrase ends */
    tr.at('Rd', 0, 1.2);
    segs.forEach(function (sg, j) {
      if (!isVowel(sg)) return;
      var rd = sg.stress === 2 ? 0.95 : sg.stress === 1 ? 1.1 : 1.3;
      tr.at('Rd', sg.t0, rd); tr.at('Rd', sg.t1 - sg.dur * 0.4, rd);
      tr.at('Rd', sg.t1, pf[j] ? 1.75 : rd);
    });
    tr.at('Rd', total, 1.8);
    tr.k.Rd.sort(function (x, y) { return x[0] - y[0]; });
    return { tr: tr, noise: noiseEv, dur: total, segs: segs };
  }
  /* AV-style tracks: several amp() calls each describe a ramp shape; overlap means sum, gap means 0 */
  function mergeSum(keys) {
    if (!keys.length) return [[0, 0]];
    /* keys arrive in groups of 4 (amp) or as hand-placed sequences; rebuild as list of piecewise segments */
    var times = keys.map(function (k) { return k[0]; }).sort(function (a, b) { return a - b; });
    var uniq = []; times.forEach(function (x) { if (!uniq.length || x - uniq[uniq.length - 1] > 1e-7) uniq.push(x); });
    /* split keys back into runs: a run starts at a 0 value and ends at a 0 value */
    var runs = [], cur = null;
    keys.forEach(function (k) {
      if (!cur) { cur = [k]; return; }
      cur.push(k);
      if (k[1] === 0 && cur.length > 1) { runs.push(cur); cur = null; }
    });
    if (cur) runs.push(cur);
    function evalRun(r, t) {
      if (t < r[0][0] || t > r[r.length - 1][0]) return 0;
      for (var i = 1; i < r.length; i++) if (t <= r[i][0]) { var a = r[i - 1], b = r[i]; return b[0] > a[0] ? a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]) : b[1]; }
      return 0;
    }
    return uniq.map(function (t) { var v = 0; runs.forEach(function (r) { v = Math.max(v, evalRun(r, t)); }); return [t, v]; });
  }

  /* ---------------------------------------------------------------- DSP */
  function Res() { this.a = 0; this.b = 0; this.c = 0; this.y1 = 0; this.y2 = 0; }
  Res.prototype.set = function (f, bw, sr) {
    var T = 1 / sr, r = Math.exp(-Math.PI * bw * T);
    this.c = -r * r; this.b = 2 * r * Math.cos(2 * Math.PI * f * T); this.a = 1 - this.b - this.c;
  };
  Res.prototype.run = function (x) { var y = this.a * x + this.b * this.y1 + this.c * this.y2; this.y2 = this.y1; this.y1 = y; return y; };
  function Anti() { this.a = 1; this.b = 0; this.c = 0; this.x1 = 0; this.x2 = 0; }
  Anti.prototype.set = function (f, bw, sr) {
    var T = 1 / sr, r = Math.exp(-Math.PI * bw * T), c = -r * r, b = 2 * r * Math.cos(2 * Math.PI * f * T), a = 1 - b - c;
    this.a = 1 / a; this.b = -b / a; this.c = -c / a;
  };
  Anti.prototype.run = function (x) { var y = this.a * x + this.b * this.x1 + this.c * this.x2; this.x2 = this.x1; this.x1 = x; return y; };
  /* constant-peak bandpass (RBJ) for the parallel noise branch */
  function BP() { this.b0 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  BP.prototype.set = function (f, bw, sr) {
    f = Math.min(f, sr * 0.45);
    var w = 2 * Math.PI * f / sr, Q = f / bw, al = Math.sin(w) / (2 * Q), a0 = 1 + al;
    this.b0 = al / a0; this.b2 = -al / a0; this.a1 = -2 * Math.cos(w) / a0; this.a2 = (1 - al) / a0;
  };
  BP.prototype.run = function (x) {
    var y = this.b0 * x + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y; return y;
  };
  function db(x) { return Math.pow(10, x / 20); }

  /* LF glottal flow derivative (Fant 1985), shaped by Rd (Fant 1995). Tables per Rd step, unit period, Ee = 3. */
  var LFN = 2048, LFT = {};
  function lfTable(rd) {
    var key = Math.round(rd * 20); if (LFT[key]) return LFT[key];
    rd = Math.min(2.7, Math.max(0.3, key / 20));
    var Ra = (-1 + 4.8 * rd) / 100, Rk = (22.4 + 11.8 * rd) / 100, Rg = Rk / (4 * (0.11 * rd / (0.5 + 1.2 * Rk) - Ra));
    var tp = 1 / (2 * Rg), te = Math.min(0.97, tp * (1 + Rk)), ta = Math.max(0.002, Ra), Tb = 1 - te, Ee = 3, w = Math.PI / tp;
    /* return-phase constant: eps*ta = 1 - exp(-eps*Tb) */
    var eps = 1 / ta; for (var it = 0; it < 40; it++) eps = (1 - Math.exp(-eps * Tb)) / ta;
    var retInt = -Ee / (eps * ta) * ((1 - Math.exp(-eps * Tb)) / eps - Tb * Math.exp(-eps * Tb));
    function openInt(a) {
      var E0 = -Ee / (Math.exp(a * te) * Math.sin(w * te));
      return E0 * (Math.exp(a * te) * (a * Math.sin(w * te) - w * Math.cos(w * te)) + w) / (a * a + w * w);
    }
    var lo = -50, hi = 400;
    for (it = 0; it < 80; it++) { var mid = (lo + hi) / 2; if ((openInt(mid) + retInt) > 0) lo = mid; else hi = mid; }
    var a = (lo + hi) / 2, E0 = -Ee / (Math.exp(a * te) * Math.sin(w * te)), tab = new Float32Array(LFN + 1);
    for (var k = 0; k <= LFN; k++) {
      var t = k / LFN;
      tab[k] = t <= te ? E0 * Math.exp(a * t) * Math.sin(w * t) : -Ee / (eps * ta) * (Math.exp(-eps * (t - te)) - Math.exp(-eps * Tb));
    }
    LFT[key] = { tab: tab, te: te };
    return LFT[key];
  }

  function render(pl, opt) {
    opt = opt || {};
    var sr = opt.sr || 32000, n = Math.ceil(pl.dur * sr), out = new Float32Array(n), tr = pl.tr, VO = VOICES[opt.voice] || VOICES.female, K = VO.k, KB = VO.bw;
    var seed = 12345; function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff * 2 - 1; }
    function gauss() { return (rnd() + rnd() + rnd() + rnd()) * 0.5; }
    var R = [new Res(), new Res(), new Res(), new Res(), new Res()], NPr = new Res(), NZa = new Anti();
    var VB = new Res(); VB.set(VO.vb, 100, sr);
    var klatt = opt.source === 'klatt', tilt = 0, tiltA = klatt ? VO.tilt : VO.tilt * 0.4, ph = 1, T0 = 1 / 120, oq = VO.oq, cycAmp = 1, jit = 0, prevNz = 0, lf = lfTable(1.2);
    var bps = [new BP(), new BP(), new BP()], hp = 0, lpn = 0;
    var FR = 32, frame = {};   /* coefficients updated every 32 samples (1 ms at 32 kHz) */
    /* noise events sorted */
    var ev = pl.noise.slice().sort(function (a, b) { return a[0] - b[0]; }), curEv = null;
    var lastSpec = null;
    for (var i = 0; i < n; i++) {
      var t = i / sr;
      if (i % FR === 0) {
        PARAMS.forEach(function (p) { frame[p] = tr.sample(p, t); });
        R[0].set(frame.F1 * K[0], frame.B1 * KB, sr); R[1].set(frame.F2 * K[1], frame.B2 * KB, sr); R[2].set(frame.F3 * K[2], frame.B3 * KB, sr);
        R[3].set(frame.F4 * K[3], 250 * KB, sr); R[4].set(F5 * K[4], 300 * KB, sr);
        NPr.set(frame.NP * K[0], frame.NB * KB, sr); NZa.set(frame.NZ * (frame.NZ > 600 ? K[1] : K[0]), frame.NB * KB, sr);
        /* active noise event */
        curEv = null;
        for (var e = 0; e < ev.length; e++) { if (ev[e][0] <= t + 0.001 && t < ev[e][1]) { curEv = ev[e]; } }
        if (curEv && curEv[2] !== lastSpec) {
          lastSpec = curEv[2];
          var pk = lastSpec.pk || [];
          for (var b = 0; b < 3; b++) if (pk[b]) bps[b].set(pk[b][0] * VO.nz, pk[b][1] * VO.nz, sr);
        }
      }
      /* glottal source (KLGLOTT88 flow derivative), with jitter, shimmer and creak */
      var f0 = frame.f0, cr = frame.creak || 0;
      ph += 1 / (T0 * sr);
      if (ph >= 1) {
        ph -= 1;
        jit = 1 + 0.012 * gauss() * (1 + 8 * cr);
        var f = f0 * (1 - 0.45 * cr) * jit * (1 + 0.012 * Math.sin(2 * Math.PI * 4.3 * t) + 0.008 * Math.sin(2 * Math.PI * 1.7 * t + 1));
        T0 = 1 / Math.max(40, f);
        cycAmp = (1 + 0.04 * gauss()) * (1 - 0.3 * cr * Math.random());
        if (klatt) oq = VO.oq - 0.25 * cr;
        else { lf = lfTable((frame.Rd || 1.2) + (VO.rd || 0) - 0.5 * cr); oq = lf.te; }
      }
      var g = 0;
      if (klatt) { if (ph < oq) { var x = ph / oq; g = (2 * x - 3 * x * x) * 3.0 * cycAmp; } }
      else { var u = ph * LFN, k0 = u | 0, fr0 = u - k0; g = (lf.tab[k0] * (1 - fr0) + lf.tab[k0 + 1] * fr0) * cycAmp; }
      tilt = tilt * tiltA + g * (1 - tiltA);
      var voice = tilt * frame.AV;
      /* aspiration: noise modulated by the glottal cycle when voiced, plain when not */
      var nz = gauss();
      hp = nz - 0.6 * prevNz; prevNz = nz;   /* slight high emphasis for breath */
      var asp = hp * frame.AH * 0.9 * (frame.AV > 0.1 ? (ph < oq ? 1 : 0.4) : 1) + hp * VO.breath * frame.AV * (ph < oq ? 1 : 0.2);
      /* cascade */
      var y = voice + asp;
      y = NZa.run(NPr.run(y));
      y = R[4].run(R[3].run(R[2].run(R[1].run(R[0].run(y)))));
      /* voice bar */
      y += VB.run(g * frame.AVB) * 0.9;
      /* parallel frication */
      var fr = 0;
      if (curEv) {
        var t0e = curEv[0], t1e = curEv[1], A = curEv[3], env;
        if (curEv[4] === 'burst') {
          var d = (t - t0e) / Math.max(1e-4, t1e - t0e);
          var on = (t - t0e) / 0.0008;   /* 0.8 ms onset: an instant step clicks */
          env = d < 0 ? 0 : Math.exp(-3.5 * d) * (on < 1 ? on : 1);
          A *= 2.2;
        } else {
          var ru = curEv[5] || 0.015, rd = curEv[6] || 0.015;
          env = Math.min(1, (t - t0e) / ru, (t1e - t) / rd);
          if (env < 0) env = 0;
          /* voiced fricatives: noise pulses with the glottal cycle */
          if (frame.AV > 0.15) env *= (ph < oq ? 1 : 0.55);
        }
        var sp = curEv[2], nn = gauss(), s2 = (sp.flat != null ? db(sp.flat) : 0) * nn;
        var pk2 = sp.pk || [];
        for (var bb = 0; bb < pk2.length && bb < 3; bb++) s2 += bps[bb].run(nn) * db(pk2[bb][2]) * 2.2;
        fr = s2 * A * env;
      }
      out[i] = y * 1.0 + fr * 1.4;
    }
    /* radiation is already in the source derivative; gentle DC block */
    var px = 0, py = 0;
    for (i = 0; i < n; i++) { var yy = out[i] - px + 0.995 * py; px = out[i]; py = yy; out[i] = yy; }
    return { samples: out, sr: sr };
  }

  function speak(ipa, opt) {
    opt = opt || {};
    var segs = parse(ipa);
    var pl = plan(segs, opt);
    var r = render(pl, opt), x = r.samples, peak = 0;
    for (var i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    if (peak > 0) for (i = 0; i < x.length; i++) x[i] *= 0.9 / peak;
    r.plan = pl;
    return r;
  }

  var API = { VERSION: VERSION, parse: parse, plan: plan, render: render, speak: speak, PHONES: P };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.FormantVoice = API;
})(typeof self !== 'undefined' ? self : this);
