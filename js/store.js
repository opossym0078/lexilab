// LexiLab Store: SM-2 SRS Engine, Custom Cards, Stats, Backup & Optional GitHub Gist Sync
(function () {
  const STORAGE_KEY = 'lexilab_state_v1';
  const DAY_MS = 24 * 60 * 60 * 1000;

  const defaultState = () => ({
    srs: {},          // cardId -> { reps, interval, ease, due, lapses, lastRated }
    customCards: [],  // user-added or .docx-imported cards
    customDecks: [],  // user-created decks via .docx import
    overrides: {},    // cardId -> partial edited fields
    deletedIds: [],   // hidden/deleted custom or base ids
    knownIds: [],     // user-marked already-known word ids (excluded from training queues)
    stories: [],      // Mode 5 saved mini-stories
    stats: {          // date YYYY-MM-DD -> { reviewed, correct }
      days: {},
      bestCombo: 0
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
      sprintAutoNext: true,
      sprintDir: 'en-ru'
    },
    gist: {
      token: '',
      gistId: '',
      lastSync: null
    }
  });

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const def = defaultState();
      const loadedPrefs = { ...def.prefs, ...(parsed.prefs || {}) };
      if (loadedPrefs.rate === 0.95) loadedPrefs.rate = 1.0;
      return {
        ...def,
        ...parsed,
        knownIds: Array.isArray(parsed.knownIds) ? [...new Set(parsed.knownIds)] : [],
        stats: {
          ...def.stats,
          ...(parsed.stats || {}),
          days: { ...((parsed.stats && parsed.stats.days) || {}) },
          bestCombo: Number((parsed.stats && parsed.stats.bestCombo) || 0)
        },
        prefs: loadedPrefs,
        gist: { ...def.gist, ...(parsed.gist || {}) }
      };
    } catch (e) {
      console.warn('Failed to load state:', e);
      return defaultState();
    }
  }

  let state = loadState();
  const listeners = new Set();

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('Failed to save state:', e);
    }
    listeners.forEach((fn) => fn(state));
  }

  function todayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function recordActivity(isCorrect = true) {
    const k = todayKey();
    if (!state.stats.days[k]) state.stats.days[k] = { reviewed: 0, correct: 0 };
    state.stats.days[k].reviewed += 1;
    if (isCorrect) state.stats.days[k].correct += 1;
    save();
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
      save();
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

  function rateCard(cardId, rating) {
    const next = computeNextSRS(state.srs[cardId], rating);
    const { label, ...stored } = next;
    state.srs[cardId] = stored;
    recordActivity(rating >= 3);
    return stored;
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
    return Array.isArray(state.knownIds) && state.knownIds.includes(cardId);
  }

  function setCardKnown(cardId, known = true) {
    if (!Array.isArray(state.knownIds)) state.knownIds = [];
    const exists = state.knownIds.includes(cardId);
    if (known && !exists) {
      state.knownIds.push(cardId);
      save();
    } else if (!known && exists) {
      state.knownIds = state.knownIds.filter((id) => id !== cardId);
      save();
    }
    return isCardKnown(cardId);
  }

  function toggleCardKnown(cardId) {
    return setCardKnown(cardId, !isCardKnown(cardId));
  }

  function getAllDecks() {
    const base = (window.VOCAB_BASE && window.VOCAB_BASE.decks) || [];
    return [...base, ...state.customDecks];
  }

  function getAllCards() {
    const base = (window.VOCAB_BASE && window.VOCAB_BASE.cards) || [];
    const deleted = new Set(state.deletedIds || []);
    const merged = [...base, ...state.customCards]
      .filter((c) => !deleted.has(c.id))
      .map((c) => (state.overrides[c.id] ? { ...c, ...state.overrides[c.id] } : c));
    return merged;
  }

  function getCardsByDeck(deckId) {
    const all = getAllCards();
    if (!deckId || deckId === 'all') return all;
    if (deckId === 'hard') return all.filter((c) => {
      if (isCardKnown(c.id)) return false;
      const s = state.srs[c.id];
      return s && (s.lapses > 0 || s.ease < 2.2);
    });
    if (deckId === 'fixes') return all.filter((c) => c.fix);
    return all.filter((c) => c.deck === deckId);
  }

  function getStudyCards(deckId) {
    return getCardsByDeck(deckId).filter((c) => !isCardKnown(c.id));
  }

  function getDeckStats(deckId) {
    const cards = getCardsByDeck(deckId);
    let due = 0, fresh = 0, learning = 0, mastered = 0, known = 0, hard = 0;
    const now = Date.now();
    for (const c of cards) {
      if (isCardKnown(c.id)) {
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
    save();
    return added;
  }

  function updateCard(cardId, patch) {
    const idx = state.customCards.findIndex((c) => c.id === cardId);
    if (idx >= 0) {
      state.customCards[idx] = { ...state.customCards[idx], ...patch };
    } else {
      state.overrides[cardId] = { ...(state.overrides[cardId] || {}), ...patch };
    }
    save();
  }

  function deleteCard(cardId) {
    const idx = state.customCards.findIndex((c) => c.id === cardId);
    if (idx >= 0) state.customCards.splice(idx, 1);
    else if (!state.deletedIds.includes(cardId)) state.deletedIds.push(cardId);
    if (Array.isArray(state.knownIds)) state.knownIds = state.knownIds.filter((id) => id !== cardId);
    delete state.srs[cardId];
    save();
  }

  function resetCardSRS(cardId) {
    delete state.srs[cardId];
    save();
  }

  function addStory(entry) {
    state.stories.unshift({
      id: `st-${Date.now()}`,
      date: new Date().toISOString(),
      words: entry.words,
      text: entry.text
    });
    if (state.stories.length > 60) state.stories.length = 60;
    save();
  }

  function deleteStory(id) {
    state.stories = state.stories.filter((s) => s.id !== id);
    save();
  }

  function setPref(key, val) {
    state.prefs[key] = val;
    save();
  }

  function setGistConfig(patch) {
    state.gist = { ...state.gist, ...patch };
    save();
  }

  function exportJSON() {
    const { gist, ...safeState } = state; // never export personal token in backup file
    return JSON.stringify({ app: 'LexiLab', exportedAt: new Date().toISOString(), data: safeState }, null, 2);
  }

  function importJSON(rawStr) {
    const parsed = JSON.parse(rawStr);
    const incoming = parsed.data || parsed;
    if (!incoming || typeof incoming !== 'object') throw new Error('Неверный формат JSON');
    const keepGist = state.gist;
    const def = defaultState();
    state = {
      ...def,
      ...incoming,
      knownIds: Array.isArray(incoming.knownIds) ? [...new Set(incoming.knownIds)] : [],
      stats: {
        ...def.stats,
        ...(incoming.stats || {}),
        days: { ...((incoming.stats && incoming.stats.days) || {}) },
        bestCombo: Number((incoming.stats && incoming.stats.bestCombo) || 0)
      },
      prefs: { ...def.prefs, ...(incoming.prefs || {}) },
      gist: keepGist
    };
    save();
  }

  async function syncGist(direction = 'push') {
    const { token, gistId } = state.gist;
    if (!token) throw new Error('Укажи GitHub Personal Access Token (с правом gist)');
    const headers = {
      'Authorization': `Bearer ${token.trim()}`,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json'
    };

    if (direction === 'pull') {
      if (!gistId) throw new Error('Укажи ID существующего Gist для загрузки');
      const res = await fetch(`https://api.github.com/gists/${gistId.trim()}`, { headers });
      if (!res.ok) throw new Error(`Ошибка GitHub API: ${res.status}`);
      const data = await res.json();
      const file = data.files && data.files['lexilab-progress.json'];
      if (!file || !file.content) throw new Error('В этом Gist нет файла lexilab-progress.json');
      importJSON(file.content);
      state.gist.lastSync = new Date().toISOString();
      save();
      return { action: 'pull', gistId };
    }

    // push
    const body = JSON.stringify({
      description: 'LexiLab — прогресс и словарь английского',
      public: false,
      files: {
        'lexilab-progress.json': { content: exportJSON() }
      }
    });
    const url = gistId
      ? `https://api.github.com/gists/${gistId.trim()}`
      : 'https://api.github.com/gists';
    const method = gistId ? 'PATCH' : 'POST';
    const res = await fetch(url, { method, headers, body });
    if (!res.ok) throw new Error(`Ошибка GitHub API: ${res.status}`);
    const data = await res.json();
    state.gist.gistId = data.id;
    state.gist.lastSync = new Date().toISOString();
    save();
    return { action: 'push', gistId: data.id };
  }

  window.Store = {
    getState: () => state,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    getAllDecks,
    getAllCards,
    getCardsByDeck,
    getStudyCards,
    getDeckStats,
    getCardStatus,
    isCardDue,
    isCardKnown,
    setCardKnown,
    toggleCardKnown,
    rateCard,
    previewIntervals,
    recordActivity,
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
    exportJSON,
    importJSON,
    syncGist
  };
})();
