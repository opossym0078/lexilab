// 3-Tier Lifelike Audio Engine: Studio Neural MP3s -> Online Human Dictionary Audio -> Upgraded Web Speech API + Web Audio Micro-FX
(function () {
  const synth = window.speechSynthesis || null;
  let voices = [];
  let voicesReadyPromise = null;

  // Lazy lookup maps from base vocabulary dataset
  let enToId = null;
  let exToId = null;
  let baseEnById = null;
  let baseExById = null;

  function normKey(s) {
    return (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function ensureIndex() {
    if (enToId) return;
    enToId = new Map();
    exToId = new Map();
    baseEnById = new Map();
    baseExById = new Map();
    const cards = (window.VOCAB_BASE && window.VOCAB_BASE.cards) || [];
    for (const c of cards) {
      if (c.id && c.en) {
        const k = normKey(c.en);
        baseEnById.set(c.id, k);
        if (!enToId.has(k)) enToId.set(k, c.id);
      }
      if (c.id && c.example) {
        const ek = normKey(c.example);
        baseExById.set(c.id, ek);
        if (!exToId.has(ek)) exToId.set(ek, c.id);
      }
    }
  }

  function loadVoices() {
    if (!synth) return [];
    voices = synth.getVoices() || [];
    return voices;
  }

  if (synth) {
    loadVoices();
    if (typeof synth.onvoiceschanged !== 'undefined') {
      synth.onvoiceschanged = loadVoices;
    }
  }

  function waitForVoices() {
    if (!synth) return Promise.resolve([]);
    if (loadVoices().length) return Promise.resolve(voices);
    if (voicesReadyPromise) return voicesReadyPromise;
    voicesReadyPromise = new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve(loadVoices());
      };
      const prev = synth.onvoiceschanged;
      synth.onvoiceschanged = () => {
        if (typeof prev === 'function') prev();
        if (loadVoices().length) finish();
      };
      setTimeout(finish, 350);
    });
    return voicesReadyPromise;
  }

  function pickVoice(langPref) {
    loadVoices();
    const target = langPref || (window.Store ? Store.getState().prefs.accent : 'en-GB');
    const langLower = target.toLowerCase();
    const baseLang = langLower.split('-')[0];

    const candidates = voices.filter((v) => (v.lang || '').toLowerCase().startsWith(langLower));
    const fallback = voices.filter((v) => (v.lang || '').toLowerCase().startsWith(baseLang));
    const pool = candidates.length ? candidates : fallback;
    if (!pool.length) return null;

    const score = (v) => {
      const n = (v.name || '').toLowerCase();
      let s = 0;
      if (n.includes('online (natural)') || n.includes('natural') || n.includes('neural')) s += 12;
      if (/(ava|andrew|emma|brian|sonia|libby|ryan|jenny|guy|aria|google uk|google us)/.test(n)) s += 7;
      if (/(enhanced|premium|samantha|daniel|serena|karen)/.test(n)) s += 4;
      if (/(david|zira|hazel|george|susan|mark|heera|ravi|espeak|compact)/.test(n)) s -= 8;
      return s;
    };
    return [...pool].sort((a, b) => score(b) - score(a))[0];
  }

  function cleanForSpeech(text) {
    return (text || '')
      .replace(/\/[^/\s]+\//g, '')
      .replace(/\bproject\s*\(verb\)/gi, 'to project')
      .replace(/\s*\((?:verb|noun|adj|adv|pl\.|sg\.)\)/gi, '')
      .replace(/\(([^)]+)\)/g, '$1')
      .replace(/\s*\/\s*/g, ', ')
      .replace(/\bvs\.?\b/gi, ', versus, ')
      .replace(/\bee\b/g, 'e e')
      .replace(/°C/g, ' degrees Celsius')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Managed audio playback state (prevents overlapping voices on fast clicks & keeps mobile/PWA audio unlocked)
  let playbackToken = 0;
  let sharedAudio = null;
  let currentUtterance = null;
  let activeTimer = null;
  let pendingResolve = null;
  let lastEngine = 'none';
  const dictAudioCache = new Map();
  const preloadedUrls = new Set();

  function getSharedAudio() {
    if (!sharedAudio) {
      sharedAudio = new Audio();
      sharedAudio.preload = 'auto';
    }
    return sharedAudio;
  }

  function finishPending(val = false) {
    if (pendingResolve) {
      const r = pendingResolve;
      pendingResolve = null;
      r(val);
    }
  }

  function stop() {
    playbackToken += 1;
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    if (sharedAudio) {
      try {
        sharedAudio.onended = null;
        sharedAudio.onerror = null;
        sharedAudio.pause();
      } catch (_) {}
    }
    currentUtterance = null;
    if (synth && (synth.speaking || synth.pending)) {
      try { synth.cancel(); } catch (_) {}
    }
    if (window.LexiLabApp && typeof window.LexiLabApp.stopNative === 'function') {
      try { window.LexiLabApp.stopNative(); } catch (_) {}
    }
    finishPending(false);
  }

  function onNativeDone(token, ok) {
    if (token !== playbackToken) return;
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    finishPending(Boolean(ok));
  }

  function playUrl(url, rate, token) {
    return new Promise((resolve) => {
      if (token !== playbackToken) { resolve(false); return; }
      const audio = getSharedAudio();
      audio.onended = null;
      audio.onerror = null;

      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        if (activeTimer) {
          clearTimeout(activeTimer);
          activeTimer = null;
        }
        audio.onended = null;
        audio.onerror = null;
        if (pendingResolve === resolveWait) pendingResolve = null;
        resolve(ok);
      };
      const resolveWait = (v) => done(v);
      pendingResolve = resolveWait;

      audio.onended = () => done(token === playbackToken);
      audio.onerror = () => done(false);
      activeTimer = setTimeout(() => done(false), 25000);

      audio.src = url;
      const clampedRate = Math.max(0.5, Math.min(2.0, Number(rate) || 1.0));
      audio.defaultPlaybackRate = clampedRate;
      audio.playbackRate = clampedRate;
      try { audio.preservesPitch = true; } catch (_) {}
      try { audio.webkitPreservesPitch = true; } catch (_) {}

      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => done(false));
      }
    });
  }

  async function lookupDictionaryAudio(word, accKey) {
    const cleanWord = (word || '').trim().toLowerCase();
    if (!/^[a-z-]{2,28}$/.test(cleanWord)) return null;
    if (navigator.onLine === false) return null;

    const cacheKey = `${accKey}:${cleanWord}`;
    if (dictAudioCache.has(cacheKey)) return dictAudioCache.get(cacheKey);

    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1600);
      const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleanWord)}`, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) {
        dictAudioCache.set(cacheKey, null);
        return null;
      }
      const data = await res.json();
      const urls = [];
      for (const entry of data || []) {
        for (const ph of entry.phonetics || []) {
          if (ph.audio && /\.mp3(\?|$)/i.test(ph.audio)) urls.push(ph.audio);
        }
      }
      const preferred = urls.find((u) => u.toLowerCase().includes(`-${accKey}.`)) || urls[0] || null;
      dictAudioCache.set(cacheKey, preferred);
      return preferred;
    } catch (_) {
      return null;
    }
  }

  async function speakWebSpeech(spokenText, lang, rate, token) {
    if (token !== playbackToken) return false;

    // Inside Android APK WebView, prefer native Android TextToSpeech (Web Speech voices are often unavailable in WebView)
    if (window.LexiLabApp && typeof window.LexiLabApp.speakNative === 'function' &&
        typeof window.LexiLabApp.hasNativeTts === 'function' && window.LexiLabApp.hasNativeTts()) {
      return new Promise((resolve) => {
        let settled = false;
        const done = (ok) => {
          if (settled) return;
          settled = true;
          if (activeTimer) {
            clearTimeout(activeTimer);
            activeTimer = null;
          }
          if (pendingResolve === resolveWait) pendingResolve = null;
          resolve(ok);
        };
        const resolveWait = (vOk) => done(vOk);
        pendingResolve = resolveWait;

        const maxMs = Math.max(4500, Math.min(20000, spokenText.length * 200));
        activeTimer = setTimeout(() => done(true), maxMs);
        try {
          window.LexiLabApp.speakNative(spokenText, lang, Number(rate) || 1.0, token);
        } catch (_) {
          done(false);
        }
      });
    }

    if (!synth || token !== playbackToken) return false;
    await waitForVoices();
    if (token !== playbackToken) return false;

    if (synth.speaking || synth.pending) {
      try { synth.cancel(); } catch (_) {}
      await new Promise((r) => setTimeout(r, 40));
      if (token !== playbackToken) return false;
    }

    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(spokenText);
      currentUtterance = u;
      u.lang = lang;
      u.rate = Number(rate) || 1.0;
      const v = pickVoice(lang);
      if (v) u.voice = v;

      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        if (activeTimer) {
          clearTimeout(activeTimer);
          activeTimer = null;
        }
        if (currentUtterance === u) currentUtterance = null;
        if (pendingResolve === resolveWait) pendingResolve = null;
        resolve(ok);
      };
      const resolveWait = (vOk) => done(vOk);
      pendingResolve = resolveWait;

      u.onend = () => done(token === playbackToken);
      u.onerror = () => done(false);
      const maxMs = Math.max(4500, Math.min(20000, spokenText.length * 200));
      activeTimer = setTimeout(() => done(true), maxMs);
      try {
        synth.speak(u);
      } catch (_) {
        done(false);
      }
    });
  }

  async function speak(text, opts = {}) {
    stop();
    const token = playbackToken;
    const rawStr = (text || '').trim();
    if (!rawStr) return false;

    const prefs = window.Store ? Store.getState().prefs : {};
    const lang = opts.lang || prefs.accent || 'en-GB';
    const rate = opts.rate || prefs.rate || 1.0;

    // Russian translations in Road Player use Web Speech directly
    if (lang.toLowerCase().startsWith('ru')) {
      lastEngine = 'webspeech';
      return speakWebSpeech(rawStr, lang, rate, token);
    }

    ensureIndex();
    const accKey = lang.toLowerCase().startsWith('en-us') ? 'us' : 'uk';

    // Tier 1: Pre-generated studio Neural MP3 (verify text matches base card if edited via overrides)
    const rawNorm = normKey(rawStr);
    const isExample = opts.kind === 'example' || (opts.raw && !opts.cardId && exToId.has(rawNorm));
    let cardId = null;
    if (opts.cardId) {
      const expectedText = isExample ? baseExById.get(opts.cardId) : baseEnById.get(opts.cardId);
      if (expectedText && expectedText === rawNorm) {
        cardId = opts.cardId;
      }
    }
    if (!cardId) {
      cardId = isExample ? exToId.get(rawNorm) : enToId.get(rawNorm);
    }

    if (cardId) {
      const url = isExample ? `./audio/ex/${cardId}.mp3` : `./audio/${accKey}/${cardId}.mp3`;
      const ok = await playUrl(url, rate, token);
      if (ok) {
        lastEngine = 'neural-mp3';
        return true;
      }
      if (token !== playbackToken) return false;
    }

    // Tier 2: Real human speaker from dictionaryapi.dev for custom single words
    const cleaned = opts.raw ? rawStr : cleanForSpeech(rawStr);
    if (!cleaned || token !== playbackToken) return false;

    if (!isExample && /^[a-zA-Z-]{2,28}$/.test(cleaned)) {
      const dictUrl = await lookupDictionaryAudio(cleaned, accKey);
      if (token !== playbackToken) return false;
      if (dictUrl) {
        const ok = await playUrl(dictUrl, rate, token);
        if (ok) {
          lastEngine = 'dict-mp3';
          return true;
        }
        if (token !== playbackToken) return false;
      }
    }

    // Tier 3: Upgraded Web Speech API fallback
    lastEngine = 'webspeech';
    return speakWebSpeech(cleaned, lang, rate, token);
  }

  function preload(card) {
    if (window.LexiLabApp || !card || !card.id || card.custom) return;
    ensureIndex();
    if (baseEnById.get(card.id) !== normKey(card.en)) return;
    const prefs = window.Store ? Store.getState().prefs : {};
    const accKey = (prefs.accent || 'en-GB').toLowerCase().startsWith('en-us') ? 'us' : 'uk';
    const url = `./audio/${accKey}/${card.id}.mp3`;
    if (preloadedUrls.has(url)) return;
    preloadedUrls.add(url);
    try { fetch(url).catch(() => {}); } catch (_) {}
  }

  function preloadExample(card) {
    if (window.LexiLabApp || !card || !card.id || card.custom || !card.example) return;
    ensureIndex();
    if (baseExById.get(card.id) !== normKey(card.example)) return;
    const url = `./audio/ex/${card.id}.mp3`;
    if (preloadedUrls.has(url)) return;
    preloadedUrls.add(url);
    try { fetch(url).catch(() => {}); } catch (_) {}
  }

  window.Speech = {
    isSupported: () => true,
    speak,
    stop,
    preload,
    preloadExample,
    cleanForSpeech,
    getEngineLabel: () => lastEngine,
    _onNativeDone: onNativeDone
  };

  // Subtle zero-dependency Web Audio micro-FX
  let audioCtx = null;
  function getCtx() {
    if (audioCtx) return audioCtx;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
    return audioCtx;
  }

  function isFxEnabled() {
    return window.Store ? Store.getState().prefs.soundFx !== false : true;
  }

  function isHapticsEnabled() {
    return window.Store ? Store.getState().prefs.haptics !== false : true;
  }

  const VIBRATE_PATTERNS = {
    tap: 8,
    ok: 15,
    combo: [18, 35, 25],
    bad: [32, 38, 32],
    complete: [20, 40, 20, 40, 45]
  };

  function vibrate(kind = 'tap') {
    try {
      if (!isHapticsEnabled()) return;
      if (window.LexiLabApp) {
        if (typeof window.LexiLabApp.hapticKind === 'function') {
          window.LexiLabApp.hapticKind(kind);
          return;
        }
        if (typeof window.LexiLabApp.haptic === 'function') {
          window.LexiLabApp.haptic();
          return;
        }
      }
      const pattern = VIBRATE_PATTERNS[kind] || 10;
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch (_) {}
  }

  function tone(freqStart, freqEnd, durationSec, gainVal, type = 'sine', delaySec = 0) {
    try {
      if (!isFxEnabled()) return;
      const ctx = getCtx();
      if (!ctx) return;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const t0 = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, t0);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + durationSec);
      }
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(gainVal, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch (_) {}
      };
      osc.start(t0);
      osc.stop(t0 + durationSec + 0.015);
    } catch (_) {}
  }

  window.Fx = {
    haptic(kind = 'tap') {
      vibrate(kind);
    },
    tile() {
      tone(640, 760, 0.038, 0.025, 'sine', 0);
      tone(960, 1080, 0.03, 0.012, 'triangle', 0);
      vibrate('tap');
    },
    flip() {
      tone(420, 560, 0.045, 0.03, 'triangle', 0);
      vibrate('tap');
    },
    ok(combo = 0) {
      const steps = Math.min(Math.max(0, Number(combo) || 0), 12);
      const mult = Math.pow(2, steps / 12);
      tone(523.25 * mult, 523.25 * mult, 0.075, 0.042, 'sine', 0);
      tone(659.25 * mult, 659.25 * mult, 0.095, 0.042, 'sine', 0.042);
      tone(783.99 * mult, 783.99 * mult, 0.125, 0.024, 'triangle', 0.082);
      vibrate('ok');
    },
    bad() {
      tone(245, 195, 0.11, 0.042, 'triangle', 0);
      tone(185, 145, 0.14, 0.036, 'triangle', 0.065);
      vibrate('bad');
    },
    milestone(combo = 5) {
      const c = Number(combo) || 5;
      const mult = c >= 10 ? 1.2599 : 1; // +major third on 10+ streak
      tone(523.25 * mult, 523.25 * mult, 0.08, 0.045, 'sine', 0);
      tone(659.25 * mult, 659.25 * mult, 0.08, 0.045, 'sine', 0.052);
      tone(783.99 * mult, 783.99 * mult, 0.09, 0.045, 'sine', 0.104);
      tone(1046.5 * mult, 1046.5 * mult, 0.18, 0.048, 'sine', 0.156);
      if (c >= 10) {
        tone(1318.5 * mult, 1318.5 * mult, 0.22, 0.025, 'triangle', 0.21);
      }
      vibrate('combo');
    },
    complete(isLegendary = false) {
      tone(523.25, 523.25, 0.09, 0.045, 'sine', 0);
      tone(659.25, 659.25, 0.09, 0.045, 'sine', 0.075);
      tone(783.99, 783.99, 0.09, 0.045, 'sine', 0.15);
      tone(987.77, 987.77, 0.11, 0.042, 'sine', 0.225);
      tone(1046.5, 1046.5, 0.55, 0.048, 'sine', 0.30);
      // Warm simultaneous major chord on final beat
      tone(523.25, 523.25, 0.52, 0.028, 'triangle', 0.30);
      tone(659.25, 659.25, 0.52, 0.028, 'triangle', 0.30);
      tone(783.99, 783.99, 0.52, 0.028, 'triangle', 0.30);
      if (isLegendary) {
        tone(1318.51, 1318.51, 0.45, 0.024, 'sine', 0.36);
        tone(1567.98, 1567.98, 0.48, 0.022, 'sine', 0.42);
      }
      vibrate('complete');
    },
    heartLost() {
      tone(330, 220, 0.11, 0.025, 'sawtooth', 0);
      tone(220, 155, 0.18, 0.04, 'triangle', 0.075);
      vibrate('bad');
    },
    crackFix() {
      tone(587.33, 587.33, 0.08, 0.042, 'sine', 0);
      tone(739.99, 739.99, 0.08, 0.042, 'sine', 0.065);
      tone(880.0, 880.0, 0.09, 0.042, 'sine', 0.13);
      tone(1174.66, 1174.66, 0.36, 0.046, 'sine', 0.195);
      tone(587.33, 587.33, 0.32, 0.022, 'triangle', 0.195);
      vibrate('combo');
    }
  };
})();
