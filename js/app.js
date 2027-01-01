// LexiLab Main App Controller: Topbar, Focus Chrome, Home Warm-up, Dictionary, .docx Importer & Sync
(function () {
  const U = window.LexiUtils;
  const { esc, CHECK_SVG, buildQuizOptions, cleanRuForQuiz, highlightInSentence } = U;

  let currentView = 'home';
  const dictFilter = { q: '', deck: 'all', status: 'all' };
  let pendingImport = null;
  const importUiState = {
    tab: 'file',
    targetDeck: '',
    newDeckTitle: '',
    separator: 'auto',
    rawText: ''
  };
  let pendingLessonOpts = null;
  let drawerContinueFn = null;
  let lastStudySelectKey = '';
  let dictSearchTimer = null;
  let dictObserver = null;
  let dictRenderState = { items: [], rendered: 0 };

  function disconnectDictResources() {
    if (dictSearchTimer) {
      clearTimeout(dictSearchTimer);
      dictSearchTimer = null;
    }
    if (dictObserver) {
      dictObserver.disconnect();
      dictObserver = null;
    }
  }

  const TRAINING_VIEWS = new Set(['lesson', 'match', 'sprint', 'flashcards', 'cloze', 'nuances', 'audio', 'speak']);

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

  const DECK_SUBTITLES = {
    proficiency: 'Курс C2 · Чтение и идиомы',
    hawking: 'Наука и биография · IPA',
    emotions: '9 групп прилагательных',
    track07: 'Аудиоистория · Идиомы',
    english: 'Слова с занятий',
    lab: 'Химия и академическое письмо',
    unthinkable: 'История и политика'
  };

  const DECK_THEME_MAP = {
    proficiency: { bg: 'var(--teal-bg)', fg: 'var(--teal)' },
    hawking: { bg: 'var(--navy-bg)', fg: 'var(--navy)' },
    emotions: { bg: 'var(--amber-bg)', fg: 'var(--amber)' },
    track07: { bg: 'var(--violet-bg)', fg: 'var(--violet)' },
    english: { bg: 'var(--cyan-bg)', fg: 'var(--cyan)' },
    lab: { bg: 'var(--success-bg)', fg: 'var(--success)' },
    unthinkable: { bg: 'var(--danger-bg)', fg: 'var(--danger)' }
  };

  function getDeckSubtitle(deck) {
    if (!deck) return 'Пользовательская колода';
    if (DECK_SUBTITLES[deck.id]) return DECK_SUBTITLES[deck.id];
    if (deck.source) {
      const cleaned = String(deck.source).replace(/\.(docx|csv|tsv|txt|json)$/i, '').trim();
      if (cleaned) return cleaned;
    }
    return 'Пользовательская колода';
  }

  function getDeckVisualTheme(deck) {
    if (deck && DECK_THEME_MAP[deck.id]) return DECK_THEME_MAP[deck.id];
    const acc = (deck && deck.accent) || '#3145F1';
    return { bg: hexToRgba(acc, 0.12), fg: acc };
  }

  function pluralRu(n, one, few, many) {
    const abs = Math.abs(Number(n) || 0) % 100;
    const last = abs % 10;
    if (abs >= 11 && abs <= 19) return many;
    if (last === 1) return one;
    if (last >= 2 && last <= 4) return few;
    return many;
  }

  function applyThemeAndAccent() {
    const prefs = Store.getState().prefs;
    document.documentElement.setAttribute('data-theme', prefs.theme || 'light');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', prefs.theme === 'dark' ? '#0A0E1A' : '#3145F1');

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

  async function copyToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  function getPairingCode() {
    const g = Store.getState().gist || {};
    if (!g.token) return '';
    return Store.encodePairingCode(g.token, g.gistId || '');
  }

  function getPairingWebUrl(code) {
    const base = (location.protocol === 'https:' && location.hostname !== 'appassets.androidplatform.net')
      ? (location.origin + location.pathname)
      : 'https://opossym0078.github.io/lexilab/';
    return `${base}#pair=${encodeURIComponent(code)}`;
  }

  function updateUpdateIndicator() {
    const dot = document.getElementById('topUpdateDot');
    if (!dot || !window.Updater) return;
    const u = Updater.getState();
    dot.classList.toggle('ready', Boolean(u.pending));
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
    const goalDone = goal.today >= goal.goal;
    const streakEl = document.getElementById('topStreakText');
    const streakChip = document.getElementById('topStreakChip');
    if (streakEl) {
      streakEl.textContent = streak > 0 ? `${goal.today}/${goal.goal} · ${streak}д` : `${goal.today} / ${goal.goal}`;
    }
    if (streakChip) {
      streakChip.classList.toggle('goal-done', goalDone);
      streakChip.title = goalDone
        ? `Дневная цель выполнена (${goal.today} из ${goal.goal}) — открыть карточки SRS`
        : `Дневная цель: ${goal.today} из ${goal.goal} — открыть карточки SRS`;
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

  function openTopSettingsPopover({ focusSync = false } = {}) {
    const topPop = document.getElementById('topSettingsPopover');
    const topBtn = document.getElementById('topSettingsBtn');
    if (!topPop || !topBtn) return;
    closeSettingsPopover();
    renderTopSettingsPopover();
    topPop.classList.remove('hidden');
    topBtn.setAttribute('aria-expanded', 'true');
    if (focusSync) {
      setTimeout(() => topPop.querySelector('#topSyncCodeInput')?.focus(), 20);
    }
  }

  function renderTopSettingsPopover() {
    const pop = document.getElementById('topSettingsPopover');
    if (!pop) return;
    const state = Store.getState();
    const prefs = state.prefs;
    const gist = state.gist || {};
    const syncStatus = Store.getSyncStatus ? Store.getSyncStatus() : { state: 'idle', error: '' };
    const isConnected = Boolean(gist.token);
    const theme = prefs.theme === 'dark' ? 'dark' : 'light';
    const accent = prefs.accent === 'en-US' ? 'en-US' : 'en-GB';
    const rate = Number(prefs.rate) || 1.0;
    const dailyGoal = Number(prefs.dailyGoal) || 20;
    const tokenHelpUrl = 'https://github.com/settings/tokens/new?scopes=gist&description=LexiLab+Sync';

    let syncBadgeCls = '';
    let syncBadgeText = 'Не подключено';
    if (isConnected) {
      if (syncStatus.state === 'syncing') {
        syncBadgeCls = 'primary';
        syncBadgeText = 'Синхр...';
      } else if (syncStatus.state === 'error' || syncStatus.state === 'offline') {
        syncBadgeCls = 'amber';
        syncBadgeText = 'Ошибка';
      } else {
        syncBadgeCls = 'success';
        syncBadgeText = 'Подключено';
      }
    }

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

      <div class="pop-divider"></div>

      <div class="pop-row">
        <div class="pop-sync-head">
          <span class="pop-label">Синхронизация (Gist)</span>
          <span class="badge ${syncBadgeCls}">${syncBadgeText}</span>
        </div>
        ${isConnected ? `
          ${gist.lastSync ? `<div class="pop-sync-meta">Обновлено: ${new Date(gist.lastSync).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</div>` : ''}
          <div class="pop-sync-actions">
            <button type="button" class="btn primary sm" id="topGistSyncBtn">Синхронизировать</button>
            <button type="button" class="btn danger sm" id="topGistDisconnectBtn">Отключить</button>
          </div>
          <div class="pop-sync-actions">
            <button type="button" class="btn subtle sm" id="topCopyPairCodeBtn">Код LL1:...</button>
            <button type="button" class="btn subtle sm" id="topCopyPairLinkBtn">Ссылка для браузера</button>
          </div>
          <label class="pop-switch">
            <span>Автосинхронизация</span>
            <input type="checkbox" id="topAutoSyncToggle" ${gist.autoSync !== false ? 'checked' : ''} />
          </label>
          <details class="pop-sync-details">
            <summary>Код подключения, Push / Pull и Gist ID</summary>
            <div class="pop-sync-advanced">
              <div class="pop-sync-meta">Код для нового браузера/телефона (не Gist ID):</div>
              <input class="pop-sync-input" type="text" id="topPairCodeInput" value="${esc(getPairingCode())}" readonly autocomplete="off" />
              <div class="pop-sync-meta">Gist ID (только адрес облачного файла):</div>
              <input class="pop-sync-input" type="text" id="topGistIdInput" value="${esc(gist.gistId || '')}" placeholder="Gist ID (авто)" autocomplete="off" />
              <div class="pop-sync-actions">
                <button type="button" class="btn subtle sm" id="topGistPushBtn">Push</button>
                <button type="button" class="btn subtle sm" id="topGistPullBtn">Pull</button>
              </div>
            </div>
          </details>
        ` : `
          <div class="pop-sync-connect">
            <input class="pop-sync-input" type="password" id="topSyncCodeInput" placeholder="Токен ghp_... или код LL1:..." autocomplete="off" />
            <button type="button" class="btn primary sm" id="topSyncConnectBtn">Подключить</button>
          </div>
          <a class="pop-sync-link" href="${tokenHelpUrl}" target="_blank" rel="noopener">Создать GitHub-токен (gist) ↗</a>
        `}
      </div>

      ${window.Updater ? (() => {
        const u = Updater.getState();
        const ver = u.version;
        const verLabel = ver && ver.buildNumber
          ? `сборка ${ver.buildNumber}${ver.isOta ? ' · OTA' : ''}`
          : (u.mode === 'pwa' ? 'PWA' : 'Веб');
        const busy = u.status === 'checking' || u.status === 'downloading' || u.status === 'downloading-apk';
        const btnLabel = u.pending
          ? (u.pending.type === 'apk' ? 'Установить APK' : 'Обновить сейчас')
          : (busy ? (u.message || 'Проверяю...') : 'Проверить обновления');
        return `
          <div class="pop-divider"></div>
          <div class="pop-row">
            <div class="pop-sync-head">
              <span class="pop-label">Автообновление</span>
              <span class="badge ${u.pending ? 'primary' : ''}">${esc(u.pending ? 'Готово' : verLabel)}</span>
            </div>
            ${u.message && (busy || u.status === 'need-install-permission') ? `<div class="pop-sync-meta">${esc(u.message)}</div>` : ''}
            <div class="pop-sync-actions">
              <button type="button" class="btn ${u.pending ? 'primary' : 'subtle'} sm" id="topUpdateActionBtn" ${busy ? 'disabled' : ''}>${esc(btnLabel)}</button>
            </div>
          </div>
        `;
      })() : ''}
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

    // Sync controls inside Settings popover
    pop.querySelector('#topSyncConnectBtn')?.addEventListener('click', async () => {
      const raw = pop.querySelector('#topSyncCodeInput')?.value || '';
      try {
        await handlePairingCode(raw);
      } catch (err) {
        toast(err.message);
      }
    });
    pop.querySelector('#topSyncCodeInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        pop.querySelector('#topSyncConnectBtn')?.click();
      }
    });
    pop.querySelector('#topGistSyncBtn')?.addEventListener('click', async () => {
      try {
        toast('Синхронизирую...');
        await Store.syncGist('sync');
        applyThemeAndAccent();
        renderCurrentView(false);
        renderTopSettingsPopover();
        toast('Синхронизация завершена!');
      } catch (err) {
        toast(err.message);
      }
    });
    pop.querySelector('#topGistDisconnectBtn')?.addEventListener('click', () => {
      Store.disconnectGist();
      toast('Синхронизация отключена');
      renderTopSettingsPopover();
    });
    pop.querySelector('#topCopyPairCodeBtn')?.addEventListener('click', async () => {
      const code = getPairingCode();
      if (!code) return;
      const ok = await copyToClipboard(code);
      toast(ok ? 'Код подключения (LL1:...) скопирован!' : 'Открой блок ниже и скопируй код вручную');
    });
    pop.querySelector('#topCopyPairLinkBtn')?.addEventListener('click', async () => {
      const code = getPairingCode();
      if (!code) return;
      const ok = await copyToClipboard(getPairingWebUrl(code));
      toast(ok ? 'Ссылка для подключения скопирована!' : 'Не удалось скопировать ссылку');
    });
    pop.querySelector('#topPairCodeInput')?.addEventListener('focus', (e) => {
      e.target.select();
    });
    pop.querySelector('#topAutoSyncToggle')?.addEventListener('change', (e) => {
      Store.setGistConfig({ autoSync: e.target.checked });
      if (e.target.checked) Store.scheduleAutoSync();
      toast(e.target.checked ? 'Автосинхронизация включена' : 'Автосинхронизация выключена');
    });
    pop.querySelector('#topGistIdInput')?.addEventListener('change', (e) => {
      Store.setGistConfig({ gistId: e.target.value.trim() });
    });
    pop.querySelector('#topGistPushBtn')?.addEventListener('click', async () => {
      try {
        toast('Отправляю в GitHub Gist...');
        const res = await Store.syncGist('push');
        renderTopSettingsPopover();
        toast(`Облако обновлено! Gist ID: ${res.gistId}`);
      } catch (err) {
        toast(err.message);
      }
    });
    pop.querySelector('#topGistPullBtn')?.addEventListener('click', async () => {
      try {
        toast('Загружаю из GitHub Gist...');
        await Store.syncGist('pull');
        applyThemeAndAccent();
        renderCurrentView(false);
        renderTopSettingsPopover();
        toast('Прогресс загружен из облака!');
      } catch (err) {
        toast(err.message);
      }
    });

    pop.querySelector('#topUpdateActionBtn')?.addEventListener('click', () => {
      if (!window.Updater) return;
      const u = Updater.getState();
      if (u.pending) {
        closeSettingsPopover();
        Updater.apply();
      } else {
        Updater.check();
      }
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
        const hardCount = Store.getStudyCards('hard').length;
        const selectKey = `${currentView}|${Store.getStructureVersion()}|${hardCount}|${sel}`;
        if (selectKey !== lastStudySelectKey) {
          lastStudySelectKey = selectKey;
          const decks = Store.getAllDecks();
          const opts = [
            { id: 'all', label: `Колоды (${Store.getStudyCards('all').length})` },
            ...decks.map((d) => ({ id: d.id, label: `${d.short} (${Store.getStudyCards(d.id).length})` })),
            ...(hardCount > 0 ? [{ id: 'hard', label: `Сложные (${hardCount})` }] : [])
          ];
          selEl.innerHTML = opts.map((o) => `<option value="${esc(o.id)}" ${o.id === sel ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
        }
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
    disconnectDictResources();
    U.cleanup();
    closeSettingsPopover();
    if (opts.deck) Store.setPref('selectedDeck', opts.deck);
    if (view === 'lesson') {
      pendingLessonOpts = {
        mode: opts.mode || 'standard',
        deckId: opts.deck || 'all'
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
    } else if (currentView === 'match') LessonEngine.renderMatchMadness(root, deckId, forceReset);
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
  // HOME WARM-UP HELPER (1-question widget)
  // =========================================================================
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

    const built = buildQuizOptions(card, allCards, 'en-ru');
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
    const expectedAnswer = homeWarmup.answer || cleanRuForQuiz(card.ru);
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
    if (!homeWarmup.card || Store.isCardKnown(homeWarmup.card.id) || !Store.getCardById(homeWarmup.card.id)) {
      pickWarmupQuestion();
    }
    const card = homeWarmup.card;
    const boltSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
    if (!card) {
      container.innerHTML = `
        <div class="warmup-top">
          <div class="warmup-top-left">
            <span class="warmup-eyebrow">${boltSvg}<span>Быстрая разминка</span></span>
            <span class="badge known">Всё знакомо</span>
          </div>
        </div>
        <p style="margin:0; color:var(--text-muted); font-size:14px;">Все слова из словаря сейчас отмечены как знакомые.</p>
        <div>
          <button class="btn sm primary" id="wuOpenDict">Открыть словарь</button>
        </div>
      `;
      container.querySelector('#wuOpenDict')?.addEventListener('click', () => navigate('dictionary'));
      return;
    }
    const expectedAnswer = homeWarmup.answer || cleanRuForQuiz(card.ru);

    container.innerHTML = `
      <div class="warmup-header-stack">
        <div class="warmup-top">
          <div class="warmup-top-left">
            <span class="warmup-eyebrow">${boltSvg}<span>Быстрая разминка</span></span>
            <span class="badge">${esc((Store.getAllDecks().find((d) => d.id === card.deck) || {}).short || card.deck)}</span>
          </div>
          <button type="button" class="warmup-known-pill" id="wuKnown" title="Уже знаю это слово — убрать из тренировок">
            ${CHECK_SVG}
            <span>Знаю</span>
          </button>
        </div>

        <div class="warmup-word-row">
          <h2 class="warmup-word">${esc(card.en)}</h2>
          <button type="button" class="icon-btn sm" id="wuSpeak" title="Озвучить (R)" aria-label="Озвучить слово">
            <svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>
          </button>
          ${card.ipa ? `<span class="warmup-ipa">${esc(card.ipa)}</span>` : ''}
        </div>
      </div>

      <div class="options-grid">
        ${homeWarmup.options.map((opt, i) => {
          let cls = 'opt-btn';
          if (homeWarmup.answered) {
            if (opt === expectedAnswer) cls += ' correct';
            else if (opt === homeWarmup.picked) cls += ' wrong';
          }
          return `<button type="button" class="${cls}" data-wuopt="${esc(opt)}" ${homeWarmup.answered ? 'disabled' : ''}>
            <span class="opt-key">${i + 1}</span>
            <span class="opt-text">${esc(opt)}</span>
          </button>`;
        }).join('')}
      </div>
      ${homeWarmup.answered ? `
        <div class="feedback-banner ${homeWarmup.isCorrect ? 'ok' : 'bad'}" style="margin-top:4px;">
          <strong>${homeWarmup.isCorrect ? 'Точно!' : 'Запомни:'}</strong> ${esc(card.ru)}
          ${card.example ? `<div style="margin-top:4px; color:var(--text-muted); font-size:13px;">${highlightInSentence(card.example, card.cloze || card.en)}</div>` : ''}
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn sm tinted" id="wuOpenSprint">Открыть полный спринт</button>
          <button type="button" class="btn sm primary" id="wuNext">Ещё слово →</button>
        </div>
      ` : ''}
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
      { id: 'match', title: 'Безумие пар', desc: 'Блиц 60 сек: пары на весь экран, подсыпание и комбо ×4', bg: 'var(--amber-bg)', color: 'var(--amber)', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="7.5" height="6" rx="1.5"/><rect x="13.5" y="5" width="7.5" height="6" rx="1.5"/><rect x="3" y="13" width="7.5" height="6" rx="1.5"/><rect x="13.5" y="13" width="7.5" height="6" rx="1.5"/></svg>' },
      { id: 'sprint', title: 'Быстрый спринт', desc: '4 варианта ответа, комбо-серия и автопереход', bg: 'var(--surface-tint)', color: 'var(--primary)', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>' },
      { id: 'flashcards', title: 'Карточки SRS', desc: '3D-переворот, SM-2 интервалы, ввод и озвучка', bg: 'var(--success-bg)', color: 'var(--success)', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 10h10M7 14h6"/></svg>' },
      { id: 'cloze', title: 'Пропуски в контексте', desc: 'Use of English: подстановка слов в живые фразы', bg: 'var(--amber-bg)', color: 'var(--amber)', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h6m6 0h4M4 17h12"/></svg>' },
      { id: 'nuances', title: 'Оттенки C2', desc: 'Синонимы, идиомы про книги, -ed/-ing, шкала эмоций', bg: 'var(--violet-bg)', color: 'var(--violet)', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/></svg>' },
      { id: 'audio', title: 'На слух', desc: 'Аудио-спринт, диктант и автоплеер в дорогу', bg: 'var(--cyan-bg)', color: 'var(--cyan)', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4" height="6" rx="1.5"/><rect x="17" y="13" width="4" height="6" rx="1.5"/></svg>' },
      { id: 'speak', title: 'Вывод в речь', desc: 'Мини-истории из 3–5 слов письменно и на таймер', bg: 'var(--danger-bg)', color: 'var(--danger)', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H8l-4 3V5z"/><path d="M8 9h8M8 12.5h5"/></svg>' }
    ];
  }

  function renderHome(root) {
    const overall = Store.getDeckStats('all');
    const streak = Store.getStreak();
    const todayXp = Store.getTodayXp();
    const decks = Store.getAllDecks();
    const goal = Store.getDailyGoalProgress();
    const circ = 2 * Math.PI * 30;
    const dashOffset = (circ * (1 - goal.pct / 100)).toFixed(1);

    root.innerHTML = `
      <section class="home-hero">
        <div class="hero-left">
          <button type="button" class="goal-ring-btn" id="homeGoalBtn" title="Нажми, чтобы изменить цель дня (10 / 20 / 30 / 50)">
            <svg class="goal-ring-svg" viewBox="0 0 72 72" aria-hidden="true">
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
          <button type="button" class="hero-lesson-btn" id="heroStartLesson">
            <svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>
            <span class="hero-lesson-copy">
              <span>Начать урок</span>
              <small>3–5 мин · 5–6 слов</small>
            </span>
          </button>
        </div>
      </section>

      <section class="warmup-card" id="warmupCard"></section>

      <div class="section-head">
        <h2 class="section-label">Учебные колоды (${decks.length})</h2>
      </div>
      <section class="decks-grid">
        ${decks.map((d) => {
          const st = Store.getDeckStats(d.id);
          const theme = getDeckVisualTheme(d);
          return `
            <article class="deck-card">
              <div class="deck-card-body">
                <header class="deck-card-top">
                  <div class="deck-card-identity">
                    <div class="deck-icon-box" style="background:${theme.bg}; color:${theme.fg};">
                      ${getDeckIconSvg(d.icon)}
                    </div>
                    <div class="deck-title-wrap">
                      <h3>${esc(d.title)}</h3>
                      <small>${esc(getDeckSubtitle(d))}</small>
                    </div>
                  </div>
                  <span class="badge ${st.due > 0 ? 'amber' : ''}">${st.due > 0 ? `${st.due} к повт.` : `${st.total}`}</span>
                </header>
                <p class="deck-desc">${esc(d.desc || '')}</p>
              </div>

              <div class="deck-card-bottom">
                <div class="deck-progress-wrap">
                  <div class="progress-bar"><div class="progress-fill" style="width:${st.pct}%; background:${theme.fg};"></div></div>
                  <div class="deck-meta">
                    <span>Освоено ${st.pct}% (${st.completed}/${st.total})</span>
                    <span>Новых: ${st.fresh}</span>
                  </div>
                </div>
                <footer class="deck-actions">
                  <button type="button" class="deck-pill-btn primary" data-deckstart="${esc(d.id)}" data-mode="lesson">Урок</button>
                  <button type="button" class="deck-pill-btn tinted" data-deckstart="${esc(d.id)}" data-mode="flashcards">Карточки</button>
                  <button type="button" class="deck-pill-btn subtle" data-deckstart="${esc(d.id)}" data-mode="match">Пары</button>
                  <button type="button" class="deck-pill-btn subtle" data-deckstart="${esc(d.id)}" data-mode="sprint">Спринт</button>
                </footer>
              </div>
            </article>
          `;
        }).join('')}
      </section>
    `;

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
      navigate('lesson', { mode: 'standard', deck: 'all' });
    });
    root.querySelectorAll('[data-deckstart]').forEach((b) => {
      b.addEventListener('click', () => navigate(b.dataset.mode, { deck: b.dataset.deckstart }));
    });
  }

  // =========================================================================
  // VIEW: MODES HUB
  // =========================================================================
  function renderModesHub(root) {
    const items = getTrainerItems();
    const mistakesCount = Store.getMistakeCards('all').length;
    const targetSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg>';
    const checkCircleSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>';
    const alertCircleSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
    const chevronSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';

    root.innerHTML = `
      <header class="page-head">
        <div class="page-head-copy">
          <h1>Выбор режима</h1>
          <p>Смешанный урок, работа над ошибками и 7 отдельных тренажёров</p>
        </div>
      </header>

      <section class="hub-featured-grid">
        <button type="button" class="hub-feature-card primary" id="hubLessonBtn">
          <div class="hub-feature-main">
            <div class="hub-feature-icon primary">${targetSvg}</div>
            <div class="hub-feature-copy">
              <strong>Смешанный урок (3–5 мин)</strong>
              <span>5–6 слов: узнавание → пары → на слух → ввод</span>
            </div>
          </div>
          <span class="hub-feature-chevron primary">${chevronSvg}</span>
        </button>

        <button type="button" class="hub-feature-card ${mistakesCount > 0 ? 'danger' : ''}" id="hubMistakesBtn" ${mistakesCount === 0 ? 'disabled' : ''}>
          <div class="hub-feature-main">
            <div class="hub-feature-icon ${mistakesCount > 0 ? 'danger' : 'success'}">${mistakesCount > 0 ? alertCircleSvg : checkCircleSvg}</div>
            <div class="hub-feature-copy">
              <strong>Работа над ошибками ${mistakesCount > 0 ? `(${mistakesCount})` : ''}</strong>
              <span>${mistakesCount > 0 ? 'Короткий урок по словам, где были промахи' : 'Пока нет ошибок — всё чисто!'}</span>
            </div>
          </div>
          ${mistakesCount > 0 ? `<span class="hub-feature-chevron danger">${chevronSvg}</span>` : ''}
        </button>
      </section>

      <div class="section-head">
        <h2 class="section-label">Отдельные тренажёры (${items.length})</h2>
      </div>

      <section class="mode-pills-grid modes-hub-grid">
        ${items.map((m) => `
          <button type="button" class="mode-tile" data-go="${m.id}">
            <div class="mode-icon" style="background:${m.bg}; color:${m.color};">${m.svg}</div>
            <div class="mode-tile-body">
              <strong>${m.title}</strong>
              <span>${m.desc}</span>
            </div>
          </button>
        `).join('')}
      </section>
    `;
    root.querySelector('#hubLessonBtn')?.addEventListener('click', () => {
      navigate('lesson', { mode: 'standard', deck: 'all' });
    });
    root.querySelector('#hubMistakesBtn')?.addEventListener('click', () => {
      if (mistakesCount > 0) navigate('lesson', { mode: 'mistakes' });
    });
    root.querySelectorAll('[data-go]').forEach((b) => {
      b.addEventListener('click', () => navigate(b.dataset.go));
    });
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
        if (['new', 'learning', 'hard', 'mastered', 'known'].includes(dictFilter.status) && st !== dictFilter.status) return false;
        if (q) {
          const hay = `${c.en} ${c.ru} ${c.section || ''} ${c.note || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
    };
  }

  const DICT_BATCH = 80;
  const DICT_STATUS_NAME = { new: 'Новое', learning: 'В работе', hard: 'Сложное', mastered: 'Выучено', known: 'Знакомое' };
  const DICT_STATUS_CLS = { new: '', learning: 'primary', hard: 'danger', mastered: 'success', known: 'known' };

  function renderDictRowHtml(c) {
    const st = Store.getCardStatus(c.id);
    const isKnown = st === 'known';
    const deckShort = U.getDeckTitle(c.deck);
    return `
      <article class="dict-row" data-cardid="${esc(c.id)}">
        <div class="dict-row-left">
          <span class="dict-status-dot ${st}" title="${DICT_STATUS_NAME[st]}"></span>
          <div class="dict-main">
            <div class="dict-head">
              <strong>${esc(c.en)}</strong>
              ${c.ipa ? `<span class="dict-ipa">${esc(c.ipa)}</span>` : ''}
              <span class="badge ${DICT_STATUS_CLS[st]}" data-dictbadge>${DICT_STATUS_NAME[st]}</span>
              ${deckShort ? `<span class="badge">${esc(deckShort)}</span>` : ''}
            </div>
            <div class="dict-ru">${esc(c.ru)}</div>
            ${c.example ? `<div class="dict-ex">${esc(c.example)}</div>` : ''}
            ${c.note ? `<div class="dict-note">${esc(c.note)}</div>` : ''}
          </div>
        </div>
        <div class="dict-actions">
          <button type="button" class="icon-btn sm ${isKnown ? 'is-known' : ''}" data-toggleknown="${esc(c.id)}" title="${isKnown ? 'Вернуть в тренировки' : 'Отметить как знакомое'}" aria-label="${isKnown ? 'Вернуть в тренировки' : 'Отметить как знакомое'}">
            ${CHECK_SVG}
          </button>
          <button type="button" class="icon-btn sm" data-speak="${esc(c.en)}" data-speakid="${esc(c.id)}" title="Озвучить" aria-label="Озвучить слово">
            <svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>
          </button>
          <button type="button" class="icon-btn sm" data-edit="${esc(c.id)}" title="Редактировать" aria-label="Редактировать">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
          </button>
        </div>
      </article>
    `;
  }

  function appendNextDictBatch(listEl) {
    if (!listEl) return;
    const { items, rendered } = dictRenderState;
    if (rendered >= items.length) return;
    const nextEnd = Math.min(items.length, rendered + DICT_BATCH);
    const html = items.slice(rendered, nextEnd).map(renderDictRowHtml).join('');
    dictRenderState.rendered = nextEnd;

    const oldSentinel = listEl.querySelector('#dictSentinel');
    if (oldSentinel) oldSentinel.remove();
    listEl.insertAdjacentHTML('beforeend', html);

    if (nextEnd < items.length) {
      if (typeof IntersectionObserver !== 'undefined') {
        const sentinel = document.createElement('div');
        sentinel.id = 'dictSentinel';
        sentinel.style.height = '1px';
        listEl.appendChild(sentinel);
        if (!dictObserver) {
          dictObserver = new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting)) {
              appendNextDictBatch(listEl);
            }
          }, { rootMargin: '320px' });
        }
        dictObserver.observe(sentinel);
      } else {
        const moreBtn = document.createElement('button');
        moreBtn.id = 'dictSentinel';
        moreBtn.type = 'button';
        moreBtn.className = 'btn subtle sm';
        moreBtn.style.margin = '8px auto';
        moreBtn.textContent = `Показать ещё (${items.length - nextEnd})`;
        moreBtn.addEventListener('click', () => appendNextDictBatch(listEl));
        listEl.appendChild(moreBtn);
      }
    }
  }

  function updateDictionaryList(root) {
    const listEl = root.querySelector('#dictList');
    const countEl = root.querySelector('#dictCount');
    const clearBtn = root.querySelector('#dictSearchClear');
    if (!listEl) return;

    if (dictObserver) {
      dictObserver.disconnect();
      dictObserver = null;
    }

    const { items, total } = getFilteredDictCards();
    if (countEl) {
      countEl.textContent = items.length === total
        ? `${total} ${pluralRu(total, 'слово', 'слова', 'слов')}`
        : `${items.length} из ${total}`;
    }
    if (clearBtn) clearBtn.classList.toggle('hidden', !dictFilter.q);

    dictRenderState = { items, rendered: 0 };
    listEl.innerHTML = '';
    if (!items.length) {
      listEl.innerHTML = '<div class="card" style="text-align:center; color:var(--text-muted);">Ничего не найдено по текущим фильтрам.</div>';
      return;
    }
    appendNextDictBatch(listEl);
  }

  function renderDictionary(root) {
    if (dictFilter.status === 'fixes') dictFilter.status = 'all';
    const decks = Store.getAllDecks();
    const statuses = [
      { id: 'all', label: 'Все' },
      { id: 'learning', label: 'В работе' },
      { id: 'new', label: 'Новые' },
      { id: 'hard', label: 'Сложные' },
      { id: 'mastered', label: 'Выучено' },
      { id: 'known', label: 'Знакомые' }
    ];

    root.innerHTML = `
      <header class="page-head">
        <div class="page-head-copy">
          <div class="page-head-title-row">
            <h1>Словарь</h1>
            <span class="page-head-count" id="dictCount"></span>
          </div>
          <p>Поиск, озвучка, заметки и добавление своих слов</p>
        </div>
        <button type="button" class="btn primary sm" id="dictAddBtn">
          <svg viewBox="0 0 24 24" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          <span>Добавить слово</span>
        </button>
      </header>

      <section class="dict-toolbar">
        <div class="dict-search-row">
          <div class="search-box">
            <svg class="search-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
            <input id="dictSearch" type="search" placeholder="Поиск по английскому, переводу или заметке..." value="${esc(dictFilter.q)}" autocomplete="off" />
            <button type="button" class="search-clear ${dictFilter.q ? '' : 'hidden'}" id="dictSearchClear" aria-label="Очистить поиск">×</button>
          </div>
          <select class="dict-deck-select" id="dictDeckSel" aria-label="Фильтр по колоде">
            <option value="all">Все колоды (${decks.length})</option>
            ${decks.map((d) => `<option value="${esc(d.id)}" ${dictFilter.deck === d.id ? 'selected' : ''}>${esc(d.title)}</option>`).join('')}
          </select>
        </div>

        <div class="dict-filter-pills" id="dictStatusPills">
          ${statuses.map((s) => `
            <button type="button" class="filter-pill ${dictFilter.status === s.id ? 'active' : ''}" data-dstatus="${s.id}">${s.label}</button>
          `).join('')}
        </div>
      </section>

      <section class="dict-list" id="dictList"></section>
    `;

    updateDictionaryList(root);

    const listEl = root.querySelector('#dictList');
    listEl?.addEventListener('click', (e) => {
      const toggleBtn = e.target.closest('[data-toggleknown]');
      if (toggleBtn) {
        const card = Store.getCardById(toggleBtn.dataset.toggleknown);
        if (!card) return;
        const nowKnown = Store.toggleCardKnown(card.id);
        toast(nowKnown ? `«${card.en}» отмечено как знакомое` : `«${card.en}» возвращено в тренировки`);
        if (dictFilter.status === 'all') {
          const row = toggleBtn.closest('.dict-row');
          const st = Store.getCardStatus(card.id);
          if (row) {
            const dot = row.querySelector('.dict-status-dot');
            if (dot) dot.className = `dict-status-dot ${st}`;
            const badge = row.querySelector('[data-dictbadge]');
            if (badge) {
              badge.className = `badge ${DICT_STATUS_CLS[st]}`;
              badge.textContent = DICT_STATUS_NAME[st];
            }
            toggleBtn.classList.toggle('is-known', st === 'known');
            toggleBtn.title = st === 'known' ? 'Вернуть в тренировки' : 'Отметить как знакомое';
          }
        } else {
          updateDictionaryList(root);
        }
        return;
      }
      const speakBtn = e.target.closest('[data-speak]');
      if (speakBtn) {
        Speech.speak(speakBtn.dataset.speak, { cardId: speakBtn.dataset.speakid, kind: 'word' });
        return;
      }
      const editBtn = e.target.closest('[data-edit]');
      if (editBtn) {
        const card = Store.getCardById(editBtn.dataset.edit);
        if (card) openCardModal(card);
      }
    });

    const search = root.querySelector('#dictSearch');
    const clearBtn = root.querySelector('#dictSearchClear');
    search?.addEventListener('input', () => {
      dictFilter.q = search.value;
      if (clearBtn) clearBtn.classList.toggle('hidden', !dictFilter.q);
      if (dictSearchTimer) clearTimeout(dictSearchTimer);
      dictSearchTimer = setTimeout(() => {
        dictSearchTimer = null;
        if (currentView === 'dictionary') updateDictionaryList(root);
      }, 100);
    });
    clearBtn?.addEventListener('click', () => {
      if (dictSearchTimer) {
        clearTimeout(dictSearchTimer);
        dictSearchTimer = null;
      }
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

  function closeModal() {
    document.getElementById('modalBackdrop')?.classList.add('hidden');
  }

  async function handlePairingCode(raw, opts = {}) {
    try {
      const { token, gistId } = Store.decodePairingCode(raw);
      Store.setGistConfig({ token, gistId, autoSync: true });
      toast('Подключаю синхронизацию...');
      await Store.syncGist('sync');
      applyThemeAndAccent();
      updateSyncIndicator();
      renderCurrentView(false);
      const topPop = document.getElementById('topSettingsPopover');
      if (topPop && !topPop.classList.contains('hidden')) {
        renderTopSettingsPopover();
      }
      toast('Синхронизация подключена!');
    } catch (err) {
      updateSyncIndicator();
      if (opts.silentThrow) {
        toast((err && err.message) || 'Не удалось подключить синхронизацию');
        return;
      }
      throw err;
    }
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

  // =========================================================================
  // VIEW: IMPORTER (.DOCX / CSV / TSV / TXT / TEXT) & BACKUP (JSON / CSV)
  // =========================================================================
  function parseCsvRow(line, delim) {
    const cols = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delim) {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    return cols;
  }

  function parseVocabLines(rawText, mode = 'auto') {
    const lines = String(rawText || '').replace(/^\uFEFF/, '').split(/\r?\n/);
    const out = [];
    const seen = new Set();

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      let parts = [];
      if (mode === 'tab') {
        parts = line.split('\t').map((s) => s.trim());
      } else if (mode === 'semi') {
        parts = parseCsvRow(line, ';');
      } else if (mode === 'dash') {
        const m = line.match(/^(.+?)\s*[—–]\s*(.+)$/) || line.match(/^(.+?)\s+-\s+(.+)$/);
        if (m) parts = [m[1].trim(), m[2].trim()];
      } else if (mode === 'csv') {
        const hasSemi = line.includes(';') && !line.includes(',');
        parts = parseCsvRow(line, hasSemi ? ';' : ',');
      } else {
        // auto: tab -> semicolon -> dash -> csv comma
        if (line.includes('\t')) {
          parts = line.split('\t').map((s) => s.trim());
        } else if (line.includes(';')) {
          parts = parseCsvRow(line, ';');
        } else {
          const m = line.match(/^(.+?)\s*[—–]\s*(.+)$/) || line.match(/^(.+?)\s+-\s+(.+)$/);
          if (m) {
            parts = [m[1].trim(), m[2].trim()];
          } else if (line.includes(',')) {
            parts = parseCsvRow(line, ',');
          }
        }
      }

      if (parts.length < 2) continue;

      // Support exported CSV format: deck, en, ipa, ru, example, note
      let en = '', ru = '', ipa = '', example = '', note = '';
      if (mode === 'csv' && parts.length >= 4 && /^\/.*\/$/.test(parts[2])) {
        en = parts[1];
        ipa = parts[2];
        ru = parts[3];
        example = parts[4] || '';
        note = parts[5] || '';
      } else if (mode === 'csv' && parts.length >= 4 && !parts[2] && /^[a-z0-9_-]+$/i.test(parts[0]) && parts[1] && parts[3]) {
        en = parts[1];
        ipa = parts[2];
        ru = parts[3];
        example = parts[4] || '';
        note = parts[5] || '';
      } else {
        en = parts[0];
        ru = parts[1];
        example = parts[2] || '';
        note = parts[3] || '';
      }

      en = (en || '').replace(/^[\d.\)\s•]+/, '').replace(/\s+/g, ' ').trim();
      ru = (ru || '').replace(/\s+/g, ' ').trim();
      if (!en || !ru || en.length > 120) continue;
      // Skip common CSV/TSV header lines
      if (/^(deck|колода|word|en|english|слово|оригинал|term)$/i.test(en) && /^(ru|russian|translation|перевод|definition|en|word)$/i.test(ru)) {
        continue;
      }

      const key = en.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      out.push({
        en,
        ru,
        ipa: (ipa || '').trim(),
        example: (example || '').trim(),
        note: (note || '').trim(),
        cloze: en.replace(/^to\s+/i, '').replace(/\s*\([^)]*\)/g, '').split('/')[0].trim()
      });
    }
    return out;
  }

  function buildWordsCsv(cards, decks) {
    const deckTitles = new Map(decks.map((d) => [d.id, d.title]));
    const cell = (v) => {
      const s = String(v || '');
      return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = ['deck', 'en', 'ipa', 'ru', 'example', 'note'].join(',');
    const rows = cards.map((c) => [
      deckTitles.get(c.deck) || c.deck || '',
      c.en || '',
      c.ipa || '',
      c.ru || '',
      c.example || '',
      c.note || ''
    ].map(cell).join(','));
    return '\uFEFF' + [header, ...rows].join('\r\n');
  }

  function downloadTextFile(filename, content, mime, successMsg) {
    if (window.LexiLabApp && typeof window.LexiLabApp.shareBackup === 'function') {
      try {
        window.LexiLabApp.shareBackup(filename, content);
        return;
      } catch (_) {}
    }
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
    toast(successMsg);
  }

  function renderSyncAndImport(root) {
    const decks = Store.getAllDecks();
    const allCards = Store.getAllCards();
    if (!importUiState.targetDeck || (importUiState.targetDeck !== '__new__' && !decks.some((d) => d.id === importUiState.targetDeck))) {
      importUiState.targetDeck = (decks[0] && decks[0].id) || '__new__';
    }

    const isFileTab = importUiState.tab !== 'text';
    const uploadSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>';
    const downloadSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';

    root.innerHTML = `
      <header class="page-head">
        <div class="page-head-copy">
          <h1>Импорт и экспорт</h1>
          <p>Добавляйте слова из Word (.docx), файлов или текстового списка и сохраняйте резервную копию прогресса</p>
        </div>
      </header>

      <div class="import-workspace">
        <!-- Left: Import Panel -->
        <section class="import-main-card">
          <div class="import-tabs-row">
            <div class="import-tablist" role="tablist" aria-label="Способ импорта">
              <button type="button" id="tabFile" role="tab" aria-selected="${isFileTab}" class="import-tab ${isFileTab ? 'active' : ''}">Из файла</button>
              <button type="button" id="tabText" role="tab" aria-selected="${!isFileTab}" class="import-tab ${!isFileTab ? 'active' : ''}">Из текста</button>
            </div>
            <span class="import-format-caption">Поддержка DOCX, CSV, TSV и TXT</span>
          </div>

          <!-- Panel 1: File Import (.docx / .csv / .tsv / .txt / .json) -->
          <div id="panelFile" class="import-panel ${isFileTab ? '' : 'hidden'}">
            <div class="dropzone" id="docxDropzone" role="button" tabindex="0">
              <input type="file" id="docxFileInput" accept=".docx,.csv,.tsv,.txt,.json" class="hidden" />
              <div class="dropzone-icon">${uploadSvg}</div>
              <div class="dropzone-copy">
                <strong>Перетащите файл сюда или выберите на диске</strong>
                <small>Word (.docx) с таблицами и контекстом, а также списки CSV, TSV и TXT — всё локально в браузере</small>
              </div>
              <div class="format-chips">
                <span class="format-chip">.docx</span>
                <span class="format-chip">.csv</span>
                <span class="format-chip">.tsv</span>
                <span class="format-chip">.txt</span>
              </div>
            </div>

            ${pendingImport ? renderImportPreviewHtml(pendingImport, decks) : ''}
          </div>

          <!-- Panel 2: Text List Import -->
          <div id="panelText" class="import-panel ${isFileTab ? 'hidden' : ''}">
            <div class="import-controls-grid">
              <label class="import-field">
                <span>Целевая колода</span>
                <select class="import-select" id="textImpDeckSel">
                  ${decks.map((d) => `<option value="${esc(d.id)}" ${importUiState.targetDeck === d.id ? 'selected' : ''}>${esc(d.title)}</option>`).join('')}
                  <option value="__new__" ${importUiState.targetDeck === '__new__' ? 'selected' : ''}>+ Создать новую колоду</option>
                </select>
              </label>

              <label class="import-field">
                <span>Разделитель</span>
                <select class="import-select" id="textImpSepSel">
                  <option value="auto" ${importUiState.separator === 'auto' ? 'selected' : ''}>Авто (тире, таб, точка с запятой)</option>
                  <option value="dash" ${importUiState.separator === 'dash' ? 'selected' : ''}>Тире (слово — перевод)</option>
                  <option value="tab" ${importUiState.separator === 'tab' ? 'selected' : ''}>Табуляция (Anki TSV)</option>
                  <option value="semi" ${importUiState.separator === 'semi' ? 'selected' : ''}>Точка с запятой (;)</option>
                </select>
              </label>
            </div>

            <label class="import-field ${importUiState.targetDeck === '__new__' ? '' : 'hidden'}" id="textImpNewDeckWrap">
              <span>Название новой колоды</span>
              <input class="import-input" id="textImpNewDeckName" value="${esc(importUiState.newDeckTitle)}" placeholder="Например: Academic Writing" />
            </label>

            <label class="import-field">
              <span>Список слов (по одному на строку)</span>
              <textarea class="import-textarea" id="importTextarea" rows="5" placeholder="quench — гасить, резко останавливать реакцию&#10;stoichiometric ; стехиометрический ; Use a stoichiometric amount.">${esc(importUiState.rawText)}</textarea>
            </label>

            <div class="text-preview-box">
              <div class="text-preview-head">
                <span class="text-preview-title" id="previewCount">Распознано: 0 слов</span>
                <span class="badge" id="previewDupBadge">Введите список выше</span>
              </div>
              <div class="text-preview-list" id="previewList"></div>
            </div>

            <div class="import-action-row">
              <button type="button" class="btn primary" id="importSubmitBtn" disabled>
                ${uploadSvg}
                <span id="importSubmitLabel">Импортировать</span>
              </button>
              <button type="button" class="btn subtle" id="clearTextImportBtn">Очистить</button>
            </div>
          </div>
        </section>

        <!-- Right: Backup & Format Hints -->
        <aside class="import-aside">
          <section class="aside-card">
            <div class="aside-card-head">
              <div class="aside-icon">${downloadSvg}</div>
              <div>
                <h2>Резервная копия</h2>
                <p class="aside-sub">${allCards.length} ${pluralRu(allCards.length, 'слово', 'слова', 'слов')} · ${decks.length} ${pluralRu(decks.length, 'колода', 'колоды', 'колод')}</p>
              </div>
            </div>

            <p class="aside-desc">
              Выгрузите весь словарь, заметки, знакомые слова и интервалы повторений SRS в один файл или восстановите прогресс из копии.
            </p>

            <div class="backup-actions">
              <button type="button" class="backup-btn tinted" id="btnExportJson">Скачать JSON (полный бэкап)</button>
              <button type="button" class="backup-btn" id="btnExportCsv">Скачать CSV (только слова)</button>
              <button type="button" class="backup-btn" id="btnImportJsonTrigger">Загрузить из JSON</button>
              <input type="file" id="jsonFileInput" accept=".json" class="hidden" />
            </div>
          </section>
        </aside>
      </div>
    `;

    // Tab switcher
    const setTab = (nextTab) => {
      importUiState.tab = nextTab;
      const fileActive = nextTab === 'file';
      root.querySelector('#panelFile')?.classList.toggle('hidden', !fileActive);
      root.querySelector('#panelText')?.classList.toggle('hidden', fileActive);
      const tFile = root.querySelector('#tabFile');
      const tText = root.querySelector('#tabText');
      if (tFile) {
        tFile.classList.toggle('active', fileActive);
        tFile.setAttribute('aria-selected', String(fileActive));
      }
      if (tText) {
        tText.classList.toggle('active', !fileActive);
        tText.setAttribute('aria-selected', String(!fileActive));
      }
    };
    root.querySelector('#tabFile')?.addEventListener('click', () => setTab('file'));
    root.querySelector('#tabText')?.addEventListener('click', () => setTab('text'));

    // Live text import preview & submit
    const updateTextPreview = () => {
      const existing = new Set(Store.getAllCards().map((c) => c.en.trim().toLowerCase()));
      const parsed = parseVocabLines(importUiState.rawText, importUiState.separator).map((it) => ({
        ...it,
        isDup: existing.has(it.en.trim().toLowerCase())
      }));
      const freshItems = parsed.filter((x) => !x.isDup);
      const dupCount = parsed.length - freshItems.length;

      const countEl = root.querySelector('#previewCount');
      const dupEl = root.querySelector('#previewDupBadge');
      const listEl = root.querySelector('#previewList');
      const submitBtn = root.querySelector('#importSubmitBtn');
      const submitLabel = root.querySelector('#importSubmitLabel');

      if (countEl) {
        countEl.textContent = `Распознано: ${parsed.length} ${pluralRu(parsed.length, 'слово', 'слова', 'слов')}`;
      }
      if (dupEl) {
        if (!parsed.length) {
          dupEl.className = 'badge';
          dupEl.textContent = 'Введите список выше';
        } else if (dupCount === 0) {
          dupEl.className = 'badge success';
          dupEl.textContent = 'Дубликатов нет';
        } else {
          dupEl.className = 'badge amber';
          dupEl.textContent = `Дубликатов: ${dupCount}`;
        }
      }
      if (listEl) {
        listEl.innerHTML = parsed.slice(0, 60).map((it) => `
          <div class="text-preview-row ${it.isDup ? 'is-dup' : ''}">
            <span class="text-preview-en">${esc(it.en)} ${it.isDup ? '<span class="badge">уже есть</span>' : ''}</span>
            <span class="text-preview-ru">${esc(it.ru)}</span>
          </div>
        `).join('') + (parsed.length > 60 ? `<div class="text-preview-row"><span class="text-preview-ru">… и ещё ${parsed.length - 60}</span></div>` : '');
      }
      if (submitBtn) submitBtn.disabled = freshItems.length === 0;
      if (submitLabel) {
        submitLabel.textContent = freshItems.length > 0
          ? `Импортировать ${freshItems.length} ${pluralRu(freshItems.length, 'слово', 'слова', 'слов')}`
          : 'Импортировать';
      }
      return freshItems;
    };

    updateTextPreview();

    root.querySelector('#textImpDeckSel')?.addEventListener('change', (e) => {
      importUiState.targetDeck = e.target.value;
      root.querySelector('#textImpNewDeckWrap')?.classList.toggle('hidden', importUiState.targetDeck !== '__new__');
    });
    root.querySelector('#textImpNewDeckName')?.addEventListener('input', (e) => {
      importUiState.newDeckTitle = e.target.value;
    });
    root.querySelector('#textImpSepSel')?.addEventListener('change', (e) => {
      importUiState.separator = e.target.value;
      updateTextPreview();
    });
    root.querySelector('#importTextarea')?.addEventListener('input', (e) => {
      importUiState.rawText = e.target.value;
      updateTextPreview();
    });
    root.querySelector('#clearTextImportBtn')?.addEventListener('click', () => {
      importUiState.rawText = '';
      const ta = root.querySelector('#importTextarea');
      if (ta) ta.value = '';
      updateTextPreview();
    });
    root.querySelector('#importSubmitBtn')?.addEventListener('click', () => {
      const freshItems = updateTextPreview();
      if (!freshItems.length) return;
      let deckId = importUiState.targetDeck;
      let newDeckObj = null;
      if (deckId === '__new__') {
        const title = (importUiState.newDeckTitle || 'Новая колода').trim();
        deckId = 'deck-' + Date.now();
        newDeckObj = {
          id: deckId,
          title,
          short: title.slice(0, 14),
          source: 'Импорт из списка',
          desc: `Импортировано из текстового списка (${freshItems.length})`,
          accent: '#3145F1',
          icon: 'bookmark'
        };
      }
      const added = Store.addCustomCards(freshItems.map((x) => ({ ...x, deck: deckId })), newDeckObj);
      importUiState.rawText = '';
      importUiState.newDeckTitle = '';
      if (newDeckObj) importUiState.targetDeck = deckId;
      toast(`Добавлено новых слов: ${added}`);
      renderSyncAndImport(root);
    });

    // Bind File dropzone (.docx / .csv / .tsv / .txt / .json)
    const dz = root.querySelector('#docxDropzone');
    const fi = root.querySelector('#docxFileInput');

    const handleFile = async (file) => {
      if (!file) return;
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      try {
        if (ext === 'json') {
          const txt = await file.text();
          Store.importJSON(txt, { markDirty: true });
          applyThemeAndAccent();
          toast('Прогресс успешно восстановлен из JSON!');
          renderSyncAndImport(root);
          return;
        }
        let parsed = [];
        if (ext === 'docx') {
          parsed = await DocxImporter.parseDocxFile(file);
        } else {
          const txt = await file.text();
          const mode = ext === 'tsv' ? 'tab' : ext === 'csv' ? 'csv' : 'auto';
          parsed = parseVocabLines(txt, mode);
        }
        const existing = new Set(Store.getAllCards().map((c) => c.en.trim().toLowerCase()));
        const enriched = parsed.map((it) => ({
          ...it,
          isDup: existing.has(it.en.trim().toLowerCase()),
          checked: !existing.has(it.en.trim().toLowerCase())
        }));
        pendingImport = {
          fileName: file.name,
          targetDeck: '__new__',
          newDeckTitle: file.name.replace(/\.(docx|csv|tsv|txt)$/i, ''),
          items: enriched
        };
        renderSyncAndImport(root);
        toast(`Найдено записей: ${enriched.length}`);
      } catch (err) {
        toast(`Ошибка разбора файла: ${err.message}`);
      }
    };

    dz?.addEventListener('click', () => fi.click());
    dz?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fi.click();
      }
    });
    fi?.addEventListener('change', (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      handleFile(f);
    });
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
          const title = (pendingImport.newDeckTitle || pendingImport.fileName.replace(/\.(docx|csv|tsv|txt)$/i, '')).trim();
          deckId = 'deck-' + Date.now();
          newDeckObj = {
            id: deckId,
            title,
            short: title.slice(0, 14),
            source: pendingImport.fileName,
            desc: `Импортировано из ${pendingImport.fileName}`,
            accent: '#3145F1',
            icon: 'bookmark'
          };
        }
        const added = Store.addCustomCards(chosen.map((x) => ({ ...x, deck: deckId })), newDeckObj);
        pendingImport = null;
        toast(`Добавлено новых слов: ${added}`);
        renderSyncAndImport(root);
      });
    }

    // Bind JSON & CSV backup actions
    root.querySelector('#btnExportJson')?.addEventListener('click', () => {
      const filename = `lexilab-backup-${new Date().toISOString().slice(0, 10)}.json`;
      downloadTextFile(filename, Store.exportJSON(), 'application/json', 'JSON-бэкап скачан');
    });
    root.querySelector('#btnExportCsv')?.addEventListener('click', () => {
      const filename = `lexilab-words-${new Date().toISOString().slice(0, 10)}.csv`;
      const csvText = buildWordsCsv(Store.getAllCards(), Store.getAllDecks());
      downloadTextFile(filename, csvText, 'text/csv;charset=utf-8', 'CSV-словарь скачан');
    });
    const jfi = root.querySelector('#jsonFileInput');
    root.querySelector('#btnImportJsonTrigger')?.addEventListener('click', () => jfi.click());
    jfi?.addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const txt = await f.text();
        Store.importJSON(txt, { markDirty: true });
        applyThemeAndAccent();
        toast('Прогресс успешно восстановлен!');
        renderSyncAndImport(root);
      } catch (err) {
        toast(`Ошибка JSON: ${err.message}`);
      }
    });
  }

  function renderImportPreviewHtml(imp, decks) {
    const newCount = imp.items.filter((x) => !x.isDup).length;
    if (!imp.items.length) {
      return `<div class="feedback-banner bad">В файле <strong>${esc(imp.fileName)}</strong> не удалось распознать пары «слово — перевод».</div>`;
    }
    return `
      <div class="import-preview-block">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <strong>Файл: ${esc(imp.fileName)}</strong>
          <span class="badge primary">Новых: ${newCount} из ${imp.items.length}</span>
        </div>

        <div class="import-controls-grid">
          <select class="import-select" id="impDeckSel">
            <option value="__new__" ${imp.targetDeck === '__new__' ? 'selected' : ''}>+ Создать новую колоду</option>
            ${decks.map((d) => `<option value="${esc(d.id)}" ${imp.targetDeck === d.id ? 'selected' : ''}>Добавить в: ${esc(d.title)}</option>`).join('')}
          </select>
          <div id="impNewDeckWrap" class="${imp.targetDeck === '__new__' ? '' : 'hidden'}">
            <input class="import-input" id="impNewDeckName" value="${esc(imp.newDeckTitle)}" placeholder="Название новой колоды" />
          </div>
        </div>

        <div class="import-preview">
          ${imp.items.map((it, idx) => `
            <label class="import-row" style="cursor:pointer; ${it.isDup ? 'opacity:0.55;' : ''}">
              <input type="checkbox" data-impidx="${idx}" ${it.checked ? 'checked' : ''} style="margin-top:4px;" />
              <div style="flex:1;">
                <div><strong>${esc(it.en)}</strong> ${it.ipa ? `<span class="dict-ipa">${esc(it.ipa)}</span>` : ''} — ${esc(it.ru)} ${it.isDup ? '<span class="badge">уже есть</span>' : ''}</div>
                ${it.example ? `<div style="font-size:12px; color:var(--text-muted); margin-top:2px;">${esc(it.example)}</div>` : ''}
              </div>
            </label>
          `).join('')}
        </div>

        <div style="display:flex; justify-content:flex-end; gap:8px;">
          <button type="button" class="btn subtle sm" id="impCancelBtn">Отмена</button>
          <button type="button" class="btn primary sm" id="impConfirmBtn">Импортировать выбранные</button>
        </div>
      </div>
    `;
  }

  function applyBackgroundSyncResult(res) {
    if (!res || !res.localChanged) return;
    applyThemeAndAccent();
    updateGlobalBadges();
    updateSyncIndicator();
    if (currentView === 'home' || currentView === 'modes-hub') {
      renderCurrentView(false);
    } else if (currentView === 'dictionary') {
      updateDictionaryList(document.getElementById('viewRoot'));
    } else {
      toast('Прогресс обновлён из облака');
    }
  }

  // =========================================================================
  // INIT
  // =========================================================================
  function init() {
    if (window.LexiLabApp && typeof window.LexiLabApp.insetTop === 'function') {
      try {
        const topDp = Number(window.LexiLabApp.insetTop()) || 0;
        if (topDp > 0) document.documentElement.style.setProperty('--sat', `${topDp}px`);
      } catch (_) {}
    }

    window.addEventListener('error', (e) => {
      console.warn('LexiLab error:', e.message || e.error);
    });
    window.addEventListener('unhandledrejection', (e) => {
      console.warn('LexiLab unhandled rejection:', e.reason);
    });

    applyThemeAndAccent();
    updateSyncIndicator();
    let lastRenderedStructureVersion = Store.getStructureVersion();
    let structureRefreshQueued = false;
    Store.subscribe(() => {
      updateGlobalBadges();
      updateSyncIndicator();
      if (TRAINING_VIEWS.has(currentView)) syncStudyHeaderControls();
      const topPop = document.getElementById('topSettingsPopover');
      if (topPop && !topPop.classList.contains('hidden')) {
        const ae = document.activeElement;
        if (!ae || !topPop.contains(ae) || !['INPUT', 'TEXTAREA'].includes(ae.tagName)) {
          renderTopSettingsPopover();
        }
      }
      const nextStructureVersion = Store.getStructureVersion();
      if (nextStructureVersion !== lastRenderedStructureVersion) {
        lastRenderedStructureVersion = nextStructureVersion;
        if (!structureRefreshQueued && ['home', 'dictionary', 'modes-hub', 'vocab', 'stats'].includes(currentView)) {
          const mb = document.getElementById('modalBackdrop');
          const modalOpen = mb && !mb.classList.contains('hidden');
          const ae = document.activeElement;
          const typing = ae && (['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName) || ae.isContentEditable);
          if (!modalOpen && !typing) {
            structureRefreshQueued = true;
            requestAnimationFrame(() => {
              structureRefreshQueued = false;
              const mbNow = document.getElementById('modalBackdrop');
              const aeNow = document.activeElement;
              const typingNow = aeNow && (['INPUT', 'TEXTAREA', 'SELECT'].includes(aeNow.tagName) || aeNow.isContentEditable);
              if ((!mbNow || mbNow.classList.contains('hidden')) && !typingNow && ['home', 'dictionary', 'modes-hub', 'vocab', 'stats'].includes(currentView)) {
                renderCurrentView(false);
              }
            });
          }
        }
      }
    });

    // Browse navigation
    document.querySelectorAll('[data-view]').forEach((el) => {
      el.addEventListener('click', () => navigate(el.dataset.view));
    });
    document.getElementById('topStreakChip')?.addEventListener('click', () => navigate('flashcards'));
    document.getElementById('topSyncBtn')?.addEventListener('click', async (e) => {
      const gist = Store.getState().gist || {};
      if (!gist.token) {
        e.stopPropagation();
        openTopSettingsPopover({ focusSync: true });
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

    topSettingsPop?.addEventListener('click', (e) => {
      e.stopPropagation();
    });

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

    // Auto-updater (Android WebView Differential OTA / APK + PWA Service Worker refresh)
    if (window.Updater) {
      Updater.subscribe(() => {
        updateUpdateIndicator();
        const topPop = document.getElementById('topSettingsPopover');
        if (topPop && !topPop.classList.contains('hidden')) {
          const ae = document.activeElement;
          if (!ae || !topPop.contains(ae) || !['INPUT', 'TEXTAREA'].includes(ae.tagName)) {
            renderTopSettingsPopover();
          }
        }
      });
      Updater.init();
      updateUpdateIndicator();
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
        Store.syncGist('sync').then(applyBackgroundSyncResult).catch(() => {});
      }
    }

    const syncIfNeeded = () => {
      const g = Store.getState().gist || {};
      if (!g.token || g.autoSync === false || navigator.onLine === false) return;
      const ageMs = g.lastSync ? (Date.now() - new Date(g.lastSync).getTime()) : Infinity;
      if (ageMs > 20000) {
        Store.syncGist('sync').then(applyBackgroundSyncResult).catch(() => {});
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
    showCheckDrawer,
    hideCheckDrawer,
    isDrawerOpen
  };
  document.addEventListener('DOMContentLoaded', init);
})();
