import { api } from '../api.js?v=20261212-24';
import { posterURI } from '../poster.js?v=20261212-24';
import { store } from '../store.js?v=20261212-24';
import { esc, formatDate, icon, plural, toast } from '../ui.js?v=20261212-24';

const STORE_KEY = 'anipes.game';
const MAX_GUESSES = 6;

const readStore = () => {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
};
const writeStore = (value) => {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(value)); } catch { /* private mode */ }
};

function dayBefore(key) {
  const date = new Date(`${key}T12:00:00`);
  date.setDate(date.getDate() - 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function visibleStreak(streak, date) {
  if (!streak) return 0;
  if (streak.last === date || streak.last === dayBefore(date)) return streak.current || 0;
  return 0;
}

function markWin(streak, date) {
  const next = { last: null, current: 0, best: 0, ...(streak || {}) };
  if (next.last === date) return next;
  next.current = next.last === dayBefore(date) ? (next.current || 0) + 1 : 1;
  next.last = date;
  next.best = Math.max(next.best || 0, next.current);
  return next;
}

function markLoss(streak, date) {
  return { last: date, current: 0, best: Math.max(0, streak?.best || 0) };
}

const typeWord = (item) => {
  const type = { tv: 'сериал', movie: 'фильм', ova: 'OVA', ona: 'ONA', special: 'спешл' }[item.type] || 'аниме';
  if (type === 'фильм' || type === 'OVA' || type === 'ONA' || type === 'спешл') return type;
  return `${type}, ${item.episodes} ${plural(item.episodes, 'серия', 'серии', 'серий')}`;
};

function directionText(feedback) {
  if (!feedback || !feedback.year || !feedback.targetYear) return '';
  if (feedback.year === feedback.targetYear) return 'год совпал';
  return feedback.year > feedback.targetYear ? 'загадка старше' : 'загадка новее';
}

function guessHTML(guess, index) {
  const shared = guess.feedback?.sharedGenres || [];
  const meta = [
    guess.feedback?.year ? `${guess.feedback.year} год` : null,
    shared.length ? `${plural(shared.length, 'общий жанр', 'общих жанра', 'общих жанров')}: ${shared.join(', ')}` : null,
  ].filter(Boolean).join(' · ');
  return `
    <li class="game-guess ${guess.correct ? 'is-right' : 'is-wrong'}">
      <span class="game-guess-index">${index + 1}</span>
      <span class="game-guess-body">
        <b>${esc(guess.title)}</b>
        ${meta ? `<small>${esc(meta)}</small>`
          : guess.correct
            ? '<small>Точное совпадение</small>'
            : '<small>Такого тайтла нет в каталоге, точное совпадение не сработало</small>'}
      </span>
      <span class="game-guess-tag">${guess.correct ? icon('check', 14) : esc(directionText(guess.feedback))}</span>
    </li>`;
}

export async function renderGame(root) {
  document.title = 'Угадай аниме по персонажу · AniPes';

  let data;
  try {
    data = await api.gameDaily();
  } catch (error) {
    root.innerHTML = `
      <div class="wrap page">
        <div class="error-panel">
          <h2>Загадка не загрузилась</h2>
          <p>${esc(error.message)}</p>
          <button class="btn btn--primary" type="button" data-retry style="margin-top:14px">Повторить</button>
        </div>
      </div>`;
    root.querySelector('[data-retry]')?.addEventListener('click', () => renderGame(root));
    return null;
  }

  const saved = readStore();
  const signedIn = Boolean(store.user);
  const remote = data.state || {};
  const local = saved.date === data.date ? saved : {};
  const localStreak = saved.streak || { last: null, current: 0, best: 0 };

  let guesses = signedIn ? (remote.guesses || []) : (local.guesses || []);
  let solved = signedIn ? Boolean(remote.solved) : Boolean(local.solved);
  let finished = signedIn ? Boolean(remote.finished) : Boolean(local.finished);
  let answer = data.answer || local.answer || null;
  let streak = signedIn ? (data.streak || { current: 0, best: 0 }) : null;
  let busy = false;

  if (finished && !answer) {
    try {
      const fallback = await api.gameGiveup();
      answer = fallback.answer || null;
      if (signedIn) streak = fallback.streak || streak;
    } catch { /* keep the panel without the answer */ }
  }

  const wrongCount = () => guesses.filter((guess) => !guess.correct).length;

  root.innerHTML = `
    <div class="wrap page game-page">
      <section class="game-head">
        <div class="game-head-copy">
          <p class="game-kicker">${icon('calendar', 14)} Ежедневная загадка <span aria-hidden="true">·</span> ${esc(formatDate(data.date, { year: true }))}</p>
          <h1 class="page-title">Угадай аниме по персонажу</h1>
          <p class="page-sub">Один персонаж, шесть попыток. Ошибки открывают подсказки, а победа продлевает серию.</p>
        </div>
        <div class="game-scoreboard" aria-label="Статистика игры">
          <div class="game-stat">
            <span>Серия побед</span>
            <b data-streak>0</b>
          </div>
          <div class="game-stat">
            <span>Лучшая</span>
            <b data-best>0</b>
          </div>
          <div class="game-stat">
            <span>Загадка</span>
            <b>#${data.number}</b>
          </div>
        </div>
      </section>

      <div class="game-board">
        <figure class="game-art">
          <div class="game-art-frame">
            <img src="${esc(data.image)}" alt="Персонаж сегодняшней загадки" width="420" height="620" fetchpriority="high">
          </div>
          <figcaption class="game-art-note" data-art-note>Персонаж дня. Из какого он аниме?</figcaption>
        </figure>

        <div class="game-play">
          <form class="game-form" data-form autocomplete="off" novalidate>
            <label class="game-label" for="game-guess">Название аниме</label>
            <div class="game-input-row">
              <div class="game-input-field">
                <div class="game-input-wrap">
                  ${icon('search', 16)}
                  <input id="game-guess" name="guess" type="text" placeholder="Начните вводить название"
                    maxlength="140" autocomplete="off" autocapitalize="off" spellcheck="false"
                    role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="game-suggest" data-input>
                </div>
                <div class="game-suggest" id="game-suggest" data-suggest role="listbox" hidden></div>
              </div>
              <button class="btn btn--primary" type="submit" data-submit>Угадать</button>
            </div>
            <p class="game-form-hint">Подсказка по каталогу: название можно выбрать из списка или ввести вручную.</p>
          </form>

          <div class="game-progress" data-progress></div>
          <ol class="game-guesses" data-guesses aria-label="Ваши попытки"></ol>
          <div class="game-hints" data-hints></div>

          <div class="game-actions">
            <button class="btn btn--ghost btn--sm" type="button" data-giveup>Сдаться</button>
            <button class="btn btn--ghost btn--sm" type="button" data-copy hidden>Скопировать результат</button>
            <p class="game-next" data-next>Новая загадка появится завтра.</p>
          </div>

          <div class="game-result" data-result hidden></div>
        </div>
      </div>
    </div>`;

  const form = root.querySelector('[data-form]');
  const input = root.querySelector('[data-input]');
  const submitBtn = root.querySelector('[data-submit]');
  const suggestBox = root.querySelector('[data-suggest]');
  const guessList = root.querySelector('[data-guesses]');
  const progress = root.querySelector('[data-progress]');
  const hintsBox = root.querySelector('[data-hints]');
  const resultBox = root.querySelector('[data-result]');
  const artNote = root.querySelector('[data-art-note]');
  const giveupBtn = root.querySelector('[data-giveup]');
  const copyBtn = root.querySelector('[data-copy]');
  const nextNote = root.querySelector('[data-next]');
  const streakEl = root.querySelector('[data-streak]');
  const bestEl = root.querySelector('[data-best]');

  let suggestions = [];
  let activeSuggestion = -1;
  let searchController = null;
  let searchTimer = 0;

  const currentStreak = () => (signedIn ? (streak?.current || 0) : visibleStreak(localStreak, data.date));
  const bestStreak = () => (signedIn ? (streak?.best || 0) : (localStreak.best || 0));

  function persist() {
    if (signedIn) return;
    writeStore({
      date: data.date,
      guesses,
      solved,
      finished,
      answer,
      streak: localStreak,
    });
  }

  function renderStats() {
    streakEl.textContent = String(currentStreak());
    bestEl.textContent = String(bestStreak());
  }

  function renderProgress() {
    const used = guesses.length;
    progress.innerHTML = `
      <div class="game-dots" aria-hidden="true">
        ${Array.from({ length: MAX_GUESSES }, (_, i) => `<span class="game-dot ${i < used ? (solved && i === used - 1 ? 'is-right' : 'is-used') : ''}"></span>`).join('')}
      </div>
      <span class="game-progress-text">${used} из ${MAX_GUESSES}</span>`;
  }

  function renderGuesses() {
    guessList.innerHTML = guesses.map((guess, index) => guessHTML(guess, index)).join('');
    renderProgress();
  }

  function renderHints() {
    const wrong = wrongCount();
    const hints = data.hints || [];
    const revealed = Math.min(hints.length, wrong);
    if (!hints.length) { hintsBox.innerHTML = ''; return; }
    hintsBox.innerHTML = `
      <div class="game-hints-head">Подсказки</div>
      <ul class="game-hint-list">
        ${hints.map((hint, index) => index < revealed
          ? `<li class="game-hint is-open">${icon('check', 13)}<span>${esc(hint)}</span></li>`
          : `<li class="game-hint is-locked"><span class="game-hint-lock">${index + 1}</span><span>Откроется после ${index + 1}-й ошибки</span></li>`).join('')}
      </ul>`;
  }

  function renderResult() {
    if (!finished) {
      resultBox.hidden = true;
      return;
    }
    submitBtn.disabled = true;
    giveupBtn.hidden = true;
    copyBtn.hidden = false;
    input.disabled = true;
    if (answer) {
      const anime = answer.anime;
      artNote.textContent = answer.character?.name ? `Персонаж: ${answer.character.name}` : 'Персонаж дня';
      resultBox.innerHTML = `
        <div class="game-result-card ${solved ? 'is-win' : 'is-lose'}">
          <img class="game-result-poster" src="${esc(anime.poster || '')}" alt="Постер «${esc(anime.ru)}»" width="96" height="140" loading="lazy">
          <div class="game-result-copy">
            <p class="game-result-kicker">${solved ? 'Верно' : 'Не угадано'}</p>
            <h2>${esc(anime.ru)}</h2>
            <p class="game-result-meta">${esc(anime.orig)} · ${anime.year} · ${esc(anime.studio || 'студия не указана')}</p>
            <p class="game-result-meta">${esc(typeWord(anime))} · ${esc(anime.genres.join(', '))}</p>
            <div class="game-result-actions">
              <a class="btn btn--primary btn--sm" href="#/title/${esc(anime.slug)}">Открыть тайтл</a>
            </div>
          </div>
        </div>`;
      resultBox.hidden = false;
      nextNote.textContent = solved ? 'Победа засчитана. Возвращайтесь завтра.' : 'Серия сброшена. Завтра новая загадка.';
      resultBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else {
      resultBox.hidden = true;
    }
  }

  function renderAll() {
    renderStats();
    renderGuesses();
    renderHints();
    renderResult();
    persist();
  }

  function hideSuggestions() {
    suggestions = [];
    activeSuggestion = -1;
    suggestBox.hidden = true;
    suggestBox.innerHTML = '';
    input.setAttribute('aria-expanded', 'false');
  }

  function paintSuggestions() {
    if (!suggestions.length) { hideSuggestions(); return; }
    suggestBox.innerHTML = suggestions.map((item, index) => `
      <button class="game-suggest-item ${index === activeSuggestion ? 'is-active' : ''}" type="button"
        role="option" aria-selected="${index === activeSuggestion}" data-suggest-index="${index}">
        <img src="${posterURI(item)}" alt="" width="34" height="48" loading="lazy">
        <span class="game-suggest-copy">
          <b>${esc(item.ru)}</b>
          <small>${item.year} · ${esc(item.orig)}</small>
        </span>
        ${icon('arrow-right', 14)}
      </button>`).join('');
    suggestBox.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function pickSuggestion(index) {
    const item = suggestions[index];
    if (!item) return;
    hideSuggestions();
    input.value = item.ru;
    submitGuess(item.ru, item.slug);
  }

  async function searchTitles(value) {
    searchController?.abort();
    searchController = new AbortController();
    try {
      const result = await api.search(value, searchController.signal);
      if (input.value.trim() !== value) return;
      suggestions = (result.items || []).slice(0, 6);
      activeSuggestion = -1;
      paintSuggestions();
    } catch (error) {
      if (error.name !== 'AbortError') hideSuggestions();
    }
  }

  async function submitGuess(title, slug = null) {
    if (busy || finished) return;
    const value = String(title || '').trim();
    if (value.length < 2) {
      toast('Введите хотя бы два символа', 'info');
      input.focus();
      return;
    }
    const key = value.toLowerCase().replace(/\s+/g, ' ');
    // Remakes can share a name, so slugs settle the match when both sides have
    // one and names are only compared for typed text.
    const repeat = guesses.some((guess) => (
      slug && guess.slug
        ? guess.slug === slug
        : String(guess.title || '').toLowerCase().replace(/\s+/g, ' ') === key
    ));
    if (repeat) {
      toast('Этот тайтл уже был в попытках', 'info');
      input.select();
      return;
    }
    busy = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Проверяем';
    try {
      const result = await api.gameGuess({ title: value, slug, attempt: guesses.length });
      if (result.duplicate) {
        // The server keeps the history for signed-in players, so a repeat typed
        // as free text is caught there and must not add a row either.
        toast('Этот тайтл уже был в попытках', 'info');
        input.select();
        return;
      }
      // Guests have no server row, so the endpoint only echoes the new guess.
      // Signed-in players get the whole stored history back.
      guesses = signedIn
        ? (result.guesses?.length ? result.guesses : guesses)
        : [...guesses, ...(result.guesses || []).slice(-1)];
      solved = Boolean(result.solved);
      finished = Boolean(result.finished);
      answer = result.answer || answer;
      if (signedIn) {
        streak = result.streak || streak;
      } else if (finished) {
        const next = result.correct ? markWin(localStreak, data.date) : markLoss(localStreak, data.date);
        Object.assign(localStreak, next);
        persist();
      }
      input.value = '';
      hideSuggestions();
      renderAll();
      if (!finished) input.focus();
    } catch (error) {
      toast(error.message || 'Не удалось проверить ответ', 'error');
    } finally {
      busy = false;
      submitBtn.disabled = finished;
      submitBtn.textContent = finished ? 'Готово' : 'Угадать';
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (activeSuggestion >= 0 && suggestions[activeSuggestion]) {
      pickSuggestion(activeSuggestion);
      return;
    }
    submitGuess(input.value);
  });

  input.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    const value = input.value.trim();
    if (value.length < 2) { hideSuggestions(); return; }
    searchTimer = window.setTimeout(() => searchTitles(value), 180);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!suggestions.length) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      activeSuggestion = (activeSuggestion + step + suggestions.length + 1) % (suggestions.length + 1);
      if (activeSuggestion === suggestions.length) activeSuggestion = -1;
      paintSuggestions();
      return;
    }
    if (event.key === 'Escape') hideSuggestions();
  });

  suggestBox.addEventListener('click', (event) => {
    const item = event.target.closest('[data-suggest-index]');
    if (!item) return;
    pickSuggestion(Number(item.dataset.suggestIndex));
  });

  input.addEventListener('blur', () => {
    window.setTimeout(() => {
      if (!suggestBox.contains(document.activeElement)) hideSuggestions();
    }, 120);
  });

  giveupBtn.addEventListener('click', async () => {
    if (finished || busy) return;
    busy = true;
    giveupBtn.disabled = true;
    try {
      const result = await api.gameGiveup();
      answer = result.answer || answer;
      finished = true;
      solved = false;
      if (signedIn) streak = result.streak || streak;
      else Object.assign(localStreak, markLoss(localStreak, data.date));
      renderAll();
    } catch (error) {
      toast(error.message || 'Не удалось открыть ответ', 'error');
    } finally {
      busy = false;
      giveupBtn.disabled = false;
    }
  });

  copyBtn.addEventListener('click', async () => {
    const blocks = Array.from({ length: MAX_GUESSES }, (_, i) => {
      if (i < guesses.length) return guesses[i].correct ? '🟩' : '⬛';
      return '⬜';
    }).join('');
    const text = `AniPes · загадка #${data.number}\n${blocks}\n${solved ? `Победа за ${guesses.length} из ${MAX_GUESSES}` : 'Не угадано'} · серия побед: ${currentStreak()}`;
    try {
      await navigator.clipboard.writeText(text);
      toast('Результат скопирован', 'success');
    } catch {
      toast(`Результат: ${blocks}`, 'info');
    }
  });

  renderAll();
  if (finished) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Готово';
    input.disabled = true;
  } else {
    input.focus({ preventScroll: true });
  }

  return () => {
    searchController?.abort();
    window.clearTimeout(searchTimer);
  };
}
