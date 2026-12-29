// The ✦ menu is the back of the card: Menu turns the card over, and each square is an action.
// Entries are { label, hint?, onSelect, confirm?(), free? } or { href, label } for a plain link.
// An entry with confirm needs a second tap within 3 seconds when confirm() is true.
// The free entry gets the free square's color.

export function createMenu({ button, word, panel, card }) {
  let entries = [];

  function render() {
    panel.textContent = '';
    for (const e of entries) {
      const el = document.createElement(e.href ? 'a' : 'button');
      el.setAttribute('role', 'menuitem');
      if (e.free) el.className = 'free';
      const label = document.createElement('span');
      label.textContent = e.label;
      el.append(label);
      if (e.hint) {
        const hint = document.createElement('small');
        hint.textContent = e.hint;
        el.append(hint);
      }
      panel.append(el);
      if (e.href) {
        el.href = e.href;
        continue;
      }
      el.type = 'button';
      el.addEventListener('click', () => {
        if (e.confirm?.() && !el.dataset.armed) {
          el.dataset.armed = '1';
          label.textContent = 'Tap again';
          el._t = setTimeout(() => {
            delete el.dataset.armed;
            label.textContent = e.label;
          }, 3000);
          return;
        }
        clearTimeout(el._t);
        close(false);
        e.onSelect();
      });
    }
  }

  function open() {
    render();
    // The back is as tall as the front, so nothing under the card moves.
    panel.style.minHeight = `${card.offsetHeight}px`;
    card.hidden = true;
    panel.hidden = false;
    word.textContent = 'Close';
    button.setAttribute('aria-expanded', 'true');
    panel.querySelector('button, a')?.focus({ preventScroll: true });
  }

  function close(focus = true) {
    if (panel.hidden) return;
    panel.hidden = true;
    card.hidden = false;
    card.classList.add('turning');
    word.textContent = 'Menu';
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus({ preventScroll: true });
  }
  card.addEventListener('animationend', (e) => {
    if (e.target === card) card.classList.remove('turning');
  });

  button.addEventListener('click', () => (panel.hidden ? open() : close()));
  document.addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !button.contains(e.target)) close(false);
  });
  panel.addEventListener('keydown', (e) => {
    const items = [...panel.querySelectorAll('button, a')];
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 }[e.key];
    if (e.key === 'Escape') close();
    else if (step) {
      const to = items.indexOf(document.activeElement) + step;
      items[Math.min(items.length - 1, Math.max(0, to))]?.focus();
    } else return;
    e.preventDefault();
  });
  addEventListener('resize', () => (panel.style.minHeight = ''));

  return {
    // Takes effect the next time the menu opens, so a live update can't reset an armed entry.
    set(list) {
      entries = list;
    },
    close,
  };
}
