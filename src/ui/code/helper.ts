/**
 * The script of the app's own in a code layer's frame while it is edited: it
 * tells the editor about errors, and with `picture` draws the page into a PNG
 * once it has loaded. It runs beside the layer's code, which can change
 * anything here, so what it sends is not trusted (src/ui/code/capture.ts).
 */
export interface PictureRequest {
  width: number;
  height: number;
  scale: number;
  /** How long after loading, in milliseconds. */
  delay: number;
}

/** Marks messages of a code layer's frame; which frame one is from is told by its source. */
export const CODE_MESSAGE = 'evora-code';

const SOURCE = `
  var send = function (message) { message.tag = '${CODE_MESSAGE}'; parent.postMessage(message, '*'); };
  // (What a React component runs on tells of its errors itself, with their lines.)
  addEventListener('error', function (event) { if (!window.__evoraReact) send({ type: 'error', message: String(event.message).slice(0, 500) }); });
  addEventListener('unhandledrejection', function (event) { if (!window.__evoraReact) send({ type: 'error', message: String(event.reason).slice(0, 500) }); });
  if (picture) addEventListener('load', function () { setTimeout(draw, picture.delay); });

  function draw() {
    try {
      var root = document.documentElement;
      var copy = root.cloneNode(true);
      var each = function (selector, change) {
        var from = root.querySelectorAll(selector);
        copy.querySelectorAll(selector).forEach(function (element, index) { change(from[index], element); });
      };
      each('canvas', function (from, to) {
        var image = document.createElement('img');
        for (var i = 0; i < from.attributes.length; i++) image.setAttribute(from.attributes[i].name, from.attributes[i].value);
        try { image.src = from.toDataURL(); } catch (error) { return; }
        to.replaceWith(image);
      });
      each('input', function (from, to) { to.setAttribute('value', from.value); if (from.checked) to.setAttribute('checked', ''); else to.removeAttribute('checked'); });
      each('textarea', function (from, to) { to.textContent = from.value; });
      each('select', function (from, to) { Array.prototype.forEach.call(to.options, function (option, index) { if (from.options[index].selected) option.setAttribute('selected', ''); else option.removeAttribute('selected'); }); });
      copy.querySelectorAll('script, meta').forEach(function (element) { element.remove(); });
      // On a page the background of <html>, or else of <body>, fills the window; in a picture it has to be told to.
      var plain = function (style) { return style.backgroundImage === 'none' && /^(transparent|rgba\\(0, 0, 0, 0\\))$/.test(style.backgroundColor); };
      var body = document.body && getComputedStyle(document.body);
      if (body && plain(getComputedStyle(root)) && !plain(body)) {
        copy.style.background = body.background;
        copy.querySelector('body').style.background = 'none';
      }
      copy.style.display = 'block';
      copy.style.height = picture.height + 'px';
      copy.style.overflow = 'hidden';
      var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + picture.width + '" height="' + picture.height + '"><foreignObject width="100%" height="100%">' + new XMLSerializer().serializeToString(copy) + '</foreignObject></svg>';
      var image = new Image();
      image.onerror = function () { send({ type: 'picture', data: null }); };
      image.onload = function () {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = Math.round(picture.width * picture.scale);
          canvas.height = Math.round(picture.height * picture.scale);
          var context = canvas.getContext('2d');
          context.fillStyle = 'white';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          send({ type: 'picture', data: canvas.toDataURL('image/png') });
        } catch (error) { send({ type: 'picture', data: null }); }
      };
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    } catch (error) { send({ type: 'picture', data: null }); }
  }
`;

export function codeHelper(picture: PictureRequest | null = null): string {
  return `(function (picture) {${SOURCE}})(${JSON.stringify(picture)});`;
}

/**
 * The other script of the app's own, in every frame that runs code: a click
 * the browser gave to the frame's element instead of to what is in it (see
 * `CodeDocument`) is done here again, at the same place.
 */
const CLICKS = `
  addEventListener('message', function (event) {
    var at = event.data;
    if (event.source !== parent || !at || at.tag !== '${CODE_MESSAGE}' || at.type !== 'click') return;
    var element = document.elementFromPoint(at.x, at.y);
    if (!element) return;
    var send = function (Kind, type, buttons) {
      return element.dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, composed: true, view: window, clientX: at.x, clientY: at.y, button: 0, buttons: buttons, detail: Kind === MouseEvent ? 1 : 0, isPrimary: true, pointerType: 'mouse' }));
    };
    send(PointerEvent, 'pointerdown', 1);
    if (send(MouseEvent, 'mousedown', 1)) {
      var focus = element.closest('a[href], button, input, select, textarea, [tabindex], [contenteditable]');
      if (focus) focus.focus();
    }
    send(PointerEvent, 'pointerup', 0);
    send(MouseEvent, 'mouseup', 0);
    send(MouseEvent, 'click', 0);
  });
`;

export const codeClicks = (): string => `(function () {${CLICKS}})();`;
