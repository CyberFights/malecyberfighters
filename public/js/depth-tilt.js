/* ============================================================
   DEPTH TILT
   Leans the main page's highlight cards and logo towards the
   pointer. This file only measures: it sets --tilt-x / --tilt-y
   and .is-tilting on the hovered element, and css/depth.css turns
   them into the transform.

   One delegated listener, so cards re-rendered by other modules
   keep working. Mouse only: touch has no hover, and members who
   ask for reduced motion get a still page.
   ============================================================ */
(function () {
  'use strict';

  if (window.__depthTiltReady) return;
  window.__depthTiltReady = true;

  if (typeof window.matchMedia !== 'function') return;
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var SELECTOR = '.home-highlight, .container > header .logo';
  var MAX_DEG = 9;

  var active = null;
  var point = null;
  var frame = 0;

  function release() {
    if (!active) return;
    active.classList.remove('is-tilting');
    active.style.removeProperty('--tilt-x');
    active.style.removeProperty('--tilt-y');
    active = null;
  }

  function apply() {
    frame = 0;
    if (!active || !point) return;

    var rect = active.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    // -1..1 from the centre. Clamped, because the tilted box is not quite the
    // same shape as the one the pointer entered.
    var x = Math.max(-1, Math.min(1, ((point.x - rect.left) / rect.width) * 2 - 1));
    var y = Math.max(-1, Math.min(1, ((point.y - rect.top) / rect.height) * 2 - 1));

    active.style.setProperty('--tilt-x', (-y * MAX_DEG).toFixed(2) + 'deg');
    active.style.setProperty('--tilt-y', (x * MAX_DEG).toFixed(2) + 'deg');
  }

  document.addEventListener('pointermove', function (event) {
    var target = event.target;
    var el = target && typeof target.closest === 'function' ? target.closest(SELECTOR) : null;

    if (el !== active) {
      release();
      active = el;
      if (el) el.classList.add('is-tilting');
    }
    if (!el) return;

    point = { x: event.clientX, y: event.clientY };
    if (!frame) frame = window.requestAnimationFrame(apply);
  }, { passive: true });

  document.documentElement.addEventListener('pointerleave', release);
  window.addEventListener('blur', release);
})();
