// Styled listbox for the player top bar. The native select stays in the DOM as
// the source of truth, so existing code keeps working while the open menu gets
// a designed popup instead of the OS list.

import { icon } from './ui.js?v=20261212-26';

let openMenu = null;
let scrim = null;
let typeBuffer = '';
let typeTimer = 0;

const optionText = (option) => (option?.textContent || '').replace(/\s+/g, ' ').trim();

function syncLabel(select) {
  const wrap = select.closest('.pt-select');
  const trigger = wrap?.querySelector('.pt-trigger');
  if (!trigger) return;
  const option = select.selectedOptions?.[0] || select.options[select.selectedIndex] || null;
  const text = optionText(option);
  const value = trigger.querySelector('.pt-value');
  if (value) value.textContent = text || '—';
  trigger.disabled = Boolean(select.disabled);
  trigger.classList.toggle('is-placeholder', !option || !option.value);
}

export function syncSelect(select) {
  if (select && select.dataset.enhanced === '1') syncLabel(select);
}

export function syncPlayerSelects(root) {
  (root || document).querySelectorAll('.pt-select select').forEach(syncLabel);
}

/* ------------------------------------------------------------------ position */

function placeMenu(menu, trigger) {
  const rect = trigger.getBoundingClientRect();
  const mobile = window.innerWidth <= 560;
  menu.classList.toggle('pt-menu--sheet', mobile);
  if (mobile) {
    menu.style.left = '';
    menu.style.top = '';
    menu.style.width = '';
    return;
  }

  const width = Math.min(320, Math.max(216, rect.width + 76));
  menu.style.width = `${width}px`;
  const height = menu.offsetHeight;
  const below = window.innerHeight - rect.bottom - 10;
  const above = rect.top - 10;
  const flip = below < Math.min(height, 220) && above > below;
  let top = flip ? rect.top - height - 6 : rect.bottom + 6;
  top = Math.max(8, Math.min(top, window.innerHeight - height - 8));
  let left = rect.left;
  left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;
}

/* ------------------------------------------------------------------- closing */

export function closeSelectMenu() {
  if (!openMenu) return;
  const { menu, trigger, wrap } = openMenu;
  openMenu = null;
  menu.remove();
  scrim?.remove();
  scrim = null;
  trigger.setAttribute('aria-expanded', 'false');
  wrap.classList.remove('is-open');
  wrap.closest('.player-shell')?.classList.remove('is-menu-open');
}

function onDocumentPointer(event) {
  if (!openMenu) return;
  if (openMenu.menu.contains(event.target) || openMenu.trigger.contains(event.target)) return;
  closeSelectMenu();
}

function onScroll(event) {
  if (!openMenu) return;
  // A bottom sheet floats above the page, so ordinary scrolling underneath it
  // should not dismiss the choice mid-tap. Anchored desktop menus still close.
  if (openMenu.menu.classList.contains('pt-menu--sheet')) return;
  if (event.target instanceof Node && openMenu.menu.contains(event.target)) return;
  closeSelectMenu();
}

/* -------------------------------------------------------------------- opening */

