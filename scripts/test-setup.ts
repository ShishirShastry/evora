/**
 * Before every unit test file. Newer versions of jsdom refuse to capture a pointer that is not down, and
 * the events that tests make up press no pointer. Capturing is left to the browser tests, which have a real one.
 */
if (typeof Element !== 'undefined') {
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
}
