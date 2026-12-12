// Web Speech API wrapper with UK/US voice preference & clean cancellation
(function () {
  const synth = window.speechSynthesis || null;
  let voices = [];

  function loadVoices() {
    if (!synth) return;
    voices = synth.getVoices() || [];
  }

  if (synth) {
    loadVoices();
    if (typeof synth.onvoiceschanged !== 'undefined') {
      synth.onvoiceschanged = loadVoices;
    }
  }

  function pickVoice(langPref) {
    if (!voices.length && synth) loadVoices();
    const target = langPref || (window.Store ? Store.getState().prefs.accent : 'en-GB');
    const langLower = target.toLowerCase();
    const baseLang = langLower.split('-')[0];

    // Prefer natural / neural / Google / Microsoft voices
    const candidates = voices.filter((v) => (v.lang || '').toLowerCase().startsWith(langLower));
    const fallback = voices.filter((v) => (v.lang || '').toLowerCase().startsWith(baseLang));
    const pool = candidates.length ? candidates : fallback;
    if (!pool.length) return null;

    const score = (v) => {
      const n = (v.name || '').toLowerCase();
      let s = 0;
      if (n.includes('natural') || n.includes('neural') || n.includes('online')) s += 5;
      if (n.includes('google')) s += 4;
      if (n.includes('microsoft')) s += 3;
      if (n.includes('libby') || n.includes('sonia') || n.includes('ryan') || n.includes('aria') || n.includes('guy')) s += 3;
      if (v.localService) s += 1;
      return s;
    };
    return [...pool].sort((a, b) => score(b) - score(a))[0];
  }

  function cleanForSpeech(text) {
    return (text || '')
      .replace(/\/[^/]+\//g, '') // strip IPA
      .replace(/\s*\([^)]*\)/g, '') // strip parenthetical hints like (something)
      .replace(/\s*\/\s*/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function speak(text, opts = {}) {
    return new Promise((resolve) => {
      if (!synth) {
        resolve(false);
        return;
      }
      const cleaned = opts.raw ? text : cleanForSpeech(text);
      if (!cleaned) { resolve(false); return; }

      try { synth.cancel(); } catch (_) {}

      const u = new SpeechSynthesisUtterance(cleaned);
      const lang = opts.lang || (window.Store ? Store.getState().prefs.accent : 'en-GB');
      u.lang = lang;
      u.rate = opts.rate || (window.Store ? Store.getState().prefs.rate : 0.95);
      const v = pickVoice(lang);
      if (v) u.voice = v;

      u.onend = () => resolve(true);
      u.onerror = () => resolve(false);
      synth.speak(u);
    });
  }

  function stop() {
    if (synth) {
      try { synth.cancel(); } catch (_) {}
    }
  }

  window.Speech = {
    isSupported: () => Boolean(synth),
    speak,
    stop,
    cleanForSpeech
  };
})();
