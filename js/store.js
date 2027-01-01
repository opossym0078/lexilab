// LexiLab Store: SM-2 SRS Engine, Custom Cards, Stats, Backup & Optional GitHub Gist Sync
(function () {
  const STORAGE_KEY = 'lexilab_state_v1';
  const DAY_MS = 24 * 60 * 60 * 1000;

  const defaultState = () => ({
    updatedAt: 0,
    srs: {},          // cardId -> { reps, interval, ease, due, lapses, lastRated, needFix }
    srsResetMeta: {}, // cardId -> reset timestamp (tombstone for Gist merge)
    pathProgress: {}, // nodeId -> { lessons, lastDone, gold, goldAt, repairedAt }
    customCards: [],  // user-added or .docx-imported cards
    customDecks: [],  // user-created decks via .docx import
    overrides: {},    // cardId -> partial edited fields
    deletedIds: [],   // hidden/deleted custom or base ids
    deletedMeta: {},  // cardId -> deleted timestamp
    knownIds: [],     // user-marked already-known word ids (excluded from training queues)
    knownMeta: {},    // cardId -> { known: boolean, ts: number }
    stories: [],      // Mode 5 saved mini-stories
    deletedStoryMeta: {}, // storyId -> deleted timestamp (tombstone for Gist merge)
    stats: {          // date YYYY-MM-DD -> { reviewed, correct, xp, lessons }
      days: {},
      bestCombo: 0,
      totalXp: 0,
      bestMatchScore: 0,
      lessonsCompleted: 0
    },
    prefs: {
      theme: 'light',
      accent: 'en-GB',
      rate: 1.0,
      selectedDeck: 'all',
      fcDirection: 'en-ru',
      fcTyping: false,
      clozeMode: 'choice',
      audioMode: 'choice',
      audioAutoNext: false,
      dailyGoal: 20,
      soundFx: true,
      haptics: true,
      matchPairs: 'auto',
      matchSpeak: false,
      sprintAutoNext: true,
      sprintDir: 'en-ru'
    },
    gist: {
      token: '',
      gistId: '',
      lastSync: null,
      autoSync: true
    }
  });

  function pruneTimestampMap(meta, limit = 100) {
    if (!meta || typeof meta !== 'object') return {};
    const entries = Object.entries(meta)
      .map(([k, v]) => [k, Number(v) || 0])
      .filter(([, ts]) => ts > 0);
    if (entries.length <= limit) return Object.fromEntries(entries);
    entries.sort((a, b) => b[1] - a[1]);
    return Object.fromEntries(entries.slice(0, limit));
  }

  function normalizeState(parsed, keepGist = null) {
    const def = defaultState();
    const src = (parsed && typeof parsed === 'object') ? parsed : {};
    const loadedPrefs = { ...def.prefs, ...(src.prefs || {}) };
    if (loadedPrefs.rate === 0.95) loadedPrefs.rate = 1.0;
    if (loadedPrefs.selectedDeck === 'fixes') loadedPrefs.selectedDeck = 'all';

    const updatedAt = Number(src.updatedAt) || 0;
    const knownIds = Array.isArray(src.knownIds) ? [...new Set(src.knownIds)] : [];
    const knownMeta = { ...(src.knownMeta && typeof src.knownMeta === 'object' ? src.knownMeta : {}) };
    for (const id of knownIds) {
      if (!knownMeta[id]) knownMeta[id] = { known: true, ts: updatedAt || 1 };
    }
    const deletedIds = Array.isArray(src.deletedIds) ? [...new Set(src.deletedIds)] : [];
    const deletedMeta = { ...(src.deletedMeta && typeof src.deletedMeta === 'object' ? src.deletedMeta : {}) };
    for (const id of deletedIds) {
      if (!deletedMeta[id]) deletedMeta[id] = updatedAt || 1;
    }

    const srsResetMeta = {};
    if (src.srsResetMeta && typeof src.srsResetMeta === 'object') {
      for (const [k, v] of Object.entries(src.srsResetMeta)) {
        const ts = Number(v) || 0;
        if (ts > 0) srsResetMeta[k] = ts;
      }
    }
    const deletedStoryMeta = pruneTimestampMap(src.deletedStoryMeta, 100);

    const rawGist = keepGist || { ...def.gist, ...(src.gist || {}) };
    if (typeof rawGist.autoSync !== 'boolean') rawGist.autoSync = true;

    const pathProgress = {};
    if (src.pathProgress && typeof src.pathProgress === 'object') {
      for (const [k, v] of Object.entries(src.pathProgress)) {
        if (!v || typeof v !== 'object') continue;
        pathProgress[k] = {
          lessons: Number(v.lessons) || 0,
          lastDone: Number(v.lastDone) || 0,
          gold: Boolean(v.gold),
          goldAt: Number(v.goldAt) || 0,
          repairedAt: Number(v.repairedAt) || 0
        };
      }
    }

    return {
      ...def,
      ...src,
      updatedAt,
      srs: { ...(src.srs || {}) },
      srsResetMeta,
      pathProgress,
      customCards: Array.isArray(src.customCards) ? [...src.customCards] : [],
      customDecks: Array.isArray(src.customDecks) ? [...src.customDecks] : [],
      overrides: { ...(src.overrides || {}) },
      deletedIds,
      deletedMeta,
      knownIds,
      knownMeta,
      stories: Array.isArray(src.stories) ? [...src.stories] : [],
      deletedStoryMeta,
      stats: {
        ...def.stats,
        ...(src.stats || {}),
        days: { ...((src.stats && src.stats.days) || {}) },
        bestCombo: Number((src.stats && src.stats.bestCombo) || 0),
        totalXp: Number((src.stats && src.stats.totalXp) || 0),
        bestMatchScore: Number((src.stats && src.stats.bestMatchScore) || 0),
        lessonsCompleted: Number((src.stats && src.stats.lessonsCompleted) || 0)
      },
      prefs: loadedPrefs,
      gist: rawGist
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      return normalizeState(JSON.parse(raw));
    } catch (e) {
      console.warn('Failed to load state:', e);
      return defaultState();
    }
  }

  let state = loadState();
  const listeners = new Set();
  let syncStatus = { state: 'idle', error: '' };
  let syncInFlight = null;
  let pendingSync = false;
  let autoSyncTimer = null;
  let lastQuotaToastAt = 0;

  // Derived O(1) caches + monotonic version counters
  let cache = null;
  let structureVersion = 1;
  let stateVersion = 1;

  function invalidateCache(bumpStructure = true) {
    cache = null;
    if (bumpStructure) structureVersion += 1;
  }

  function ensureCache() {
    if (cache) return cache;
    const baseDecks = (window.VOCAB_BASE && window.VOCAB_BASE.decks) || [];
    const baseCards = (window.VOCAB_BASE && window.VOCAB_BASE.cards) || [];
    const knownSet = new Set(Array.isArray(state.knownIds) ? state.knownIds : []);
    const deletedSet = new Set(Array.isArray(state.deletedIds) ? state.deletedIds : []);
    const overrides = state.overrides || {};
    const allDecks = [...baseDecks, ...(state.customDecks || [])];

    const allCards = [];
    const cardsById = new Map();
    const cardsByDeck = new Map();
    const studyCardsByDeck = new Map();
    const allStudy = [];

    for (const raw of [...baseCards, ...(state.customCards || [])]) {
      if (!raw || !raw.id || deletedSet.has(raw.id)) continue;
      const card = overrides[raw.id] ? { ...raw, ...overrides[raw.id] } : raw;
      allCards.push(card);
      cardsById.set(card.id, card);

      let deckArr = cardsByDeck.get(card.deck);
      if (!deckArr) {
        deckArr = [];
        cardsByDeck.set(card.deck, deckArr);
      }
      deckArr.push(card);

      if (!knownSet.has(card.id)) {
        allStudy.push(card);
        let studyArr = studyCardsByDeck.get(card.deck);
        if (!studyArr) {
          studyArr = [];
          studyCardsByDeck.set(card.deck, studyArr);
        }
        studyArr.push(card);
      }
    }
    studyCardsByDeck.set('__all__', allStudy);

    cache = { knownSet, deletedSet, allDecks, allCards, cardsById, cardsByDeck, studyCardsByDeck };
    return cache;
  }

  function notifyListeners() {
    listeners.forEach((fn) => fn(state, syncStatus));
  }

  function setSyncStatus(nextState, error = '') {
    syncStatus = { state: nextState, error };
    notifyListeners();
  }

  function save(markDirty = false) {
    if (markDirty) state.updatedAt = Date.now();
    stateVersion += 1;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('Failed to save state:', e);
      const now = Date.now();
      if (now - lastQuotaToastAt > 15000) {
        lastQuotaToastAt = now;
        if (window.App && typeof window.App.toast === 'function') {
          window.App.toast('Не удалось сохранить данные: память браузера переполнена');
        }
      }
    }
    notifyListeners();
    if (markDirty) scheduleAutoSync();
  }

  function todayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function recordActivity(isCorrect = true, markDirty = true) {
    const k = todayKey();
    if (!state.stats.days[k]) state.stats.days[k] = { reviewed: 0, correct: 0, xp: 0, lessons: 0 };
    state.stats.days[k].reviewed += 1;
    if (isCorrect) state.stats.days[k].correct += 1;
    save(markDirty);
  }

  function addXp(amount, { lessonDone = false } = {}) {
    const add = Math.max(0, Math.round(Number(amount) || 0));
    const k = todayKey();
    if (!state.stats.days[k]) state.stats.days[k] = { reviewed: 0, correct: 0, xp: 0, lessons: 0 };
    state.stats.days[k].xp = (Number(state.stats.days[k].xp) || 0) + add;
    state.stats.totalXp = (Number(state.stats.totalXp) || 0) + add;
    if (lessonDone) {
      state.stats.days[k].lessons = (Number(state.stats.days[k].lessons) || 0) + 1;
      state.stats.lessonsCompleted = (Number(state.stats.lessonsCompleted) || 0) + 1;
    }
    save(true);
    return state.stats.totalXp;
  }

  function getTodayXp() {
    const k = todayKey();
    return (state.stats.days[k] && Number(state.stats.days[k].xp)) || 0;
  }

  function updateBestMatchScore(score) {
    const val = Math.max(0, Math.round(Number(score) || 0));
    if (val > (state.stats.bestMatchScore || 0)) {
      state.stats.bestMatchScore = val;
      save(true);
      return true;
    }
    return false;
  }

  function getNodeProgress(nodeId) {
    const cur = state.pathProgress && state.pathProgress[nodeId];
    return cur
      ? {
          lessons: Number(cur.lessons) || 0,
          lastDone: Number(cur.lastDone) || 0,
          gold: Boolean(cur.gold),
          goldAt: Number(cur.goldAt) || 0,
          repairedAt: Number(cur.repairedAt) || 0
        }
      : { lessons: 0, lastDone: 0, gold: false, goldAt: 0, repairedAt: 0 };
  }

  function markNodeLessonDone(nodeId, { gold = false, repaired = false } = {}) {
    if (!nodeId) return null;
    if (!state.pathProgress || typeof state.pathProgress !== 'object') state.pathProgress = {};
    const prev = getNodeProgress(nodeId);
    const now = Date.now();
    const next = {
      lessons: prev.lessons + 1,
      lastDone: now,
      gold: prev.gold || Boolean(gold),
      goldAt: gold ? now : prev.goldAt,
      repairedAt: repaired ? now : prev.repairedAt
    };
    state.pathProgress[nodeId] = next;
    save(true);
    return { ...next };
  }

  function getTodayCount() {
    const k = todayKey();
    return (state.stats.days[k] && state.stats.days[k].reviewed) || 0;
  }

  function getStreak() {
    let streak = 0;
    const now = new Date();
    for (let i = 0; i < 365; i++) {
      const d = new Date(now.getTime() - i * DAY_MS);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const count = (state.stats.days[k] && state.stats.days[k].reviewed) || 0;
      if (count > 0) {
        streak++;
      } else if (i === 0) {
        continue; // allow today not yet started without breaking yesterday's streak
      } else {
        break;
      }
    }
    return streak;
  }

  function updateBestCombo(combo) {
    const val = Number(combo) || 0;
    if (val > (state.stats.bestCombo || 0)) {
      state.stats.bestCombo = val;
      save(true);
    }
  }

  function getDailyGoalProgress() {
    const today = getTodayCount();
    const goal = Math.max(1, Number(state.prefs.dailyGoal) || 20);
    return {
      today,
      goal,
      pct: Math.min(100, Math.round((today / goal) * 100))
    };
  }

  // SM-2 Calculation (rating: 1=Again, 2=Hard, 3=Good, 4=Easy)
  function computeNextSRS(prev, rating) {
    const now = Date.now();
    const p = prev || { reps: 0, interval: 0, ease: 2.5, due: 0, lapses: 0, lastRated: 0 };
    let { reps, interval, ease, lapses } = p;

    if (rating === 1) {
      reps = 0;
      interval = 0;
      ease = Math.max(1.3, ease - 0.2);
      lapses += 1;
      return {
        reps,
        interval,
        ease: Number(ease.toFixed(2)),
        due: now + 10 * 60 * 1000, // 10 min
        lapses,
        lastRated: now,
        label: '<10 мин'
      };
    }

    if (rating === 2) {
      ease = Math.max(1.3, ease - 0.15);
      if (reps === 0) interval = 1;
      else if (reps === 1) interval = 2;
      else interval = Math.max(2, Math.round(interval * 1.2));
      reps += 1;
    } else if (rating === 3) {
      if (reps === 0) interval = 1;
      else if (reps === 1) interval = 4;
      else interval = Math.round(interval * ease);
      reps += 1;
    } else if (rating === 4) {
      ease = Math.min(3.0, ease + 0.15);
      if (reps === 0) interval = 4;
      else if (reps === 1) interval = 7;
      else interval = Math.round(interval * ease * 1.3);
      reps += 1;
    }

    return {
      reps,
      interval,
      ease: Number(ease.toFixed(2)),
      due: now + interval * DAY_MS,
      lapses,
      lastRated: now,
      label: formatInterval(interval)
    };
  }

  function formatInterval(days) {
    if (days <= 0) return '<10 мин';
    if (days === 1) return '1 дн.';
    if (days < 30) return `${days} дн.`;
    const months = Math.round(days / 30);
    return `${months} мес.`;
  }

  function rateCard(cardId, rating, opts = {}) {
    const prev = state.srs[cardId];
    const next = computeNextSRS(prev, rating);
    const { label, ...stored } = next;

    if (rating === 1) {
      stored.needFix = true;
    } else if (opts.markMistake) {
      stored.needFix = true;
      stored.lapses = (stored.lapses || 0) + 1;
    } else if (opts.resolveMistake) {
      stored.needFix = false;
    } else if (rating >= 3 && stored.interval >= 4) {
      stored.needFix = false;
    } else if (prev && typeof prev.needFix === 'boolean') {
      stored.needFix = prev.needFix;
    }

    state.srs[cardId] = stored;
    if (opts.skipActivity) save(true);
    else recordActivity(rating >= 3);
    return stored;
  }

  function recordLessonOutcome(cardId, { errors = 0, mode = 'standard' } = {}) {
    const prev = state.srs[cardId];
    const prevInterval = prev ? (prev.interval || 0) : 0;
    let rating = 3;
    let stored;
    if (mode === 'mistakes') {
      if (errors === 0) {
        rating = 3;
        stored = rateCard(cardId, 3, { resolveMistake: true });
      } else {
        rating = 1;
        stored = rateCard(cardId, 1);
      }
    } else if (mode === 'legendary') {
      if (errors === 0) {
        rating = 4;
        stored = rateCard(cardId, 4, { resolveMistake: true });
      } else if (errors === 1) {
        rating = 2;
        stored = rateCard(cardId, 2, { markMistake: true });
      } else {
        rating = 1;
        stored = rateCard(cardId, 1);
      }
    } else {
      if (errors === 0) {
        rating = 3;
        stored = rateCard(cardId, 3, { resolveMistake: true });
      } else if (errors === 1) {
        rating = 2;
        stored = rateCard(cardId, 2, { markMistake: true });
      } else {
        rating = 1;
        stored = rateCard(cardId, 1);
      }
    }
    return {
      cardId,
      prevInterval,
      nextInterval: stored.interval,
      label: formatInterval(stored.interval),
      rating
    };
  }

  function getMistakeCards(deckId = 'all') {
    const cards = getStudyCards(deckId);
    const srs = state.srs || {};
    return cards
      .filter((c) => {
        const s = srs[c.id];
        if (!s) return false;
        if (s.needFix === true) return true;
        if (s.needFix === undefined && s.lapses > 0 && (s.interval <= 3 || s.ease < 2.2)) return true;
        return false;
      })
      .sort((a, b) => {
        const sa = srs[a.id] || {};
        const sb = srs[b.id] || {};
        return (sb.lastRated || 0) - (sa.lastRated || 0) || (sb.lapses || 0) - (sa.lapses || 0);
      });
  }

  function previewIntervals(cardId) {
    const prev = state.srs[cardId];
    return {
      1: computeNextSRS(prev, 1).label,
      2: computeNextSRS(prev, 2).label,
      3: computeNextSRS(prev, 3).label,
      4: computeNextSRS(prev, 4).label
    };
  }

  function getCardStatus(cardId) {
    if (isCardKnown(cardId)) return 'known';
    const s = state.srs[cardId];
    if (!s || (s.reps === 0 && s.lapses === 0)) return 'new';
    if (s.lapses >= 2 && s.interval <= 2) return 'hard';
    if (s.interval >= 14) return 'mastered';
    return 'learning';
  }

  function isCardDue(cardId) {
    if (isCardKnown(cardId)) return false;
    const s = state.srs[cardId];
    if (!s) return false; // new cards handled separately
    return s.due <= Date.now();
  }

  function isCardKnown(cardId) {
    return ensureCache().knownSet.has(cardId);
  }

  function setCardKnown(cardId, known = true) {
    if (!Array.isArray(state.knownIds)) state.knownIds = [];
    if (!state.knownMeta || typeof state.knownMeta !== 'object') state.knownMeta = {};
    const exists = ensureCache().knownSet.has(cardId);
    const ts = Date.now();
    if (known && !exists) {
      state.knownIds.push(cardId);
      state.knownMeta[cardId] = { known: true, ts };
      invalidateCache(true);
      save(true);
    } else if (!known && exists) {
      state.knownIds = state.knownIds.filter((id) => id !== cardId);
      state.knownMeta[cardId] = { known: false, ts };
      invalidateCache(true);
      save(true);
    }
    return isCardKnown(cardId);
  }

  function toggleCardKnown(cardId) {
    return setCardKnown(cardId, !isCardKnown(cardId));
  }

  function getAllDecks() {
    return ensureCache().allDecks.slice();
  }

  function getAllCards() {
    return ensureCache().allCards.slice();
  }

  function getCardById(cardId) {
    return ensureCache().cardsById.get(cardId) || null;
  }

  function getCardsByDeck(deckId) {
    const c = ensureCache();
    if (!deckId || deckId === 'all' || deckId === 'fixes') return c.allCards.slice();
    if (deckId === 'hard') {
      return c.allCards.filter((card) => {
        if (c.knownSet.has(card.id)) return false;
        const s = state.srs[card.id];
        return s && (s.lapses > 0 || s.ease < 2.2);
      });
    }
    return (c.cardsByDeck.get(deckId) || []).slice();
  }

  function getStudyCards(deckId) {
    if (deckId === 'hard') return getCardsByDeck('hard');
    const c = ensureCache();
    if (!deckId || deckId === 'all' || deckId === 'fixes') {
      return (c.studyCardsByDeck.get('__all__') || []).slice();
    }
    return (c.studyCardsByDeck.get(deckId) || []).slice();
  }

  function getDeckStats(deckId) {
    const cards = getCardsByDeck(deckId);
    const knownSet = ensureCache().knownSet;
    let due = 0, fresh = 0, learning = 0, mastered = 0, known = 0, hard = 0;
    const now = Date.now();
    for (const c of cards) {
      if (knownSet.has(c.id)) {
        known++;
        continue;
      }
      const s = state.srs[c.id];
      if (!s) {
        fresh++;
      } else {
        if (s.due <= now) due++;
        if (s.interval >= 14) mastered++;
        else learning++;
        if (s.lapses > 0 && s.interval <= 3) hard++;
      }
    }
    const completed = mastered + known;
    const pct = cards.length ? Math.round(((completed + learning * 0.45) / cards.length) * 100) : 0;
    return { total: cards.length, due, fresh, learning, mastered, known, completed, hard, pct };
  }

  function addCustomCards(newCards, newDeckObj = null) {
    if (newDeckObj && !getAllDecks().some((d) => d.id === newDeckObj.id)) {
      state.customDecks.push(newDeckObj);
    }
    const existingKeys = new Set(getAllCards().map((c) => c.en.trim().toLowerCase()));
    let added = 0;
    for (const card of newCards) {
      const key = (card.en || '').trim().toLowerCase();
      if (!key || existingKeys.has(key)) continue;
      existingKeys.add(key);
      state.customCards.push({
        id: card.id || `cust-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        deck: card.deck || 'english',
        section: card.section || 'Импортировано',
        en: card.en.trim(),
        ipa: (card.ipa || '').trim(),
        ru: (card.ru || '').trim(),
        pos: card.pos || 'phrase',
        example: (card.example || '').trim(),
        cloze: (card.cloze || card.en || '').trim(),
        note: (card.note || '').trim(),
        custom: true
      });
      added++;
    }
    invalidateCache(true);
    save(true);
    return added;
  }

  function updateCard(cardId, patch) {
    const idx = state.customCards.findIndex((c) => c.id === cardId);
    if (idx >= 0) {
      state.customCards[idx] = { ...state.customCards[idx], ...patch };
    } else {
      state.overrides[cardId] = { ...(state.overrides[cardId] || {}), ...patch };
    }
    invalidateCache(true);
    save(true);
  }

  function deleteCard(cardId) {
    const idx = state.customCards.findIndex((c) => c.id === cardId);
    if (idx >= 0) state.customCards.splice(idx, 1);
    else if (!state.deletedIds.includes(cardId)) state.deletedIds.push(cardId);
    if (!state.deletedMeta || typeof state.deletedMeta !== 'object') state.deletedMeta = {};
    state.deletedMeta[cardId] = Date.now();
    if (Array.isArray(state.knownIds)) state.knownIds = state.knownIds.filter((id) => id !== cardId);
    if (state.knownMeta && state.knownMeta[cardId]) {
      state.knownMeta[cardId] = { known: false, ts: Date.now() };
    }
    delete state.srs[cardId];
    invalidateCache(true);
    save(true);
  }

  function resetCardSRS(cardId) {
    if (!state.srsResetMeta || typeof state.srsResetMeta !== 'object') state.srsResetMeta = {};
    state.srsResetMeta[cardId] = Date.now();
    delete state.srs[cardId];
    save(true);
  }

  function addStory(entry) {
    state.stories.unshift({
      id: `st-${Date.now()}`,
      date: new Date().toISOString(),
      words: entry.words,
      text: entry.text
    });
    if (state.stories.length > 60) state.stories.length = 60;
    save(true);
  }

  function deleteStory(id) {
    if (!state.deletedStoryMeta || typeof state.deletedStoryMeta !== 'object') state.deletedStoryMeta = {};
    state.deletedStoryMeta[id] = Date.now();
    state.deletedStoryMeta = pruneTimestampMap(state.deletedStoryMeta, 100);
    state.stories = state.stories.filter((s) => s.id !== id);
    save(true);
  }

  function setPref(key, val) {
    state.prefs[key] = val;
    save(key === 'dailyGoal');
  }

  function setGistConfig(patch) {
    state.gist = { ...state.gist, ...patch };
    save(false);
  }

  function exportJSON() {
    const { gist, ...safeState } = state; // never export personal token in backup file
    return JSON.stringify({ app: 'LexiLab', exportedAt: new Date().toISOString(), data: safeState }, null, 2);
  }

  function importJSON(rawStr, opts = {}) {
    const parsed = JSON.parse(rawStr);
    const incoming = parsed.data || parsed;
    if (!incoming || typeof incoming !== 'object') throw new Error('Неверный формат JSON');
    state = normalizeState(incoming, state.gist);
    invalidateCache(true);
    save(Boolean(opts.markDirty));
  }

  function mergeStates(localRaw, remoteRaw) {
    const local = normalizeState(localRaw, state.gist);
    const remote = normalizeState(remoteRaw, state.gist);
    const remoteNewer = (remote.updatedAt || 0) > (local.updatedAt || 0);

    // 1. SRS & Reset tombstones: pick higher lastRated (tie-break: reps, then interval), omit if reset tombstone is newer
    const srsResetMeta = {};
    const resetKeys = new Set([
      ...Object.keys(local.srsResetMeta || {}),
      ...Object.keys(remote.srsResetMeta || {})
    ]);
    for (const id of resetKeys) {
      const ts = Math.max(Number(local.srsResetMeta?.[id]) || 0, Number(remote.srsResetMeta?.[id]) || 0);
      if (ts > 0) srsResetMeta[id] = ts;
    }

    const srs = {};
    const srsKeys = new Set([...Object.keys(local.srs), ...Object.keys(remote.srs)]);
    for (const id of srsKeys) {
      const a = local.srs[id];
      const b = remote.srs[id];
      let chosen = null;
      if (!a) chosen = { ...b };
      else if (!b) chosen = { ...a };
      else {
        const ta = Number(a.lastRated) || 0;
        const tb = Number(b.lastRated) || 0;
        if (tb > ta) chosen = { ...b };
        else if (ta > tb) chosen = { ...a };
        else chosen = ((b.reps || 0) > (a.reps || 0) || ((b.reps || 0) === (a.reps || 0) && (b.interval || 0) > (a.interval || 0))) ? { ...b } : { ...a };
      }
      if (chosen && (srsResetMeta[id] || 0) <= (Number(chosen.lastRated) || 0)) {
        srs[id] = chosen;
      }
    }

    // 2. Deleted IDs + timestamps
    const deletedMeta = {};
    const delIds = new Set([...Object.keys(local.deletedMeta), ...Object.keys(remote.deletedMeta), ...local.deletedIds, ...remote.deletedIds]);
    for (const id of delIds) {
      deletedMeta[id] = Math.max(Number(local.deletedMeta[id]) || 0, Number(remote.deletedMeta[id]) || 0) || 1;
    }
    const deletedIds = Object.keys(deletedMeta);
    const deletedSet = new Set(deletedIds);

    // 3. Known IDs + knownMeta (most recent toggle timestamp wins)
    const knownMeta = {};
    const knownAll = new Set([
      ...Object.keys(local.knownMeta),
      ...Object.keys(remote.knownMeta),
      ...local.knownIds,
      ...remote.knownIds
    ]);
    for (const id of knownAll) {
      if (deletedSet.has(id)) continue;
      const a = local.knownMeta[id];
      const b = remote.knownMeta[id];
      if (!a && !b) continue;
      if (!a) knownMeta[id] = { ...b };
      else if (!b) knownMeta[id] = { ...a };
      else knownMeta[id] = (Number(b.ts) || 0) > (Number(a.ts) || 0) ? { ...b } : { ...a };
    }
    const knownIds = Object.keys(knownMeta).filter((id) => knownMeta[id] && knownMeta[id].known);

    // 4. Custom decks & cards (union by id)
    const deckMap = new Map();
    for (const d of [...local.customDecks, ...remote.customDecks]) {
      if (d && d.id) deckMap.set(d.id, d);
    }
    const customDecks = [...deckMap.values()];

    const cardMap = new Map();
    for (const c of (remoteNewer ? [...local.customCards, ...remote.customCards] : [...remote.customCards, ...local.customCards])) {
      if (c && c.id && !deletedSet.has(c.id)) cardMap.set(c.id, c);
    }
    const customCards = [...cardMap.values()];

    // 5. Overrides
    const overrides = {};
    const ovKeys = new Set([...Object.keys(local.overrides), ...Object.keys(remote.overrides)]);
    for (const id of ovKeys) {
      if (deletedSet.has(id)) continue;
      overrides[id] = remoteNewer
        ? { ...(local.overrides[id] || {}), ...(remote.overrides[id] || {}) }
        : { ...(remote.overrides[id] || {}), ...(local.overrides[id] || {}) };
    }

    // 6. Stories & deleted tombstones (union by id, newest first, max 60)
    const deletedStoryRaw = {};
    for (const [id, ts] of Object.entries(local.deletedStoryMeta || {})) {
      deletedStoryRaw[id] = Math.max(deletedStoryRaw[id] || 0, Number(ts) || 0);
    }
    for (const [id, ts] of Object.entries(remote.deletedStoryMeta || {})) {
      deletedStoryRaw[id] = Math.max(deletedStoryRaw[id] || 0, Number(ts) || 0);
    }
    const deletedStoryMeta = pruneTimestampMap(deletedStoryRaw, 100);

    const storyMap = new Map();
    for (const st of [...local.stories, ...remote.stories]) {
      if (st && st.id && !deletedStoryMeta[st.id] && !storyMap.has(st.id)) storyMap.set(st.id, st);
    }
    const stories = [...storyMap.values()]
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      .slice(0, 60);

    // 7. Daily stats (max per day)
    const days = {};
    const dayKeys = new Set([...Object.keys(local.stats.days), ...Object.keys(remote.stats.days)]);
    for (const dk of dayKeys) {
      const a = local.stats.days[dk] || {};
      const b = remote.stats.days[dk] || {};
      days[dk] = {
        reviewed: Math.max(Number(a.reviewed) || 0, Number(b.reviewed) || 0),
        correct: Math.max(Number(a.correct) || 0, Number(b.correct) || 0),
        xp: Math.max(Number(a.xp) || 0, Number(b.xp) || 0),
        lessons: Math.max(Number(a.lessons) || 0, Number(b.lessons) || 0)
      };
    }

    // 8. Learning path progress
    const pathProgress = {};
    const nodeKeys = new Set([
      ...Object.keys(local.pathProgress || {}),
      ...Object.keys(remote.pathProgress || {})
    ]);
    for (const nk of nodeKeys) {
      const a = (local.pathProgress && local.pathProgress[nk]) || {};
      const b = (remote.pathProgress && remote.pathProgress[nk]) || {};
      pathProgress[nk] = {
        lessons: Math.max(Number(a.lessons) || 0, Number(b.lessons) || 0),
        lastDone: Math.max(Number(a.lastDone) || 0, Number(b.lastDone) || 0),
        gold: Boolean(a.gold || b.gold),
        goldAt: Math.max(Number(a.goldAt) || 0, Number(b.goldAt) || 0),
        repairedAt: Math.max(Number(a.repairedAt) || 0, Number(b.repairedAt) || 0)
      };
    }

    const prefs = { ...local.prefs };
    if (remoteNewer && remote.prefs && Number(remote.prefs.dailyGoal) > 0) {
      prefs.dailyGoal = Number(remote.prefs.dailyGoal);
    }

    return normalizeState({
      updatedAt: Math.max(local.updatedAt || 0, remote.updatedAt || 0),
      srs,
      srsResetMeta,
      pathProgress,
      customCards,
      customDecks,
      overrides,
      deletedIds,
      deletedMeta,
      knownIds,
      knownMeta,
      stories,
      deletedStoryMeta,
      stats: {
        days,
        bestCombo: Math.max(Number(local.stats.bestCombo) || 0, Number(remote.stats.bestCombo) || 0),
        totalXp: Math.max(Number(local.stats.totalXp) || 0, Number(remote.stats.totalXp) || 0),
        bestMatchScore: Math.max(Number(local.stats.bestMatchScore) || 0, Number(remote.stats.bestMatchScore) || 0),
        lessonsCompleted: Math.max(Number(local.stats.lessonsCompleted) || 0, Number(remote.stats.lessonsCompleted) || 0)
      },
      prefs
    }, local.gist);
  }

  function contentSignature(st) {
    return JSON.stringify({
      srs: st.srs,
      srsResetMeta: st.srsResetMeta,
      pathProgress: st.pathProgress,
      customCards: st.customCards,
      customDecks: st.customDecks,
      overrides: st.overrides,
      deletedIds: [...(st.deletedIds || [])].sort(),
      knownIds: [...(st.knownIds || [])].sort(),
      stories: st.stories,
      deletedStoryMeta: st.deletedStoryMeta,
      stats: st.stats,
      dailyGoal: st.prefs && st.prefs.dailyGoal
    });
  }

  function toBase64Url(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function fromBase64Url(b64u) {
    const b64 = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function encodePairingCode(token, gistId) {
    const t = String(token || '').trim();
    const g = String(gistId || '').trim();
    return 'LL1:' + toBase64Url(`${t}|${g}`);
  }

  function decodePairingCode(raw) {
    let s = String(raw || '').trim();
    if (!s) throw new Error('Вставь токен GitHub или код подключения');

    const pairPos = s.indexOf('#pair=');
    if (pairPos >= 0) {
      s = decodeURIComponent(s.slice(pairPos + 6).split('&')[0]);
    } else if (s.startsWith('lexilab://')) {
      const hashPos = s.indexOf('#');
      if (hashPos >= 0) s = decodeURIComponent(s.slice(hashPos + 1));
    }
    s = s.trim();

    if (s.startsWith('LL1:')) {
      try {
        const decoded = fromBase64Url(s.slice(4));
        const sep = decoded.indexOf('|');
        const token = (sep >= 0 ? decoded.slice(0, sep) : decoded).trim();
        const gistId = (sep >= 0 ? decoded.slice(sep + 1) : '').trim();
        if (!token) throw new Error('empty');
        return { token, gistId };
      } catch (_) {
        throw new Error('Неверный формат кода подключения');
      }
    }

    if (/^(ghp_|github_pat_|gho_)[A-Za-z0-9_]+$/.test(s)) {
      return { token: s, gistId: '' };
    }

    if (/^[a-f0-9]{20,40}$/i.test(s) || /^https?:\/\/gist\.github\.com\//i.test(s)) {
      throw new Error('Это Gist ID (только адрес), а не ключ доступа. Скопируй код «LL1:...» в ⚙ на подключённом устройстве или вставь GitHub-токен (ghp_...)');
    }

    throw new Error('Неверный формат кода или токена');
  }

  async function fetchWithTimeout(url, opts = {}, timeoutMs = 15000) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      return await fetch(url, ctrl ? { ...opts, signal: ctrl.signal } : opts);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function formatApiError(res) {
    if (res.status === 401) return 'Неверный или истёкший GitHub-токен';
    if (res.status === 403 || res.status === 429) return 'Нет доступа (нужно право gist) или превышен лимит GitHub API';
    return `Ошибка GitHub API: ${res.status}`;
  }

  async function readGistFileContent(file, headers) {
    if (!file) return '';
    if (file.truncated && file.raw_url) {
      const rawRes = await fetchWithTimeout(file.raw_url, { headers });
      if (!rawRes.ok) throw new Error(formatApiError(rawRes));
      return rawRes.text();
    }
    return file.content || '';
  }

  async function findExistingLexilabGist(headers) {
    const res = await fetchWithTimeout('https://api.github.com/gists?per_page=100', { headers });
    if (!res.ok) throw new Error(formatApiError(res));
    const list = await res.json();
    if (!Array.isArray(list)) return null;
    return list.find((g) => g && g.files && g.files['lexilab-progress.json']) || null;
  }

  async function runSyncGist(direction = 'sync') {
    const { token } = state.gist;
    let gistId = (state.gist.gistId || '').trim();
    if (!token) throw new Error('Укажи GitHub Token (с правом gist)');

    if (navigator.onLine === false) {
      setSyncStatus('offline', 'Нет сети');
      throw new Error('Нет подключения к интернету');
    }

    setSyncStatus('syncing', '');
    const headers = {
      'Authorization': `Bearer ${token.trim()}`,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json'
    };

    try {
      if (direction === 'pull') {
        if (!gistId) {
          const found = await findExistingLexilabGist(headers);
          if (found) {
            gistId = found.id;
            state.gist.gistId = gistId;
          }
        }
        if (!gistId) throw new Error('На GitHub ещё нет сохранённого прогресса (Gist)');
        const res = await fetchWithTimeout(`https://api.github.com/gists/${gistId}`, { headers });
        if (!res.ok) throw new Error(formatApiError(res));
        const data = await res.json();
        const file = data.files && data.files['lexilab-progress.json'];
        const fileText = await readGistFileContent(file, headers);
        if (!fileText) throw new Error('В этом Gist нет файла lexilab-progress.json');
        importJSON(fileText, { markDirty: false });
        state.gist.gistId = gistId;
        state.gist.lastSync = new Date().toISOString();
        save(false);
        setSyncStatus('ok', '');
        return { action: 'pull', gistId };
      }

      if (direction === 'sync') {
        if (!gistId) {
          const found = await findExistingLexilabGist(headers);
          if (found) {
            gistId = found.id;
            state.gist.gistId = gistId;
          }
        }
        if (gistId) {
          const res = await fetchWithTimeout(`https://api.github.com/gists/${gistId}`, { headers });
          if (res.status === 404) {
            gistId = '';
            state.gist.gistId = '';
          } else {
            if (!res.ok) throw new Error(formatApiError(res));
            const data = await res.json();
            const file = data.files && data.files['lexilab-progress.json'];
            const fileText = await readGistFileContent(file, headers);
            if (fileText) {
              const parsedRemote = JSON.parse(fileText);
              const remoteObj = normalizeState(parsedRemote.data || parsedRemote, state.gist);
              const merged = mergeStates(state, remoteObj);
              const localChanged = contentSignature(merged) !== contentSignature(state);
              const remoteChanged = contentSignature(merged) !== contentSignature(remoteObj);
              state = merged;
              invalidateCache(true);
              if (remoteChanged) {
                const patchRes = await fetchWithTimeout(`https://api.github.com/gists/${gistId}`, {
                  method: 'PATCH',
                  headers,
                  body: JSON.stringify({ files: { 'lexilab-progress.json': { content: exportJSON() } } })
                });
                if (!patchRes.ok) throw new Error(formatApiError(patchRes));
              }
              state.gist.gistId = gistId;
              state.gist.lastSync = new Date().toISOString();
              save(false);
              setSyncStatus('ok', '');
              return { action: 'sync', gistId, localChanged, remoteChanged };
            }
          }
        }
      }

      // push or initial Gist creation
      const body = JSON.stringify({
        description: 'LexiLab — прогресс и словарь английского',
        public: false,
        files: {
          'lexilab-progress.json': { content: exportJSON() }
        }
      });
      const url = gistId
        ? `https://api.github.com/gists/${gistId}`
        : 'https://api.github.com/gists';
      const method = gistId ? 'PATCH' : 'POST';
      const res = await fetchWithTimeout(url, { method, headers, body });
      if (!res.ok) throw new Error(formatApiError(res));
      const data = await res.json();
      state.gist.gistId = data.id;
      state.gist.lastSync = new Date().toISOString();
      save(false);
      setSyncStatus('ok', '');
      return { action: direction, gistId: data.id };
    } catch (err) {
      const msg = (err && err.name === 'AbortError')
        ? 'Превышено время ожидания ответа GitHub'
        : (err && err.message) || 'Ошибка синка';
      setSyncStatus(navigator.onLine === false ? 'offline' : 'error', msg);
      if (err && err.name === 'AbortError') throw new Error(msg);
      throw err;
    }
  }

  async function syncGist(direction = 'sync') {
    if (syncInFlight) {
      if (direction === 'sync') pendingSync = true;
      return syncInFlight;
    }
    syncInFlight = runSyncGist(direction).finally(() => {
      syncInFlight = null;
      if (pendingSync) {
        pendingSync = false;
        if (state.gist.token && state.gist.autoSync !== false && navigator.onLine !== false) {
          syncGist('sync').catch(() => {});
        }
      }
    });
    return syncInFlight;
  }

  function scheduleAutoSync() {
    if (!state.gist || !state.gist.token || state.gist.autoSync === false) return;
    clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => {
      if (navigator.onLine === false) {
        setSyncStatus('offline', 'Нет сети');
        return;
      }
      syncGist('sync').catch(() => {});
    }, 3000);
  }

  function disconnectGist() {
    clearTimeout(autoSyncTimer);
    pendingSync = false;
    state.gist = { token: '', gistId: '', lastSync: null, autoSync: true };
    setSyncStatus('idle', '');
    save(false);
  }

  // Cross-tab synchronization
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try {
      const parsed = JSON.parse(e.newValue);
      state = normalizeState(parsed);
      invalidateCache(true);
      stateVersion += 1;
      notifyListeners();
    } catch (_) {}
  });

  window.Store = {
    getState: () => state,
    getStructureVersion: () => structureVersion,
    getStateVersion: () => stateVersion,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    getAllDecks,
    getAllCards,
    getCardById,
    getCardsByDeck,
    getStudyCards,
    getDeckStats,
    getCardStatus,
    isCardDue,
    isCardKnown,
    setCardKnown,
    toggleCardKnown,
    rateCard,
    recordLessonOutcome,
    getMistakeCards,
    previewIntervals,
    formatInterval,
    recordActivity,
    addXp,
    getTodayXp,
    updateBestMatchScore,
    getNodeProgress,
    markNodeLessonDone,
    getTodayCount,
    getStreak,
    updateBestCombo,
    getDailyGoalProgress,
    addCustomCards,
    updateCard,
    deleteCard,
    resetCardSRS,
    addStory,
    deleteStory,
    setPref,
    setGistConfig,
    encodePairingCode,
    decodePairingCode,
    getSyncStatus: () => syncStatus,
    disconnectGist,
    scheduleAutoSync,
    exportJSON,
    importJSON,
    syncGist,
    _mergeStates: mergeStates
  };
})();