function buildMenu(select, trigger) {
  const labelText = trigger.getAttribute('aria-label') || 'Выбор';
  const currentIndex = select.selectedIndex;
  const menu = document.createElement('div');
  menu.className = 'pt-menu';
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', labelText);
  menu.innerHTML = `
    <div class="pt-menu-head">${labelText}</div>
    <div class="pt-menu-list" role="presentation">
      ${[...select.options].map((option, index) => {
        const selected = index === currentIndex && !option.disabled;
        return `
          <button class="pt-option${selected ? ' is-selected' : ''}"
            type="button" role="option" data-index="${index}"
            aria-selected="${selected}"
            ${option.disabled ? 'aria-disabled="true" disabled' : ''}>
            <span class="pt-option-text">${optionText(option) || '—'}</span>
            <span class="pt-option-check" aria-hidden="true">${icon('check', 15)}</span>
          </button>`;
      }).join('')}
    </div>`;

  menu.addEventListener('keydown', (event) => {
    const options = [...menu.querySelectorAll('.pt-option:not([disabled])')];
    if (!options.length) return;
    const current = options.indexOf(document.activeElement);

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown'
        ? (current + 1) % options.length
        : (current - 1 + options.length) % options.length;
      options[next].focus();
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      (event.key === 'Home' ? options[0] : options[options.length - 1]).focus();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      trigger.focus({ preventScroll: true });
      closeSelectMenu();
      return;
    }
    if (event.key === 'Tab') {
      closeSelectMenu();
      return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      clearTimeout(typeTimer);
      typeBuffer += event.key.toLowerCase();
      typeTimer = window.setTimeout(() => { typeBuffer = ''; }, 600);
      const match = options.find((option) => optionText(option).toLowerCase().startsWith(typeBuffer));
      if (match) {
        event.preventDefault();
        match.focus();
      }
    }
  });

  menu.addEventListener('click', (event) => {
    const option = event.target.closest('.pt-option');
    if (!option || option.disabled) return;
    const index = Number(option.dataset.index);
    select.selectedIndex = index;
    syncLabel(select);
    closeSelectMenu();
    select.dispatchEvent(new Event('change', { bubbles: true }));
    trigger.focus({ preventScroll: true });
  });

  return menu;
}

function openSelectMenu(select, trigger) {
  if (openMenu?.select === select) {
    closeSelectMenu();
    return;
  }
  closeSelectMenu();
  const wrap = select.closest('.pt-select');
  if (!wrap) return;

  const menu = buildMenu(select, trigger);
  const isSheet = window.innerWidth <= 560;
  if (isSheet) {
    scrim = document.createElement('div');
    scrim.className = 'pt-scrim';
    scrim.addEventListener('click', closeSelectMenu);
    document.body.appendChild(scrim);
  }
  document.body.appendChild(menu);
  placeMenu(menu, trigger);

  menu.querySelectorAll('.pt-option').forEach((option) => { option.tabIndex = -1; });
  const selected = menu.querySelector('.pt-option.is-selected:not([disabled])')
    || menu.querySelector('.pt-option:not([disabled])');
  selected?.focus({ preventScroll: true });
  selected?.scrollIntoView({ block: 'nearest' });

  trigger.setAttribute('aria-expanded', 'true');
  wrap.classList.add('is-open');
  wrap.closest('.player-shell')?.classList.add('is-menu-open');
  openMenu = { select, trigger, wrap, menu };
}

/* ---------------------------------------------------------------- enhancement */

export function enhancePlayerSelects(root) {
  (root || document).querySelectorAll('.pt-select select').forEach((select) => {
    if (select.dataset.enhanced === '1') return;
    const wrap = select.closest('.pt-select');
    if (!wrap) return;

    select.dataset.enhanced = '1';
    select.classList.add('pt-native');
    select.setAttribute('tabindex', '-1');
    select.setAttribute('aria-hidden', 'true');

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'pt-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-label', select.getAttribute('aria-label') || 'Выбор');
    trigger.innerHTML = '<span class="pt-value"></span>';

    wrap.insertBefore(trigger, select);
    syncLabel(select);

    trigger.addEventListener('click', () => openSelectMenu(select, trigger));
    trigger.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openSelectMenu(select, trigger);
      }
    });

    select.addEventListener('change', () => syncLabel(select));
    new MutationObserver(() => syncLabel(select)).observe(select, { childList: true, subtree: true });
  });
}

document.addEventListener('pointerdown', onDocumentPointer, true);
window.addEventListener('hashchange', closeSelectMenu);
window.addEventListener('resize', closeSelectMenu);
window.addEventListener('scroll', onScroll, true);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && openMenu) closeSelectMenu();
}, true);
