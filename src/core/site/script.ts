/**
 * The one script a page of a website may have: going back, overlays, and
 * animations that wait until they are scrolled into view. It is the same on
 * every page and nothing of the design is ever written into it; what it
 * needs to know is in attributes of the page. A page names it by its hash in
 * a policy of its own (`scriptPolicy`), so that nothing else runs there,
 * wherever the site is hosted.
 *
 * - `data-back`: goes to the page before.
 * - `data-open="id"`, `data-swap="id"`: opens the overlay (a `<dialog>`) with
 *   that id, over what is open or in place of it. `data-at="x,y"`: that far
 *   from the layer pressed, kept in the window.
 * - `data-close`: closes the overlay it is in.
 * - On an overlay: `data-modal` (the page behind waits) and `data-outside`
 *   (a click beside it closes it).
 * - `data-appear`: its animation starts when it is scrolled into view.
 */
export const SITE_SCRIPT = `(function () {
  var doc = document, root = doc.documentElement, openers = new WeakMap(), down = null;
  function show(dialog, opener, at) {
    if (!dialog || dialog.open || !dialog.show) return;
    openers.set(dialog, opener);
    if (dialog.hasAttribute('data-modal')) dialog.showModal(); else dialog.show();
    if (at) {
      var from = opener.getBoundingClientRect(), by = at.split(',').map(Number);
      dialog.style.left = Math.max(0, Math.min(from.left + by[0], root.clientWidth - dialog.offsetWidth)) + 'px';
      dialog.style.top = Math.max(0, Math.min(from.top + by[1], innerHeight - dialog.offsetHeight)) + 'px';
    }
  }
  function beside(dialog, event) {
    var box = dialog.getBoundingClientRect();
    return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
  }
  doc.querySelectorAll('dialog').forEach(function (dialog) {
    dialog.addEventListener('close', function () {
      var opener = openers.get(dialog);
      if (opener && opener.isConnected) opener.focus({ preventScroll: true });
    });
  });
  addEventListener('pointerdown', function (event) { down = event.target; }, true);
  addEventListener('click', function (event) {
    var target = event.target;
    if (!target.closest) return;
    if (target.tagName === 'DIALOG' && target === down && target.hasAttribute('data-outside') && beside(target, event)) return target.close();
    var link = target.closest('[data-back],[data-open],[data-swap],[data-close]');
    if (!link) return;
    var inside = link.closest('dialog');
    if (link.hasAttribute('data-back')) {
      if (history.length > 1) { event.preventDefault(); history.back(); }
      return;
    }
    if (link.hasAttribute('data-close')) {
      if (link.getAttribute('href') === '#') event.preventDefault();
      if (inside) inside.close();
      return;
    }
    event.preventDefault();
    var swap = link.getAttribute('data-swap'), opener = link;
    if (swap && inside) {
      opener = openers.get(inside) || link;
      inside.close();
    }
    show(doc.getElementById(swap || link.getAttribute('data-open')), opener, link.getAttribute('data-at'));
  });
  addEventListener('keydown', function (event) {
    if (event.key !== ' ' || !event.target.matches || !event.target.matches('a[role="button"]')) return;
    event.preventDefault();
    event.target.click();
  });
  var waiting = doc.querySelectorAll('[data-appear]');
  if (!waiting.length || typeof IntersectionObserver !== 'function') return;
  root.classList.add('js');
  var seen = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) { if (entry.isIntersecting) appear(entry.target); });
  }, { rootMargin: '0px 10000px -8% 10000px' });
  function appear(element) { element.classList.add('seen'); seen.unobserve(element); }
  waiting.forEach(function (element) { seen.observe(element); });
  function end() { if (scrollY + innerHeight >= root.scrollHeight - 4) waiting.forEach(appear); }
  addEventListener('scroll', end, { passive: true });
  end();
})();`;

/** The SHA-256 of `SITE_SCRIPT`, as a policy names it. A test keeps it right. */
export const SITE_SCRIPT_HASH = 'sha256-CoooWq/ODtHa7nyDa1pYGZIZTM22o1You/+GesIbs9g=';

/** The policy a page carries itself: our script, when it has one, and no other. */
export const scriptPolicy = (script: boolean): string => `script-src ${script ? `'${SITE_SCRIPT_HASH}'` : "'none'"}; object-src 'none'; base-uri 'none'; form-action 'none'`;
