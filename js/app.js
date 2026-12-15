// LexiLab Main App Controller: Topbar, Focus Chrome, Home Warm-up, Dictionary, .docx Importer & Sync
(function () {
  const esc = (s) => Modes.esc(s);

  let currentView = 'home';
  const dictFilter = { q: '', deck: 'all', status: 'all' };
  let pendingImport = null;
  let pendingApkDeepLink = '';
  let qrScannerCleanup = null;
  let pendingLessonOpts = null;
  let drawerContinueFn = null;

  const TRAINING_VIEWS = new Set(['lesson', 'wordbank', 'match', 'sprint', 'flashcards', 'cloze', 'nuances', 'audio', 'speak']);

  const homeWarmup = {
    card: null,
    answer: '',
    options: [],
    answered: false,
    picked: '',
    isCorrect: false
  };

  function toast(msg, opts = {}) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.innerHTML = '';
    const span = document.createElement('span');
    span.textContent = msg;
    el.appendChild(span);

    if (opts.actionLabel && typeof opts.onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = opts.actionLabel;
      btn.addEventListener('click', () => {
        clearTimeout(toast._t);
        el.classList.add('hidden');
        opts.onAction();
      });
      el.appendChild(btn);
    }

    el.classList.remove('hidden');
    clearTimeout(toast._t);
    const ms = opts.duration || (opts.actionLabel ? 4500 : 2600);
    toast._t = setTimeout(() => el.classList.add('hidden'), ms);
  }

  function markKnownWithUndo(card, onMarked, onUndone) {
    if (!card) return;
    Store.setCardKnown(card.id, true);
    if (typeof onMarked === 'function') onMarked();
    toast(`«${card.en}» отмечено как знакомое`, {
      actionLabel: 'Отменить',
      onAction: () => {
        Store.setCardKnown(card.id, false);
        if (typeof onUndone === 'function') onUndone();
        else renderCurrentView(false);
        toast(`«${card.en}» возвращено в тренировки`);
      }
    });
  }

  function refreshCurrentView(forceReset = false) {
    renderCurrentView(forceReset);
  }

  function hexToRgba(hex, alpha) {
    const clean = (hex || '#4255FF').replace('#', '');
    if (clean.length !== 6) return `rgba(66, 85, 255, ${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function getDeckIconSvg(iconName) {
    const map = {
      book: '<svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
      atom: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(45 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(-45 12 12)"/></svg>',
      spark: '<svg viewBox="0 0 24 24"><path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/></svg>',
      headphones: '<svg viewBox="0 0 24 24"><path d="M4 13v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4" height="6" rx="1.5"/><rect x="17" y="13" width="4" height="6" rx="1.5"/></svg>',
      bookmark: '<svg viewBox="0 0 24 24"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
      flask: '<svg viewBox="0 0 24 24"><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/><path d="M7.5 15h9"/></svg>',
      shield: '<svg viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>'
    };
    return map[iconName] || '<svg viewBox="0 0 24 24"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>';
  }

  function applyThemeAndAccent() {
    const prefs = Store.getState().prefs;
    document.documentElement.setAttribute('data-theme', prefs.theme || 'light');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', prefs.theme === 'dark' ? '#0A0E1A' : '#4255FF');

    const topPop = document.getElementById('topSettingsPopover');
    if (topPop && !topPop.classList.contains('hidden')) {
      renderTopSettingsPopover();
    }

    if (window.LexiLabApp && typeof window.LexiLabApp.setDark === 'function') {
      try { window.LexiLabApp.setDark(prefs.theme === 'dark'); } catch (_) {}
    }
  }

  function updateSyncIndicator() {
    const btn = document.getElementById('topSyncBtn');
    const dot = document.getElementById('topSyncDot');
    if (!btn || !dot) return;

    const gist = Store.getState().gist || {};
    const status = Store.getSyncStatus ? Store.getSyncStatus() : { state: 'idle', error: '' };
    dot.classList.remove('connected', 'syncing', 'error');
    btn.classList.remove('is-syncing');

    if (!gist.token) {
      btn.title = 'Синхронизация не подключена (нажми для настройки)';
      return;
    }

    if (status.state === 'syncing') {
      dot.classList.add('syncing');
      btn.classList.add('is-syncing');
      btn.title = 'Синхронизирую прогресс...';
    } else if (status.state === 'error' || status.state === 'offline') {
      dot.classList.add('error');
      btn.title = status.error ? `Синхронизация: ${status.error}` : 'Ошибка синхронизации (нажми для повтора)';
    } else {
      dot.classList.add('connected');
      const when = gist.lastSync ? new Date(gist.lastSync).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : 'подключено';
      btn.title = `Синхронизация: ${when} (нажми, чтобы обновить)`;
    }
  }

  function updateGlobalBadges() {
    const st = Store.getDeckStats('all');
    const dueCount = st.due > 0 ? st.due : Math.min(st.fresh, 15);
    const badge = document.getElementById('dueBadgeTop');
    if (badge) {
      badge.textContent = dueCount;
      badge.classList.toggle('zero', dueCount === 0);
    }

    const goal = Store.getDailyGoalProgress();
    const streak = Store.getStreak();
    const streakEl = document.getElementById('topStreakText');
    if (streakEl) {
      streakEl.textContent = streak > 0 ? `${goal.today}/${goal.goal} · ${streak}д` : `${goal.today} / ${goal.goal}`;
    }
  }

  function closeSettingsPopover() {
    const pop = document.getElementById('studySettingsPopover');
    const btn = document.getElementById('studySettingsBtn');
    if (pop) pop.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');

    const topPop = document.getElementById('topSettingsPopover');
    const topBtn = document.getElementById('topSettingsBtn');
    if (topPop) topPop.classList.add('hidden');
    if (topBtn) topBtn.setAttribute('aria-expanded', 'false');
  }

  function renderTopSettingsPopover() {
    const pop = document.getElementById('topSettingsPopover');
    if (!pop) return;
    const prefs = Store.getState().prefs;
    const theme = prefs.theme === 'dark' ? 'dark' : 'light';
    const accent = prefs.accent === 'en-US' ? 'en-US' : 'en-GB';
    const rate = Number(prefs.rate) || 1.0;
    const dailyGoal = Number(prefs.dailyGoal) || 20;

    pop.innerHTML = `
      <div class="pop-row">
        <span class="pop-label">Тема</span>
        <div class="segmented" id="topThemeSeg">
          <button type="button" class="seg-btn ${theme === 'light' ? 'active' : ''}" data-themeval="light">Светлая</button>
          <button type="button" class="seg-btn ${theme === 'dark' ? 'active' : ''}" data-themeval="dark">Тёмная</button>
        </div>
      </div>
      <div class="pop-row">
        <span class="pop-label">Акцент озвучки</span>
        <div class="segmented" id="topAccentSeg">
          <button type="button" class="seg-btn ${accent === 'en-GB' ? 'active' : ''}" data-accval="en-GB">UK</button>
          <button type="button" class="seg-btn ${accent === 'en-US' ? 'active' : ''}" data-accval="en-US">US</button>
        </div>
      </div>
      <div class="pop-row">
        <span class="pop-label">Скорость речи</span>
        <div class="segmented" id="topRateSeg">
          ${[0.75, 1.0, 1.15].map((r) => `<button type="button" class="seg-btn ${rate === r ? 'active' : ''}" data-rateval="${r}">${r}x</button>`).join('')}
        </div>
      </div>
      <div class="pop-row">
        <span class="pop-label">Цель дня</span>
        <div class="segmented" id="topGoalSeg">
          ${[10, 20, 30, 50].map((g) => `<button type="button" class="seg-btn ${dailyGoal === g ? 'active' : ''}" data-goalval="${g}">${g}</button>`).join('')}
        </div>
      </div>
      <label class="pop-switch">
        <span>Звуки интерфейса</span>
        <input type="checkbox" id="topFxToggle" ${prefs.soundFx !== false ? 'checked' : ''} />
      </label>
      <label class="pop-switch">
        <span>Вибрация на телефоне</span>
        <input type="checkbox" id="topHapticsToggle" ${prefs.haptics !== false ? 'checked' : ''} />
      </label>
      <label class="pop-switch">
        <span>Автопереход в спринте</span>
        <input type="checkbox" id="topAutoNextToggle" ${prefs.sprintAutoNext !== false ? 'checked' : ''} />
      </label>
    `;

    pop.querySelectorAll('#topThemeSeg .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        Store.setPref('theme', b.dataset.themeval);
        applyThemeAndAccent();
      });
    });
    pop.querySelectorAll('#topAccentSeg .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        Store.setPref('accent', b.dataset.accval);
        applyThemeAndAccent();
        toast(`Озвучка: ${b.dataset.accval === 'en-GB' ? 'британский (UK)' : 'американский (US)'}`);
      });
    });
    pop.querySelectorAll('#topRateSeg .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        Store.setPref('rate', Number(b.dataset.rateval));
        renderTopSettingsPopover();
        toast(`Скорость речи: ${b.dataset.rateval}x`);
      });
    });
    pop.querySelectorAll('#topGoalSeg .seg-btn').forEach((b) => {
      b.addEventListener('click', () => {
        const g = Number(b.dataset.goalval);
        Store.setPref('dailyGoal', g);
        updateGlobalBadges();
        updateHomeGoalRing();
        renderTopSettingsPopover();
        toast(`Цель дня: ${g} повторений`);
      });
    });
    pop.querySelector('#topFxToggle')?.addEventListener('change', (e) => {
      Store.setPref('soundFx', e.target.checked);
      toast(e.target.checked ? 'Звуки интерфейса включены' : 'Звуки интерфейса выключены');
    });
    pop.querySelector('#topHapticsToggle')?.addEventListener('change', (e) => {
      Store.setPref('haptics', e.target.checked);
      if (e.target.checked && window.Fx && typeof Fx.haptic === 'function') Fx.haptic('tap');
      toast(e.target.checked ? 'Вибрация включена' : 'Вибрация выключена');
    });
    pop.querySelector('#topAutoNextToggle')?.addEventListener('change', (e) => {
      Store.setPref('sprintAutoNext', e.target.checked);
    });
  }

  function hideCheckDrawer() {
    const drawer = document.getElementById('checkDrawer');
    drawerContinueFn = null;
    document.body.classList.remove('has-drawer');
    if (drawer) {
      drawer.classList.remove('open', 'ok', 'bad');
      drawer.classList.add('hidden');
    }
  }

  function isDrawerOpen() {
    const drawer = document.getElementById('checkDrawer');
    return Boolean(drawer && !drawer.classList.contains('hidden'));
  }

  function showCheckDrawer(cfg = {}) {
    const drawer = document.getElementById('checkDrawer');
    const inner = document.getElementById('checkDrawerInner');
    if (!drawer || !inner) return;

    const ok = Boolean(cfg.ok);
    drawerContinueFn = typeof cfg.onContinue === 'function' ? cfg.onContinue : hideCheckDrawer;

    drawer.classList.remove('hidden', 'ok', 'bad', 'open');
    drawer.classList.add(ok ? 'ok' : 'bad');
    document.body.classList.add('has-drawer');

    const iconSvg = ok
      ? '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M18 6L6 18M6 6l12 12"/></svg>';

    inner.innerHTML = `
      <div class="drawer-body">
        <div class="drawer-status-ico">${iconSvg}</div>
        <div class="drawer-copy">
          <div class="drawer-title">${esc(cfg.title || (ok ? 'Верно!' : 'Ошибка'))}</div>
          ${cfg.detailHtml ? `<div class="drawer-detail">${cfg.detailHtml}</div>` : ''}
        </div>
        ${cfg.audioText ? `
          <button type="button" class="icon-btn sm drawer-speak" id="drawerSpeakBtn" title="Озвучить">
            <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>
          </button>
        ` : ''}
      </div>
      <button type="button" class="drawer-continue-btn" id="drawerContinueBtn">${esc(cfg.btnText || 'Продолжить')}</button>
    `;

    inner.querySelector('#drawerSpeakBtn')?.addEventListener('click', () => {
      Speech.speak(cfg.audioText, cfg.audioOpts || { kind: 'word' });
    });
    inner.querySelector('#drawerContinueBtn')?.addEventListener('click', () => {
      const fn = drawerContinueFn;
      if (typeof fn === 'function') fn();
    });

    requestAnimationFrame(() => {
      if (!drawer.classList.contains('hidden')) drawer.classList.add('open');
    });
  }

  function updateStudyChrome({ progressPct = 0, metaText = '', metaHtml = '', isCombo = false, comboCount = 0, hearts = null, settingsHtml = '', bindSettings = null, modeTitle = '' } = {}) {
    const pct = Math.max(0, Math.min(100, progressPct));
    const isHot = comboCount >= 5 && comboCount < 10;
    const isBlazing = comboCount >= 10;

    const fill = document.getElementById('studyProgressFill');
    const track = fill && fill.parentElement;
    if (fill) {
      fill.style.width = `${pct}%`;
      fill.classList.toggle('streak-hot', isHot);
      fill.classList.toggle('streak-blazing', isBlazing);
    }
    if (track) {
      track.classList.toggle('streak-hot', isHot);
      track.classList.toggle('streak-blazing', isBlazing);
    }

    const lFill = document.getElementById('lessonProgressFill');
    const lTrack = document.getElementById('lessonProgressTrack');
    if (lFill) {
      lFill.style.width = `${pct}%`;
      lFill.classList.toggle('streak-hot', isHot);
      lFill.classList.toggle('streak-blazing', isBlazing);
    }
    if (lTrack) {
      lTrack.classList.toggle('streak-hot', isHot);
      lTrack.classList.toggle('streak-blazing', isBlazing);
    }

    const modeTitleEl = document.getElementById('studyModeTitle');
    if (modeTitleEl) {
      if (currentView === 'lesson') {
        modeTitleEl.textContent = modeTitle || 'Урок';
        modeTitleEl.classList.remove('hidden');
      } else if (currentView === 'nuances') {
        modeTitleEl.textContent = 'Оттенки C2';
        modeTitleEl.classList.remove('hidden');
      } else {
        modeTitleEl.classList.add('hidden');
      }
    }

    const meta = document.getElementById('studyMetaPill');
    if (meta) {
      if (metaHtml) {
        meta.innerHTML = metaHtml;
      } else {
        meta.textContent = metaText;
      }
      meta.classList.toggle('hidden', !metaHtml && !metaText);
      meta.classList.toggle('combo', Boolean(isCombo));
      meta.classList.toggle('hearts-pill', hearts !== null && hearts !== undefined);
    }

    const btn = document.getElementById('studySettingsBtn');
    const pop = document.getElementById('studySettingsPopover');
    if (btn && pop) {
      if (!settingsHtml) {
        btn.classList.add('hidden');
        pop.classList.add('hidden');
        pop.innerHTML = '';
      } else {
        btn.classList.remove('hidden');
        pop.innerHTML = settingsHtml;
        if (typeof bindSettings === 'function') {
          bindSettings(pop);
        }
      }
    }
  }

  function syncStudyHeaderControls() {
    const selEl = document.getElementById('studyDeckSelect');
    const modeTitleEl = document.getElementById('studyModeTitle');
    const lessonBar = document.getElementById('lessonBarCenter');
    const isLesson = currentView === 'lesson';

    if (lessonBar) lessonBar.classList.toggle('hidden', !isLesson);

    if (selEl) {
      if (isLesson || currentView === 'nuances') {
        selEl.classList.add('hidden');
        if (modeTitleEl) modeTitleEl.classList.remove('hidden');
      } else {
        selEl.classList.remove('hidden');
        if (modeTitleEl) modeTitleEl.classList.add('hidden');
        const sel = Store.getState().prefs.selectedDeck || 'all';
        const decks = Store.getAllDecks();
        const hardCount = Store.getStudyCards('hard').length;
        const fixCount = Store.getStudyCards('fixes').length;
        const opts = [
          { id: 'all', label: `Колоды (${Store.getStudyCards('all').length})` },
          ...decks.map((d) => ({ id: d.id, label: `${d.short} (${Store.getStudyCards(d.id).length})` })),
          ...(hardCount > 0 ? [{ id: 'hard', label: `Сложные (${hardCount})` }] : []),
          ...(fixCount > 0 ? [{ id: 'fixes', label: `Поправки (${fixCount})` }] : [])
        ];
        selEl.innerHTML = opts.map((o) => `<option value="${esc(o.id)}" ${o.id === sel ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
      }
    }

    document.querySelectorAll('#studyModeTabs .study-tab, #studyBottomTabs .study-btab').forEach((t) => {
      const active = t.dataset.mode === currentView;
      t.classList.toggle('active', active);
      if (active && t.classList.contains('study-btab') && typeof t.scrollIntoView === 'function') {
        try { t.scrollIntoView({ inline: 'center', block: 'nearest' }); } catch (_) {}
      }
    });
  }

  function setActiveNav(view) {
    const topView = TRAINING_VIEWS.has(view) ? 'modes-hub' : view;
    document.querySelectorAll('#topNav .top-nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === topView);
    });
    document.querySelectorAll('#bottomNav .bnav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === topView);
    });
  }

  function navigate(view, opts = {}) {
    hideCheckDrawer();
    Modes.cleanup();
    closeSettingsPopover();
    if (opts.deck) Store.setPref('selectedDeck', opts.deck);
    if (view === 'lesson') {
      pendingLessonOpts = {
        mode: opts.mode || 'standard',
        nodeId: opts.nodeId || null,
        deckId: opts.deck || null
      };
    }
    currentView = view;

    const isStudy = TRAINING_VIEWS.has(view);
    document.body.classList.toggle('study-mode', isStudy);
    document.body.classList.toggle('lesson-focus', view === 'lesson');
    document.getElementById('studyHeader')?.classList.toggle('hidden', !isStudy);

    setActiveNav(view);
    if (isStudy) syncStudyHeaderControls();
    renderCurrentView(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderCurrentView(forceReset = false) {
    const root = document.getElementById('viewRoot');
    const deckId = Store.getState().prefs.selectedDeck || 'all';
    updateGlobalBadges();

    if (currentView === 'home') renderHome(root);
    else if (currentView === 'modes-hub') renderModesHub(root);
    else if (currentView === 'lesson') {
      if (forceReset || !LessonEngine.getState().active) LessonEngine.startLesson(root, pendingLessonOpts || {});
      else LessonEngine.renderLesson(root);
    } else if (currentView === 'wordbank') LessonEngine.renderWordBankMode(root, deckId, forceReset);
    else if (currentView === 'match') LessonEngine.renderMatchMadness(root, deckId, forceReset);
    else if (currentView === 'sprint') Modes.renderSprint(root, deckId, forceReset);
    else if (currentView === 'flashcards') Modes.renderFlashcards(root, deckId, forceReset);
    else if (currentView === 'cloze') Modes.renderCloze(root, deckId, forceReset);
    else if (currentView === 'nuances') Modes.renderNuances(root);
    else if (currentView === 'audio') Modes.renderAudioSprint(root, deckId, forceReset);
    else if (currentView === 'speak') Modes.renderSpeakMode(root, deckId, forceReset);
    else if (currentView === 'dictionary') renderDictionary(root);
    else if (currentView === 'sync') renderSyncAndImport(root);
  }

  // =========================================================================
  // HOME WARM-UP HELPER (Freerice-style 1-question widget)
  // =========================================================================
  const CHECK_SVG = '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>';

  function pickWarmupQuestion() {
    const allCards = Store.getAllCards();
    const studyCards = Store.getStudyCards('all');
    if (!studyCards.length) {
      homeWarmup.card = null;
      homeWarmup.answer = '';
      homeWarmup.options = [];
      homeWarmup.answered = false;
      homeWarmup.picked = '';
      homeWarmup.isCorrect = false;
      return;
    }
    const srs = Store.getState().srs;
    const priority = studyCards.filter((c) => !srs[c.id] || srs[c.id].due <= Date.now());
    const pool = priority.length ? priority : studyCards;
    const card = pool[Math.floor(Math.random() * pool.length)];

    const built = Modes.buildQuizOptions(card, allCards, 'en-ru');
    homeWarmup.card = card;
    homeWarmup.answer = built.answer;
    homeWarmup.options = built.options;
    homeWarmup.answered = false;
    homeWarmup.picked = '';
    homeWarmup.isCorrect = false;
    if (window.Speech && typeof Speech.preload === 'function') Speech.preload(card);
  }

  function updateHomeStats() {
    updateHomeGoalRing();
    const overall = Store.getDeckStats('all');
    const knownEl = document.getElementById('homeKnownCount');
    if (knownEl) knownEl.textContent = overall.known;
    const summaryEl = document.getElementById('homeHeroSummary');
    if (summaryEl) {
      summaryEl.innerHTML = overall.due > 0
        ? `К повторению: <strong>${overall.due}</strong> слов (и ${overall.fresh} новых).`
        : `Долгов нет — в запасе <strong>${overall.fresh}</strong> новых слов.`;
    }
  }

  function answerWarmup(opt, container) {
    if (!homeWarmup.card || homeWarmup.answered) return;
    const card = homeWarmup.card;
    const expectedAnswer = homeWarmup.answer || Modes.cleanRuForQuiz(card.ru);
    homeWarmup.picked = opt;
    homeWarmup.isCorrect = opt === expectedAnswer;
    homeWarmup.answered = true;
    if (homeWarmup.isCorrect) {
      if (window.Fx) Fx.ok();
      Store.recordActivity(true);
    } else {
      if (window.Fx) Fx.bad();
      Store.rateCard(card.id, 1);
    }
    renderWarmupInner(container);
    updateHomeStats();
  }

  function renderWarmupInner(container) {
    if (!container) return;
    const allCards = Store.getAllCards();
    if (!homeWarmup.card || Store.isCardKnown(homeWarmup.card.id) || !allCards.some((c) => c.id === homeWarmup.card.id)) {
      pickWarmupQuestion();
    }
    const card = homeWarmup.card;
    if (!card) {
      container.innerHTML = `
        <div class="warmup-top">
          <span class="warmup-eyebrow">⚡ Быстрая разминка</span>
          <span class="badge known">Всё знакомо</span>
        </div>
        <p style="margin:6px 0 12px; color:var(--text-muted); font-size:14px;">Все слова из словаря сейчас отмечены как знакомые.</p>
        <button class="btn sm primary" id="wuOpenDict">Открыть словарь</button>
      `;
      container.querySelector('#wuOpenDict')?.addEventListener('click', () => navigate('dictionary'));
      return;
    }
    const expectedAnswer = homeWarmup.answer || Modes.cleanRuForQuiz(card.ru);

    container.innerHTML = `
      <div class="warmup-top">
        <span class="warmup-eyebrow">⚡ Быстрая разминка · 1 слово</span>
        <span class="badge">${esc((Store.getAllDecks().find((d) => d.id === card.deck) || {}).short || card.deck)}</span>
      </div>
      <div class="warmup-prompt-row">
        <div>
          <span class="warmup-word">${esc(card.en)}</span>
          ${card.ipa ? `<span class="warmup-ipa">${esc(card.ipa)}</span>` : ''}
        </div>
        <div class="warmup-prompt-actions">
          <button class="btn sm known-btn" id="wuKnown" title="Уже знаю это слово — убрать из тренировок">${CHECK_SVG} Знаю</button>
          <button class="icon-btn sm" id="wuSpeak" title="Озвучить (R)">
            <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>
          </button>
        </div>
      </div>
      <div class="options-grid">
        ${homeWarmup.options.map((opt, i) => {
          let cls = 'opt-btn';
          if (homeWarmup.answered) {
            if (opt === expectedAnswer) cls += ' correct';
            else if (opt === homeWarmup.picked) cls += ' wrong';
          }
          return `<button class="${cls}" data-wuopt="${esc(opt)}" ${homeWarmup.answered ? 'disabled' : ''}>
            <span class="opt-key">${i + 1}</span>
            <span class="opt-text">${esc(opt)}</span>
          </button>`;
        }).join('')}
      </div>
      ${homeWarmup.answered ? `
        <div class="feedback-banner ${homeWarmup.isCorrect ? 'ok' : 'bad'}" style="margin-top:12px;">
          <strong>${homeWarmup.isCorrect ? 'Точно!' : 'Запомни:'}</strong> ${esc(card.ru)}
          ${card.example ? `<div style="margin-top:4px; color:var(--text-muted); font-size:13px;">${Modes.highlightInSentence(card.example, card.cloze || card.en)}</div>` : ''}
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:12px; gap:8px; flex-wrap:wrap;">
          <button class="btn sm tinted" id="wuOpenSprint">Открыть полный спринт</button>
          <button class="btn sm primary" id="wuNext">Ещё слово → <kbd class="btn-kbd">Enter</kbd></button>
        </div>
      ` : ''}
      <div class="kbd-hint" style="margin-top:10px;">Клавиши: <kbd>1</kbd>–<kbd>4</kbd> ответ · <kbd>R</kbd> озвучить · <kbd>Enter</kbd> ещё слово</div>
    `;

    container.querySelector('#wuSpeak')?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      Speech.speak(card.en, { cardId: card.id, kind: 'word' });
    });
    container.querySelector('#wuKnown')?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      if (window.Fx) Fx.ok();
      const prevState = { ...homeWarmup, options: [...homeWarmup.options] };
      markKnownWithUndo(
        card,
        () => {
          pickWarmupQuestion();
          renderWarmupInner(container);
          updateHomeStats();
        },
        () => {
          if (currentView === 'home') {
            Object.assign(homeWarmup, prevState);
            const rootEl = document.getElementById('viewRoot');
            const wu = rootEl?.querySelector('#warmupCard');
            if (wu) renderWarmupInner(wu);
            updateHomeStats();
          } else {
            renderCurrentView(false);
          }
        }
      );
    });
    container.querySelector('#wuOpenSprint')?.addEventListener('click', () => navigate('sprint', { deck: 'all' }));
    container.querySelector('#wuNext')?.addEventListener('click', () => {
      pickWarmupQuestion();
      renderWarmupInner(container);
    });
    container.querySelectorAll('[data-wuopt]').forEach((b) => {
      b.addEventListener('click', () => answerWarmup(b.dataset.wuopt, container));
    });
  }

  function updateHomeGoalRing() {
    const goal = Store.getDailyGoalProgress();
    const circ = 2 * Math.PI * 30;
    const offset = circ * (1 - goal.pct / 100);
    const fg = document.getElementById('homeGoalFg');
    const val = document.getElementById('homeGoalToday');
    const tgt = document.getElementById('homeGoalTarget');
    if (fg) {
      fg.style.strokeDashoffset = String(offset.toFixed(1));
      fg.classList.toggle('done', goal.today >= goal.goal);
    }
    if (val) val.textContent = goal.today;
    if (tgt) tgt.textContent = `/ ${goal.goal}`;
  }

  // =========================================================================
  // VIEW: HOME
  // =========================================================================
  function getTrainerItems() {
    return [
      { id: 'wordbank', title: 'Конструктор фраз', desc: 'Собери фразу на слух или по смыслу из плиток', bg: 'rgba(22, 163, 74, 0.13)', color: '#15803D', svg: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="7" height="5" rx="1.5"/><rect x="12" y="5" width="9" height="5" rx="1.5"/><rect x="3" y="13" width="11" height="5" rx="1.5"/><rect x="16" y="13" width="5" height="5" rx="1.5"/></svg>' },
      { id: 'match', title: 'Безумие пар', desc: 'Блиц 60 сек: 5 пар на экране, подсыпание и комбо ×4', bg: 'rgba(245, 158, 11, 0.14)', color: '#D97706', svg: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="7.5" height="6" rx="1.5"/><rect x="13.5" y="5" width="7.5" height="6" rx="1.5"/><rect x="3" y="13" width="7.5" height="6" rx="1.5"/><rect x="13.5" y="13" width="7.5" height="6" rx="1.5"/></svg>' },
      { id: 'sprint', title: 'Быстрый спринт', desc: '4 варианта, комбо-серия и автопереход в стиле Freerice', bg: 'rgba(66, 85, 255, 0.12)', color: '#4255FF', svg: '<svg viewBox="0 0 24 24"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>' },
      { id: 'flashcards', title: 'Карточки SRS', desc: '3D-переворот, SM-2 интервалы, ввод и озвучка', bg: 'rgba(16, 185, 129, 0.13)', color: '#15803D', svg: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 10h10M7 14h6"/></svg>' },
      { id: 'cloze', title: 'Пропуски в контексте', desc: 'Use of English: подстановка слов в живые фразы', bg: 'rgba(217, 119, 6, 0.13)', color: '#D97706', svg: '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h6m6 0h4M4 17h12"/></svg>' },
      { id: 'nuances', title: 'Оттенки C2', desc: 'Синонимы, идиомы про книги, -ed/-ing, шкала эмоций', bg: 'rgba(124, 58, 237, 0.13)', color: '#7C3AED', svg: '<svg viewBox="0 0 24 24"><path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/></svg>' },
      { id: 'audio', title: 'На слух', desc: 'Аудио-спринт, диктант и автоплеер в дорогу', bg: 'rgba(14, 116, 144, 0.13)', color: '#0E7490', svg: '<svg viewBox="0 0 24 24"><path d="M4 13v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4" height="6" rx="1.5"/><rect x="17" y="13" width="4" height="6" rx="1.5"/></svg>' },
      { id: 'speak', title: 'Вывод в речь', desc: 'Мини-истории из 3–5 слов письменно и на таймер', bg: 'rgba(225, 29, 72, 0.12)', color: '#E11D48', svg: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H8l-4 3V5z"/><path d="M8 9h8M8 12.5h5"/></svg>' }
    ];
  }

  function renderHome(root) {
    const overall = Store.getDeckStats('all');
    const streak = Store.getStreak();
    const todayXp = Store.getTodayXp();
    const fixCount = Store.getCardsByDeck('fixes').length;
    const mistakeCards = Store.getMistakeCards('all');
    const pathData = LessonEngine.buildLearningPath();
    const rec = pathData.recommendedNode;
    const goal = Store.getDailyGoalProgress();
    const circ = 2 * Math.PI * 30;
    const dashOffset = (circ * (1 - goal.pct / 100)).toFixed(1);
    const modes = getTrainerItems();

    const recLabel = rec
      ? (rec.isCracked ? `🔧 Ремонт · ${rec.sectionName}` : `3–5 мин · ${rec.sectionName}`)
      : '3–5 мин · 5–6 слов';

    root.innerHTML = `
      <section class="home-hero">
        <div class="hero-left">
          <button class="goal-ring-btn" id="homeGoalBtn" title="Нажми, чтобы изменить цель дня (10 / 20 / 30 / 50)">
            <svg class="goal-ring-svg" viewBox="0 0 72 72">
              <circle class="goal-ring-bg" cx="36" cy="36" r="30" />
              <circle class="goal-ring-fg ${goal.today >= goal.goal ? 'done' : ''}" id="homeGoalFg" cx="36" cy="36" r="30"
                stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${dashOffset}" />
            </svg>
            <div class="goal-ring-label">
              <strong id="homeGoalToday">${goal.today}</strong>
              <small id="homeGoalTarget">/ ${goal.goal}</small>
            </div>
          </button>

          <div class="hero-copy">
            <h1>Сегодня в фокусе</h1>
            <p id="homeHeroSummary">
              ${overall.due > 0
                ? `К повторению: <strong>${overall.due}</strong> слов (и ${overall.fresh} новых).`
                : `Долгов нет — в запасе <strong>${overall.fresh}</strong> новых слов.`}
            </p>
            <div class="hero-inline-stats">
              <span>Всего: <strong>${overall.total}</strong></span>
              <span>Выучено: <strong>${overall.mastered}</strong></span>
              <span>XP сегодня: <strong>${todayXp}</strong></span>
              <span>Серия: <strong>${streak} дн.</strong></span>
              <span class="hidden">Знакомых: <strong id="homeKnownCount">${overall.known}</strong></span>
            </div>
          </div>
        </div>

        <div class="hero-cta-col">
          <button class="btn primary lg hero-lesson-btn" id="heroStartLesson">
            <span>▶ ${rec && rec.isCracked ? 'Починить узел' : 'Начать урок'}</span>
            <small>${esc(recLabel)}</small>
          </button>
          <div class="hero-sub-ctas">
            <button class="btn sm tinted" id="heroStartMatch">⚡ Безумие пар</button>
            <button class="btn sm subtle" id="heroStartSRS">Карточки SRS</button>
          </div>
          ${fixCount > 0 ? `<button class="btn sm subtle" id="heroFixes">Поправки из заметок (${fixCount})</button>` : ''}
        </div>
      </section>

      ${mistakeCards.length > 0 ? `
        <section class="mistakes-banner">
          <div class="mistakes-banner-copy">
            <div class="mistakes-eyebrow">🩹 Работа над ошибками</div>
            <strong>Есть слова, где были промахи (${mistakeCards.length})</strong>
            <div class="mistakes-preview-chips">
              ${mistakeCards.slice(0, 4).map((c) => `<span class="badge danger">${esc(c.en)}</span>`).join('')}
              ${mistakeCards.length > 4 ? `<span class="badge">+${mistakeCards.length - 4}</span>` : ''}
            </div>
          </div>
          <button class="btn danger sm mistakes-cta" id="heroFixMistakes">Исправить ${mistakeCards.length} ${mistakeCards.length === 1 ? 'ошибку' : (mistakeCards.length < 5 ? 'ошибки' : 'ошибок')}</button>
        </section>
      ` : ''}

      <div class="section-head">
        <p class="section-label">Путь обучения · ${pathData.units.length} юнитов · ${pathData.allNodes.length} уроков (${pathData.completedCount} пройдено${pathData.goldCount ? `, 🏆 ${pathData.goldCount}` : ''})</p>
      </div>
      <section id="learningPathRoot"></section>

      <div class="section-head">
        <p class="section-label">Быстрые тренажёры</p>
      </div>
      <section class="mode-pills-grid">
        ${modes.map((m) => `
          <button class="mode-tile" data-go="${m.id}">
            <div class="mode-icon" style="background:${m.bg}; color:${m.color};">${m.svg}</div>
            <div class="mode-tile-body">
              <strong>${m.title}</strong>
              <span>${m.desc}</span>
            </div>
          </button>
        `).join('')}
      </section>

      <div class="section-head">
        <p class="section-label">Быстрая разминка</p>
      </div>
      <section class="warmup-card" id="warmupCard"></section>
    `;

    LessonEngine.renderLearningPath(root.querySelector('#learningPathRoot'), pathData);
    renderWarmupInner(root.querySelector('#warmupCard'));

    root.querySelector('#homeGoalBtn')?.addEventListener('click', () => {
      const steps = [10, 20, 30, 50];
      const cur = Number(Store.getState().prefs.dailyGoal) || 20;
      const next = steps[(steps.indexOf(cur) + 1) % steps.length];
      Store.setPref('dailyGoal', next);
      updateHomeGoalRing();
      toast(`Цель дня: ${next} повторений`);
    });

    root.querySelector('#heroStartLesson')?.addEventListener('click', () => {
      navigate('lesson', {
        mode: rec && rec.isCracked ? 'repair' : 'standard',
        nodeId: rec ? rec.nodeId : null
      });
    });
    root.querySelector('#heroStartMatch')?.addEventListener('click', () => navigate('match', { deck: 'all' }));
    root.querySelector('#heroStartSRS')?.addEventListener('click', () => navigate('flashcards', { deck: 'all' }));
    root.querySelector('#heroFixMistakes')?.addEventListener('click', () => navigate('lesson', { mode: 'mistakes' }));
    root.querySelector('#heroFixes')?.addEventListener('click', () => {
      dictFilter.deck = 'all';
      dictFilter.status = 'fixes';
      dictFilter.q = '';
      navigate('dictionary');
    });
    root.querySelectorAll('[data-go]').forEach((b) => {
      b.addEventListener('click', () => navigate(b.dataset.go));
    });
  }

  // =========================================================================
  // VIEW: MODES HUB
  // =========================================================================
  function renderModesHub(root) {
    const items = getTrainerItems();
    const mistakesCount = Store.getMistakeCards('all').length;
    const pathData = LessonEngine.buildLearningPath();
    const rec = pathData.recommendedNode;

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Выбор режима</h1>
          <p>Смешанный урок по пути, работа над ошибками и 8 отдельных тренажёров</p>
        </div>
      </div>

      <div class="hub-featured-grid">
        <button class="hub-feature-card primary" id="hubLessonBtn">
          <div class="hub-feature-ico">🎯</div>
          <div>
            <strong>Смешанный урок (3–5 мин)</strong>
            <span>${rec ? esc(rec.sectionName) : '5–6 слов'}: узнавание → пары → конструктор фраз → ввод → исправление ошибок</span>
          </div>
        </button>
        <button class="hub-feature-card ${mistakesCount > 0 ? 'danger' : ''}" id="hubMistakesBtn" ${mistakesCount === 0 ? 'disabled' : ''}>
          <div class="hub-feature-ico">🩹</div>
          <div>
            <strong>Работа над ошибками ${mistakesCount > 0 ? `(${mistakesCount})` : ''}</strong>
            <span>${mistakesCount > 0 ? 'Короткий урок по словам, где были промахи' : 'Пока нет ошибок — всё чисто!'}</span>
          </div>
        </button>
      </div>

      <div class="mode-pills-grid modes-hub-grid">
        ${items.map((m) => `
          <button class="mode-tile" data-go="${m.id}">
            <div class="mode-icon" style="background:${m.bg}; color:${m.color};">${m.svg}</div>
            <div class="mode-tile-body">
              <strong>${m.title}</strong>
              <span>${m.desc}</span>
            </div>
          </button>
        `).join('')}
      </div>
    `;
    root.querySelector('#hubLessonBtn')?.addEventListener('click', () => {
      navigate('lesson', {
        mode: rec && rec.isCracked ? 'repair' : 'standard',
        nodeId: rec ? rec.nodeId : null
      });
    });
    root.querySelector('#hubMistakesBtn')?.addEventListener('click', () => {
      if (mistakesCount > 0) navigate('lesson', { mode: 'mistakes' });
    });
    root.querySelectorAll('[data-go]').forEach((b) => {
      b.addEventListener('click', () => navigate(b.dataset.go));
    });
  }

  function openSectionInDictionary(deckId, sectionName) {
    dictFilter.deck = deckId || 'all';
    dictFilter.status = 'all';
    dictFilter.q = sectionName || '';
    navigate('dictionary');
  }

  // =========================================================================
  // VIEW: DICTIONARY BROWSER & EDITOR (Fixed focus-preserving live search)
  // =========================================================================
  function getFilteredDictCards() {
    const all = Store.getAllCards();
    const q = dictFilter.q.trim().toLowerCase();
    return {
      total: all.length,
      items: all.filter((c) => {
        if (dictFilter.deck !== 'all' && c.deck !== dictFilter.deck) return false;
        const st = Store.getCardStatus(c.id);
        if (dictFilter.status === 'fixes' && !c.fix) return false;
        if (['new', 'learning', 'hard', 'mastered', 'known'].includes(dictFilter.status) && st !== dictFilter.status) return false;
        if (q) {
          const hay = `${c.en} ${c.ru} ${c.section || ''} ${c.note || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
    };
  }

  function updateDictionaryList(root) {
    const listEl = root.querySelector('#dictList');
    const countEl = root.querySelector('#dictCount');
    const clearBtn = root.querySelector('#dictSearchClear');
    if (!listEl) return;

    const { items, total } = getFilteredDictCards();
    if (countEl) countEl.textContent = `${items.length} из ${total}`;
    if (clearBtn) clearBtn.classList.toggle('hidden', !dictFilter.q);

    const statusName = { new: 'Новое', learning: 'В работе', hard: 'Сложное', mastered: 'Выучено', known: 'Знакомое' };
    const statusCls = { new: '', learning: 'primary', hard: 'danger', mastered: 'success', known: 'known' };

    listEl.innerHTML = items.length ? items.map((c) => {
      const st = Store.getCardStatus(c.id);
      const isKnown = st === 'known';
      return `
        <div class="dict-row">
          <span class="dict-status-dot ${st}" title="${statusName[st]}"></span>
          <div class="dict-main">
            <div class="dict-head">
              <strong>${esc(c.en)}</strong>
              ${c.ipa ? `<span class="dict-ipa">${esc(c.ipa)}</span>` : ''}
              <span class="badge ${statusCls[st]}">${statusName[st]}</span>
              ${c.fix ? '<span class="badge amber">Поправка</span>' : ''}
            </div>
            <div class="dict-ru">${esc(c.ru)}</div>
            ${c.example ? `<div class="dict-ex">${esc(c.example)}</div>` : ''}
            ${c.note ? `<div style="font-size:12px; color:var(--amber); margin-top:4px;">${esc(c.note)}</div>` : ''}
          </div>
          <div class="dict-actions">
            <button class="icon-btn sm ${isKnown ? 'is-known' : ''}" data-toggleknown="${esc(c.id)}" title="${isKnown ? 'Вернуть в тренировки' : 'Отметить как знакомое'}">
              ${CHECK_SVG}
            </button>
            <button class="icon-btn sm" data-speak="${esc(c.en)}" data-speakid="${esc(c.id)}" title="Озвучить">
              <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>
            </button>
            <button class="icon-btn sm" data-edit="${esc(c.id)}" title="Редактировать">
              <svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
            </button>
          </div>
        </div>
      `;
    }).join('') : '<div class="card" style="text-align:center; color:var(--text-muted);">Ничего не найдено по текущим фильтрам.</div>';

    listEl.querySelectorAll('[data-toggleknown]').forEach((b) => {
      b.addEventListener('click', () => {
        const card = Store.getAllCards().find((x) => x.id === b.dataset.toggleknown);
        if (!card) return;
        const nowKnown = Store.toggleCardKnown(card.id);
        toast(nowKnown ? `«${card.en}» отмечено как знакомое` : `«${card.en}» возвращено в тренировки`);
        updateDictionaryList(root);
      });
    });

    listEl.querySelectorAll('[data-speak]').forEach((b) => {
      b.addEventListener('click', () => Speech.speak(b.dataset.speak, { cardId: b.dataset.speakid, kind: 'word' }));
    });
    listEl.querySelectorAll('[data-edit]').forEach((b) => {
      b.addEventListener('click', () => {
        const card = Store.getAllCards().find((x) => x.id === b.dataset.edit);
        if (card) openCardModal(card);
      });
    });
  }

  function renderDictionary(root) {
    const decks = Store.getAllDecks();
    const statuses = [
      { id: 'all', label: 'Все' },
      { id: 'learning', label: 'В работе' },
      { id: 'new', label: 'Новые' },
      { id: 'hard', label: 'Сложные' },
      { id: 'mastered', label: 'Выучено' },
      { id: 'known', label: 'Знакомые' },
      { id: 'fixes', label: 'Поправки' }
    ];

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Словарь <span id="dictCount" style="font-size:16px; font-weight:600; color:var(--text-soft);"></span></h1>
          <p>Поиск, озвучка, заметки и добавление своих слов</p>
        </div>
        <button class="btn primary sm" id="dictAddBtn">+ Добавить слово</button>
      </div>

      <div class="dict-toolbar">
        <div class="dict-search-row">
          <div class="search-box">
            <svg class="search-ico" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
            <input id="dictSearch" placeholder="Поиск по английскому, переводу или заметке..." value="${esc(dictFilter.q)}" autocomplete="off" />
            <button type="button" class="search-clear ${dictFilter.q ? '' : 'hidden'}" id="dictSearchClear" aria-label="Очистить поиск">×</button>
          </div>
          <select class="text-input" id="dictDeckSel" style="flex:0 1 210px; border-radius:99px;">
            <option value="all">Все колоды</option>
            ${decks.map((d) => `<option value="${esc(d.id)}" ${dictFilter.deck === d.id ? 'selected' : ''}>${esc(d.title)}</option>`).join('')}
          </select>
        </div>

        <div class="dict-filter-pills" id="dictStatusPills">
          ${statuses.map((s) => `
            <button class="filter-pill ${dictFilter.status === s.id ? 'active' : ''}" data-dstatus="${s.id}">${s.label}</button>
          `).join('')}
        </div>
      </div>

      <div class="dict-list" id="dictList"></div>
    `;

    updateDictionaryList(root);

    const search = root.querySelector('#dictSearch');
    search?.addEventListener('input', () => {
      dictFilter.q = search.value;
      updateDictionaryList(root);
    });
    root.querySelector('#dictSearchClear')?.addEventListener('click', () => {
      dictFilter.q = '';
      if (search) { search.value = ''; search.focus(); }
      updateDictionaryList(root);
    });
    root.querySelector('#dictDeckSel')?.addEventListener('change', (e) => {
      dictFilter.deck = e.target.value;
      updateDictionaryList(root);
    });
    root.querySelectorAll('#dictStatusPills .filter-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        dictFilter.status = btn.dataset.dstatus;
        root.querySelectorAll('#dictStatusPills .filter-pill').forEach((b) => {
          b.classList.toggle('active', b.dataset.dstatus === dictFilter.status);
        });
        updateDictionaryList(root);
      });
    });
    root.querySelector('#dictAddBtn')?.addEventListener('click', () => openCardModal(null));
  }

  function openCardModal(card) {
    const decks = Store.getAllDecks();
    const isEdit = Boolean(card);
    const backdrop = document.getElementById('modalBackdrop');
    const title = document.getElementById('modalTitle');
    const body = document.getElementById('modalBody');

    title.textContent = isEdit ? 'Редактировать карточку' : 'Новое слово';
    body.innerHTML = `
      <form class="form-grid" id="cardForm">
        <div class="field">
          <label>Колода</label>
          <select name="deck">
            ${decks.map((d) => `<option value="${esc(d.id)}" ${(card ? card.deck : (dictFilter.deck !== 'all' ? dictFilter.deck : 'english')) === d.id ? 'selected' : ''}>${esc(d.title)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>Слово или выражение (EN) *</label>
          <input name="en" required value="${esc(card ? card.en : '')}" placeholder="e.g. lay bare" />
        </div>
        <div class="field">
          <label>Перевод (RU) *</label>
          <input name="ru" required value="${esc(card ? card.ru : '')}" placeholder="обнажить, раскрыть до сути" />
        </div>
        <div class="field">
          <label>Транскрипция (IPA)</label>
          <input name="ipa" value="${esc(card ? card.ipa : '')}" placeholder="/leɪ beə/" />
        </div>
        <div class="field">
          <label>Пример в предложении (EN)</label>
          <textarea name="example" rows="2" placeholder="Пример для режима пропусков...">${esc(card ? card.example : '')}</textarea>
        </div>
        <div class="field">
          <label>Заметка / нюанс</label>
          <input name="note" value="${esc(card ? card.note : '')}" placeholder="Предлоги, синонимы, контекст..." />
        </div>
        <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-top:6px;">
          ${isEdit ? `
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" class="btn sm known-btn ${Store.isCardKnown(card.id) ? 'active' : ''}" id="modalToggleKnown">
                ${Store.isCardKnown(card.id) ? '✓ Знакомое (вернуть)' : '✓ Отметить знакомым'}
              </button>
              <button type="button" class="btn sm subtle" id="modalResetSrs">Сбросить SRS</button>
              <button type="button" class="btn sm danger" id="modalDelete">Удалить</button>
            </div>
          ` : '<span></span>'}
          <button type="submit" class="btn primary">${isEdit ? 'Сохранить' : 'Добавить'}</button>
        </div>
      </form>
    `;

    backdrop.classList.remove('hidden');

    body.querySelector('#cardForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const data = {
        deck: fd.get('deck'),
        en: fd.get('en').trim(),
        ru: fd.get('ru').trim(),
        ipa: fd.get('ipa').trim(),
        example: fd.get('example').trim(),
        cloze: fd.get('en').trim().replace(/^to\s+/i, '').split('/')[0].trim(),
        note: fd.get('note').trim()
      };
      if (isEdit) {
        Store.updateCard(card.id, data);
        toast('Карточка обновлена');
      } else {
        Store.addCustomCards([data]);
        toast('Слово добавлено в словарь');
      }
      closeModal();
      renderCurrentView(false);
    });

    body.querySelector('#modalToggleKnown')?.addEventListener('click', () => {
      const nowKnown = Store.toggleCardKnown(card.id);
      toast(nowKnown ? `«${card.en}» отмечено как знакомое` : `«${card.en}» возвращено в тренировки`);
      closeModal();
      renderCurrentView(false);
    });
    body.querySelector('#modalResetSrs')?.addEventListener('click', () => {
      Store.resetCardSRS(card.id);
      toast('Прогресс слова сброшен');
      closeModal();
      renderCurrentView(false);
    });
    body.querySelector('#modalDelete')?.addEventListener('click', () => {
      Store.deleteCard(card.id);
      toast('Карточка удалена');
      closeModal();
      renderCurrentView(false);
    });
  }

  function stopQrScanner() {
    if (qrScannerCleanup) {
      try { qrScannerCleanup(); } catch (_) {}
      qrScannerCleanup = null;
    }
  }

  function closeModal() {
    stopQrScanner();
    document.getElementById('modalBackdrop')?.classList.add('hidden');
  }

  async function handlePairingCode(raw, { fromUrl = false } = {}) {
    const { token, gistId } = Store.decodePairingCode(raw);
    Store.setGistConfig({ token, gistId, autoSync: true });
    if (fromUrl && /android/i.test(navigator.userAgent) && !window.LexiLabApp) {
      pendingApkDeepLink = `lexilab://pair#${Store.encodePairingCode(token, gistId)}`;
    }
    toast('Подключаю синхронизацию...');
    await Store.syncGist('sync');
    applyThemeAndAccent();
    updateSyncIndicator();
    if (pendingApkDeepLink) navigate('sync');
    else renderCurrentView(false);
    toast('Синхронизация подключена!');
  }

  function handleBack() {
    const mb = document.getElementById('modalBackdrop');
    if (mb && !mb.classList.contains('hidden')) {
      closeModal();
      return true;
    }
    const pop = document.getElementById('studySettingsPopover');
    const topPop = document.getElementById('topSettingsPopover');
    if ((pop && !pop.classList.contains('hidden')) || (topPop && !topPop.classList.contains('hidden'))) {
      closeSettingsPopover();
      return true;
    }
    if (currentView !== 'home') {
      navigate('home');
      return true;
    }
    return false;
  }

  async function openQrScannerModal() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('Камера недоступна — вставь код LL1:... вручную');
      return;
    }
    if (typeof window.BarcodeDetector !== 'function') {
      toast('Встроенный сканер не поддерживается — отсканируй камерой телефона или вставь код LL1:...');
      return;
    }

    stopQrScanner();
    const backdrop = document.getElementById('modalBackdrop');
    const title = document.getElementById('modalTitle');
    const body = document.getElementById('modalBody');
    title.textContent = 'Сканировать QR-код';
    body.innerHTML = `
      <div class="qr-scanner-box">
        <video class="qr-video" id="qrVideo" autoplay playsinline muted></video>
        <div class="qr-reticle"></div>
      </div>
      <p id="qrScanHint" style="margin:12px 0 0; font-size:13px; color:var(--text-muted); text-align:center;">
        Наведи камеру на QR-код с экрана компьютера или другого устройства
      </p>
    `;
    backdrop.classList.remove('hidden');

    let stream = null;
    let timer = null;
    let stopped = false;

    qrScannerCleanup = () => {
      stopped = true;
      if (timer) { clearInterval(timer); timer = null; }
      if (stream) {
        stream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
        stream = null;
      }
    };

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      if (stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const video = body.querySelector('#qrVideo');
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => {});

      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      let busy = false;
      timer = setInterval(async () => {
        if (stopped || busy || video.readyState < 2) return;
        busy = true;
        try {
          const codes = await detector.detect(video);
          for (const item of codes || []) {
            const val = (item.rawValue || '').trim();
            if (!val) continue;
            try {
              Store.decodePairingCode(val);
              closeModal();
              await handlePairingCode(val);
              return;
            } catch (_) {
              const hint = body.querySelector('#qrScanHint');
              if (hint) hint.textContent = 'Это не QR-код LexiLab — наведи на код из вкладки «Импорт»';
            }
          }
        } catch (_) {
        } finally {
          busy = false;
        }
      }, 220);
    } catch (err) {
      closeModal();
      toast(`Нет доступа к камере: ${err.message || 'разреши камеру в настройках'}`);
    }
  }

  // =========================================================================
  // VIEW: .DOCX IMPORTER + BACKUP + GITHUB GIST SYNC
  // =========================================================================
  function renderSyncAndImport(root) {
    const decks = Store.getAllDecks();
    const gist = Store.getState().gist || {};
    const isConnected = Boolean(gist.token);
    const pairCode = isConnected ? Store.encodePairingCode(gist.token, gist.gistId) : '';
    const pairUrl = isConnected ? `https://opossym0078.github.io/lexilab/#pair=${encodeURIComponent(pairCode)}` : '';
    const tokenHelpUrl = 'https://github.com/settings/tokens/new?scopes=gist&description=LexiLab+Sync';
    let qrSvgHtml = '';
    if (isConnected && window.QrCode && typeof QrCode.renderSvg === 'function') {
      try {
        qrSvgHtml = QrCode.renderSvg(pairUrl, { size: 196 });
      } catch (_) {
        qrSvgHtml = '';
      }
    }

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Синхронизация и импорт</h1>
          <p>Синхронизируй прогресс между ноутбуком и телефоном, добавляй слова из .docx</p>
        </div>
      </div>

      ${pendingApkDeepLink ? `
        <div class="feedback-banner ok" style="margin-bottom:14px; display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
          <span><strong>Код получен!</strong> Если установлено приложение LexiLab на Android, передай ключ туда в один тап:</span>
          <a class="btn primary sm" href="${esc(pendingApkDeepLink)}">Открыть в LexiLab (APK)</a>
        </div>
      ` : ''}

      <div class="card sync-connect-card" style="margin-bottom:14px;">
        <div class="sync-head-row">
          <div>
            <h3 style="margin:0 0 2px;">Синхронизация (телефон ↔ ноутбук)</h3>
            <small style="color:var(--text-muted);">Хранится в твоём приватном GitHub Gist с умным слиянием</small>
          </div>
          <span class="badge ${isConnected ? 'success' : ''}">${isConnected ? 'Подключено' : 'Не подключено'}</span>
        </div>

        ${!isConnected ? `
          <div class="sync-steps">
            <div class="sync-step-box">
              <div class="sync-step-num">Шаг 1 · один раз на компьютере</div>
              <p style="margin:0 0 10px; font-size:13.5px; color:var(--text-muted);">
                Создай токен GitHub (право <code>gist</code> уже отмечено по ссылке, нажми внизу зелёную кнопку <b>Generate token</b> и скопируй его).
              </p>
              <a class="btn sm tinted" href="${tokenHelpUrl}" target="_blank" rel="noopener">Создать GitHub-токен (право gist) ↗</a>
            </div>
            <div class="sync-step-box">
              <div class="sync-step-num">Шаг 2 · подключение этого устройства</div>
              <p style="margin:0 0 10px; font-size:13.5px; color:var(--text-muted);">
                Вставь сюда токен <code>ghp_...</code> с шага 1, либо код подключения <code>LL1:...</code> с другого устройства (или отсканируй QR).
              </p>
              <div class="input-row">
                <input class="text-input" type="password" id="syncCodeInput" placeholder="Токен ghp_... или код LL1:..." autocomplete="off" />
                <button class="btn primary sm" id="btnSyncConnect">Подключить</button>
                <button class="btn sm subtle" id="btnScanQr">Сканировать QR</button>
              </div>
            </div>
          </div>
        ` : `
          <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-top:6px;">
            <button class="btn primary sm" id="btnGistSync">Синхронизировать сейчас</button>
            <button class="btn sm danger" id="btnGistDisconnect">Отключить</button>
            <label class="pop-switch" style="margin-left:auto; gap:8px;">
              <span style="font-size:13px; color:var(--text-muted);">Автосинк</span>
              <input type="checkbox" id="autoSyncToggle" ${gist.autoSync !== false ? 'checked' : ''} />
            </label>
          </div>
          ${gist.lastSync ? `<div style="margin-top:8px; font-size:12.5px; color:var(--text-soft);">Последняя синхронизация: ${new Date(gist.lastSync).toLocaleString('ru-RU')}</div>` : ''}

          <div class="qr-wrap">
            ${qrSvgHtml ? `<div class="qr-svg-box">${qrSvgHtml}</div>` : ''}
            <div class="qr-meta">
              <strong>Подключить телефон или второе устройство</strong>
              <span style="font-size:13px; color:var(--text-muted);">
                В приложении на телефоне открой <b>Импорт → Сканировать QR</b> и наведи на этот код, либо скопируй код <code>LL1:...</code> и вставь вручную.
              </span>
              <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:4px;">
                <button class="btn sm tinted" id="btnCopyPairCode">Скопировать код (LL1:...)</button>
                <button class="btn sm subtle" id="btnCopyPairLink">Скопировать ссылку</button>
              </div>
              <small style="color:var(--text-soft);">Код содержит ключ доступа к твоему Gist — никому его не пересылай.</small>
            </div>
          </div>

          <details class="sync-details" style="margin-top:14px;">
            <summary style="font-size:13.5px; color:var(--text-muted);">
              <span>Ручные настройки и принудительный Push / Pull</span>
              <span class="badge">${gist.gistId ? `ID: ${esc(gist.gistId.slice(0, 8))}…` : 'авто'}</span>
            </summary>
            <div class="form-grid" style="margin-top:10px;">
              <div class="field">
                <label>Gist ID</label>
                <input type="text" id="gistId" value="${esc(gist.gistId || '')}" placeholder="автоопределение по аккаунту" />
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button class="btn sm subtle" id="btnGistPush">Перезаписать облако (Push)</button>
                <button class="btn sm subtle" id="btnGistPull">Загрузить из облака (Pull)</button>
              </div>
            </div>
          </details>
        `}
      </div>

      <div class="card" style="margin-bottom:14px;">
        <h3 style="margin:0 0 6px;">Импорт из Word (.docx)</h3>
        <p style="margin:0 0 14px; font-size:13.5px; color:var(--text-muted);">
          Распознаёт таблицы, списки <code>слово — перевод</code> и переводы в скобках внутри текста с сохранением примера. Дубликаты пропускаются автоматически.
        </p>

        <div class="dropzone" id="docxDropzone">
          <input type="file" id="docxFileInput" accept=".docx" class="hidden" />
          <svg viewBox="0 0 24 24" style="width:32px; height:32px; color:var(--primary); margin-bottom:6px;"><path d="M12 3v12m0 0-4-4m4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
          <div><strong>Перетащи .docx сюда</strong> или нажми для выбора файла</div>
          <small style="color:var(--text-soft);">Обрабатывается локально в браузере — ничего не уходит на сервер</small>
        </div>

        ${pendingImport ? renderImportPreviewHtml(pendingImport, decks) : ''}
      </div>

      <div class="card">
        <h3 style="margin:0 0 6px;">Локальный бэкап (JSON)</h3>
        <p style="margin:0 0 12px; font-size:13.5px; color:var(--text-muted);">
          Сохраняет всю историю SRS, знакомые слова, импортированные карточки и журнал историй в один файл.
        </p>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <button class="btn primary sm" id="btnExportJson">Скачать бэкап (.json)</button>
          <button class="btn sm" id="btnImportJsonTrigger">Загрузить из .json</button>
          <input type="file" id="jsonFileInput" accept=".json" class="hidden" />
        </div>
      </div>
    `;

    // Bind DOCX dropzone
    const dz = root.querySelector('#docxDropzone');
    const fi = root.querySelector('#docxFileInput');

    const handleFile = async (file) => {
      if (!file) return;
      try {
        const parsed = await DocxImporter.parseDocxFile(file);
        const existing = new Set(Store.getAllCards().map((c) => c.en.trim().toLowerCase()));
        const enriched = parsed.map((it) => ({
          ...it,
          isDup: existing.has(it.en.trim().toLowerCase()),
          checked: !existing.has(it.en.trim().toLowerCase())
        }));
        pendingImport = {
          fileName: file.name,
          targetDeck: '__new__',
          newDeckTitle: file.name.replace(/\.docx$/i, ''),
          items: enriched
        };
        renderSyncAndImport(root);
        toast(`Найдено записей: ${enriched.length}`);
      } catch (err) {
        toast(`Ошибка разбора .docx: ${err.message}`);
      }
    };

    dz?.addEventListener('click', () => fi.click());
    fi?.addEventListener('change', (e) => handleFile(e.target.files[0]));
    dz?.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
    dz?.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz?.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      handleFile(e.dataTransfer.files[0]);
    });

    if (pendingImport) {
      root.querySelector('#impDeckSel')?.addEventListener('change', (e) => {
        pendingImport.targetDeck = e.target.value;
        const nameWrap = root.querySelector('#impNewDeckWrap');
        if (nameWrap) nameWrap.classList.toggle('hidden', pendingImport.targetDeck !== '__new__');
      });
      root.querySelector('#impNewDeckName')?.addEventListener('input', (e) => {
        pendingImport.newDeckTitle = e.target.value;
      });
      root.querySelectorAll('[data-impidx]').forEach((cb) => {
        cb.addEventListener('change', () => {
          pendingImport.items[Number(cb.dataset.impidx)].checked = cb.checked;
        });
      });
      root.querySelector('#impCancelBtn')?.addEventListener('click', () => {
        pendingImport = null;
        renderSyncAndImport(root);
      });
      root.querySelector('#impConfirmBtn')?.addEventListener('click', () => {
        const chosen = pendingImport.items.filter((x) => x.checked);
        let deckId = pendingImport.targetDeck;
        let newDeckObj = null;
        if (deckId === '__new__') {
          const title = (pendingImport.newDeckTitle || pendingImport.fileName.replace(/\.docx$/i, '')).trim();
          deckId = 'deck-' + Date.now();
          newDeckObj = {
            id: deckId,
            title,
            short: title.slice(0, 14),
            source: pendingImport.fileName,
            desc: `Импортировано из ${pendingImport.fileName}`,
            accent: '#4255FF',
            icon: 'bookmark'
          };
        }
        const added = Store.addCustomCards(chosen.map((x) => ({ ...x, deck: deckId })), newDeckObj);
        pendingImport = null;
        toast(`Добавлено новых слов: ${added}`);
        renderSyncAndImport(root);
      });
    }

    // Bind JSON backup
    root.querySelector('#btnExportJson')?.addEventListener('click', () => {
      const filename = `lexilab-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const jsonText = Store.exportJSON();
      if (window.LexiLabApp && typeof window.LexiLabApp.shareBackup === 'function') {
        try {
          window.LexiLabApp.shareBackup(filename, jsonText);
          return;
        } catch (_) {}
      }
      const blob = new Blob([jsonText], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      URL.revokeObjectURL(a.href);
      toast('Бэкап скачан');
    });
    const jfi = root.querySelector('#jsonFileInput');
    root.querySelector('#btnImportJsonTrigger')?.addEventListener('click', () => jfi.click());
    jfi?.addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const txt = await f.text();
        Store.importJSON(txt);
        applyThemeAndAccent();
        toast('Прогресс успешно восстановлен!');
        renderSyncAndImport(root);
      } catch (err) {
        toast(`Ошибка JSON: ${err.message}`);
      }
    });

    // Bind Gist Sync & Pairing
    root.querySelector('#btnSyncConnect')?.addEventListener('click', async () => {
      const raw = root.querySelector('#syncCodeInput')?.value || '';
      try {
        await handlePairingCode(raw);
      } catch (err) {
        toast(err.message);
      }
    });
    root.querySelector('#syncCodeInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        root.querySelector('#btnSyncConnect')?.click();
      }
    });
    root.querySelector('#btnScanQr')?.addEventListener('click', () => openQrScannerModal());

    root.querySelector('#btnGistSync')?.addEventListener('click', async () => {
      try {
        toast('Синхронизирую...');
        await Store.syncGist('sync');
        applyThemeAndAccent();
        toast('Синхронизация завершена!');
        renderSyncAndImport(root);
      } catch (err) {
        toast(err.message);
      }
    });
    root.querySelector('#btnGistDisconnect')?.addEventListener('click', () => {
      Store.disconnectGist();
      pendingApkDeepLink = '';
      toast('Синхронизация отключена');
      renderSyncAndImport(root);
    });
    root.querySelector('#autoSyncToggle')?.addEventListener('change', (e) => {
      Store.setGistConfig({ autoSync: e.target.checked });
      if (e.target.checked) Store.scheduleAutoSync();
      toast(e.target.checked ? 'Автосинхронизация включена' : 'Автосинхронизация выключена');
    });
    root.querySelector('#btnCopyPairCode')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(pairCode);
        toast('Код подключения скопирован');
      } catch {
        toast('Не удалось скопировать');
      }
    });
    root.querySelector('#btnCopyPairLink')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(pairUrl);
        toast('Ссылка для подключения скопирована');
      } catch {
        toast('Не удалось скопировать');
      }
    });
    root.querySelector('#gistId')?.addEventListener('change', (e) => {
      Store.setGistConfig({ gistId: e.target.value.trim() });
    });

    root.querySelector('#btnGistPush')?.addEventListener('click', async () => {
      try {
        toast('Отправляю в GitHub Gist...');
        const res = await Store.syncGist('push');
        toast(`Облако обновлено! Gist ID: ${res.gistId}`);
        renderSyncAndImport(root);
      } catch (err) {
        toast(err.message);
      }
    });
    root.querySelector('#btnGistPull')?.addEventListener('click', async () => {
      try {
        toast('Загружаю из GitHub Gist...');
        await Store.syncGist('pull');
        applyThemeAndAccent();
        toast('Прогресс загружен из облака!');
        renderSyncAndImport(root);
      } catch (err) {
        toast(err.message);
      }
    });
  }

  function renderImportPreviewHtml(imp, decks) {
    const newCount = imp.items.filter((x) => !x.isDup).length;
    if (!imp.items.length) {
      return `<div class="feedback-banner bad" style="margin-top:12px;">В файле <strong>${esc(imp.fileName)}</strong> не удалось распознать пары «английское слово — русский перевод».</div>`;
    }
    return `
      <div style="margin-top:16px; border-top:1px solid var(--border); padding-top:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <strong>Файл: ${esc(imp.fileName)}</strong>
          <span class="badge primary">Новых: ${newCount} из ${imp.items.length}</span>
        </div>

        <div class="dict-search-row" style="margin-top:10px;">
          <select class="text-input" id="impDeckSel">
            <option value="__new__" ${imp.targetDeck === '__new__' ? 'selected' : ''}>+ Создать новую колоду</option>
            ${decks.map((d) => `<option value="${esc(d.id)}" ${imp.targetDeck === d.id ? 'selected' : ''}>Добавить в: ${esc(d.title)}</option>`).join('')}
          </select>
          <div id="impNewDeckWrap" class="${imp.targetDeck === '__new__' ? '' : 'hidden'}" style="flex:1; min-width:180px;">
            <input class="text-input" id="impNewDeckName" value="${esc(imp.newDeckTitle)}" placeholder="Название новой колоды" style="width:100%;" />
          </div>
        </div>

        <div class="import-preview">
          ${imp.items.map((it, idx) => `
            <label class="import-row" style="cursor:pointer; ${it.isDup ? 'opacity:0.55;' : ''}">
              <input type="checkbox" data-impidx="${idx}" ${it.checked ? 'checked' : ''} style="margin-top:4px;" />
              <div style="flex:1;">
                <div><strong>${esc(it.en)}</strong> ${it.ipa ? `<span class="dict-ipa">${esc(it.ipa)}</span>` : ''} — ${esc(it.ru)} ${it.isDup ? '<span class="badge">уже есть</span>' : ''}</div>
                ${it.example ? `<div style="font-size:12px; color:var(--text-soft); margin-top:2px;">${esc(it.example)}</div>` : ''}
              </div>
            </label>
          `).join('')}
        </div>

        <div style="display:flex; justify-content:flex-end; gap:8px;">
          <button class="btn subtle sm" id="impCancelBtn">Отмена</button>
          <button class="btn primary sm" id="impConfirmBtn">Импортировать выбранные</button>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // INIT
  // =========================================================================
  function init() {
    applyThemeAndAccent();
    updateSyncIndicator();
    Store.subscribe(() => {
      updateGlobalBadges();
      updateSyncIndicator();
      if (TRAINING_VIEWS.has(currentView)) syncStudyHeaderControls();
    });

    // Browse navigation
    document.querySelectorAll('[data-view]').forEach((el) => {
      el.addEventListener('click', () => navigate(el.dataset.view));
    });
    document.getElementById('topStreakChip')?.addEventListener('click', () => navigate('flashcards'));
    document.getElementById('topSyncBtn')?.addEventListener('click', async () => {
      const gist = Store.getState().gist || {};
      if (!gist.token) {
        navigate('sync');
        return;
      }
      try {
        toast('Синхронизирую...');
        await Store.syncGist('sync');
        applyThemeAndAccent();
        renderCurrentView(false);
        toast('Прогресс синхронизирован');
      } catch (err) {
        toast(err.message);
      }
    });

    // Study focus header controls
    document.getElementById('studyExitBtn')?.addEventListener('click', () => navigate('home'));
    document.getElementById('studyDeckSelect')?.addEventListener('change', (e) => {
      Store.setPref('selectedDeck', e.target.value);
      renderCurrentView(true);
    });
    document.querySelectorAll('#studyModeTabs .study-tab, #studyBottomTabs .study-btab').forEach((tab) => {
      tab.addEventListener('click', () => navigate(tab.dataset.mode));
    });

    const settingsBtn = document.getElementById('studySettingsBtn');
    const settingsPop = document.getElementById('studySettingsPopover');
    const topSettingsBtn = document.getElementById('topSettingsBtn');
    const topSettingsPop = document.getElementById('topSettingsPopover');

    topSettingsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!topSettingsPop) return;
      const willOpen = topSettingsPop.classList.contains('hidden');
      closeSettingsPopover();
      if (willOpen) {
        renderTopSettingsPopover();
        topSettingsPop.classList.remove('hidden');
        topSettingsBtn.setAttribute('aria-expanded', 'true');
      }
    });

    settingsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!settingsPop) return;
      const willOpen = settingsPop.classList.contains('hidden');
      closeSettingsPopover();
      if (willOpen) {
        settingsPop.classList.remove('hidden');
        settingsBtn.setAttribute('aria-expanded', 'true');
      }
    });
    document.addEventListener('click', (e) => {
      if (settingsPop && !settingsPop.classList.contains('hidden')) {
        if (!settingsPop.contains(e.target) && e.target !== settingsBtn && !settingsBtn?.contains(e.target)) {
          settingsPop.classList.add('hidden');
          settingsBtn?.setAttribute('aria-expanded', 'false');
        }
      }
      if (topSettingsPop && !topSettingsPop.classList.contains('hidden')) {
        if (!topSettingsPop.contains(e.target) && e.target !== topSettingsBtn && !topSettingsBtn?.contains(e.target)) {
          topSettingsPop.classList.add('hidden');
          topSettingsBtn?.setAttribute('aria-expanded', 'false');
        }
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeSettingsPopover();
        closeModal();
        return;
      }
      const mb = document.getElementById('modalBackdrop');
      if (mb && !mb.classList.contains('hidden')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (isDrawerOpen() && e.key === 'Enter') {
        if (e.target && e.target.id === 'drawerSpeakBtn') return;
        e.preventDefault();
        e.stopPropagation();
        const fn = drawerContinueFn;
        if (typeof fn === 'function') fn();
        return;
      }

      if (currentView !== 'home') return;
      if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

      const wuContainer = document.querySelector('#warmupCard');
      if (!wuContainer || !homeWarmup.card) return;

      if (homeWarmup.answered && e.key === 'Enter') {
        if (e.target && e.target.tagName === 'A') return;
        if (e.target && e.target.tagName === 'BUTTON' && e.target.id !== 'wuNext') return;
        e.preventDefault();
        pickWarmupQuestion();
        renderWarmupInner(wuContainer);
      } else if (!homeWarmup.answered && ['1', '2', '3', '4'].includes(e.key)) {
        if (e.target && ['BUTTON', 'A'].includes(e.target.tagName)) return;
        const opt = homeWarmup.options[Number(e.key) - 1];
        if (opt !== undefined) {
          e.preventDefault();
          answerWarmup(opt, wuContainer);
        }
      } else if (e.code === 'KeyR' || e.key.toLowerCase() === 'r') {
        if (e.target && ['BUTTON', 'A'].includes(e.target.tagName)) return;
        Speech.speak(homeWarmup.card.en, { cardId: homeWarmup.card.id, kind: 'word' });
      }
    });

    // Modal close
    document.getElementById('modalClose')?.addEventListener('click', closeModal);
    document.getElementById('modalBackdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') closeModal();
    });

    // Register Service Worker for offline PWA
    if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !window.LexiLabApp) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    navigate('home');

    // Deep-link pairing (#pair=LL1:...) or background auto-sync on startup
    const pairHash = (location.hash || '').startsWith('#pair=') ? location.hash.slice(6) : '';
    if (pairHash) {
      try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {}
      handlePairingCode(decodeURIComponent(pairHash), { fromUrl: true }).catch((err) => {
        toast(err.message || 'Не удалось подключить код');
      });
    } else {
      const g = Store.getState().gist || {};
      if (g.token && g.autoSync !== false && navigator.onLine !== false) {
        Store.syncGist('sync').then((res) => {
          if (res && res.localChanged) renderCurrentView(false);
        }).catch(() => {});
      }
    }

    const syncIfNeeded = () => {
      const g = Store.getState().gist || {};
      if (!g.token || g.autoSync === false || navigator.onLine === false) return;
      const ageMs = g.lastSync ? (Date.now() - new Date(g.lastSync).getTime()) : Infinity;
      if (ageMs > 20000) {
        Store.syncGist('sync').then((res) => {
          if (res && res.localChanged) renderCurrentView(false);
        }).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') syncIfNeeded();
    });
    window.addEventListener('online', syncIfNeeded);
  }

  window.App = {
    navigate,
    toast,
    updateStudyChrome,
    markKnownWithUndo,
    refreshCurrentView,
    handlePairingCode,
    handleBack,
    getDeckIconSvg,
    hexToRgba,
    openSectionInDictionary,
    showCheckDrawer,
    hideCheckDrawer,
    isDrawerOpen
  };
  document.addEventListener('DOMContentLoaded', init);
})();
