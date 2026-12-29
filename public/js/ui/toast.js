// One message at a time, at the bottom: a new one replaces the old one.
export function toast(text, { big = false, ms = 3800 } = {}) {
  const host = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = big ? 'toast big' : 'toast';
  el.textContent = text;
  host.replaceChildren(el);
  setTimeout(() => {
    el.classList.add('bye');
    setTimeout(() => el.remove(), 350);
  }, ms);
}
