/* The cast in the background of the Linguistics side: Flames, Fangs, Rings and Guest.
   Each one sits at a random free spot on the page background (never on a card, the header or the seal),
   and a click makes it say one phone from the inventory of its language. The English page uses one
   language per creature and the 漢文 page another; the page itself never names them.
   Recordings: Wikimedia Commons (assets/phones/credits.html). */
(function(){
  var src = (document.currentScript && document.currentScript.src) || location.href;
  var IMG = new URL('../img/', src).href;
  var PHONES = new URL('../phones/', src).href;

  /* IPA symbol -> recording (assets/phones/<name>.mp3) */
  var FILE = {"i":"close-front-unrounded-vowel","y":"close-front-rounded-vowel","ɨ":"close-central-unrounded-vowel","ɯ":"close-back-unrounded-vowel","u":"close-back-rounded-vowel","e":"close-mid-front-unrounded-vowel","ø":"close-mid-front-rounded-vowel","ɵ":"close-mid-central-rounded-vowel","ɤ":"close-mid-back-unrounded-vowel","o":"close-mid-back-rounded-vowel","ə":"mid-central-vowel","ɛ":"open-mid-front-unrounded-vowel","œ":"open-mid-front-rounded-vowel-2","ɔ":"pr-open-mid-back-rounded-vowel","ɐ":"near-open-central-unrounded-vowel","a":"pr-open-front-unrounded-vowel","ɑ":"open-back-unrounded-vowel","ɛ̃":"pr-open-mid-front-unrounded-nasalized-vowel","ɑ̃":"pr-open-back-unrounded-nasalized-vowel","ɔ̃":"pr-open-mid-back-rounded-nasalized-vowel","p":"voiceless-bilabial-plosive","b":"voiced-bilabial-plosive","pʰ":"aspirated-voiceless-bilabial-stop","t":"voiceless-alveolar-plosive","t̪":"voiceless-dental-stop","d":"voiced-alveolar-plosive","d̪":"voiced-dental-stop","tʰ":"aspirated-voiceless-alveolar-stop","k":"voiceless-velar-plosive","ɡ":"voiced-velar-plosive-02","ʔ":"glottal-stop","ts":"voiceless-alveolar-sibilant-affricate","dz":"voiced-alveolar-sibilant-affricate","tʃ":"voiceless-palato-alveolar-affricate","dʒ":"voiced-palato-alveolar-affricate","tɕ":"voiceless-alveolo-palatal-affricate","tɕʰ":"voiceless-alveolo-palatal-affricate-aspirated","dʑ":"voiced-alveolo-palatal-affricate","f":"voiceless-labio-dental-fricative","v":"voiced-labio-dental-fricative","θ":"voiceless-dental-fricative","ð":"voiced-dental-fricative","s":"voiceless-alveolar-sibilant","z":"voiced-alveolar-sibilant","ʃ":"voiceless-palato-alveolar-sibilant","ʒ":"voiced-palato-alveolar-sibilant","ɕ":"voiceless-alveolo-palatal-sibilant","ʑ":"voiced-alveolo-palatal-sibilant","β":"voiced-bilabial-fricative","x":"voiceless-velar-fricative","ɣ":"voiced-velar-fricative","ʁ":"voiced-uvular-fricative","h":"voiceless-glottal-fricative","ɦ":"voiced-glottal-fricative","m":"bilabial-nasal","n":"alveolar-nasal","ɲ":"palatal-nasal","ŋ":"velar-nasal","l":"alveolar-lateral-approximant","ʎ":"palatal-lateral-approximant","ɾ":"alveolar-tap","r":"alveolar-trill","j":"palatal-approximant","w":"voiced-labio-velar-approximant","ɥ":"ll-q150-fra-wikilucas00-ipa-turned-h","ʝ":"voiced-palatal-fricative"};

  /* each creature's phones: en = the English page, zh = the 漢文 page */
  var CAST = [
    {name:'flames', color:'#f7784f',
     en:'i e ɛ a ɐ ɔ o u ɨ p b t̪ d̪ k ɡ f v s z ʃ ʒ m n ɲ l ʎ ɾ ʁ',
     zh:'i y u ɛ œ ɔ a ɐ ɵ p pʰ t tʰ k ts s f h m n ŋ l j w'},
    {name:'fangs', color:'#a98fec',
     en:'a e i o u p b β t̪ d̪ ð k ɡ ɣ f θ s x ʝ tʃ m n ɲ l ɾ r',
     zh:'i u e o ɔ a ə ɯ p pʰ b t tʰ k ɡ ʔ h ts s dz m n ŋ l'},
    {name:'rings', color:'#4cc8b8',
     en:'i y u e ø o ɛ œ ɔ a ə ɛ̃ ɑ̃ ɔ̃ p b t̪ d̪ k ɡ f v s z ʃ ʒ ʁ m n ɲ l j ɥ w',
     zh:'i y u ɛ ø ɔ o ɤ ɑ p pʰ b t tʰ d k ɡ ʔ f v s z ɕ ʑ h ɦ m n ɲ ŋ l tɕ tɕʰ dʑ ts'},
    {name:'guest', color:'#8f8f45',
     en:'i e ɛ a ɔ o u p b t̪ d̪ k ɡ ts dz tʃ dʒ f v s z ʃ m n ɲ l ʎ r j w',
     zh:'i e a o u ɨ p pʰ t tʰ k ts s f v h m n ŋ ɲ l j'}
  ];

  var body = document.body, layer, crit = [], audio = {}, playing = null;
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function ling(){ return body.classList.contains('side-ling'); }
  function lang(){ return body.classList.contains('lang-zh') ? 'zh' : 'en'; }
  function side(){ return document.querySelector('[data-side="ling"]'); }

  function build(){
    layer = document.createElement('div');
    layer.className = 'cast-layer';
    layer.setAttribute('data-no-ko', '');
    CAST.forEach(function(c){
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'critter';
      b.setAttribute('aria-label', 'Play a sound');
      b.style.setProperty('--c', c.color);
      b.innerHTML = '<span class="critter-bob"><img src="' + IMG + 'cast-' + c.name + '.png" alt="" draggable="false"></span><span class="critter-say ipa" aria-live="polite"></span>';
      b.style.animationDelay = (-Math.random() * 4).toFixed(2) + 's';
      b.querySelector('.critter-bob').style.animationDelay = (-Math.random() * 3.2).toFixed(2) + 's';
      b.addEventListener('click', function(){ speak(c, b); });
      layer.appendChild(b);
      crit.push({c:c, el:b, last:null, placed:false});
    });
    body.appendChild(layer);
  }

  /* ---------- sound ---------- */
  function speak(c, el){
    var list = c[lang()].split(' '), k = crit.filter(function(x){ return x.el === el; })[0], ph;
    do { ph = list[Math.floor(Math.random() * list.length)]; } while (list.length > 1 && ph === k.last);
    k.last = ph;
    var a = audio[ph] || (audio[ph] = new Audio(PHONES + FILE[ph] + '.mp3'));
    if (playing && playing !== a) { playing.pause(); }
    playing = a;
    try { a.currentTime = 0; } catch (e) {}
    var p = a.play(); if (p && p.catch) p.catch(function(){});
    var say = el.querySelector('.critter-say');
    say.textContent = '[' + ph + ']';
    el.classList.remove('is-talking'); void el.offsetWidth; el.classList.add('is-talking');
    clearTimeout(el._t);
    el._t = setTimeout(function(){ el.classList.remove('is-talking'); }, 1600);
  }

  /* ---------- where the background is free ---------- */
  function docRect(r, sx, sy){ return {l:r.left + sx, t:r.top + sy, r:r.right + sx, b:r.bottom + sy}; }
  function textRect(el){ var g = document.createRange(); g.selectNodeContents(el); return g.getBoundingClientRect(); }
  function visible(el){ return el && el.getClientRects().length > 0; }

  function obstacles(W, H){
    var s = side(), sx = window.scrollX, sy = window.scrollY, out = [];
    if (!s) return out;
    function add(r, pad){ if (r.r - r.l > 0 && r.b - r.t > 0) out.push({l:r.l - pad, t:r.t - pad, r:r.r + pad, b:r.b + pad}); }
    function each(sel, fn){ Array.prototype.forEach.call(s.querySelectorAll(sel), function(el){ if (visible(el)) fn(el); }); }
    /* the tab bar: a band across the top (English), or a rail down the right (漢文) */
    var tabs = s.querySelector('.tabs');
    if (visible(tabs)) {
      if (getComputedStyle(tabs).position === 'fixed') { var tr = tabs.getBoundingClientRect(); add({l:tr.left + sx, t:0, r:W, b:H}, 12); }
      else add({l:0, t:0, r:W, b:tabs.offsetTop + tabs.offsetHeight}, 14);
    }
    /* the two pinned taichis: a column, since they stay put while the page scrolls */
    each('.yy, .lang-yy', function(el){ var r = el.getBoundingClientRect(); add({l:r.left + sx, t:0, r:r.right + sx, b:r.bottom + sy + 8}, 10); });
    each('.site-header h1 > span, .sidebar-name', function(el){ add(docRect(textRect(el), sx, sy), 14); });
    each('.affil-logo img, .seal, .card:not([hidden])', function(el){ add(docRect(el.getBoundingClientRect(), sx, sy), 14); });
    var foot = document.querySelector('.site-foot');
    if (foot) Array.prototype.forEach.call(foot.querySelectorAll('.globe-wrapper, .site-credit'), function(el){
      if (!visible(el)) return;
      add(docRect(el.classList.contains('site-credit') ? textRect(el) : el.getBoundingClientRect(), sx, sy), 12);
    });
    return out;
  }

  function hit(a, list){
    for (var i = 0; i < list.length; i++) { var o = list[i]; if (a.l < o.r && a.r > o.l && a.t < o.b && a.b > o.t) return true; }
    return false;
  }

  function size(){ return window.innerWidth <= 760 ? 50 : 64; }

  function place(full){
    if (!layer) return;
    if (!ling()) { layer.hidden = true; return; }
    layer.hidden = false;
    layer.style.height = '0px';
    var W = document.documentElement.clientWidth;
    var H = Math.max(document.documentElement.scrollHeight, body.scrollHeight);
    layer.style.width = W + 'px';
    layer.style.height = H + 'px';
    var obs = obstacles(W, H), h = size(), top = 0;
    obs.forEach(function(o){ if (o.l <= 0 && o.r >= W && o.t <= 0) top = Math.max(top, o.b); });
    var taken = [], order = crit.slice().sort(function(){ return Math.random() - .5; });
    /* keep the ones still on free ground, unless this is a new page */
    if (!full) crit.forEach(function(k){ if (k.placed && k.box && k.box.b <= H && k.box.r <= W && !hit(k.box, obs)) taken.push(k.box); else k.placed = false; });
    order.forEach(function(k, i){
      if (!full && k.placed) return;
      var img = k.el.querySelector('img'), ratio = (img.naturalWidth && img.naturalHeight) ? img.naturalWidth / img.naturalHeight : .7;
      var w = Math.round(h * ratio), span = (H - top) / order.length, box = null;
      for (var n = 0; n < 900 && !box; n++) {
        /* first try this one's own stretch of the page, so the four spread out; then anywhere */
        var y0 = n < 300 ? top + span * i : top, y1 = n < 300 ? top + span * (i + 1) : H;
        var x = 6 + Math.random() * Math.max(0, W - w - 12), y = y0 + Math.random() * Math.max(0, y1 - y0 - h - 6);
        var b = {l:x, t:y, r:x + w, b:y + h}, roomy = {l:x - 26, t:y - 26, r:x + w + 26, b:y + h + 26};
        if (y + h > H - 6 || hit(b, obs) || hit(roomy, taken)) continue;
        box = b;
      }
      k.el.hidden = !box;
      k.placed = !!box;
      k.box = box;
      if (!box) return;
      taken.push(box);
      k.el.style.left = Math.round(box.l) + 'px';
      k.el.style.top = Math.round(box.t) + 'px';
      k.el.style.height = h + 'px';
      k.el.style.width = w + 'px';
      k.el.classList.toggle('say-below', box.t - top < 44);
    });
  }

  var timer = null, wantFull = false;
  function later(full, ms){
    wantFull = wantFull || full;
    clearTimeout(timer);
    timer = setTimeout(function(){ var f = wantFull; wantFull = false; place(f); }, ms || 120);
  }

  function start(){
    build();
    place(true);
    /* a new page (another tab, the other language or side): new spots */
    new MutationObserver(function(){ later(true, 60); }).observe(body, {attributes:true, attributeFilter:['class']});
    var s = side();
    if (s) new MutationObserver(function(){ later(true, 60); }).observe(s, {attributes:true, attributeFilter:['hidden'], subtree:true});
    /* the same page changing shape (window size, folds, images loading): move only the ones now in the way */
    window.addEventListener('resize', function(){ later(false, 200); });
    if (window.ResizeObserver) new ResizeObserver(function(){ later(false, 250); }).observe(body);
    window.addEventListener('load', function(){ later(false, 50); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
