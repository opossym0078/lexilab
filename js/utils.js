// LexiLab Shared Utilities: Text/Answer Helpers, Memoized Quiz & Cloze Engine, Lifecycle & Key Handling
(function () {
  const SPEAKER_SVG = '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>';
  const CHECK_SVG = '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>';

  const esc = (s) => String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const shuffle = (arr) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  function normalizeEn(str) {
    return (str || '')
      .toLowerCase()
      .replace(/[’'`]/g, "'")
      .replace(/—|–/g, '-')
      .replace(/[.,!?;:"()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchAnswer(input, target, fullEn) {
    const u = normalizeEn(input);
    if (!u) return false;
    const variants = new Set();
    const addVariants = (raw) => {
      if (!raw) return;
      const n = normalizeEn(raw);
      variants.add(n);
      variants.add(n.replace(/^to\s+/, ''));
      variants.add(n.replace(/ise\b/g, 'ize'));
      variants.add(n.replace(/ize\b/g, 'ise'));
      variants.add(n.replace(/ised\b/g, 'ized'));
      variants.add(n.replace(/ized\b/g, 'ised'));
      variants.add(n.replace(/our\b/g, 'or'));
      variants.add(n.replace(/sceptical/g, 'skeptical'));
      variants.add(n.replace(/skeptical/g, 'sceptical'));
    };
    addVariants(target);
    if (fullEn) {
      fullEn.split('/').forEach((p) => addVariants(p.replace(/\([^)]*\)/g, '')));
    }
    return variants.has(u);
  }

  function highlightInSentence(sentence, target) {
    if (!sentence || !target) return esc(sentence || '');
    const escapedTarget = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(${escapedTarget})`, 'i');
    if (!re.test(sentence)) return esc(sentence);
    return esc(sentence).replace(
      new RegExp(`(${esc(target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'i'),
      '<mark>$1</mark>'
    );
  }

  function getDeckTitle(deckId) {
    const d = window.Store ? Store.getAllDecks().find((x) => x.id === deckId) : null;
    return d ? d.short : deckId;
  }

  function isModalOpen() {
    const mb = document.getElementById('modalBackdrop');
    return Boolean(mb && !mb.classList.contains('hidden'));
  }

  function shouldIgnoreKey(e) {
    if (isModalOpen()) return true;
    if (e.ctrlKey || e.metaKey || e.altKey) return true;
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return true;
    return false;
  }

  function syncChrome(opts) {
    if (window.App && typeof window.App.updateStudyChrome === 'function') {
      window.App.updateStudyChrome(opts);
    }
  }

  function formatScoreMeta(ok, wrong, combo = 0) {
    let html = `<span class="meta-ok" title="Верно">✓ ${ok}</span><span class="meta-sep">·</span><span class="meta-bad" title="Неверно">✕ ${wrong}</span>`;
    if (combo >= 2) {
      html += `<span class="meta-sep">·</span><span class="meta-combo" title="Серия">🔥×${combo}</span>`;
    }
    return html;
  }

  function formatDurationMMSS(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const rem = String(s % 60).padStart(2, '0');
    return `${m}:${rem}`;
  }

  function playFx(kind, arg) {
    if (window.Fx && typeof window.Fx[kind] === 'function') {
      window.Fx[kind](arg);
    }
  }

  function hideDrawer() {
    if (window.App && typeof window.App.hideCheckDrawer === 'function') {
      window.App.hideCheckDrawer();
    }
  }

  function showDrawer(cfg) {
    if (window.App && typeof window.App.showCheckDrawer === 'function') {
      window.App.showCheckDrawer(cfg);
    }
  }

  function isDrawerOpen() {
    return Boolean(window.App && typeof window.App.isDrawerOpen === 'function' && window.App.isDrawerOpen());
  }

  // Centralized mode lifecycle & single keydown listener
  let activeCleanup = null;
  let activeCleanupMode = null;
  let activeKeyHandler = null;

  window.addEventListener('keydown', (e) => {
    if (typeof activeKeyHandler === 'function') {
      activeKeyHandler(e);
    }
  });

  function setKeyHandler(fn) {
    activeKeyHandler = typeof fn === 'function' ? fn : null;
  }

  function clearKeyHandler() {
    activeKeyHandler = null;
  }

  function setCleanup(modeKey, fn) {
    if (activeCleanup && activeCleanupMode !== modeKey) {
      try { activeCleanup(); } catch (_) {}
      activeKeyHandler = null;
    }
    activeCleanupMode = modeKey;
    activeCleanup = fn;
  }

  function cleanup() {
    if (activeCleanup) {
      try { activeCleanup(); } catch (_) {}
    }
    activeCleanup = null;
    activeCleanupMode = null;
    activeKeyHandler = null;
  }

  function pickDirection(prefDir) {
    if (prefDir === 'mixed') return Math.random() < 0.5 ? 'en-ru' : 'ru-en';
    return prefDir || 'en-ru';
  }

  function hasCloze(c) {
    return Boolean(c && c.example && c.cloze && c.example.toLowerCase().includes(c.cloze.toLowerCase()));
  }

  function cleanRuForQuiz(ru) {
    const raw = (ru || '').trim();
    if (!raw) return '';
    // Strip parenthetical English hints / grammar notes (>=3 chars inside parens), preserving short markers like требовал(а)
    let s = raw.replace(/\s*\([^)]{3,}\)/g, '');
    s = s.replace(/\s+/g, ' ').replace(/^[\s,;:\-—]+|[\s,;:\-—]+$/g, '').trim();
    return s || raw;
  }

  function shortRuForTile(ru) {
    const cleaned = cleanRuForQuiz(ru);
    if (cleaned.length <= 34) return cleaned;
    const semi = cleaned.split(';')[0].trim();
    if (semi.length >= 4 && semi.length <= 36) return semi;
    const parts = cleaned.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1) {
      let acc = parts[0];
      for (let i = 1; i < parts.length; i++) {
        if ((acc + ', ' + parts[i]).length <= 34) acc += ', ' + parts[i];
        else break;
      }
      if (acc.length <= 36) return acc;
    }
    return cleaned.slice(0, 32).replace(/[,\s;]+$/, '') + '…';
  }

  const RU_STOP = new Set([
    'быть', 'этот', 'через', 'после', 'очень', 'всего', 'более', 'менее', 'один', 'двое',
    'двух', 'свой', 'свои', 'кого', 'чего', 'либо', 'нибудь', 'между', 'перед', 'если',
    'когда', 'чтобы', 'такой', 'всех', 'реакция', 'реакцию', 'реакции', 'раствор', 'раствора',
    'суффикс', 'чувство', 'чувством', 'время', 'также', 'того', 'этого'
  ]);

  function ruStems(str) {
    const out = new Set();
    const words = (str || '').toLowerCase().match(/[а-яё]{4,}/g) || [];
    for (const w of words) {
      if (RU_STOP.has(w)) continue;
      out.add(w.slice(0, Math.min(w.length, 5)));
    }
    return out;
  }

  function sharesRuMeaning(ruA, ruB) {
    const a = ruStems(ruA);
    const b = ruStems(ruB);
    for (const s of a) {
      if (b.has(s)) return true;
    }
    return false;
  }

  function sharesStemSets(stemsA, stemsB) {
    for (const s of stemsA) {
      if (stemsB.has(s)) return true;
    }
    return false;
  }

  function getMorphProfile(str, isRu) {
    const s = (str || '').trim().toLowerCase();
    const words = s.split(/\s+/).filter(Boolean).length;
    const slashes = (s.match(/\//g) || []).length;
    const hasVs = /\bvs\b/.test(s);
    if (isRu) {
      const first = (s.match(/[а-яё]+/) || [''])[0];
      return {
        len: s.length,
        words,
        slashes,
        hasVs,
        isInf: /(ть|ться|ти|чь)$/.test(first),
        isPast: /(л|ла|ло|ли|лся|лась|лось)$/.test(first),
        isAdv: /(о|е|ски|и)$/.test(first) && words <= 2,
        isPart: /(ющий|ащий|ящий|вший|нный|тый)$/.test(first),
        prefix3: first.slice(0, 3)
      };
    }
    const clean = s.replace(/^to\s+/, '');
    return {
      len: s.length,
      words,
      slashes,
      hasVs,
      startsTo: /^to\s+/.test(s),
      endsEd: /ed\b/.test(clean),
      endsIng: /ing\b/.test(clean),
      endsLy: /ly\b/.test(clean),
      endsS: /s\b/.test(clean) && !/ss\b/.test(clean),
      prefix3: clean.slice(0, 3),
      firstChar: clean[0] || ''
    };
  }

  function posCompatible(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    const pairs = new Set(['verb:phrasal', 'phrasal:verb', 'idiom:phrase', 'phrase:idiom', 'chem:phrase', 'phrase:chem']);
    return pairs.has(`${a}:${b}`);
  }

  // Memoized card metadata for fast quiz & cloze distractor scoring
  const cardMetaCache = new WeakMap();
  function getCardMeta(card) {
    if (!card || typeof card !== 'object') return null;
    const key = `${card.en || ''}\u0000${card.ru || ''}\u0000${card.cloze || ''}`;
    const cached = cardMetaCache.get(card);
    if (cached && cached.key === key) return cached;

    const ruClean = cleanRuForQuiz(card.ru);
    const enStr = card.en || '';
    const clozeStr = card.cloze || enStr;
    const meta = {
      key,
      ruClean,
      ruLower: ruClean.toLowerCase(),
      ruStems: ruStems(ruClean),
      morphRu: getMorphProfile(ruClean, true),
      enLower: enStr.trim().toLowerCase(),
      morphEn: getMorphProfile(enStr, false),
      clozeTarget: clozeStr,
      clozeNorm: normalizeEn(clozeStr),
      morphCloze: getMorphProfile(clozeStr, false)
    };
    cardMetaCache.set(card, meta);
    return meta;
  }

  function scoreQuizCandidate(card, metaA, cand, dir) {
    if (!cand || cand.id === card.id) return -1;
    const isEnPrompt = dir === 'en-ru';
    const metaB = getCardMeta(cand);
    const cardText = isEnPrompt ? metaA.ruClean : (card.en || '');
    const candText = isEnPrompt ? metaB.ruClean : (cand.en || '');
    if (!cardText || !candText) return -1;
    if (isEnPrompt ? metaA.ruLower === metaB.ruLower : metaA.enLower === metaB.enLower) return -1;

    // Anti-synonym guard so two options are never both right
    if (sharesStemSets(metaA.ruStems, metaB.ruStems)) return -1;

    let score = 0;
    if (card.pos && cand.pos === card.pos) score += 40;
    else if (posCompatible(card.pos, cand.pos)) score += 18;

    if (card.section && cand.section === card.section) score += 24;
    if (card.deck && cand.deck === card.deck) score += 12;

    const pA = isEnPrompt ? metaA.morphRu : metaA.morphEn;
    const pB = isEnPrompt ? metaB.morphRu : metaB.morphEn;

    if (pA.slashes === pB.slashes) score += pA.slashes > 0 ? 22 : 6;
    else score -= 18;

    if (pA.hasVs === pB.hasVs) score += pA.hasVs ? 22 : 0;
    else score -= 24;

    if (isEnPrompt) {
      if (pA.isInf === pB.isInf) score += 10;
      if (pA.isPast === pB.isPast) score += 10;
      if (pA.isPart === pB.isPart) score += 8;
    } else {
      if (pA.startsTo === pB.startsTo) score += 12;
      if (pA.endsEd === pB.endsEd) score += 10;
      if (pA.endsIng === pB.endsIng) score += 10;
      if (pA.endsLy === pB.endsLy) score += 10;
      if (pA.firstChar && pA.firstChar === pB.firstChar) score += 5;
      if (pA.prefix3 && pA.prefix3 === pB.prefix3) score += 6;
    }

    const lenDiff = Math.abs(pA.len - pB.len);
    const wordDiff = Math.abs(pA.words - pB.words);
    score += Math.max(0, 15 - Math.round(lenDiff * 0.4 + wordDiff * 3));
    return score;
  }

  const RECENT_DIST_KEY = 'lexilab_recent_dist_v1';
  let recentDistCache = null;
  let recentDistTimer = null;

  function loadRecentDist() {
    if (recentDistCache) return recentDistCache;
    recentDistCache = {};
    try {
      const raw = localStorage.getItem(RECENT_DIST_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') recentDistCache = parsed;
      }
    } catch (_) {}
    return recentDistCache;
  }

  function flushRecentDist() {
    if (recentDistTimer) {
      clearTimeout(recentDistTimer);
      recentDistTimer = null;
    }
    if (!recentDistCache) return;
    try {
      const keys = Object.keys(recentDistCache);
      if (keys.length > 900) {
        for (const k of keys.slice(0, keys.length - 700)) {
          delete recentDistCache[k];
        }
      }
      localStorage.setItem(RECENT_DIST_KEY, JSON.stringify(recentDistCache));
    } catch (_) {}
  }

  function scheduleSaveRecentDist() {
    if (recentDistTimer) return;
    recentDistTimer = setTimeout(flushRecentDist, 1500);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushRecentDist();
  });
  window.addEventListener('pagehide', flushRecentDist);

  function getRecentDistractors(cardId, dir) {
    if (!cardId) return [];
    const store = loadRecentDist();
    const arr = store[`${cardId}:${dir}`];
    return Array.isArray(arr) ? arr : [];
  }

  function recordRecentDistractors(cardId, dir, picked, normFn) {
    if (!cardId || !Array.isArray(picked) || !picked.length) return;
    const store = loadRecentDist();
    const key = `${cardId}:${dir}`;
    const prev = Array.isArray(store[key]) ? store[key] : [];
    const added = picked.map((v) => normFn(v)).filter(Boolean);
    store[key] = [...prev.filter((x) => !added.includes(x)), ...added].slice(-6);
    scheduleSaveRecentDist();
  }

  function splitFreshRecent(items, getVal, normFn, recentList) {
    const recentOrder = new Map();
    recentList.forEach((k, idx) => recentOrder.set(k, idx));
    const fresh = [];
    const recent = [];
    for (const item of items) {
      const k = normFn(getVal(item));
      if (!k) continue;
      if (recentOrder.has(k)) recent.push({ item, age: recentOrder.get(k) });
      else fresh.push(item);
    }
    recent.sort((a, b) => a.age - b.age);
    return { fresh, recent: recent.map((x) => x.item) };
  }

  function buildQuizOptions(card, allCards, dir = 'en-ru') {
    const isEnPrompt = dir === 'en-ru';
    const metaA = getCardMeta(card);
    const answer = isEnPrompt ? metaA.ruClean : (card.en || '');
    const normFn = (s) => (isEnPrompt ? (s || '').trim().toLowerCase() : normalizeEn(s));
    const seen = new Set([normFn(answer)]);

    const rankedPool = [];
    for (const cand of allCards) {
      const s = scoreQuizCandidate(card, metaA, cand, dir);
      if (s >= 0) {
        const val = isEnPrompt ? getCardMeta(cand).ruClean : cand.en;
        rankedPool.push({ val, score: s });
      }
    }
    rankedPool.sort((a, b) => b.score - a.score);

    const curatedMap = isEnPrompt ? (window.VOCAB_DISTRACTORS || {}) : (window.VOCAB_EN_DISTRACTORS || {});
    const curatedRaw = Array.isArray(curatedMap[card.id]) ? curatedMap[card.id] : [];
    const curatedNorms = new Set(curatedRaw.map(normFn));

    const siblingThreshold = isEnPrompt ? 76 : 72;
    const topSiblings = [];
    const sibSeen = new Set(seen);
    for (const x of rankedPool) {
      if (x.score < siblingThreshold) break;
      const k = normFn(x.val);
      if (k && !sibSeen.has(k) && !curatedNorms.has(k)) {
        sibSeen.add(k);
        topSiblings.push(x.val);
        if (topSiblings.length === 8) break;
      }
    }

    const recentList = getRecentDistractors(card.id, dir);
    const curSplit = splitFreshRecent(curatedRaw, (x) => x, normFn, recentList);
    const sibSplit = splitFreshRecent(topSiblings, (x) => x, normFn, recentList);

    const distractors = [];
    const chosenRuStems = new Set();
    const canAdd = (val, checkRuOverlap = false) => {
      const k = normFn(val);
      if (!k || seen.has(k)) return false;
      if (checkRuOverlap && isEnPrompt) {
        for (const st of ruStems(val)) {
          if (chosenRuStems.has(st)) return false;
        }
      }
      return true;
    };
    const pushVal = (val) => {
      seen.add(normFn(val));
      if (isEnPrompt) {
        for (const st of ruStems(val)) chosenRuStems.add(st);
      }
      distractors.push(val);
    };

    const freshSibs = shuffle(sibSplit.fresh);
    const freshCur = shuffle(curSplit.fresh);

    let siblingQuota = 0;
    if (freshSibs.length >= 2) {
      const r = Math.random();
      siblingQuota = r < 0.2 ? 2 : (r < 0.75 ? 1 : 0);
    } else if (freshSibs.length === 1) {
      siblingQuota = Math.random() < 0.6 ? 1 : 0;
    }

    for (const s of freshSibs) {
      if (distractors.length >= siblingQuota) break;
      if (canAdd(s, true)) pushVal(s);
    }

    for (const d of freshCur) {
      if (distractors.length === 3) break;
      if (canAdd(d, true)) pushVal(d);
    }
    for (const d of freshCur) {
      if (distractors.length === 3) break;
      if (canAdd(d, false)) pushVal(d);
    }

    const fallbacks = [
      ...freshSibs,
      ...curSplit.recent,
      ...sibSplit.recent,
      ...shuffle(rankedPool.slice(0, 10)).map((x) => x.val),
      ...rankedPool.slice(10).map((x) => x.val)
    ];
    for (const val of fallbacks) {
      if (distractors.length === 3) break;
      if (canAdd(val, false)) pushVal(val);
    }

    recordRecentDistractors(card.id, dir, distractors, normFn);

    return {
      answer,
      options: shuffle([answer, ...distractors])
    };
  }

  function buildClozeOptions(card, allCards) {
    const metaA = getCardMeta(card);
    const target = metaA.clozeTarget;
    const profA = metaA.morphCloze;
    const targetWords = profA.words;
    const seen = new Set([metaA.clozeNorm]);

    const scored = [];
    for (const c of allCards) {
      if (c.id === card.id) continue;
      const metaB = getCardMeta(c);
      const val = metaB.clozeTarget;
      const norm = metaB.clozeNorm;
      if (!val || !norm || seen.has(norm)) continue;
      if (sharesStemSets(metaA.ruStems, metaB.ruStems)) continue;

      const profB = metaB.morphCloze;
      let s = 0;
      if (card.pos && c.pos === card.pos) s += 36;
      else if (posCompatible(card.pos, c.pos)) s += 16;

      if (profB.words === targetWords) s += 24;
      else s -= Math.abs(profB.words - targetWords) * 10;

      if (card.deck && c.deck === card.deck) s += 14;
      if (card.section && c.section === card.section) s += 16;
      if (profA.endsEd === profB.endsEd) s += 10;
      if (profA.endsIng === profB.endsIng) s += 10;
      if (profA.endsLy === profB.endsLy) s += 10;
      if (profA.endsS === profB.endsS) s += 8;
      if (profA.firstChar && profA.firstChar === profB.firstChar) s += 4;
      if (profA.prefix3 && profA.prefix3 === profB.prefix3) s += 5;
      s += Math.max(0, 14 - Math.round(Math.abs(profA.len - profB.len) * 0.6));
      scored.push({ val, s });
    }
    scored.sort((a, b) => b.s - a.s);

    const baseEn = (card.en || '').replace(/\([^)]*\)/g, '').trim();
    const profBase = getMorphProfile(baseEn, false);
    const clozeMatchesBase =
      metaA.clozeNorm === normalizeEn(baseEn) ||
      (profA.words === profBase.words &&
        profA.endsEd === profBase.endsEd &&
        profA.endsIng === profBase.endsIng &&
        profA.endsLy === profBase.endsLy &&
        profA.endsS === profBase.endsS);

    const enCuratedMap = window.VOCAB_EN_DISTRACTORS || {};
    const targetStartsUpper = /^[A-Z]/.test(target.trim());
    const curatedPool = [];
    if (clozeMatchesBase && Array.isArray(enCuratedMap[card.id])) {
      for (const rawOpt of enCuratedMap[card.id]) {
        let cleaned = (rawOpt || '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
        if (!cleaned) continue;
        if (targetStartsUpper && /^[a-z]/.test(cleaned)) {
          cleaned = cleaned[0].toUpperCase() + cleaned.slice(1);
        }
        curatedPool.push(cleaned);
      }
    }

    const recentList = getRecentDistractors(card.id, 'cloze');
    const topNeighborVals = scored.slice(0, 12).map((x) => x.val);
    const neighSplit = splitFreshRecent(topNeighborVals, (x) => x, normalizeEn, recentList);
    const curSplit = splitFreshRecent(curatedPool, (x) => x, normalizeEn, recentList);

    const freshNeighbors = shuffle(neighSplit.fresh);
    const freshCurated = shuffle(curSplit.fresh);

    const distractors = [];
    const pushIfNew = (val) => {
      const norm = normalizeEn(val);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        distractors.push(val);
        return true;
      }
      return false;
    };

    if (freshCurated.length) {
      const nQuota = freshNeighbors.length ? (Math.random() < 0.65 ? 1 : 2) : 0;
      for (const v of freshNeighbors) {
        if (distractors.length >= nQuota) break;
        pushIfNew(v);
      }
      for (const v of freshCurated) {
        if (distractors.length === 3) break;
        pushIfNew(v);
      }
    }

    const fallbackOrder = [
      ...freshNeighbors,
      ...curSplit.recent,
      ...neighSplit.recent,
      ...scored.slice(12).map((x) => x.val)
    ];
    for (const v of fallbackOrder) {
      if (distractors.length === 3) break;
      pushIfNew(v);
    }

    recordRecentDistractors(card.id, 'cloze', distractors, normalizeEn);
    return shuffle([target, ...distractors]);
  }

  function maskHint(target, level) {
    if (level <= 0) return '';
    return target.split(' ').map((word) => {
      if (word.length <= 2) return word[0] + '_'.repeat(Math.max(0, word.length - 1));
      const reveal = level === 1 ? 1 : Math.ceil(word.length / 2);
      return word.slice(0, reveal) + '·'.repeat(word.length - reveal);
    }).join(' ');
  }

  function preloadAround(queue, idx) {
    if (!window.Speech || typeof Speech.preload !== 'function' || !Array.isArray(queue)) return;
    if (queue[idx]) Speech.preload(queue[idx]);
    if (queue[idx + 1]) Speech.preload(queue[idx + 1]);
  }

  function speakEnOption(opt, card) {
    if (!opt || !window.Speech) return;
    const opts = (card && normalizeEn(opt) === normalizeEn(card.en))
      ? { cardId: card.id, kind: 'word' }
      : { kind: 'word' };
    Speech.speak(opt, opts);
  }

  window.LexiUtils = {
    SPEAKER_SVG,
    CHECK_SVG,
    esc,
    shuffle,
    normalizeEn,
    matchAnswer,
    highlightInSentence,
    cleanRuForQuiz,
    ruStems,
    sharesRuMeaning,
    getMorphProfile,
    posCompatible,
    maskHint,
    shortRuForTile,
    formatScoreMeta,
    formatDurationMMSS,
    pickDirection,
    hasCloze,
    getDeckTitle,
    isModalOpen,
    shouldIgnoreKey,
    playFx,
    syncChrome,
    hideDrawer,
    showDrawer,
    isDrawerOpen,
    preloadAround,
    speakEnOption,
    buildQuizOptions,
    buildClozeOptions,
    setCleanup,
    cleanup,
    setKeyHandler,
    clearKeyHandler,
    _flushRecentDist: flushRecentDist
  };
})();
