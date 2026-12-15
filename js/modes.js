// LexiLab: All 6 Training Modes (Quick Sprint + 5 Core Modes)
(function () {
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
    const d = Store.getAllDecks().find((x) => x.id === deckId);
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

  // Cleanup hook when leaving a view (only runs when switching away to a DIFFERENT mode)
  let activeCleanup = null;
  let activeCleanupMode = null;
  function setCleanup(modeKey, fn) {
    if (activeCleanup && activeCleanupMode !== modeKey) {
      try { activeCleanup(); } catch (_) {}
    }
    activeCleanupMode = modeKey;
    activeCleanup = fn;
  }

  function pickDirection(prefDir) {
    if (prefDir === 'mixed') return Math.random() < 0.5 ? 'en-ru' : 'ru-en';
    return prefDir || 'en-ru';
  }

  function cleanRuForQuiz(ru) {
    const raw = (ru || '').trim();
    if (!raw) return '';
    // Strip parenthetical English hints / grammar notes (>=3 chars inside parens), preserving short markers like требовал(а)
    let s = raw.replace(/\s*\([^)]{3,}\)/g, '');
    s = s.replace(/\s+/g, ' ').replace(/^[\s,;:\-—]+|[\s,;:\-—]+$/g, '').trim();
    return s || raw;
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

  function scoreQuizCandidate(card, cand, dir) {
    if (!cand || cand.id === card.id) return -1;
    const isEnPrompt = dir === 'en-ru';
    const cardText = isEnPrompt ? cleanRuForQuiz(card.ru) : (card.en || '');
    const candText = isEnPrompt ? cleanRuForQuiz(cand.ru) : (cand.en || '');
    if (!cardText || !candText) return -1;
    if (cardText.trim().toLowerCase() === candText.trim().toLowerCase()) return -1;

    // Anti-synonym guard so two options are never both right
    if (sharesRuMeaning(cleanRuForQuiz(card.ru), cleanRuForQuiz(cand.ru))) return -1;

    let score = 0;
    if (card.pos && cand.pos === card.pos) score += 40;
    else if (posCompatible(card.pos, cand.pos)) score += 18;

    if (card.section && cand.section === card.section) score += 24;
    if (card.deck && cand.deck === card.deck) score += 12;

    const pA = getMorphProfile(cardText, isEnPrompt);
    const pB = getMorphProfile(candText, isEnPrompt);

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

  function saveRecentDist() {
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
    const next = [...prev.filter((x) => !added.includes(x)), ...added].slice(-6);
    store[key] = next;
    saveRecentDist();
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
    const answer = isEnPrompt ? cleanRuForQuiz(card.ru) : (card.en || '');
    const normFn = (s) => (isEnPrompt ? (s || '').trim().toLowerCase() : normalizeEn(s));
    const seen = new Set([normFn(answer)]);

    const rankedPool = [];
    for (const cand of allCards) {
      const s = scoreQuizCandidate(card, cand, dir);
      if (s >= 0) {
        const val = isEnPrompt ? cleanRuForQuiz(cand.ru) : cand.en;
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

    // Prefer fresh curated without overlapping Russian stems among options, then allow any fresh curated
    for (const d of freshCur) {
      if (distractors.length === 3) break;
      if (canAdd(d, true)) pushVal(d);
    }
    for (const d of freshCur) {
      if (distractors.length === 3) break;
      if (canAdd(d, false)) pushVal(d);
    }

    // Fallback cascade: remaining fresh siblings -> oldest recent curated -> oldest recent siblings -> full ranked pool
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

  function preloadAround(queue, idx) {
    if (!window.Speech || typeof Speech.preload !== 'function' || !Array.isArray(queue)) return;
    if (queue[idx]) Speech.preload(queue[idx]);
    if (queue[idx + 1]) Speech.preload(queue[idx + 1]);
  }

  function speakEnOption(opt, card) {
    if (!opt) return;
    const opts = (card && normalizeEn(opt) === normalizeEn(card.en))
      ? { cardId: card.id, kind: 'word' }
      : { kind: 'word' };
    Speech.speak(opt, opts);
  }

  const SPEAKER_SVG = '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>';
  const CHECK_SVG = '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>';

  // =========================================================================
  // NEW MODE: QUICK SPRINT
  // =========================================================================
  const spqState = {
    deckKey: '',
    queue: [],
    idx: 0,
    score: 0,
    answeredCount: 0,
    combo: 0,
    answered: false,
    isCorrect: false,
    picked: '',
    answerVal: '',
    options: [],
    resolvedDir: 'en-ru',
    autoTimer: null
  };

  function clearSprintTimer() {
    if (spqState.autoTimer) {
      clearTimeout(spqState.autoTimer);
      spqState.autoTimer = null;
    }
  }

  function buildSprintQueue(deckId) {
    const cards = Store.getStudyCards(deckId);
    const srs = Store.getState().srs;
    const now = Date.now();
    const due = shuffle(cards.filter((c) => srs[c.id] && srs[c.id].due <= now));
    const fresh = shuffle(cards.filter((c) => !srs[c.id]));
    const rest = shuffle(cards.filter((c) => srs[c.id] && srs[c.id].due > now));
    return [...due, ...fresh, ...rest];
  }

  function renderSprint(root, deckId, forceReset = false) {
    setCleanup('sprint', () => {
      clearSprintTimer();
      hideDrawer();
      Speech.stop();
      window.onkeydown = null;
    });

    const prefs = Store.getState().prefs;
    if (forceReset || spqState.deckKey !== deckId || spqState.queue.length === 0) {
      clearSprintTimer();
      hideDrawer();
      spqState.deckKey = deckId;
      spqState.queue = buildSprintQueue(deckId);
      spqState.idx = 0;
      spqState.score = 0;
      spqState.answeredCount = 0;
      spqState.combo = 0;
      spqState.answered = false;
      spqState.isCorrect = false;
      spqState.picked = '';
      spqState.resolvedDir = pickDirection(prefs.sprintDir);
      if (spqState.queue[0]) {
        const built = buildQuizOptions(spqState.queue[0], Store.getAllCards(), spqState.resolvedDir);
        spqState.answerVal = built.answer;
        spqState.options = built.options;
      } else {
        spqState.answerVal = '';
        spqState.options = [];
      }
    }

    const total = spqState.queue.length;
    const card = spqState.queue[spqState.idx];
    preloadAround(spqState.queue, spqState.idx);

    const settingsHtml = `
      <div class="pop-row">
        <span class="pop-label">Направление</span>
        <div class="segmented" id="spqDirSeg">
          <button class="seg-btn ${prefs.sprintDir === 'en-ru' ? 'active' : ''}" data-sdir="en-ru">EN → RU</button>
          <button class="seg-btn ${prefs.sprintDir === 'ru-en' ? 'active' : ''}" data-sdir="ru-en">RU → EN</button>
          <button class="seg-btn ${prefs.sprintDir === 'mixed' ? 'active' : ''}" data-sdir="mixed">Микс</button>
        </div>
      </div>
      <label class="pop-switch">
        <span>Автопереход при верном ответе</span>
        <input type="checkbox" id="spqAutoNextToggle" ${prefs.sprintAutoNext !== false ? 'checked' : ''} />
      </label>
    `;

    const bindSettings = (popEl) => {
      popEl.querySelectorAll('#spqDirSeg .seg-btn').forEach((b) => {
        b.addEventListener('click', () => {
          Store.setPref('sprintDir', b.dataset.sdir);
          if (!spqState.answered && card) {
            spqState.resolvedDir = pickDirection(b.dataset.sdir);
            const built = buildQuizOptions(card, Store.getAllCards(), spqState.resolvedDir);
            spqState.answerVal = built.answer;
            spqState.options = built.options;
          }
          renderSprint(root, deckId, false);
        });
      });
      popEl.querySelector('#spqAutoNextToggle')?.addEventListener('change', (e) => {
        Store.setPref('sprintAutoNext', e.target.checked);
      });
    };

    const pct = total ? Math.round((spqState.idx / total) * 100) : 0;
    const isCombo = spqState.combo >= 2;
    const wrongCount = Math.max(0, spqState.answeredCount - spqState.score);
    syncChrome({
      progressPct: card ? pct : 100,
      metaHtml: formatScoreMeta(spqState.score, wrongCount, spqState.combo),
      isCombo,
      comboCount: spqState.combo,
      settingsHtml,
      bindSettings
    });

    if (!card) {
      if (total === 0) {
        root.innerHTML = `
          <div class="quiz-card" style="text-align:center; padding:38px 22px;">
            <span class="badge known" style="margin-bottom:10px;">Всё знакомо</span>
            <h2 style="margin:0 0 8px;">Все слова в этой колоде отмечены как знакомые</h2>
            <p style="color:var(--text-muted); margin:0 0 20px;">Выбери другую колоду сверху или верни слова в словаре.</p>
            <button class="btn primary" id="spqOpenDict">Открыть словарь</button>
          </div>
        `;
        root.querySelector('#spqOpenDict')?.addEventListener('click', () => App.navigate('dictionary'));
        return;
      }
      const accuracy = spqState.answeredCount ? Math.round((spqState.score / spqState.answeredCount) * 100) : 100;
      root.innerHTML = `
        <div class="quiz-card" style="text-align:center; padding:38px 22px;">
          <span class="badge success" style="margin-bottom:10px;">Раунд пройден</span>
          <h2 style="margin:0 0 8px;">Быстрый спринт завершён!</h2>
          <p style="color:var(--text-muted); margin:0 0 20px;">
            Точность: <strong>${spqState.score} из ${spqState.answeredCount}</strong> (${accuracy}%) · Лучшая серия в системе: <strong>${Store.getState().stats.bestCombo || 0}</strong>
          </p>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            <button class="btn primary" id="spqRestart">Новый спринт</button>
            <button class="btn tinted" id="spqToCards">Карточки SRS</button>
          </div>
        </div>
      `;
      root.querySelector('#spqRestart')?.addEventListener('click', () => renderSprint(root, deckId, true));
      root.querySelector('#spqToCards')?.addEventListener('click', () => App.navigate('flashcards', { deck: deckId }));
      return;
    }

    const dir = spqState.resolvedDir;
    const expectedAnswer = spqState.answerVal || (dir === 'en-ru' ? cleanRuForQuiz(card.ru) : card.en);

    root.innerHTML = `
      <div class="quiz-card">
        <div class="card-top-row">
          <div class="card-top-badges">
            <span class="badge primary">${esc(getDeckTitle(card.deck))}</span>
          </div>
          <button class="btn sm known-btn" id="spqKnownBtn" title="Отметить как знакомое — убрать из тренировок">${CHECK_SVG} Знаю</button>
        </div>

        <div class="sprint-prompt">
          ${dir === 'en-ru' ? `
            <h2 class="fc-word">${esc(card.en)}</h2>
            ${card.ipa ? `<div class="fc-ipa">${esc(card.ipa)}</div>` : ''}
            <div class="fc-audio-row">
              <button class="btn sm subtle" id="spqSpeak">${SPEAKER_SVG} Озвучить</button>
            </div>
          ` : `
            <div style="font-size:12.5px; color:var(--text-soft); margin-bottom:6px;">Выбери точный английский перевод:</div>
            <h2 class="fc-word" style="font-size:clamp(21px, 3.2vw, 27px);">${esc(cleanRuForQuiz(card.ru))}</h2>
          `}
        </div>

        <div class="options-grid">
          ${spqState.options.map((opt, i) => {
            let cls = 'opt-btn';
            if (spqState.answered) {
              if (opt === expectedAnswer) cls += ' correct';
              else if (opt === spqState.picked) cls += ' wrong';
              if (dir === 'ru-en') cls += ' opt-answered';
            }
            const disAttr = (spqState.answered && dir !== 'ru-en') ? 'disabled' : '';
            const titleAttr = (spqState.answered && dir === 'ru-en') ? 'title="Нажми, чтобы озвучить"' : '';
            return `<button class="${cls}" data-spqopt="${esc(opt)}" ${disAttr} ${titleAttr}>
              <span class="opt-key">${i + 1}</span>
              <span class="opt-text">${esc(opt)}</span>
            </button>`;
          }).join('')}
        </div>
      </div>
    `;

    const nextQ = () => {
      clearSprintTimer();
      hideDrawer();
      spqState.idx += 1;
      spqState.answered = false;
      spqState.isCorrect = false;
      spqState.picked = '';
      const nc = spqState.queue[spqState.idx];
      spqState.resolvedDir = pickDirection(Store.getState().prefs.sprintDir);
      if (nc) {
        const built = buildQuizOptions(nc, Store.getAllCards(), spqState.resolvedDir);
        spqState.answerVal = built.answer;
        spqState.options = built.options;
      } else {
        spqState.answerVal = '';
        spqState.options = [];
      }
      renderSprint(root, deckId, false);
    };

    const pickAnswer = (opt) => {
      if (spqState.answered) return;
      clearSprintTimer();
      if (dir === 'ru-en') speakEnOption(opt, card);
      spqState.picked = opt;
      spqState.isCorrect = opt === expectedAnswer;
      spqState.answered = true;
      spqState.answeredCount += 1;

      if (spqState.isCorrect) {
        spqState.score += 1;
        spqState.combo += 1;
        Store.updateBestCombo(spqState.combo);
        Store.recordActivity(true);
        if (spqState.combo > 0 && spqState.combo % 5 === 0) {
          playFx('milestone', spqState.combo);
          App.toast(`Отличная серия: ×${spqState.combo}!`);
        } else {
          playFx('ok', spqState.combo);
        }
        renderSprint(root, deckId, false);
        showDrawer({
          ok: true,
          title: spqState.combo >= 3 ? `Верно! Серия ×${spqState.combo}` : 'Верно!',
          detailHtml: `<div><strong>${esc(card.en)}</strong> ${card.ipa ? `<span class="dict-ipa">${esc(card.ipa)}</span>` : ''} — ${esc(card.ru)}</div>${card.example ? `<div style="margin-top:4px; font-size:13px; opacity:0.88;">${highlightInSentence(card.example, card.cloze || card.en)}</div>` : ''}${card.note ? `<div style="margin-top:3px; font-size:12px; opacity:0.85;">${esc(card.note)}</div>` : ''}`,
          audioText: card.example || card.en,
          audioOpts: card.example ? { cardId: card.id, kind: 'example', raw: true } : { cardId: card.id, kind: 'word' },
          onContinue: nextQ
        });
        if (Store.getState().prefs.sprintAutoNext !== false) {
          spqState.autoTimer = setTimeout(nextQ, dir === 'ru-en' ? 1100 : 900);
        }
      } else {
        spqState.combo = 0;
        playFx('bad');
        Store.rateCard(card.id, 1);
        renderSprint(root, deckId, false);
        showDrawer({
          ok: false,
          title: `Запомни: ${expectedAnswer}`,
          detailHtml: `<div><strong>${esc(card.en)}</strong> ${card.ipa ? `<span class="dict-ipa">${esc(card.ipa)}</span>` : ''} — ${esc(card.ru)}</div>${card.example ? `<div style="margin-top:4px; font-size:13px; opacity:0.88;">${highlightInSentence(card.example, card.cloze || card.en)}</div>` : ''}${card.note ? `<div style="margin-top:3px; font-size:12px; opacity:0.85;">${esc(card.note)}</div>` : ''}`,
          audioText: card.example || card.en,
          audioOpts: card.example ? { cardId: card.id, kind: 'example', raw: true } : { cardId: card.id, kind: 'word' },
          onContinue: nextQ
        });
      }
    };

    root.querySelector('#spqSpeak')?.addEventListener('click', () => Speech.speak(card.en, { cardId: card.id, kind: 'word' }));
    root.querySelector('#spqKnownBtn')?.addEventListener('click', () => {
      clearSprintTimer();
      hideDrawer();
      playFx('ok', spqState.combo);
      const idxBefore = spqState.idx;
      App.markKnownWithUndo(
        card,
        () => {
          spqState.queue.splice(idxBefore, 1);
          spqState.answered = false;
          spqState.isCorrect = false;
          spqState.picked = '';
          const nc = spqState.queue[spqState.idx];
          spqState.resolvedDir = pickDirection(Store.getState().prefs.sprintDir);
          if (nc) {
            const built = buildQuizOptions(nc, Store.getAllCards(), spqState.resolvedDir);
            spqState.answerVal = built.answer;
            spqState.options = built.options;
          } else {
            spqState.answerVal = '';
            spqState.options = [];
          }
          renderSprint(root, deckId, false);
        },
        () => {
          if (spqState.deckKey === deckId) {
            if (!spqState.queue.some((c) => c.id === card.id)) {
              spqState.queue.splice(Math.min(idxBefore, spqState.queue.length), 0, card);
            }
            spqState.idx = Math.min(idxBefore, Math.max(0, spqState.queue.length - 1));
            spqState.answered = false;
            spqState.isCorrect = false;
            spqState.picked = '';
            const restored = spqState.queue[spqState.idx];
            if (restored) {
              const built = buildQuizOptions(restored, Store.getAllCards(), spqState.resolvedDir);
              spqState.answerVal = built.answer;
              spqState.options = built.options;
            }
          }
          App.refreshCurrentView(false);
        }
      );
    });

    root.querySelectorAll('[data-spqopt]').forEach((b) => {
      b.addEventListener('click', () => {
        const opt = b.dataset.spqopt;
        if (spqState.answered) {
          if (dir === 'ru-en') {
            clearSprintTimer();
            speakEnOption(opt, card);
          }
          return;
        }
        pickAnswer(opt);
      });
    });

    window.onkeydown = (e) => {
      if (shouldIgnoreKey(e)) return;
      if (!spqState.answered && ['1', '2', '3', '4'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (spqState.options[idx] !== undefined) {
          e.preventDefault();
          pickAnswer(spqState.options[idx]);
        }
      } else if ((e.key.toLowerCase() === 'r' || e.key.toLowerCase() === 'a') && (dir === 'en-ru' || spqState.answered)) {
        Speech.speak(card.en, { cardId: card.id, kind: 'word' });
      } else if (spqState.answered && !isDrawerOpen() && (e.key === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        nextQ();
      }
    };
  }

  // =========================================================================
  // MODE 1: FLASHCARDS (3D FLIP + TOUCH SWIPE + SM-2)
  // =========================================================================
  const fcState = {
    scope: 'queue', // 'queue' | 'all' | 'hard'
    queue: [],
    idx: 0,
    flipped: false,
    resolvedDir: 'en-ru',
    typedVal: '',
    typedResult: null,
    doneCount: 0,
    correctCount: 0,
    wrongCount: 0,
    deckKey: ''
  };

  function buildFlashcardQueue(deckId, scope) {
    const cards = Store.getStudyCards(deckId);
    const srs = Store.getState().srs;
    const now = Date.now();

    if (scope === 'hard') {
      const hard = cards.filter((c) => srs[c.id] && (srs[c.id].lapses > 0 || srs[c.id].ease < 2.2));
      return shuffle(hard.length ? hard : cards.slice(0, 15));
    }
    if (scope === 'all') {
      return shuffle(cards);
    }
    const due = cards
      .filter((c) => srs[c.id] && srs[c.id].due <= now)
      .sort((a, b) => srs[a.id].due - srs[b.id].due);
    const fresh = shuffle(cards.filter((c) => !srs[c.id])).slice(0, 15);
    return [...due, ...fresh];
  }

  function renderFlashcards(root, deckId, forceReset = false) {
    setCleanup('flashcards', () => {
      Speech.stop();
      window.onkeydown = null;
    });

    const prefs = Store.getState().prefs;
    const key = `${deckId}::${fcState.scope}`;
    if (forceReset || fcState.deckKey !== key || fcState.queue.length === 0) {
      fcState.deckKey = key;
      fcState.queue = buildFlashcardQueue(deckId, fcState.scope);
      fcState.idx = 0;
      fcState.flipped = false;
      fcState.typedVal = '';
      fcState.typedResult = null;
      fcState.doneCount = 0;
      fcState.correctCount = 0;
      fcState.wrongCount = 0;
      fcState.resolvedDir = pickDirection(prefs.fcDirection);
    }

    const total = fcState.queue.length;
    const card = fcState.queue[fcState.idx];
    preloadAround(fcState.queue, fcState.idx);

    const settingsHtml = `
      <div class="pop-row">
        <span class="pop-label">Выборка карточек</span>
        <div class="segmented" id="fcScopeSegPop">
          <button class="seg-btn ${fcState.scope === 'queue' ? 'active' : ''}" data-scope="queue">На сегодня</button>
          <button class="seg-btn ${fcState.scope === 'all' ? 'active' : ''}" data-scope="all">Вся колода</button>
          <button class="seg-btn ${fcState.scope === 'hard' ? 'active' : ''}" data-scope="hard">Сложные</button>
        </div>
      </div>
      <div class="pop-row">
        <span class="pop-label">Направление</span>
        <div class="segmented" id="fcDirSegPop">
          <button class="seg-btn ${prefs.fcDirection === 'en-ru' ? 'active' : ''}" data-dir="en-ru">EN → RU</button>
          <button class="seg-btn ${prefs.fcDirection === 'ru-en' ? 'active' : ''}" data-dir="ru-en">RU → EN</button>
          <button class="seg-btn ${prefs.fcDirection === 'mixed' ? 'active' : ''}" data-dir="mixed">Микс</button>
        </div>
      </div>
      <label class="pop-switch">
        <span>Ввод с клавиатуры (RU→EN)</span>
        <input type="checkbox" id="fcTypingTogglePop" ${prefs.fcTyping ? 'checked' : ''} />
      </label>
    `;

    const bindSettings = (popEl) => {
      popEl.querySelectorAll('#fcScopeSegPop .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          fcState.scope = btn.dataset.scope;
          renderFlashcards(root, deckId, true);
        });
      });
      popEl.querySelectorAll('#fcDirSegPop .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          Store.setPref('fcDirection', btn.dataset.dir);
          fcState.resolvedDir = pickDirection(btn.dataset.dir);
          fcState.flipped = false;
          renderFlashcards(root, deckId, false);
        });
      });
      popEl.querySelector('#fcTypingTogglePop')?.addEventListener('change', (e) => {
        Store.setPref('fcTyping', e.target.checked);
        renderFlashcards(root, deckId, false);
      });
    };

    const progressPct = total ? Math.round((fcState.idx / total) * 100) : 100;
    syncChrome({
      progressPct: card ? progressPct : 100,
      metaHtml: formatScoreMeta(fcState.correctCount, fcState.wrongCount),
      isCombo: false,
      settingsHtml,
      bindSettings
    });

    if (!card) {
      if (total === 0) {
        const hasAny = Store.getCardsByDeck(deckId).length > 0;
        root.innerHTML = `
          <div class="quiz-card" style="text-align:center; padding:40px 22px;">
            <span class="badge known" style="margin-bottom:10px;">Всё знакомо</span>
            <h2 style="margin:0 0 8px;">${hasAny ? 'Все слова в этой колоде отмечены как знакомые' : 'В этой выборке пока нет карточек'}</h2>
            <p style="color:var(--text-muted); margin:0 0 22px;">Выбери другую колоду сверху или сними отметку в словаре.</p>
            <button class="btn primary" id="fcOpenDict">Открыть словарь</button>
          </div>
        `;
        root.querySelector('#fcOpenDict')?.addEventListener('click', () => App.navigate('dictionary'));
        return;
      }
      root.innerHTML = `
        <div class="quiz-card" style="text-align:center; padding: 40px 22px;">
          <span class="badge success" style="margin-bottom:10px;">Отличный темп</span>
          <h2 style="margin:0 0 8px;">Очередь на сегодня закрыта!</h2>
          <p style="color:var(--text-muted); margin:0 0 22px;">Пройдено за сессию: <strong>${fcState.doneCount}</strong> карточек.</p>
          <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
            <button class="btn primary" id="fcContinueAll">Крутить всю колоду</button>
            <button class="btn tinted" id="fcGoSprint">⚡ Быстрый спринт</button>
            <button class="btn subtle" id="fcGoCloze">Пропуски</button>
          </div>
        </div>
      `;
      root.querySelector('#fcContinueAll')?.addEventListener('click', () => {
        fcState.scope = 'all';
        renderFlashcards(root, deckId, true);
      });
      root.querySelector('#fcGoSprint')?.addEventListener('click', () => App.navigate('sprint', { deck: deckId }));
      root.querySelector('#fcGoCloze')?.addEventListener('click', () => App.navigate('cloze', { deck: deckId }));
      return;
    }

    const dir = fcState.resolvedDir;
    const intervals = Store.previewIntervals(card.id);
    const status = Store.getCardStatus(card.id);
    const statusLabels = { new: 'Новое', learning: 'В работе', hard: 'Сложное', mastered: 'Выучено', known: 'Знакомое' };
    const statusClass = { new: '', learning: 'primary', hard: 'danger', mastered: 'success', known: 'known' }[status];
    const scopeLabel = { queue: 'На сегодня', all: 'Вся колода', hard: 'Сложные' }[fcState.scope];
    const dirLabel = { 'en-ru': 'EN → RU', 'ru-en': 'RU → EN', mixed: 'Микс' }[prefs.fcDirection];

    root.innerHTML = `
      <div class="study-inline-bar">
        <div class="segmented" id="fcScopeQuick">
          <button class="seg-btn ${fcState.scope === 'queue' ? 'active' : ''}" data-scope="queue">На сегодня</button>
          <button class="seg-btn ${fcState.scope === 'all' ? 'active' : ''}" data-scope="all">Вся колода</button>
          <button class="seg-btn ${fcState.scope === 'hard' ? 'active' : ''}" data-scope="hard">Сложные</button>
        </div>
        <button class="pill-btn" id="fcQuickDir" title="Переключить направление">${dirLabel}</button>
      </div>

      <div class="fc-scene card-enter" id="fcScene">
        <div class="fc-card-3d ${fcState.flipped ? 'is-flipped' : ''}" id="fcCard3d">
          <!-- FRONT FACE -->
          <div class="fc-face fc-front">
            <div class="fc-top">
              <div class="card-top-badges">
                <span class="badge primary">${esc(getDeckTitle(card.deck))}</span>
                <span class="badge ${statusClass}">${statusLabels[status]}</span>
              </div>
              <button class="btn sm known-btn" data-fcknown title="Отметить как знакомое — убрать из тренировок">${CHECK_SVG} Знаю</button>
            </div>

            <div class="fc-center">
              ${dir === 'en-ru' ? `
                <h2 class="fc-word">${esc(card.en)}</h2>
                ${card.ipa ? `<div class="fc-ipa">${esc(card.ipa)}</div>` : ''}
                <div class="fc-audio-row">
                  <button class="btn sm subtle" id="fcSpeakFront">${SPEAKER_SVG} Озвучить</button>
                </div>
              ` : `
                <div style="font-size:12.5px; color:var(--text-soft); margin-bottom:8px;">Вспомни английский эквивалент:</div>
                <h2 class="fc-word" style="font-size:clamp(22px,3.4vw,28px);">${esc(card.ru)}</h2>
                ${prefs.fcTyping ? `
                  <div class="input-row" style="max-width:420px; margin:16px auto 0;" id="fcTypeWrap">
                    <input class="text-input" id="fcTypeInput" placeholder="Введи по-английски..." value="${esc(fcState.typedVal)}" autocomplete="off" />
                    <button class="btn primary" id="fcCheckType">Проверить</button>
                  </div>
                ` : ''}
              `}
            </div>

            <div class="fc-flip-cue">Нажми на карточку · ${fcState.idx + 1}/${total} · ${scopeLabel}</div>
          </div>

          <!-- BACK FACE -->
          <div class="fc-face fc-back">
            <div class="fc-top">
              <div class="card-top-badges">
                <span class="badge primary">${esc(getDeckTitle(card.deck))}</span>
                <span class="badge ${statusClass}">${statusLabels[status]}</span>
              </div>
              <button class="btn sm known-btn" data-fcknown title="Отметить как знакомое — убрать из тренировок">${CHECK_SVG} Знаю</button>
            </div>

            <div style="padding:12px 0;">
              <div style="text-align:center;">
                <div style="font-family:var(--font-display); font-size:clamp(22px,3.6vw,28px); font-weight:800;">${esc(card.en)}</div>
                ${card.ipa ? `<div class="fc-ipa" style="margin-top:4px;">${esc(card.ipa)}</div>` : ''}
                <div id="fcTypeBadgeWrap">
                  ${fcState.typedResult !== null ? `
                    <div style="margin-top:8px;">
                      <span class="badge ${fcState.typedResult ? 'success' : 'danger'}">
                        ${fcState.typedResult ? 'Точное попадание!' : `Твой ввод: «${esc(fcState.typedVal)}»`}
                      </span>
                    </div>
                  ` : ''}
                </div>
                <p class="fc-ru">${esc(card.ru)}</p>
                <div class="fc-audio-row" style="margin-top:0; margin-bottom:14px;">
                  <button class="btn sm subtle" id="fcSpeakBack">${SPEAKER_SVG} Слово</button>
                  ${card.example ? `<button class="btn sm subtle" id="fcSpeakEx">${SPEAKER_SVG} Пример</button>` : ''}
                </div>
              </div>

              ${card.example ? `
                <div class="example-box">
                  <span>${highlightInSentence(card.example, card.cloze || card.en)}</span>
                </div>
              ` : ''}

              ${card.note ? `<div class="note-box">${esc(card.note)}</div>` : ''}
            </div>

            <div class="fc-flip-cue">Оцени знание ниже (или нажми на карточку, чтобы вернуться)</div>
          </div>
        </div>
      </div>

      <div class="srs-bar ${fcState.flipped ? 'revealed' : ''}" id="fcSrsBar">
        <div class="srs-grid">
          <button class="srs-btn again" data-rate="1"><strong>Снова</strong><small>${intervals[1]}</small></button>
          <button class="srs-btn hard" data-rate="2"><strong>Трудно</strong><small>${intervals[2]}</small></button>
          <button class="srs-btn good" data-rate="3"><strong>Хорошо</strong><small>${intervals[3]}</small></button>
          <button class="srs-btn easy" data-rate="4"><strong>Легко</strong><small>${intervals[4]}</small></button>
        </div>
        <div class="swipe-hint">Свайп после переворота: влево — «Снова», вправо — «Хорошо»</div>
      </div>
    `;

    const card3d = root.querySelector('#fcCard3d');
    const srsBar = root.querySelector('#fcSrsBar');
    const scene = root.querySelector('#fcScene');

    const updateTypeBadge = () => {
      const wrap = root.querySelector('#fcTypeBadgeWrap');
      if (!wrap) return;
      if (fcState.typedResult === null) { wrap.innerHTML = ''; return; }
      wrap.innerHTML = `<div style="margin-top:8px;"><span class="badge ${fcState.typedResult ? 'success' : 'danger'}">${fcState.typedResult ? 'Точное попадание!' : `Твой ввод: «${esc(fcState.typedVal)}»`}</span></div>`;
    };

    const doFlip = (forceVal = null) => {
      const next = forceVal === null ? !fcState.flipped : Boolean(forceVal);
      if (next === fcState.flipped) return;
      fcState.flipped = next;
      card3d?.classList.toggle('is-flipped', fcState.flipped);
      srsBar?.classList.toggle('revealed', fcState.flipped);
      playFx('flip');
      if (fcState.flipped && dir === 'ru-en') {
        Speech.speak(card.en, { cardId: card.id, kind: 'word' });
      }
    };

    const doRate = (rating) => {
      Store.rateCard(card.id, rating);
      playFx(rating === 1 ? 'bad' : 'ok');
      fcState.doneCount += 1;
      if (rating === 1) fcState.wrongCount += 1;
      else fcState.correctCount += 1;
      if (rating === 1) {
        const insertAt = Math.min(fcState.queue.length, fcState.idx + 4);
        fcState.queue.splice(insertAt, 0, card);
      }
      fcState.idx += 1;
      fcState.flipped = false;
      fcState.typedVal = '';
      fcState.typedResult = null;
      fcState.resolvedDir = pickDirection(Store.getState().prefs.fcDirection);
      renderFlashcards(root, deckId, false);
    };

    // Quick inline toolbar bindings
    root.querySelectorAll('#fcScopeQuick .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        fcState.scope = btn.dataset.scope;
        renderFlashcards(root, deckId, true);
      });
    });
    root.querySelector('#fcQuickDir')?.addEventListener('click', () => {
      const order = ['en-ru', 'ru-en', 'mixed'];
      const cur = Store.getState().prefs.fcDirection || 'en-ru';
      const nextDir = order[(order.indexOf(cur) + 1) % order.length];
      Store.setPref('fcDirection', nextDir);
      fcState.resolvedDir = pickDirection(nextDir);
      fcState.flipped = false;
      renderFlashcards(root, deckId, false);
    });

    // Stop propagation on interactive controls inside the 3D card
    root.querySelector('#fcSpeakFront')?.addEventListener('click', (e) => { e.stopPropagation(); Speech.speak(card.en, { cardId: card.id, kind: 'word' }); });
    root.querySelector('#fcSpeakBack')?.addEventListener('click', (e) => { e.stopPropagation(); Speech.speak(card.en, { cardId: card.id, kind: 'word' }); });
    root.querySelector('#fcSpeakEx')?.addEventListener('click', (e) => { e.stopPropagation(); Speech.speak(card.example, { cardId: card.id, kind: 'example', raw: true }); });
    root.querySelector('#fcTypeWrap')?.addEventListener('click', (e) => e.stopPropagation());
    root.querySelectorAll('[data-fcknown]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        playFx('ok');
        const idxBefore = fcState.idx;
        App.markKnownWithUndo(
          card,
          () => {
            fcState.queue = fcState.queue.filter((c) => c.id !== card.id);
            if (fcState.idx > fcState.queue.length) fcState.idx = fcState.queue.length;
            fcState.flipped = false;
            fcState.typedVal = '';
            fcState.typedResult = null;
            fcState.resolvedDir = pickDirection(Store.getState().prefs.fcDirection);
            renderFlashcards(root, deckId, false);
          },
          () => {
            if (fcState.deckKey === key) {
              if (!fcState.queue.some((c) => c.id === card.id)) {
                fcState.queue.splice(Math.min(idxBefore, fcState.queue.length), 0, card);
              }
              fcState.idx = Math.min(idxBefore, Math.max(0, fcState.queue.length - 1));
              fcState.flipped = false;
              fcState.typedVal = '';
              fcState.typedResult = null;
            }
            App.refreshCurrentView(false);
          }
        );
      });
    });

    const typeInput = root.querySelector('#fcTypeInput');
    if (typeInput) {
      if (!fcState.flipped) typeInput.focus();
      const checkTyped = () => {
        fcState.typedVal = typeInput.value;
        fcState.typedResult = matchAnswer(typeInput.value, card.cloze, card.en);
        updateTypeBadge();
        doFlip(true);
      };
      root.querySelector('#fcCheckType')?.addEventListener('click', (e) => { e.stopPropagation(); checkTyped(); });
      typeInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); checkTyped(); }
      });
    }

    card3d?.addEventListener('click', () => doFlip());

    // Touch swipe on flipped card
    if (scene) {
      let startX = 0, startY = 0, dragging = false;
      scene.addEventListener('touchstart', (e) => {
        if (!fcState.flipped || e.touches.length !== 1) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        dragging = true;
        scene.style.transition = 'none';
      }, { passive: true });
      scene.addEventListener('touchmove', (e) => {
        if (!dragging || !fcState.flipped) return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;
        if (Math.abs(dx) > Math.abs(dy) * 1.25 && Math.abs(dx) > 10) {
          scene.style.transform = `translateX(${dx * 0.45}px) rotate(${dx * 0.025}deg)`;
        }
      }, { passive: true });
      scene.addEventListener('touchend', (e) => {
        if (!dragging) return;
        dragging = false;
        const dx = (e.changedTouches[0] ? e.changedTouches[0].clientX : startX) - startX;
        const dy = (e.changedTouches[0] ? e.changedTouches[0].clientY : startY) - startY;
        scene.style.transition = 'transform 0.16s ease, opacity 0.16s ease';
        if (fcState.flipped && Math.abs(dx) > 75 && Math.abs(dx) > Math.abs(dy) * 1.35) {
          doRate(dx > 0 ? 3 : 1);
        } else {
          scene.style.transform = '';
        }
      }, { passive: true });
    }

    root.querySelectorAll('[data-rate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!fcState.flipped) return;
        doRate(Number(btn.dataset.rate));
      });
    });

    window.onkeydown = (e) => {
      if (shouldIgnoreKey(e)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        doFlip();
      } else if (e.key.toLowerCase() === 'a') {
        Speech.speak(card.en, { cardId: card.id, kind: 'word' });
      } else if (fcState.flipped && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        doRate(Number(e.key));
      }
    };
  }

  // =========================================================================
  // MODE 2: CLOZE (CONTEXT USE OF ENGLISH)
  // =========================================================================
  const clState = {
    deckKey: '',
    queue: [],
    idx: 0,
    score: 0,
    wrong: 0,
    combo: 0,
    answered: false,
    isCorrect: false,
    userAnswer: '',
    hintLevel: 0,
    options: []
  };

  function buildClozeOptions(card, allCards) {
    const target = card.cloze || card.en;
    const targetWords = target.trim().split(/\s+/).length;
    const profA = getMorphProfile(target, false);
    const seen = new Set([normalizeEn(target)]);
    const cardRuClean = cleanRuForQuiz(card.ru);

    const scored = [];
    for (const c of allCards) {
      if (c.id === card.id) continue;
      const val = c.cloze || c.en;
      if (!val) continue;
      const norm = normalizeEn(val);
      if (!norm || seen.has(norm)) continue;
      if (sharesRuMeaning(cardRuClean, cleanRuForQuiz(c.ru))) continue;

      const profB = getMorphProfile(val, false);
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
      normalizeEn(target) === normalizeEn(baseEn) ||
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

  function renderCloze(root, deckId, forceReset = false) {
    setCleanup('cloze', () => {
      hideDrawer();
      Speech.stop();
      window.onkeydown = null;
    });

    const mode = Store.getState().prefs.clozeMode || 'choice';
    const allDeckCards = Store.getStudyCards(deckId).filter((c) => c.example && c.cloze && c.example.toLowerCase().includes(c.cloze.toLowerCase()));

    if (forceReset || clState.deckKey !== deckId || clState.queue.length === 0) {
      hideDrawer();
      clState.deckKey = deckId;
      clState.queue = shuffle(allDeckCards);
      clState.idx = 0;
      clState.score = 0;
      clState.wrong = 0;
      clState.combo = 0;
      clState.answered = false;
      clState.isCorrect = false;
      clState.userAnswer = '';
      clState.hintLevel = 0;
      clState.options = clState.queue[0] ? buildClozeOptions(clState.queue[0], Store.getAllCards()) : [];
    }

    const settingsHtml = `
      <div class="pop-row">
        <span class="pop-label">Формат ответа</span>
        <div class="segmented" id="clModeSegPop">
          <button class="seg-btn ${mode === 'choice' ? 'active' : ''}" data-cm="choice">4 варианта</button>
          <button class="seg-btn ${mode === 'type' ? 'active' : ''}" data-cm="type">Ввод с клавиатуры</button>
        </div>
      </div>
    `;
    const bindSettings = (popEl) => {
      popEl.querySelectorAll('#clModeSegPop .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          Store.setPref('clozeMode', btn.dataset.cm);
          renderCloze(root, deckId, false);
        });
      });
    };

    const card = clState.queue[clState.idx];
    const total = clState.queue.length;
    preloadAround(clState.queue, clState.idx);
    syncChrome({
      progressPct: card && total ? Math.round((clState.idx / total) * 100) : 100,
      metaHtml: formatScoreMeta(clState.score, clState.wrong, clState.combo),
      isCombo: clState.combo >= 2,
      comboCount: clState.combo,
      settingsHtml,
      bindSettings
    });

    if (!card) {
      root.innerHTML = `
        <div class="quiz-card" style="text-align:center; padding:38px 22px;">
          <h2 style="margin:0 0 8px;">${total ? 'Раунд завершён!' : 'Нет примеров с пропусками в этой выборке'}</h2>
          ${total ? `<p style="color:var(--text-muted); margin:0 0 18px;">Точность: <strong>${clState.score} из ${total}</strong></p>` : ''}
          <button class="btn primary" id="clRestart">Новый раунд</button>
        </div>
      `;
      root.querySelector('#clRestart')?.addEventListener('click', () => renderCloze(root, deckId, true));
      return;
    }

    const target = card.cloze;
    const blankHtml = clState.answered
      ? `<span class="cloze-blank ${clState.isCorrect ? 'ok' : 'bad'}">${esc(target)}</span>`
      : `<span class="cloze-blank">${clState.hintLevel > 0 ? esc(maskHint(target, clState.hintLevel)) : '_______'}</span>`;

    const sentenceHtml = esc(card.example).replace(
      new RegExp(esc(target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
      blankHtml
    );

    root.innerHTML = `
      <div class="study-inline-bar">
        <div class="segmented" id="clModeSeg">
          <button class="seg-btn ${mode === 'choice' ? 'active' : ''}" data-cm="choice">4 варианта</button>
          <button class="seg-btn ${mode === 'type' ? 'active' : ''}" data-cm="type">Ввод</button>
        </div>
        <span class="badge">${clState.idx + 1} / ${total}</span>
      </div>

      <div class="quiz-card">
        <div class="card-top-row">
          <div class="card-top-badges">
            <span class="badge primary">${esc(getDeckTitle(card.deck))}</span>
          </div>
          <button class="btn sm known-btn" id="clKnownBtn" title="Отметить как знакомое — убрать из тренировок">${CHECK_SVG} Знаю</button>
        </div>
        <div class="cloze-ru-hint">
          <span class="badge amber">${esc(cleanRuForQuiz(card.ru))}</span>
        </div>

        <div class="cloze-sentence">${sentenceHtml}</div>

        ${mode === 'choice' ? `
          <div class="options-grid">
            ${clState.options.map((opt, i) => {
              let cls = 'opt-btn';
              if (clState.answered) {
                if (normalizeEn(opt) === normalizeEn(target)) cls += ' correct';
                else if (normalizeEn(opt) === normalizeEn(clState.userAnswer)) cls += ' wrong';
                cls += ' opt-answered';
              }
              const titleAttr = clState.answered ? 'title="Нажми, чтобы озвучить"' : '';
              return `<button class="${cls}" data-opt="${esc(opt)}" ${titleAttr}>
                <span class="opt-key">${i + 1}</span>
                <span class="opt-text">${esc(opt)}</span>
              </button>`;
            }).join('')}
          </div>
        ` : `
          <div class="input-row">
            <input class="text-input" id="clInput" placeholder="Впиши пропущенное слово или фразу..." value="${esc(clState.userAnswer)}" ${clState.answered ? 'disabled' : ''} autocomplete="off" />
            ${!clState.answered ? `
              <button class="btn subtle" id="clHintBtn">Подсказка</button>
              <button class="btn primary" id="clSubmitBtn">Проверить</button>
            ` : ''}
          </div>
        `}
      </div>
    `;

    root.querySelectorAll('#clModeSeg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        Store.setPref('clozeMode', btn.dataset.cm);
        renderCloze(root, deckId, false);
      });
    });

    const next = () => {
      hideDrawer();
      clState.idx += 1;
      clState.answered = false;
      clState.isCorrect = false;
      clState.userAnswer = '';
      clState.hintLevel = 0;
      const nextCard = clState.queue[clState.idx];
      clState.options = nextCard ? buildClozeOptions(nextCard, Store.getAllCards()) : [];
      renderCloze(root, deckId, false);
    };

    const submit = (val) => {
      if (clState.answered) return;
      if (mode === 'choice') speakEnOption(val, card);
      clState.userAnswer = val;
      clState.isCorrect = matchAnswer(val, target, card.en);
      clState.answered = true;
      if (clState.isCorrect) {
        clState.score += 1;
        clState.combo += 1;
        Store.updateBestCombo(clState.combo);
        if (clState.combo > 0 && clState.combo % 5 === 0) playFx('milestone', clState.combo);
        else playFx('ok', clState.combo);
        Store.recordActivity(true);
      } else {
        clState.wrong += 1;
        clState.combo = 0;
        playFx('bad');
        Store.rateCard(card.id, 1);
      }
      renderCloze(root, deckId, false);
      showDrawer({
        ok: clState.isCorrect,
        title: clState.isCorrect ? (clState.combo >= 3 ? `Верно! Серия ×${clState.combo}` : 'Верно!') : `Правильный ответ: ${target}`,
        detailHtml: `<div><strong>${esc(card.en)}</strong> ${card.ipa ? `<span class="dict-ipa">${esc(card.ipa)}</span>` : ''} — ${esc(card.ru)}</div>${card.note ? `<div style="margin-top:4px; font-size:12.5px; opacity:0.85;">${esc(card.note)}</div>` : ''}`,
        audioText: card.example,
        audioOpts: { cardId: card.id, kind: 'example', raw: true },
        onContinue: next
      });
    };

    root.querySelectorAll('[data-opt]').forEach((b) => {
      b.addEventListener('click', () => {
        const opt = b.dataset.opt;
        if (clState.answered) {
          speakEnOption(opt, card);
          return;
        }
        submit(opt);
      });
    });

    const inp = root.querySelector('#clInput');
    if (inp && !clState.answered && window.innerWidth > 760) {
      inp.focus();
    }
    inp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); inp.blur(); submit(inp.value); }
    });
    root.querySelector('#clSubmitBtn')?.addEventListener('click', () => {
      if (inp) inp.blur();
      submit(inp ? inp.value : '');
    });
    root.querySelector('#clHintBtn')?.addEventListener('click', () => {
      clState.hintLevel = Math.min(2, clState.hintLevel + 1);
      renderCloze(root, deckId, false);
    });
    root.querySelector('#clKnownBtn')?.addEventListener('click', () => {
      hideDrawer();
      playFx('ok', clState.combo);
      const idxBefore = clState.idx;
      App.markKnownWithUndo(
        card,
        () => {
          clState.queue.splice(idxBefore, 1);
          clState.answered = false;
          clState.isCorrect = false;
          clState.userAnswer = '';
          clState.hintLevel = 0;
          const nextCard = clState.queue[clState.idx];
          clState.options = nextCard ? buildClozeOptions(nextCard, Store.getAllCards()) : [];
          renderCloze(root, deckId, false);
        },
        () => {
          if (clState.deckKey === deckId) {
            if (!clState.queue.some((c) => c.id === card.id)) {
              clState.queue.splice(Math.min(idxBefore, clState.queue.length), 0, card);
            }
            clState.idx = Math.min(idxBefore, Math.max(0, clState.queue.length - 1));
            clState.answered = false;
            clState.isCorrect = false;
            clState.userAnswer = '';
            clState.hintLevel = 0;
            const restored = clState.queue[clState.idx];
            clState.options = restored ? buildClozeOptions(restored, Store.getAllCards()) : [];
          }
          App.refreshCurrentView(false);
        }
      );
    });

    window.onkeydown = (e) => {
      if (shouldIgnoreKey(e)) return;
      if (mode === 'choice' && !clState.answered && ['1', '2', '3', '4'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (clState.options[idx] !== undefined) {
          e.preventDefault();
          submit(clState.options[idx]);
        }
      } else if (clState.answered && !isDrawerOpen() && (e.key === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        next();
      }
    };
  }

  // =========================================================================
  // MODE 3: C2 NUANCES (MATCHING, -ED/-ING, EMOTION SCALES, TRAPS)
  // =========================================================================
  const nState = {
    sub: 'match', // 'match' | 'eding' | 'scales' | 'traps'
    matchSetIdx: 0,
    leftOrder: [],
    rightOrder: [],
    selectedLeft: null,
    matchedIds: new Set(),
    wrongPair: null,
    mistakes: 0,
    edIdx: 0,
    edLastIdx: -1,
    edOptions: [],
    edScore: 0,
    edWrong: 0,
    edAnswered: null,
    scaleIdx: 0,
    scalePool: [],
    scaleSlots: [null, null, null, null],
    scaleChecked: false,
    scaleOk: 0,
    scaleWrong: 0,
    trapIdx: 0,
    trapLastIdx: -1,
    trapOptions: [],
    trapScore: 0,
    trapWrong: 0,
    trapAnswered: null
  };

  function initMatchBoard(setIdx) {
    const sets = window.VOCAB_BASE.mode3.matchSets;
    const set = sets[setIdx % sets.length];
    nState.matchSetIdx = setIdx % sets.length;
    nState.leftOrder = shuffle(set.pairs.map((p, i) => ({ idx: i, text: p.left, ru: p.ru })));
    nState.rightOrder = shuffle(set.pairs.map((p, i) => ({ idx: i, text: p.right, ru: p.ru })));
    nState.selectedLeft = null;
    nState.matchedIds = new Set();
    nState.wrongPair = null;
    nState.mistakes = 0;
  }

  function initScale(idx) {
    const scales = window.VOCAB_BASE.mode3.scales;
    const sc = scales[idx % scales.length];
    nState.scaleIdx = idx % scales.length;
    nState.scalePool = shuffle(sc.items.map((x, i) => ({ ...x, origIdx: i })));
    nState.scaleSlots = [null, null, null, null];
    nState.scaleChecked = false;
  }

  function renderNuances(root) {
    setCleanup('nuances', () => {
      hideDrawer();
      Speech.stop();
      window.onkeydown = null;
    });

    const m3 = window.VOCAB_BASE.mode3;
    if (!nState.leftOrder.length) initMatchBoard(0);
    if (!nState.scalePool.length) initScale(0);

    let progressPct = 0;
    let metaHtml = '';
    if (nState.sub === 'match') {
      const set = m3.matchSets[nState.matchSetIdx];
      progressPct = Math.round((nState.matchedIds.size / Math.max(1, set.pairs.length)) * 100);
      metaHtml = formatScoreMeta(nState.matchedIds.size, nState.mistakes);
    } else if (nState.sub === 'eding') {
      const len = m3.edIng.length;
      const pos = (nState.edIdx % len) + 1;
      progressPct = Math.round((pos / len) * 100);
      metaHtml = formatScoreMeta(nState.edScore, nState.edWrong);
    } else if (nState.sub === 'scales') {
      const filled = nState.scaleSlots.filter(Boolean).length;
      progressPct = Math.round((filled / 4) * 100);
      metaHtml = formatScoreMeta(nState.scaleOk, nState.scaleWrong);
    } else if (nState.sub === 'traps') {
      const len = m3.traps.length;
      const pos = (nState.trapIdx % len) + 1;
      progressPct = Math.round((pos / len) * 100);
      metaHtml = formatScoreMeta(nState.trapScore, nState.trapWrong);
    }

    syncChrome({ progressPct, metaHtml, isCombo: false, settingsHtml: '' });

    const tabs = `
      <div class="study-inline-bar" style="justify-content:center; max-width:680px;">
        <div class="segmented" id="nuanceSubSeg">
          <button class="seg-btn ${nState.sub === 'match' ? 'active' : ''}" data-sub="match">Пары и идиомы</button>
          <button class="seg-btn ${nState.sub === 'eding' ? 'active' : ''}" data-sub="eding">-ed vs -ing</button>
          <button class="seg-btn ${nState.sub === 'scales' ? 'active' : ''}" data-sub="scales">Шкала эмоций</button>
          <button class="seg-btn ${nState.sub === 'traps' ? 'active' : ''}" data-sub="traps">Ловушки и лаба</button>
        </div>
      </div>
    `;

    let bodyHtml = '';

    if (nState.sub === 'match') {
      const set = m3.matchSets[nState.matchSetIdx];
      const allDone = nState.matchedIds.size === set.pairs.length;
      bodyHtml = `
        <div class="quiz-card">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
            <div>
              <h3 style="margin:0;">${esc(set.title)}</h3>
              <small style="color:var(--text-muted);">${esc(set.desc)}</small>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${m3.matchSets.map((s, i) => `
                <button class="btn sm ${i === nState.matchSetIdx ? 'primary' : 'subtle'}" data-mset="${i}">Набор ${i + 1}</button>
              `).join('')}
            </div>
          </div>

          <div class="match-board">
            <div class="match-col">
              ${nState.leftOrder.map((item) => {
                const matched = nState.matchedIds.has(item.idx);
                const sel = nState.selectedLeft === item.idx;
                const shake = nState.wrongPair && nState.wrongPair.l === item.idx;
                return `<button class="match-item ${matched ? 'matched' : ''} ${sel ? 'selected' : ''} ${shake ? 'shake' : ''}" data-left="${item.idx}" ${matched ? 'disabled' : ''}>
                  <div>${esc(item.text)}</div>
                  ${matched ? `<small style="display:block; font-size:11.5px; opacity:0.85;">${esc(item.ru)}</small>` : ''}
                </button>`;
              }).join('')}
            </div>
            <div class="match-col">
              ${nState.rightOrder.map((item) => {
                const matched = nState.matchedIds.has(item.idx);
                const shake = nState.wrongPair && nState.wrongPair.r === item.idx;
                return `<button class="match-item ${matched ? 'matched' : ''} ${shake ? 'shake' : ''}" data-right="${item.idx}" ${matched ? 'disabled' : ''}>${esc(item.text)}</button>`;
              }).join('')}
            </div>
          </div>
        </div>
      `;
    } else if (nState.sub === 'eding') {
      const list = m3.edIng;
      const curEdIdx = nState.edIdx % list.length;
      const item = list[curEdIdx];
      if (nState.edLastIdx !== curEdIdx || !nState.edOptions.length) {
        nState.edLastIdx = curEdIdx;
        nState.edOptions = shuffle(item.options);
      }
      const ans = nState.edAnswered;
      const sentence = esc(item.prompt).replace('___', `<span class="cloze-blank ${ans ? (ans === item.answer ? 'ok' : 'bad') : ''}">${ans ? esc(item.answer) : '_______'}</span>`);
      bodyHtml = `
        <div class="quiz-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <span class="badge primary">Вопрос ${curEdIdx + 1} / ${list.length}</span>
            <span class="badge amber">${esc(item.ru)}</span>
          </div>
          <div class="cloze-sentence">${sentence}</div>
          <div class="options-grid">
            ${nState.edOptions.map((opt, i) => {
              let cls = 'opt-btn';
              if (ans) {
                if (opt === item.answer) cls += ' correct';
                else if (opt === ans) cls += ' wrong';
              }
              return `<button class="${cls}" data-edopt="${esc(opt)}" ${ans ? 'disabled' : ''}>
                <span class="opt-key">${i + 1}</span>
                <span class="opt-text">${esc(opt)}</span>
              </button>`;
            }).join('')}
          </div>
        </div>
      `;
    } else if (nState.sub === 'scales') {
      const sc = m3.scales[nState.scaleIdx];
      const usedSet = new Set(nState.scaleSlots.filter(Boolean).map((x) => x.en));
      const allFilled = nState.scaleSlots.every(Boolean);

      bodyHtml = `
        <div class="quiz-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <div>
              <h3 style="margin:0;">${esc(sc.title)}</h3>
              <small style="color:var(--text-muted);">Расставь от 1 (слабее) до 4 (пик). Нажми на слот, чтобы убрать.</small>
            </div>
            <span class="badge primary">Шкала ${nState.scaleIdx + 1} / ${m3.scales.length}</span>
          </div>

          <div class="scale-slots">
            ${nState.scaleSlots.map((slot, i) => {
              let cls = 'scale-slot';
              if (slot) cls += ' filled';
              if (nState.scaleChecked && slot) cls += slot.origIdx === i ? ' ok' : ' bad';
              return `<div class="${cls}" data-slot="${i}">
                <small>${i + 1}${i === 0 ? ' · слабее' : i === 3 ? ' · пик' : ''}</small>
                <strong>${slot ? esc(slot.en) : '—'}</strong>
                ${nState.scaleChecked && slot ? `<small>${esc(slot.ru)}</small>` : ''}
              </div>`;
            }).join('')}
          </div>

          <div class="scale-pool">
            ${nState.scalePool.map((item) => {
              const used = usedSet.has(item.en);
              return `<button class="btn sm ${used ? 'subtle' : ''}" data-pool="${esc(item.en)}" ${used || nState.scaleChecked ? 'disabled' : ''}>${esc(item.en)}</button>`;
            }).join('')}
          </div>

          ${!nState.scaleChecked ? `
            <div style="display:flex; justify-content:space-between; align-items:center; margin-top:18px; gap:10px; flex-wrap:wrap;">
              <button class="btn sm subtle" id="scaleReset">Сбросить</button>
              <button class="btn primary" id="scaleCheck" ${allFilled ? '' : 'disabled'}>Проверить порядок</button>
            </div>
          ` : ''}
        </div>
      `;
    } else if (nState.sub === 'traps') {
      const list = m3.traps;
      const curTrapIdx = nState.trapIdx % list.length;
      const item = list[curTrapIdx];
      if (nState.trapLastIdx !== curTrapIdx || !nState.trapOptions.length) {
        nState.trapLastIdx = curTrapIdx;
        nState.trapOptions = shuffle(item.options);
      }
      const ans = nState.trapAnswered;
      bodyHtml = `
        <div class="quiz-card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <span class="badge violet">${esc(item.tag)}</span>
            <span class="badge">Вопрос ${curTrapIdx + 1} / ${list.length}</span>
          </div>
          <div class="cloze-sentence">${esc(item.prompt)}</div>
          <div class="options-grid">
            ${nState.trapOptions.map((opt, i) => {
              let cls = 'opt-btn';
              if (ans) {
                if (opt === item.answer) cls += ' correct';
                else if (opt === ans) cls += ' wrong';
              }
              return `<button class="${cls}" data-topt="${esc(opt)}" ${ans ? 'disabled' : ''}>
                <span class="opt-key">${i + 1}</span>
                <span class="opt-text">${esc(opt)}</span>
              </button>`;
            }).join('')}
          </div>
        </div>
      `;
    }

    root.innerHTML = `${tabs}${bodyHtml}`;

    root.querySelectorAll('#nuanceSubSeg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        hideDrawer();
        nState.sub = btn.dataset.sub;
        renderNuances(root);
      });
    });

    // Match
    root.querySelectorAll('[data-mset]').forEach((b) => {
      b.addEventListener('click', () => { hideDrawer(); initMatchBoard(Number(b.dataset.mset)); renderNuances(root); });
    });
    root.querySelectorAll('[data-left]').forEach((b) => {
      b.addEventListener('click', () => {
        nState.selectedLeft = Number(b.dataset.left);
        nState.wrongPair = null;
        renderNuances(root);
      });
    });
    root.querySelectorAll('[data-right]').forEach((b) => {
      b.addEventListener('click', () => {
        if (nState.selectedLeft === null) return;
        const r = Number(b.dataset.right);
        const set = m3.matchSets[nState.matchSetIdx];
        if (r === nState.selectedLeft) {
          nState.matchedIds.add(r);
          nState.selectedLeft = null;
          nState.wrongPair = null;
          playFx('ok');
          Store.recordActivity(true);
          renderNuances(root);
          if (nState.matchedIds.size === set.pairs.length) {
            showDrawer({
              ok: true,
              title: 'Отлично! Все пары собраны',
              detailHtml: `Ошибок в наборе: ${nState.mistakes}`,
              btnText: 'Следующий набор',
              onContinue: () => {
                hideDrawer();
                initMatchBoard(nState.matchSetIdx + 1);
                renderNuances(root);
              }
            });
          }
        } else {
          nState.mistakes += 1;
          nState.wrongPair = { l: nState.selectedLeft, r };
          playFx('bad');
          Store.recordActivity(false);
          setTimeout(() => { nState.wrongPair = null; renderNuances(root); }, 420);
          renderNuances(root);
        }
      });
    });

    // -ed/-ing
    const nextEd = () => {
      hideDrawer();
      nState.edIdx += 1;
      nState.edAnswered = null;
      renderNuances(root);
    };
    const pickEd = (val) => {
      if (nState.edAnswered) return;
      const item = m3.edIng[nState.edIdx % m3.edIng.length];
      nState.edAnswered = val;
      const ok = nState.edAnswered === item.answer;
      if (ok) { nState.edScore += 1; playFx('ok'); } else { nState.edWrong += 1; playFx('bad'); }
      Store.recordActivity(ok);
      renderNuances(root);
      showDrawer({
        ok,
        title: ok ? 'Точно!' : `Верно: ${item.answer}`,
        detailHtml: esc(item.explain),
        onContinue: nextEd
      });
    };
    root.querySelectorAll('[data-edopt]').forEach((b) => b.addEventListener('click', () => pickEd(b.dataset.edopt)));

    // Scales
    root.querySelectorAll('[data-pool]').forEach((b) => {
      b.addEventListener('click', () => {
        const item = nState.scalePool.find((x) => x.en === b.dataset.pool);
        const emptyIdx = nState.scaleSlots.findIndex((s) => s === null);
        if (item && emptyIdx >= 0) {
          nState.scaleSlots[emptyIdx] = item;
          playFx('flip');
          renderNuances(root);
        }
      });
    });
    root.querySelectorAll('[data-slot]').forEach((el) => {
      el.addEventListener('click', () => {
        if (nState.scaleChecked) return;
        nState.scaleSlots[Number(el.dataset.slot)] = null;
        renderNuances(root);
      });
    });
    root.querySelector('#scaleReset')?.addEventListener('click', () => {
      nState.scaleSlots = [null, null, null, null];
      nState.scaleChecked = false;
      renderNuances(root);
    });
    root.querySelector('#scaleCheck')?.addEventListener('click', () => {
      nState.scaleChecked = true;
      const sc = m3.scales[nState.scaleIdx];
      const ok = nState.scaleSlots.every((x, i) => x && x.origIdx === i);
      if (ok) nState.scaleOk += 1; else nState.scaleWrong += 1;
      playFx(ok ? 'ok' : 'bad');
      Store.recordActivity(ok);
      renderNuances(root);
      showDrawer({
        ok,
        title: ok ? 'Идеальная градация!' : 'Эталонная шкала:',
        detailHtml: sc.items.map((x, i) => `${i + 1}. <b>${esc(x.en)}</b> (${esc(x.ru)})`).join(' → '),
        btnText: 'Следующая шкала',
        onContinue: () => {
          hideDrawer();
          initScale(nState.scaleIdx + 1);
          renderNuances(root);
        }
      });
    });

    // Traps
    const nextTrap = () => {
      hideDrawer();
      nState.trapIdx += 1;
      nState.trapAnswered = null;
      renderNuances(root);
    };
    const pickTrap = (val) => {
      if (nState.trapAnswered) return;
      const item = m3.traps[nState.trapIdx % m3.traps.length];
      nState.trapAnswered = val;
      const ok = nState.trapAnswered === item.answer;
      if (ok) { nState.trapScore += 1; playFx('ok'); } else { nState.trapWrong += 1; playFx('bad'); }
      Store.recordActivity(ok);
      renderNuances(root);
      showDrawer({
        ok,
        title: ok ? 'Точно!' : `Правильно: ${item.answer}`,
        detailHtml: esc(item.explain),
        onContinue: nextTrap
      });
    };
    root.querySelectorAll('[data-topt]').forEach((b) => b.addEventListener('click', () => pickTrap(b.dataset.topt)));

    window.onkeydown = (e) => {
      if (shouldIgnoreKey(e)) return;
      if (nState.sub === 'eding') {
        if (!nState.edAnswered && ['1', '2', '3', '4'].includes(e.key)) {
          const opt = nState.edOptions[Number(e.key) - 1];
          if (opt !== undefined) { e.preventDefault(); pickEd(opt); }
        } else if (nState.edAnswered && !isDrawerOpen() && (e.key === 'Enter' || e.code === 'Space')) {
          e.preventDefault();
          nextEd();
        }
      } else if (nState.sub === 'traps') {
        if (!nState.trapAnswered && ['1', '2', '3', '4'].includes(e.key)) {
          const opt = nState.trapOptions[Number(e.key) - 1];
          if (opt !== undefined) { e.preventDefault(); pickTrap(opt); }
        } else if (nState.trapAnswered && !isDrawerOpen() && (e.key === 'Enter' || e.code === 'Space')) {
          e.preventDefault();
          nextTrap();
        }
      }
    };
  }

  // =========================================================================
  // MODE 4: AUDIO SPRINT & HANDS-FREE ROAD PLAYER
  // =========================================================================
  const auState = {
    deckKey: '',
    queue: [],
    idx: 0,
    score: 0,
    wrong: 0,
    combo: 0,
    answered: false,
    isCorrect: false,
    userAnswer: '',
    answerVal: '',
    options: [],
    playerRunning: false,
    playerRunId: 0,
    playerTimer: null,
    playerSleepResolve: null
  };

  function stopRoadPlayer() {
    auState.playerRunning = false;
    auState.playerRunId += 1;
    if (auState.playerTimer) {
      clearTimeout(auState.playerTimer);
      auState.playerTimer = null;
    }
    if (auState.playerSleepResolve) {
      const res = auState.playerSleepResolve;
      auState.playerSleepResolve = null;
      res();
    }
    Speech.stop();
  }

  function sleepPlayer(ms) {
    return new Promise((resolve) => {
      if (!auState.playerRunning) { resolve(); return; }
      auState.playerSleepResolve = resolve;
      auState.playerTimer = setTimeout(() => {
        auState.playerTimer = null;
        if (auState.playerSleepResolve === resolve) auState.playerSleepResolve = null;
        resolve();
      }, ms);
    });
  }

  async function runRoadPlayerCycle(root, deckId, runId) {
    const isAlive = () => auState.playerRunning && auState.playerRunId === runId;
    while (isAlive()) {
      const c = auState.queue[auState.idx];
      if (!c) {
        stopRoadPlayer();
        renderAudioSprint(root, deckId, false);
        return;
      }
      preloadAround(auState.queue, auState.idx);
      if (typeof Speech.preloadExample === 'function') Speech.preloadExample(c);

      await Speech.speak(c.en, { cardId: c.id, kind: 'word' });
      if (!isAlive()) return;
      await sleepPlayer(650);
      if (!isAlive()) return;

      await Speech.speak(cleanRuForQuiz(c.ru), { lang: 'ru-RU', rate: 1.05 });
      if (!isAlive()) return;

      if (c.example) {
        await sleepPlayer(450);
        if (!isAlive()) return;
        await Speech.speak(c.example, { cardId: c.id, kind: 'example', raw: true });
        if (!isAlive()) return;
      }

      await sleepPlayer(1150);
      if (!isAlive()) return;

      auState.idx = (auState.idx + 1) % auState.queue.length;
      renderAudioSprint(root, deckId, false);
    }
  }

  function renderAudioSprint(root, deckId, forceReset = false) {
    setCleanup('audio', () => {
      stopRoadPlayer();
      hideDrawer();
      window.onkeydown = null;
    });

    const prefs = Store.getState().prefs;
    const mode = prefs.audioMode || 'choice'; // 'choice' | 'dictation' | 'player'
    const cards = Store.getStudyCards(deckId);

    if (forceReset || auState.deckKey !== deckId || auState.queue.length === 0) {
      stopRoadPlayer();
      hideDrawer();
      auState.deckKey = deckId;
      auState.queue = shuffle(cards);
      auState.idx = 0;
      auState.score = 0;
      auState.wrong = 0;
      auState.combo = 0;
      auState.answered = false;
      auState.isCorrect = false;
      auState.userAnswer = '';
      if (auState.queue[0]) {
        const built = buildQuizOptions(auState.queue[0], Store.getAllCards(), 'en-ru');
        auState.answerVal = built.answer;
        auState.options = built.options;
      } else {
        auState.answerVal = '';
        auState.options = [];
      }
    }

    const rateBtns = [0.75, 1.0, 1.15].map((r) =>
      `<button class="seg-btn ${prefs.rate === r ? 'active' : ''}" data-rateval="${r}">${r}x</button>`
    ).join('');

    const settingsHtml = `
      <div class="pop-row">
        <span class="pop-label">Скорость речи</span>
        <div class="segmented" id="auRateSegPop">${rateBtns}</div>
      </div>
    `;
    const bindSettings = (popEl) => {
      popEl.querySelectorAll('#auRateSegPop .seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          Store.setPref('rate', Number(btn.dataset.rateval));
          renderAudioSprint(root, deckId, false);
        });
      });
    };

    const card = auState.queue[auState.idx];
    const total = auState.queue.length;
    preloadAround(auState.queue, auState.idx);
    syncChrome({
      progressPct: card && total ? Math.round((auState.idx / total) * 100) : 100,
      metaText: mode === 'player' ? (card ? `${auState.idx + 1} / ${total}` : 'Готово') : '',
      metaHtml: mode === 'player' ? '' : formatScoreMeta(auState.score, auState.wrong, auState.combo),
      isCombo: mode !== 'player' && auState.combo >= 2,
      comboCount: mode === 'player' ? 0 : auState.combo,
      settingsHtml,
      bindSettings
    });

    const modeTabsHtml = `
      <div class="study-inline-bar">
        <div class="segmented" id="auModeSeg">
          <button class="seg-btn ${mode === 'choice' ? 'active' : ''}" data-am="choice">4 перевода</button>
          <button class="seg-btn ${mode === 'dictation' ? 'active' : ''}" data-am="dictation">Диктант</button>
          <button class="seg-btn ${mode === 'player' ? 'active' : ''}" data-am="player">Плеер</button>
        </div>
        ${!Speech.isSupported() ? '<span class="badge danger">Нет SpeechSynthesis</span>' : `<span class="badge">${prefs.rate}x</span>`}
      </div>
    `;

    if (!card) {
      if (total === 0) {
        root.innerHTML = `${modeTabsHtml}
          <div class="quiz-card" style="text-align:center; padding:36px 20px;">
            <span class="badge known" style="margin-bottom:10px;">Всё знакомо</span>
            <h2 style="margin:0 0 8px;">Все слова в этой колоде отмечены как знакомые</h2>
            <p style="color:var(--text-muted); margin:0 0 18px;">Выбери другую колоду сверху или верни слова в словаре.</p>
            <button class="btn primary" id="auOpenDict">Открыть словарь</button>
          </div>`;
        bindAuToolbar(root, deckId);
        root.querySelector('#auOpenDict')?.addEventListener('click', () => App.navigate('dictionary'));
        return;
      }
      root.innerHTML = `${modeTabsHtml}<div class="quiz-card" style="text-align:center; padding:36px 20px;"><h2>Раунд завершён!</h2><p style="color:var(--text-muted); margin-bottom:18px;">Верно: <strong>${auState.score} из ${total}</strong></p><button class="btn primary" id="auRestart">Ещё раз</button></div>`;
      bindAuToolbar(root, deckId);
      root.querySelector('#auRestart')?.addEventListener('click', () => renderAudioSprint(root, deckId, true));
      return;
    }

    if (mode === 'player') {
      root.innerHTML = `
        ${modeTabsHtml}
        <div class="quiz-card" style="text-align:center;">
          <div class="card-top-row">
            <div class="card-top-badges">
              <span class="badge primary">${esc(getDeckTitle(card.deck))}</span>
              <span class="badge">${auState.idx + 1} / ${total}</span>
            </div>
            <button class="btn sm known-btn" id="auPlayerKnown" title="Отметить как знакомое — убрать из плеера">${CHECK_SVG} Знаю</button>
          </div>
          <div class="audio-orb-wrap">
            <button class="audio-orb ${auState.playerRunning ? 'playing' : ''}" id="auPlayerToggle" aria-label="Старт/Пауза">
              ${auState.playerRunning
                ? '<svg viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>'
                : '<svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>'}
            </button>
            <small style="color:var(--text-muted);">${auState.playerRunning ? 'Цикл: EN слово → RU перевод → EN пример' : 'Нажми Play — плеер сам пролистает колоду'}</small>
          </div>
          <h2 class="fc-word" style="margin-top:6px;">${esc(card.en)}</h2>
          ${card.ipa ? `<div class="fc-ipa">${esc(card.ipa)}</div>` : ''}
          <p class="fc-ru" style="margin-top:10px;">${esc(card.ru)}</p>
          ${card.example ? `<div class="example-box" style="text-align:left; margin-top:12px;"><span>${highlightInSentence(card.example, card.cloze || card.en)}</span></div>` : ''}
          <div style="display:flex; justify-content:center; gap:10px; margin-top:18px; flex-wrap:wrap;">
            <button class="btn subtle" id="auPrev">← Предыдущее</button>
            <button class="btn subtle" id="auNext">Следующее →</button>
          </div>
        </div>
      `;
      bindAuToolbar(root, deckId);

      root.querySelector('#auPlayerToggle')?.addEventListener('click', () => {
        if (auState.playerRunning) {
          stopRoadPlayer();
          renderAudioSprint(root, deckId, false);
        } else {
          auState.playerRunId += 1;
          auState.playerRunning = true;
          const runId = auState.playerRunId;
          renderAudioSprint(root, deckId, false);
          runRoadPlayerCycle(root, deckId, runId);
        }
      });
      root.querySelector('#auPrev')?.addEventListener('click', () => {
        const was = auState.playerRunning;
        stopRoadPlayer();
        auState.idx = (auState.idx - 1 + auState.queue.length) % auState.queue.length;
        if (was) {
          auState.playerRunId += 1;
          auState.playerRunning = true;
        }
        const runId = auState.playerRunId;
        renderAudioSprint(root, deckId, false);
        if (was) runRoadPlayerCycle(root, deckId, runId);
      });
      root.querySelector('#auNext')?.addEventListener('click', () => {
        const was = auState.playerRunning;
        stopRoadPlayer();
        auState.idx = (auState.idx + 1) % auState.queue.length;
        if (was) {
          auState.playerRunId += 1;
          auState.playerRunning = true;
        }
        const runId = auState.playerRunId;
        renderAudioSprint(root, deckId, false);
        if (was) runRoadPlayerCycle(root, deckId, runId);
      });
      root.querySelector('#auPlayerKnown')?.addEventListener('click', () => {
        const was = auState.playerRunning;
        stopRoadPlayer();
        playFx('ok');
        const idxBefore = auState.idx;
        App.markKnownWithUndo(
          card,
          () => {
            auState.queue.splice(idxBefore, 1);
            if (auState.idx >= auState.queue.length) auState.idx = 0;
            if (was && auState.queue.length) {
              auState.playerRunId += 1;
              auState.playerRunning = true;
            }
            const runId = auState.playerRunId;
            renderAudioSprint(root, deckId, false);
            if (was && auState.queue.length) runRoadPlayerCycle(root, deckId, runId);
          },
          () => {
            if (auState.deckKey === deckId) {
              if (!auState.queue.some((c) => c.id === card.id)) {
                auState.queue.splice(Math.min(idxBefore, auState.queue.length), 0, card);
              }
              auState.idx = Math.min(idxBefore, Math.max(0, auState.queue.length - 1));
              auState.answered = false;
              auState.isCorrect = false;
              auState.userAnswer = '';
              const restored = auState.queue[auState.idx];
              if (restored) {
                const built = buildQuizOptions(restored, Store.getAllCards(), 'en-ru');
                auState.answerVal = built.answer;
                auState.options = built.options;
              }
            }
            App.refreshCurrentView(false);
          }
        );
      });
      window.onkeydown = (e) => {
        if (shouldIgnoreKey(e)) return;
        if (e.code === 'Space') {
          e.preventDefault();
          root.querySelector('#auPlayerToggle')?.click();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          root.querySelector('#auPrev')?.click();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          root.querySelector('#auNext')?.click();
        }
      };
      return;
    }

    // Choice or Dictation mode
    root.innerHTML = `
      ${modeTabsHtml}
      <div class="quiz-card">
        <div class="card-top-row">
          <div class="card-top-badges">
            <span class="badge primary">${esc(getDeckTitle(card.deck))}</span>
            <span class="badge">${auState.idx + 1} / ${total}</span>
          </div>
          <button class="btn sm known-btn" id="auKnownBtn" title="Отметить как знакомое — убрать из тренировок">${CHECK_SVG} Знаю</button>
        </div>

        <div class="audio-orb-wrap">
          <button class="audio-orb" id="auPlayBtn" title="Прослушать">
            <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>
          </button>
          <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
            <button class="btn sm subtle" id="auPlaySlow">Медленно (0.7x)</button>
            ${card.example ? '<button class="btn sm subtle" id="auPlayCtx">Услышать в предложении</button>' : ''}
          </div>
        </div>

        ${mode === 'choice' ? `
          <div class="options-grid">
            ${auState.options.map((opt, i) => {
              let cls = 'opt-btn';
              const exp = auState.answerVal || cleanRuForQuiz(card.ru);
              if (auState.answered) {
                if (opt === exp) cls += ' correct';
                else if (opt === auState.userAnswer) cls += ' wrong';
              }
              return `<button class="${cls}" data-auopt="${esc(opt)}" ${auState.answered ? 'disabled' : ''}>
                <span class="opt-key">${i + 1}</span>
                <span class="opt-text">${esc(opt)}</span>
              </button>`;
            }).join('')}
          </div>
        ` : `
          <div class="input-row" style="margin-top:10px;">
            <input class="text-input" id="auDictInput" placeholder="Набери услышанное слово по-английски..." value="${esc(auState.userAnswer)}" ${auState.answered ? 'disabled' : ''} autocomplete="off" />
            ${!auState.answered ? '<button class="btn primary" id="auDictCheck">Проверить</button>' : ''}
          </div>
        `}
      </div>
    `;

    bindAuToolbar(root, deckId);

    const orb = root.querySelector('#auPlayBtn');
    const speakWithRipple = async (txt, opts) => {
      orb?.classList.add('playing');
      await Speech.speak(txt, opts);
      orb?.classList.remove('playing');
    };

    if (!auState.answered) {
      speakWithRipple(card.en, { cardId: card.id, kind: 'word' });
    }

    orb?.addEventListener('click', () => speakWithRipple(card.en, { cardId: card.id, kind: 'word' }));
    root.querySelector('#auPlaySlow')?.addEventListener('click', () => speakWithRipple(card.en, { cardId: card.id, kind: 'word', rate: 0.7 }));
    root.querySelector('#auPlayCtx')?.addEventListener('click', () => speakWithRipple(card.example, { cardId: card.id, kind: 'example', raw: true }));

    const nextQ = () => {
      hideDrawer();
      auState.idx += 1;
      auState.answered = false;
      auState.isCorrect = false;
      auState.userAnswer = '';
      const nc = auState.queue[auState.idx];
      if (nc) {
        const built = buildQuizOptions(nc, Store.getAllCards(), 'en-ru');
        auState.answerVal = built.answer;
        auState.options = built.options;
      } else {
        auState.answerVal = '';
        auState.options = [];
      }
      renderAudioSprint(root, deckId, false);
    };

    const answer = (val, isDict = false) => {
      if (auState.answered) return;
      auState.userAnswer = val;
      const exp = auState.answerVal || cleanRuForQuiz(card.ru);
      auState.isCorrect = isDict ? matchAnswer(val, card.cloze, card.en) : val === exp;
      auState.answered = true;
      if (auState.isCorrect) {
        auState.score += 1;
        auState.combo += 1;
        Store.updateBestCombo(auState.combo);
        if (auState.combo > 0 && auState.combo % 5 === 0) playFx('milestone', auState.combo);
        else playFx('ok', auState.combo);
        Store.recordActivity(true);
      } else {
        auState.wrong += 1;
        auState.combo = 0;
        playFx('bad');
        Store.rateCard(card.id, 1);
      }
      renderAudioSprint(root, deckId, false);
      showDrawer({
        ok: auState.isCorrect,
        title: auState.isCorrect ? (auState.combo >= 3 ? `Верно! Серия ×${auState.combo}` : 'Верно!') : 'Запомни это слово:',
        detailHtml: `<div><strong>${esc(card.en)}</strong> ${card.ipa ? `<span class="dict-ipa">${esc(card.ipa)}</span>` : ''} — ${esc(card.ru)}</div>${card.example ? `<div style="margin-top:4px; font-size:13px; opacity:0.88;">${highlightInSentence(card.example, card.cloze || card.en)}</div>` : ''}`,
        audioText: card.example || card.en,
        audioOpts: card.example ? { cardId: card.id, kind: 'example', raw: true } : { cardId: card.id, kind: 'word' },
        onContinue: nextQ
      });
    };

    root.querySelectorAll('[data-auopt]').forEach((b) => {
      b.addEventListener('click', () => answer(b.dataset.auopt, false));
    });

    const dinp = root.querySelector('#auDictInput');
    if (dinp && !auState.answered && window.innerWidth > 760) {
      dinp.focus();
    }
    dinp?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); dinp.blur(); answer(dinp.value, true); }
    });
    root.querySelector('#auDictCheck')?.addEventListener('click', () => {
      if (dinp) dinp.blur();
      answer(dinp ? dinp.value : '', true);
    });
    root.querySelector('#auKnownBtn')?.addEventListener('click', () => {
      hideDrawer();
      playFx('ok', auState.combo);
      const idxBefore = auState.idx;
      App.markKnownWithUndo(
        card,
        () => {
          auState.queue.splice(idxBefore, 1);
          auState.answered = false;
          auState.isCorrect = false;
          auState.userAnswer = '';
          const nc = auState.queue[auState.idx];
          if (nc) {
            const built = buildQuizOptions(nc, Store.getAllCards(), 'en-ru');
            auState.answerVal = built.answer;
            auState.options = built.options;
          } else {
            auState.answerVal = '';
            auState.options = [];
          }
          renderAudioSprint(root, deckId, false);
        },
        () => {
          if (auState.deckKey === deckId) {
            if (!auState.queue.some((c) => c.id === card.id)) {
              auState.queue.splice(Math.min(idxBefore, auState.queue.length), 0, card);
            }
            auState.idx = Math.min(idxBefore, Math.max(0, auState.queue.length - 1));
            auState.answered = false;
            auState.isCorrect = false;
            auState.userAnswer = '';
            const restored = auState.queue[auState.idx];
            if (restored) {
              const built = buildQuizOptions(restored, Store.getAllCards(), 'en-ru');
              auState.answerVal = built.answer;
              auState.options = built.options;
            }
          }
          App.refreshCurrentView(false);
        }
      );
    });

    window.onkeydown = (e) => {
      if (shouldIgnoreKey(e)) return;
      if (e.key.toLowerCase() === 'r' || e.key.toLowerCase() === 'a') {
        speakWithRipple(card.en, { cardId: card.id, kind: 'word' });
      } else if (mode === 'choice' && !auState.answered && ['1', '2', '3', '4'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (auState.options[idx] !== undefined) {
          e.preventDefault();
          answer(auState.options[idx], false);
        }
      } else if (auState.answered && !isDrawerOpen() && (e.key === 'Enter' || e.code === 'Space')) {
        e.preventDefault();
        nextQ();
      }
    };
  }

  function bindAuToolbar(root, deckId) {
    root.querySelectorAll('#auModeSeg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        stopRoadPlayer();
        hideDrawer();
        Store.setPref('audioMode', btn.dataset.am);
        renderAudioSprint(root, deckId, false);
      });
    });
  }

  // =========================================================================
  // MODE 5: SPEAK & WRITE (MINI-STORY OUTPUT)
  // =========================================================================
  const spState = {
    deckKey: '',
    count: 4,
    oralMode: false,
    targets: [],
    text: '',
    manualUsed: new Set(),
    inspectedId: null,
    timerSec: 60,
    timerId: null
  };

  function pickTargetWords(deckId, count) {
    const cards = Store.getStudyCards(deckId);
    const srs = Store.getState().srs;
    const scored = cards.map((c) => {
      const s = srs[c.id];
      let weight = Math.random();
      if (s && s.lapses > 0) weight += 2.2;
      else if (s && s.interval < 14) weight += 1.5;
      else if (!s) weight += 1.0;
      return { c, weight };
    }).sort((a, b) => b.weight - a.weight);
    return scored.slice(0, Math.min(count, scored.length)).map((x) => x.c);
  }

  function isWordUsedInText(card, text) {
    if (!text) return false;
    const t = normalizeEn(text);
    const rawPieces = card.en
      .replace(/\([^)]*\)/g, '')
      .split('/')
      .map((p) => normalizeEn(p).replace(/^to\s+/, '').trim())
      .filter(Boolean);

    for (const phrase of rawPieces) {
      if (t.includes(phrase)) return true;
      const words = phrase.split(' ').filter((w) => w.length >= 3 && !['the', 'one', 'ones', 'somebody', 'someone', 'something', 'with', 'from', 'into'].includes(w));
      if (words.length === 1) {
        const stem = words[0].length >= 5 ? words[0].slice(0, Math.max(4, words[0].length - 2)) : words[0];
        if (new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(t)) return true;
      } else if (words.length >= 2) {
        const matchedAll = words.every((w) => {
          const stem = w.length >= 5 ? w.slice(0, w.length - 1) : w;
          return new RegExp(`\\b${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(t);
        });
        if (matchedAll) return true;
      }
    }
    return false;
  }

  function stopSpeakTimer() {
    if (spState.timerId) {
      clearInterval(spState.timerId);
      spState.timerId = null;
    }
  }

  function renderSpeakMode(root, deckId, forceNew = false) {
    setCleanup('speak', () => {
      stopSpeakTimer();
      Speech.stop();
      window.onkeydown = null;
    });

    if (forceNew || spState.deckKey !== deckId || !spState.targets.length) {
      stopSpeakTimer();
      spState.deckKey = deckId;
      spState.targets = pickTargetWords(deckId, spState.count);
      spState.text = '';
      spState.manualUsed = new Set();
      spState.inspectedId = null;
      spState.timerSec = 60;
    }

    const usedMap = new Map();
    spState.targets.forEach((c) => {
      const used = spState.oralMode ? spState.manualUsed.has(c.id) : isWordUsedInText(c, spState.text);
      usedMap.set(c.id, used);
    });
    const usedCount = [...usedMap.values()].filter(Boolean).length;
    const inspected = spState.targets.find((c) => c.id === spState.inspectedId);
    const stories = Store.getState().stories || [];

    const settingsHtml = `
      <div class="pop-row">
        <span class="pop-label">Количество слов</span>
        <div class="segmented" id="spCountSegPop">
          ${[3, 4, 5].map((n) => `<button class="seg-btn ${spState.count === n ? 'active' : ''}" data-cnt="${n}">${n} слов</button>`).join('')}
        </div>
      </div>
    `;
    const bindSettings = (popEl) => {
      popEl.querySelectorAll('#spCountSegPop .seg-btn').forEach((b) => {
        b.addEventListener('click', () => {
          spState.count = Number(b.dataset.cnt);
          renderSpeakMode(root, deckId, true);
        });
      });
    };

    const pct = spState.targets.length ? Math.round((usedCount / spState.targets.length) * 100) : 0;
    syncChrome({
      progressPct: pct,
      metaText: `${usedCount} / ${spState.targets.length} слов`,
      isCombo: usedCount === spState.targets.length && usedCount > 0,
      settingsHtml,
      bindSettings
    });

    if (!spState.targets.length) {
      root.innerHTML = `
        <div class="quiz-card" style="text-align:center; padding:38px 22px;">
          <span class="badge known" style="margin-bottom:10px;">Всё знакомо</span>
          <h2 style="margin:0 0 8px;">Все слова в этой колоде отмечены как знакомые</h2>
          <p style="color:var(--text-muted); margin:0 0 20px;">Выбери другую колоду сверху или верни слова в словаре.</p>
          <button class="btn primary" id="spOpenDict">Открыть словарь</button>
        </div>
      `;
      root.querySelector('#spOpenDict')?.addEventListener('click', () => App.navigate('dictionary'));
      return;
    }

    root.innerHTML = `
      <div class="study-inline-bar">
        <div class="segmented" id="spTypeSeg">
          <button class="seg-btn ${!spState.oralMode ? 'active' : ''}" data-oral="0">Письменно</button>
          <button class="seg-btn ${spState.oralMode ? 'active' : ''}" data-oral="1">Устно · 60с</button>
        </div>
        <button class="btn sm subtle" id="spRefresh">Другие слова</button>
      </div>

      <div class="quiz-card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <strong id="spUsedCounter">Вплети эти слова (${usedCount}/${spState.targets.length}):</strong>
          <small style="color:var(--text-soft);">Нажми на слово для подсказки${spState.oralMode ? ' (повторно — отметить)' : ''}</small>
        </div>

        <div class="target-chips" id="spChips">
          ${spState.targets.map((c) => {
            const used = usedMap.get(c.id);
            return `<button class="word-chip ${used ? 'used' : ''}" data-chip="${esc(c.id)}">
              <strong>${used ? '✓ ' : ''}${esc(c.en)}</strong>
              <small>${esc(c.ru)}</small>
            </button>`;
          }).join('')}
        </div>

        ${inspected ? `
          <div class="example-box" style="margin-bottom:14px;">
            <div>
              <strong>${esc(inspected.en)}</strong> ${inspected.ipa ? `<span class="dict-ipa">${esc(inspected.ipa)}</span>` : ''} — ${esc(inspected.ru)}
              ${inspected.example ? `<div style="margin-top:4px; color:var(--text-muted); font-size:13.5px;">${highlightInSentence(inspected.example, inspected.cloze || inspected.en)}</div>` : ''}
            </div>
            <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
              <button class="btn sm known-btn" id="spKnownInsp" title="Отметить как знакомое и заменить слово">${CHECK_SVG} Знаю</button>
              <button class="icon-btn sm" id="spSpeakInsp" title="Озвучить">${SPEAKER_SVG}</button>
            </div>
          </div>
        ` : ''}

        ${!spState.oralMode ? `
          <textarea class="story-area" id="spTextarea" placeholder="Напиши 2–5 предложений на английском, стараясь естественно использовать слова выше...">${esc(spState.text)}</textarea>
          <div style="display:flex; justify-content:space-between; align-items:center; margin-top:14px; gap:8px; flex-wrap:wrap;">
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button class="btn primary" id="spSaveStory" ${!spState.text.trim() ? 'disabled' : ''}>Сохранить и засчитать</button>
              <button class="btn subtle" id="spCopyPrompt" ${!spState.text.trim() ? 'disabled' : ''}>Скопировать для проверки</button>
            </div>
            <small style="color:var(--text-soft);">Подсветка обновляется автоматически</small>
          </div>
        ` : `
          <div style="text-align:center; padding:22px 12px; background:var(--bg); border-radius:16px; border:1px solid var(--border);">
            <div style="font-size:40px; font-weight:800; font-family:var(--font-mono); color:var(--primary);" id="spTimerDisp">${spState.timerSec}s</div>
            <p style="margin:6px 0 16px; color:var(--text-muted); font-size:13.5px;">Расскажи короткую историю вслух и отмечай использованные слова</p>
            <div style="display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
              <button class="btn primary" id="spTimerToggle">${spState.timerId ? 'Пауза' : 'Старт таймера'}</button>
              <button class="btn subtle" id="spTimerReset">Сброс 60с</button>
              <button class="btn tinted" id="spOralCredit" ${usedCount === 0 ? 'disabled' : ''}>Засчитать (${usedCount})</button>
            </div>
          </div>
        `}
      </div>

      ${stories.length ? `
        <div class="section-head" style="max-width:680px; margin:24px auto 10px;">
          <p class="section-label">Журнал мини-историй (${stories.length})</p>
        </div>
        <div class="quiz-card" style="padding:16px 22px;">
          ${stories.slice(0, 8).map((st) => `
            <div class="story-history-item">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
                <div style="display:flex; gap:5px; flex-wrap:wrap;">
                  ${(st.words || []).map((w) => `<span class="badge primary">${esc(w)}</span>`).join('')}
                </div>
                <div style="display:flex; align-items:center; gap:8px;">
                  <small style="color:var(--text-soft);">${new Date(st.date).toLocaleDateString('ru-RU')}</small>
                  <button class="icon-btn sm" data-delstory="${esc(st.id)}" title="Удалить">
                    <svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14"/></svg>
                  </button>
                </div>
              </div>
              <div style="font-size:14px; white-space:pre-wrap;">${esc(st.text)}</div>
            </div>
          `).join('')}
        </div>
      ` : ''}
    `;

    root.querySelectorAll('#spTypeSeg .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        stopSpeakTimer();
        spState.oralMode = b.dataset.oral === '1';
        renderSpeakMode(root, deckId, false);
      });
    });
    root.querySelector('#spRefresh')?.addEventListener('click', () => renderSpeakMode(root, deckId, true));

    root.querySelectorAll('[data-chip]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const id = chip.dataset.chip;
        const card = spState.targets.find((c) => c.id === id);
        if (card) Speech.speak(card.en, { cardId: card.id, kind: 'word' });
        if (spState.oralMode) {
          if (spState.manualUsed.has(id)) spState.manualUsed.delete(id);
          else spState.manualUsed.add(id);
        }
        spState.inspectedId = spState.inspectedId === id ? null : id;
        renderSpeakMode(root, deckId, false);
      });
    });

    root.querySelector('#spSpeakInsp')?.addEventListener('click', () => {
      if (inspected) {
        if (inspected.example) Speech.speak(inspected.example, { cardId: inspected.id, kind: 'example', raw: true });
        else Speech.speak(inspected.en, { cardId: inspected.id, kind: 'word' });
      }
    });
    root.querySelector('#spKnownInsp')?.addEventListener('click', () => {
      if (!inspected) return;
      playFx('ok');
      const targetCard = inspected;
      const idxBefore = spState.targets.findIndex((c) => c.id === targetCard.id);
      App.markKnownWithUndo(
        targetCard,
        () => {
          spState.targets = spState.targets.filter((c) => c.id !== targetCard.id);
          spState.manualUsed.delete(targetCard.id);
          spState.inspectedId = null;
          const usedIds = new Set(spState.targets.map((c) => c.id));
          const pool = shuffle(Store.getStudyCards(deckId).filter((c) => !usedIds.has(c.id)));
          if (pool[0]) {
            spState.targets.splice(Math.min(Math.max(0, idxBefore), spState.targets.length), 0, pool[0]);
          }
          renderSpeakMode(root, deckId, false);
        },
        () => {
          if (spState.deckKey === deckId && !spState.targets.some((c) => c.id === targetCard.id)) {
            spState.targets = [targetCard, ...spState.targets].slice(0, spState.count);
          }
          App.refreshCurrentView(false);
        }
      );
    });

    const ta = root.querySelector('#spTextarea');
    if (ta) {
      ta.addEventListener('input', () => {
        spState.text = ta.value;
        let cnt = 0;
        spState.targets.forEach((c) => {
          const used = isWordUsedInText(c, spState.text);
          if (used) cnt++;
          const el = root.querySelector(`[data-chip="${CSS.escape(c.id)}"]`);
          if (el) {
            el.classList.toggle('used', used);
            const strong = el.querySelector('strong');
            if (strong) strong.textContent = (used ? '✓ ' : '') + c.en;
          }
        });
        const cntEl = root.querySelector('#spUsedCounter');
        if (cntEl) cntEl.textContent = `Вплети эти слова (${cnt}/${spState.targets.length}):`;
        const saveBtn = root.querySelector('#spSaveStory');
        const copyBtn = root.querySelector('#spCopyPrompt');
        if (saveBtn) saveBtn.disabled = !spState.text.trim();
        if (copyBtn) copyBtn.disabled = !spState.text.trim();
        const fill = document.getElementById('studyProgressFill');
        const meta = document.getElementById('studyMetaPill');
        if (fill && spState.targets.length) fill.style.width = `${Math.round((cnt / spState.targets.length) * 100)}%`;
        if (meta) meta.textContent = `${cnt} / ${spState.targets.length} слов`;
      });
    }

    root.querySelector('#spSaveStory')?.addEventListener('click', () => {
      const usedCards = spState.targets.filter((c) => isWordUsedInText(c, spState.text));
      Store.addStory({
        words: spState.targets.map((c) => c.en),
        text: spState.text.trim()
      });
      usedCards.forEach((c) => Store.rateCard(c.id, 3));
      playFx('ok');
      App.toast(`Сохранено! Засчитано слов в SRS: ${usedCards.length}`);
      renderSpeakMode(root, deckId, true);
    });

    root.querySelector('#spCopyPrompt')?.addEventListener('click', async () => {
      const wordsList = spState.targets.map((c) => c.en).join(', ');
      const payload = `Проверь естественность, грамматику и точность употребления целевых слов (${wordsList}) в этом коротком тексте:\n\n${spState.text.trim()}`;
      try {
        await navigator.clipboard.writeText(payload);
        App.toast('Текст с подсказкой скопирован в буфер');
      } catch {
        App.toast('Не удалось скопировать — выдели текст вручную');
      }
    });

    root.querySelector('#spTimerToggle')?.addEventListener('click', () => {
      if (spState.timerId) {
        stopSpeakTimer();
        renderSpeakMode(root, deckId, false);
      } else {
        if (spState.timerSec <= 0) spState.timerSec = 60;
        spState.timerId = setInterval(() => {
          spState.timerSec -= 1;
          const el = root.querySelector('#spTimerDisp');
          if (el) el.textContent = `${spState.timerSec}s`;
          if (spState.timerSec <= 0) {
            stopSpeakTimer();
            playFx('milestone');
            App.toast('Время вышло! Отметь слова, которые успел использовать.');
            renderSpeakMode(root, deckId, false);
          }
        }, 1000);
        renderSpeakMode(root, deckId, false);
      }
    });

    root.querySelector('#spTimerReset')?.addEventListener('click', () => {
      stopSpeakTimer();
      spState.timerSec = 60;
      renderSpeakMode(root, deckId, false);
    });

    root.querySelector('#spOralCredit')?.addEventListener('click', () => {
      spState.targets.filter((c) => spState.manualUsed.has(c.id)).forEach((c) => Store.rateCard(c.id, 3));
      playFx('ok');
      App.toast(`Засчитано в SRS: ${usedCount} слов`);
      renderSpeakMode(root, deckId, true);
    });

    root.querySelectorAll('[data-delstory]').forEach((b) => {
      b.addEventListener('click', () => {
        Store.deleteStory(b.dataset.delstory);
        renderSpeakMode(root, deckId, false);
      });
    });
  }

  window.Modes = {
    renderSprint,
    renderFlashcards,
    renderCloze,
    renderNuances,
    renderAudioSprint,
    renderSpeakMode,
    buildQuizOptions,
    buildClozeOptions,
    cleanRuForQuiz,
    matchAnswer,
    normalizeEn,
    sharesRuMeaning,
    maskHint,
    shuffle,
    formatScoreMeta,
    SPEAKER_SVG,
    CHECK_SVG,
    setCleanup,
    cleanup: () => {
      if (activeCleanup) {
        try { activeCleanup(); } catch (_) {}
      }
      activeCleanup = null;
      activeCleanupMode = null;
    },
    esc,
    highlightInSentence
  };
})();
