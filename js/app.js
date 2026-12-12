// LexiLab Main App Controller: Router, Home, Dictionary, .docx Importer & Sync
(function () {
  const esc = (s) => Modes.esc(s);

  let currentView = 'home';
  const dictFilter = { q: '', deck: 'all', status: 'all' };
  let pendingImport = null; // { fileName, items: [{...checked}] }

  const TRAINING_VIEWS = new Set(['flashcards', 'cloze', 'audio', 'speak']);

  function toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function applyThemeAndAccent() {
    const prefs = Store.getState().prefs;
    document.documentElement.setAttribute('data-theme', prefs.theme || 'light');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', prefs.theme === 'dark' ? '#11151B' : '#0F6B5E');

    const accLabel = prefs.accent === 'en-US' ? 'US' : 'UK';
    const sideAcc = document.getElementById('accentLabelSide');
    const mobAcc = document.getElementById('accentToggleMob');
    if (sideAcc) sideAcc.textContent = accLabel;
    if (mobAcc) mobAcc.textContent = accLabel;
  }

  function updateGlobalBadges() {
    const st = Store.getDeckStats('all');
    const dueTotal = st.due + Math.min(st.fresh, 15);
    const badge = document.getElementById('dueBadgeSide');
    if (badge) {
      badge.textContent = st.due > 0 ? st.due : st.fresh;
      badge.classList.toggle('zero', dueTotal === 0);
    }
    const streakEl = document.getElementById('sideStreakText');
    if (streakEl) {
      const today = Store.getTodayCount();
      const streak = Store.getStreak();
      streakEl.textContent = `${today} сегодня · ${streak} дн.`;
    }
  }

  function renderDeckBar() {
    const bar = document.getElementById('deckBar');
    const inner = document.getElementById('deckBarInner');
    if (!bar || !inner) return;
    if (!TRAINING_VIEWS.has(currentView)) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    const sel = Store.getState().prefs.selectedDeck || 'all';
    const decks = Store.getAllDecks();
    const hardCount = Store.getCardsByDeck('hard').length;
    const fixCount = Store.getCardsByDeck('fixes').length;

    const chips = [
      { id: 'all', label: `Все (${Store.getAllCards().length})` },
      ...decks.map((d) => ({ id: d.id, label: `${d.short} (${Store.getCardsByDeck(d.id).length})` })),
      ...(hardCount > 0 ? [{ id: 'hard', label: `Сложные (${hardCount})` }] : []),
      ...(fixCount > 0 ? [{ id: 'fixes', label: `Поправки (${fixCount})` }] : [])
    ];

    inner.innerHTML = chips.map((c) => `
      <button class="deck-chip ${sel === c.id ? 'active' : ''}" data-deckchip="${esc(c.id)}">${esc(c.label)}</button>
    `).join('');

    inner.querySelectorAll('[data-deckchip]').forEach((b) => {
      b.addEventListener('click', () => {
        Store.setPref('selectedDeck', b.dataset.deckchip);
        renderDeckBar();
        renderCurrentView(true);
      });
    });
  }

  function setActiveNav(view) {
    document.querySelectorAll('#sideNav .nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    const mobView = ['cloze', 'nuances', 'audio', 'speak'].includes(view) ? 'modes-hub' : view;
    document.querySelectorAll('#bottomNav .bnav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === mobView);
    });
  }

  function navigate(view, opts = {}) {
    Modes.cleanup();
    if (opts.deck) Store.setPref('selectedDeck', opts.deck);
    currentView = view;
    setActiveNav(view);
    renderDeckBar();
    renderCurrentView(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderCurrentView(forceReset = false) {
    const root = document.getElementById('viewRoot');
    const deckId = Store.getState().prefs.selectedDeck || 'all';
    updateGlobalBadges();

    if (currentView === 'home') renderHome(root);
    else if (currentView === 'modes-hub') renderModesHub(root);
    else if (currentView === 'flashcards') Modes.renderFlashcards(root, deckId, forceReset);
    else if (currentView === 'cloze') Modes.renderCloze(root, deckId, forceReset);
    else if (currentView === 'nuances') Modes.renderNuances(root);
    else if (currentView === 'audio') Modes.renderAudioSprint(root, deckId, forceReset);
    else if (currentView === 'speak') Modes.renderSpeakMode(root, deckId, forceReset);
    else if (currentView === 'dictionary') renderDictionary(root);
    else if (currentView === 'sync') renderSyncAndImport(root);
  }

  // =========================================================================
  // VIEW: HOME
  // =========================================================================
  function renderHome(root) {
    const overall = Store.getDeckStats('all');
    const decks = Store.getAllDecks();
    const today = Store.getTodayCount();
    const streak = Store.getStreak();
    const fixCount = Store.getCardsByDeck('fixes').length;

    root.innerHTML = `
      <div class="hero-card">
        <div>
          <span class="badge primary">Твои 6 словарей · уровень B2–C2</span>
          <h1 style="margin:8px 0 4px; font-size:26px; letter-spacing:-0.025em;">Добро пожаловать в LexiLab</h1>
          <p style="margin:0; color:var(--text-muted); font-size:14px;">
            ${overall.due > 0
              ? `К повторению сегодня готово <strong>${overall.due}</strong> слов (плюс ${overall.fresh} новых).`
              : `На сегодня долгов нет — можно взять свежую порцию из ${overall.fresh} новых слов.`}
          </p>
          <div class="hero-stats">
            <div class="stat-box"><strong>${overall.total}</strong><span>всего слов</span></div>
            <div class="stat-box"><strong>${overall.mastered}</strong><span>выучено</span></div>
            <div class="stat-box"><strong>${today}</strong><span>повторений сегодня</span></div>
            <div class="stat-box"><strong>${streak} дн.</strong><span>серия</span></div>
          </div>
        </div>
        <div style="display:flex; flex-direction:column; gap:8px; min-width:200px;">
          <button class="btn primary lg" id="heroStartSRS">Учить карточки SRS</button>
          ${fixCount > 0 ? `<button class="btn sm subtle" id="heroFixes">Разобрать поправки (${fixCount})</button>` : ''}
        </div>
      </div>

      <div class="section-label">5 режимов тренировки</div>
      <div class="modes-grid">
        <button class="mode-tile" data-go="flashcards">
          <span class="mode-tile-num">01 · SRS</span>
          <strong>Карточки</strong>
          <span>Интервальное повторение EN↔RU, IPA, примеры и озвучка</span>
        </button>
        <button class="mode-tile" data-go="cloze">
          <span class="mode-tile-num">02 · КОНТЕКСТ</span>
          <strong>Пропуски</strong>
          <span>Use of English: впиши или выбери слово в живой фразе</span>
        </button>
        <button class="mode-tile" data-go="nuances">
          <span class="mode-tile-num">03 · C2</span>
          <strong>Оттенки и идиомы</strong>
          <span>Синонимы, идиомы про книги, -ed/-ing, шкала эмоций, лаба</span>
        </button>
        <button class="mode-tile" data-go="audio">
          <span class="mode-tile-num">04 · АУДИО</span>
          <strong>На слух</strong>
          <span>Аудио-спринт, диктант и пассивный плеер в дорогу</span>
        </button>
        <button class="mode-tile" data-go="speak">
          <span class="mode-tile-num">05 · АКТИВ</span>
          <strong>В речь</strong>
          <span>Собери мини-историю из 3–5 слов письменно или устно</span>
        </button>
      </div>

      <div class="section-label">Твои колоды (${decks.length})</div>
      <div class="decks-grid">
        ${decks.map((d) => {
          const st = Store.getDeckStats(d.id);
          return `
            <div class="deck-card">
              <div class="deck-card-top">
                <div class="deck-dot" style="background:${esc(d.accent || '#0F6B5E')}"></div>
                <div class="deck-title-wrap">
                  <h3>${esc(d.title)}</h3>
                  <small>${esc(d.source || 'Пользовательская колода')}</small>
                </div>
                <span class="badge ${st.due > 0 ? 'amber' : ''}">${st.due > 0 ? `${st.due} к повт.` : `${st.total} слов`}</span>
              </div>
              <p class="deck-desc">${esc(d.desc || '')}</p>
              <div class="progress-bar"><div class="progress-fill" style="width:${st.pct}%; background:${esc(d.accent || '#0F6B5E')}"></div></div>
              <div class="deck-meta">
                <span>Освоено: ${st.pct}% (${st.mastered}/${st.total})</span>
                <span>Новых: ${st.fresh}</span>
              </div>
              <div class="deck-actions">
                <button class="btn sm primary" data-deckstart="${esc(d.id)}" data-mode="flashcards">Карточки</button>
                <button class="btn sm subtle" data-deckstart="${esc(d.id)}" data-mode="cloze">Пропуски</button>
                <button class="btn sm subtle" data-deckstart="${esc(d.id)}" data-mode="audio">На слух</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    root.querySelector('#heroStartSRS')?.addEventListener('click', () => navigate('flashcards', { deck: 'all' }));
    root.querySelector('#heroFixes')?.addEventListener('click', () => {
      dictFilter.deck = 'all';
      dictFilter.status = 'fixes';
      dictFilter.q = '';
      navigate('dictionary');
    });
    root.querySelectorAll('[data-go]').forEach((b) => {
      b.addEventListener('click', () => navigate(b.dataset.go));
    });
    root.querySelectorAll('[data-deckstart]').forEach((b) => {
      b.addEventListener('click', () => navigate(b.dataset.mode, { deck: b.dataset.deckstart }));
    });
  }

  // =========================================================================
  // VIEW: MOBILE MODES HUB
  // =========================================================================
  function renderModesHub(root) {
    root.innerHTML = `
      <div class="page-head">
        <div><h1>Выбор режима тренировки</h1><p>Все 5 тренажёров под разные задачи</p></div>
      </div>
      <div class="modes-grid" style="grid-template-columns:1fr;">
        <button class="mode-tile" data-go="flashcards">
          <span class="mode-tile-num">01 · ИНТЕРВАЛЬНОЕ ПОВТОРЕНИЕ</span>
          <strong>Карточки SRS (SM-2)</strong>
          <span>Очередь дня, переключение EN→RU и RU→EN, ввод с клавиатуры, примеры и озвучка.</span>
        </button>
        <button class="mode-tile" data-go="cloze">
          <span class="mode-tile-num">02 · USE OF ENGLISH</span>
          <strong>Пропуски в контексте</strong>
          <span>Вставляй слова, фразовые глаголы и предлоги в реальные предложения (4 варианта или ввод).</span>
        </button>
        <button class="mode-tile" data-go="nuances">
          <span class="mode-tile-num">03 · УРОВЕНЬ C2</span>
          <strong>Оттенки, синонимы и идиомы</strong>
          <span>Пары наречий, идиомы про книги, -ed/-ing, шкалы силы эмоций и ловушки из лабы и заметок.</span>
        </button>
        <button class="mode-tile" data-go="audio">
          <span class="mode-tile-num">04 · НАУШНИКИ / В ДОРОГЕ</span>
          <strong>Аудио-спринт и плеер</strong>
          <span>Быстрый выбор перевода на слух, диктант правописания и пассивный автоплеер в дорогу.</span>
        </button>
        <button class="mode-tile" data-go="speak">
          <span class="mode-tile-num">05 · АКТИВНЫЙ ЗАПАС</span>
          <strong>Вывод в речь (мини-история)</strong>
          <span>Составляй короткие истории из 3–5 слов с автопроверкой или таймером на 60 секунд.</span>
        </button>
      </div>
    `;
    root.querySelectorAll('[data-go]').forEach((b) => {
      b.addEventListener('click', () => navigate(b.dataset.go));
    });
  }

  // =========================================================================
  // VIEW: DICTIONARY BROWSER & EDITOR
  // =========================================================================
  function renderDictionary(root) {
    const decks = Store.getAllDecks();
    const all = Store.getAllCards();
    const q = dictFilter.q.trim().toLowerCase();

    const filtered = all.filter((c) => {
      if (dictFilter.deck !== 'all' && c.deck !== dictFilter.deck) return false;
      const st = Store.getCardStatus(c.id);
      if (dictFilter.status === 'fixes' && !c.fix) return false;
      if (['new', 'learning', 'hard', 'mastered'].includes(dictFilter.status) && st !== dictFilter.status) return false;
      if (q) {
        const hay = `${c.en} ${c.ru} ${c.section || ''} ${c.note || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const statusName = { new: 'Новое', learning: 'В работе', hard: 'Сложное', mastered: 'Выучено' };
    const statusCls = { new: '', learning: 'primary', hard: 'danger', mastered: 'success' };

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Словарь (${filtered.length} из ${all.length})</h1>
          <p>Поиск, озвучка, правка заметок и добавление новых слов</p>
        </div>
        <button class="btn primary sm" id="dictAddBtn">+ Добавить слово</button>
      </div>

      <div class="dict-controls">
        <input class="text-input" id="dictSearch" placeholder="Поиск по английскому или русскому..." value="${esc(dictFilter.q)}" />
        <select class="text-input" id="dictDeckSel" style="flex:0 1 200px;">
          <option value="all">Все колоды</option>
          ${decks.map((d) => `<option value="${esc(d.id)}" ${dictFilter.deck === d.id ? 'selected' : ''}>${esc(d.title)}</option>`).join('')}
        </select>
        <select class="text-input" id="dictStatusSel" style="flex:0 1 180px;">
          <option value="all" ${dictFilter.status === 'all' ? 'selected' : ''}>Все статусы</option>
          <option value="fixes" ${dictFilter.status === 'fixes' ? 'selected' : ''}>Поправки из заметок</option>
          <option value="hard" ${dictFilter.status === 'hard' ? 'selected' : ''}>Сложные</option>
          <option value="learning" ${dictFilter.status === 'learning' ? 'selected' : ''}>В работе</option>
          <option value="new" ${dictFilter.status === 'new' ? 'selected' : ''}>Новые</option>
          <option value="mastered" ${dictFilter.status === 'mastered' ? 'selected' : ''}>Выученные</option>
        </select>
      </div>

      <div class="dict-list">
        ${filtered.length ? filtered.map((c) => {
          const st = Store.getCardStatus(c.id);
          return `
            <div class="dict-row">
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
                <button class="icon-btn sm" data-speak="${esc(c.en)}" title="Озвучить">
                  <svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>
                </button>
                <button class="icon-btn sm" data-edit="${esc(c.id)}" title="Редактировать">
                  <svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
                </button>
              </div>
            </div>
          `;
        }).join('') : '<div class="card" style="text-align:center; color:var(--text-muted);">Ничего не найдено по текущим фильтрам.</div>'}
      </div>
    `;

    const search = root.querySelector('#dictSearch');
    search?.addEventListener('input', () => {
      dictFilter.q = search.value;
      const pos = search.selectionStart;
      renderDictionary(root);
      const nextSearch = root.querySelector('#dictSearch');
      if (nextSearch) { nextSearch.focus(); nextSearch.setSelectionRange(pos, pos); }
    });
    root.querySelector('#dictDeckSel')?.addEventListener('change', (e) => {
      dictFilter.deck = e.target.value;
      renderDictionary(root);
    });
    root.querySelector('#dictStatusSel')?.addEventListener('change', (e) => {
      dictFilter.status = e.target.value;
      renderDictionary(root);
    });
    root.querySelector('#dictAddBtn')?.addEventListener('click', () => openCardModal(null));
    root.querySelectorAll('[data-speak]').forEach((b) => {
      b.addEventListener('click', () => Speech.speak(b.dataset.speak));
    });
    root.querySelectorAll('[data-edit]').forEach((b) => {
      b.addEventListener('click', () => {
        const card = Store.getAllCards().find((x) => x.id === b.dataset.edit);
        if (card) openCardModal(card);
      });
    });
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
            <div style="display:flex; gap:6px;">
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

  // =========================================================================
  // VIEW: .DOCX IMPORTER + BACKUP + GITHUB GIST SYNC
  // =========================================================================
  function renderSyncAndImport(root) {
    const decks = Store.getAllDecks();
    const gist = Store.getState().gist || {};

    root.innerHTML = `
      <div class="page-head">
        <div>
          <h1>Импорт .docx и синхронизация</h1>
          <p>Пополняй словарь прямо из Word-файлов без бэкенда и переноси прогресс между ноутом и телефоном</p>
        </div>
      </div>

      <!-- 1. DOCX Importer -->
      <div class="card" style="margin-bottom:16px;">
        <h3 style="margin:0 0 6px;">1. Импорт из Word (.docx) прямо в браузере</h3>
        <p style="margin:0 0 14px; font-size:13.5px; color:var(--text-muted);">
          Понимает таблицы (как <em>Hawking_vocabulary.docx</em>), списки <code>слово — перевод</code> (как <em>Proficiency</em> / <em>Track 07</em>) и пометки в скобках прямо внутри текстов (<em>By bending.docx</em>, <em>Ultra marathon.docx</em> и т.п. — с сохранением предложения-примера!). Дубликаты пропускаются автоматически.
        </p>

        <div class="dropzone" id="docxDropzone">
          <input type="file" id="docxFileInput" accept=".docx" class="hidden" />
          <svg viewBox="0 0 24 24" style="width:32px; height:32px; color:var(--primary); margin-bottom:6px;"><path d="M12 3v12m0 0-4-4m4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
          <div><strong>Перетащи .docx сюда</strong> или нажми, чтобы выбрать файл</div>
          <small style="color:var(--text-soft);">Обрабатывается локально на устройстве — никуда не отправляется</small>
        </div>

        ${pendingImport ? renderImportPreviewHtml(pendingImport, decks) : ''}
      </div>

      <!-- 2. JSON Backup -->
      <div class="card" style="margin-bottom:16px;">
        <h3 style="margin:0 0 6px;">2. Быстрый бэкап прогресса (JSON)</h3>
        <p style="margin:0 0 12px; font-size:13.5px; color:var(--text-muted);">
          Сохраняет всю историю повторений SRS, добавленные из .docx слова и журнал мини-историй.
        </p>
        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <button class="btn primary sm" id="btnExportJson">Скачать бэкап (.json)</button>
          <button class="btn sm" id="btnImportJsonTrigger">Загрузить из .json</button>
          <input type="file" id="jsonFileInput" accept=".json" class="hidden" />
        </div>
      </div>

      <!-- 3. Optional GitHub Gist Sync -->
      <div class="card">
        <h3 style="margin:0 0 6px;">3. Синхронизация между ноутбуком и Fold 7 (через приватный GitHub Gist)</h3>
        <p style="margin:0 0 12px; font-size:13.5px; color:var(--text-muted);">
          Опционально: создай классический или fine-grained GitHub Token с правом <code>gist</code>, вставь сюда один раз — и сможешь синхронизировать прогресс в 1 клик. Токен хранится только в локальной памяти твоего браузера.
        </p>
        <div class="form-grid">
          <div class="field">
            <label>GitHub Token (право gist)</label>
            <input type="password" id="gistToken" value="${esc(gist.token || '')}" placeholder="ghp_..." autocomplete="off" />
          </div>
          <div class="field">
            <label>Gist ID (оставь пустым при первой отправке — создастся сам, потом скопируй его на второе устройство)</label>
            <input type="text" id="gistId" value="${esc(gist.gistId || '')}" placeholder="автосоздаётся при первой отправке" />
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
            <button class="btn primary sm" id="btnGistPush">Отправить в облако (Push)</button>
            <button class="btn sm" id="btnGistPull">Забрать из облака (Pull)</button>
            ${gist.lastSync ? `<small style="color:var(--text-soft);">Последний sync: ${new Date(gist.lastSync).toLocaleString('ru-RU')}</small>` : ''}
          </div>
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
            accent: '#0E7490'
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
      const blob = new Blob([Store.exportJSON()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `lexilab-backup-${new Date().toISOString().slice(0, 10)}.json`;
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

    // Bind Gist Sync
    const saveGistFields = () => {
      Store.setGistConfig({
        token: root.querySelector('#gistToken')?.value.trim() || '',
        gistId: root.querySelector('#gistId')?.value.trim() || ''
      });
    };
    root.querySelector('#gistToken')?.addEventListener('change', saveGistFields);
    root.querySelector('#gistId')?.addEventListener('change', saveGistFields);

    root.querySelector('#btnGistPush')?.addEventListener('click', async () => {
      saveGistFields();
      try {
        toast('Отправляю в GitHub Gist...');
        const res = await Store.syncGist('push');
        toast(`Синхронизировано! Gist ID: ${res.gistId}`);
        renderSyncAndImport(root);
      } catch (err) {
        toast(err.message);
      }
    });
    root.querySelector('#btnGistPull')?.addEventListener('click', async () => {
      saveGistFields();
      try {
        toast('Загружаю из GitHub Gist...');
        await Store.syncGist('pull');
        applyThemeAndAccent();
        toast('Прогресс загружен с другого устройства!');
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

        <div class="dict-controls" style="margin-top:10px;">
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
    Store.subscribe(() => updateGlobalBadges());

    // Navigation clicks
    document.querySelectorAll('[data-view]').forEach((el) => {
      el.addEventListener('click', () => navigate(el.dataset.view));
    });

    // Theme toggle
    const toggleTheme = () => {
      const cur = Store.getState().prefs.theme;
      Store.setPref('theme', cur === 'dark' ? 'light' : 'dark');
      applyThemeAndAccent();
    };
    document.getElementById('themeToggleSide')?.addEventListener('click', toggleTheme);
    document.getElementById('themeToggleMob')?.addEventListener('click', toggleTheme);

    // Accent toggle (UK / US)
    const toggleAccent = () => {
      const cur = Store.getState().prefs.accent;
      const next = cur === 'en-GB' ? 'en-US' : 'en-GB';
      Store.setPref('accent', next);
      applyThemeAndAccent();
      toast(`Озвучка: ${next === 'en-GB' ? 'британский (UK)' : 'американский (US)'}`);
    };
    document.getElementById('accentToggleSide')?.addEventListener('click', toggleAccent);
    document.getElementById('accentToggleMob')?.addEventListener('click', toggleAccent);

    // Modal close
    document.getElementById('modalClose')?.addEventListener('click', closeModal);
    document.getElementById('modalBackdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') closeModal();
    });

    // Register Service Worker for offline PWA
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    navigate('home');
  }

  window.App = { navigate, toast };
  document.addEventListener('DOMContentLoaded', init);
})();
