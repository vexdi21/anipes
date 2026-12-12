import { authFlow, login, register } from './store.js?v=20261212-26';
import { esc, icon, openModal, toast } from './ui.js?v=20261212-26';

const DEMO = { email: 'demo@anipes.local', password: 'demo1234' };

export function openAuth({ mode = 'login', pending = null, note = '' } = {}) {
  let current = mode === 'register' ? 'register' : 'login';
  let busy = false;

  const close = openModal({
    html: `
      <button class="icon-btn modal-close" type="button" data-close aria-label="Закрыть окно">${icon('close', 20)}</button>
      <h2 id="modal-title">${current === 'login' ? 'С возвращением' : 'Новый зритель'}</h2>
      <p class="modal-sub">${current === 'login'
        ? 'Войдите, чтобы списки и прогресс сохранялись на всех устройствах.'
        : 'Создайте аккаунт, чтобы вести списки, ставить оценки и не терять серии.'}</p>
      ${note ? `<p class="form-hint" style="margin-top:10px">${esc(note)}</p>` : ''}
      <div class="auth-tabs" role="tablist" aria-label="Вход или регистрация">
        <button class="auth-tab" type="button" role="tab" data-mode="login" aria-selected="${current === 'login'}">Вход</button>
        <button class="auth-tab" type="button" role="tab" data-mode="register" aria-selected="${current === 'register'}">Регистрация</button>
      </div>
      <form id="auth-form" novalidate>
        <div class="field" data-only="register" ${current === 'register' ? '' : 'hidden'}>
          <label for="auth-nickname">Никнейм</label>
          <input class="input" id="auth-nickname" name="nickname" autocomplete="nickname" placeholder="Как вас называть" maxlength="24" ${current === 'register' ? '' : 'disabled'}>
        </div>
        <div class="field">
          <label for="auth-email">Email</label>
          <input class="input" id="auth-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" required>
        </div>
        <div class="field">
          <label for="auth-password">Пароль</label>
          <input class="input" id="auth-password" name="password" type="password" autocomplete="current-password" placeholder="Минимум 6 символов" minlength="6" required>
        </div>
        <p class="form-error" id="auth-error" role="alert"></p>
        <button class="btn btn--primary btn--block" type="submit">${current === 'login' ? 'Войти' : 'Создать аккаунт'}</button>
      </form>
      <div class="demo-box">
        <b>Демо-аккаунт.</b> Списки, оценки и история уже заполнены.
        <button class="link-btn" type="button" data-demo>Войти как kuro_neko</button>
      </div>
      <p class="auth-alt" data-alt-text>${current === 'login' ? 'Ещё нет аккаунта?' : 'Аккаунт уже есть?'}
        <button class="link-btn" type="button" data-mode="${current === 'login' ? 'register' : 'login'}">${current === 'login' ? 'Зарегистрироваться' : 'Войти'}</button>
      </p>
    `,
    onMount(modal, closeFn) {
      const form = modal.querySelector('#auth-form');
      const error = modal.querySelector('#auth-error');
      const submit = form.querySelector('button[type="submit"]');
      const nicknameField = modal.querySelector('[data-only="register"]');
      const nickname = modal.querySelector('#auth-nickname');
      const email = modal.querySelector('#auth-email');
      const password = modal.querySelector('#auth-password');
      const title = modal.querySelector('#modal-title');
      const sub = modal.querySelector('.modal-sub');
      const alt = modal.querySelector('[data-alt-text]');

      const setMode = (next) => {
        current = next;
        const isLogin = current === 'login';
        modal.querySelectorAll('.auth-tab').forEach((tab) => {
          tab.setAttribute('aria-selected', String(tab.dataset.mode === current));
        });
        nicknameField.hidden = isLogin;
        nickname.disabled = isLogin;
        title.textContent = isLogin ? 'С возвращением' : 'Новый зритель';
        sub.textContent = isLogin
          ? 'Войдите, чтобы списки и прогресс сохранялись на всех устройствах.'
          : 'Создайте аккаунт, чтобы вести списки, ставить оценки и не терять серии.';
        submit.textContent = isLogin ? 'Войти' : 'Создать аккаунт';
        password.autocomplete = isLogin ? 'current-password' : 'new-password';
        alt.innerHTML = `${isLogin ? 'Ещё нет аккаунта?' : 'Аккаунт уже есть?'}
          <button class="link-btn" type="button" data-mode="${isLogin ? 'register' : 'login'}">${isLogin ? 'Зарегистрироваться' : 'Войти'}</button>`;
        error.textContent = '';
        (isLogin ? email : nickname).focus();
      };

      modal.addEventListener('click', (event) => {
        const modeButton = event.target.closest('[data-mode]');
        if (modeButton) {
          setMode(modeButton.dataset.mode);
          return;
        }
        if (event.target.closest('[data-close]')) closeFn();
        if (event.target.closest('[data-demo]')) {
          email.value = DEMO.email;
          password.value = DEMO.password;
          form.dataset.demo = '1';
          form.requestSubmit();
        }
      });

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (busy) return;
        error.textContent = '';
        const isDemo = form.dataset.demo === '1';
        form.dataset.demo = '';
        const data = {
          email: email.value.trim(),
          password: password.value,
          nickname: nickname.value.trim(),
        };

        if (!isDemo) {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
            error.textContent = 'Введите корректный email';
            email.focus();
            return;
          }
          if (data.password.length < 6) {
            error.textContent = 'Пароль должен быть не короче 6 символов';
            password.focus();
            return;
          }
          if (current === 'register' && (data.nickname.length < 2 || data.nickname.length > 24)) {
            error.textContent = 'Никнейм должен быть от 2 до 24 символов';
            nickname.focus();
            return;
          }
        }

        busy = true;
        submit.disabled = true;
        submit.textContent = current === 'login' || isDemo ? 'Входим...' : 'Создаём...';
        authFlow.busy = true;
        try {
          const user = isDemo
            ? await login(DEMO.email, DEMO.password)
            : current === 'login'
              ? await login(data.email, data.password)
              : await register(data);
          closeFn();
          toast(`С возвращением, ${user.nickname}`);
          const hashBefore = location.hash;
          if (pending) await pending();
          if (location.hash === hashBefore) {
            window.dispatchEvent(new Event('anipes:rerender'));
          }
        } catch (err) {
          error.textContent = err.message || 'Не удалось войти';
          submit.disabled = false;
          submit.textContent = current === 'login' ? 'Войти' : 'Создать аккаунт';
          busy = false;
        } finally {
          authFlow.busy = false;
        }
      });
    },
  });

  return close;
}
