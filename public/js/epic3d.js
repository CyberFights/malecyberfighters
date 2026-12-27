/* ============================================================
   EPIC 3D — Male Cyber Fighters main page (companion to
   epic3d.css). Pure decoration: injects the arena backdrop,
   adds pointer-tracked tilt/light to the glass cards, corner
   brackets on the hero, and scroll reveal. Touches no ids,
   no handlers, no app state. Safe to remove with the CSS.
   ============================================================ */
(function () {
  'use strict';
  if (window.__mcfEpic3d) return;
  window.__mcfEpic3d = true;

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  function ready(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else { fn(); }
  }

  ready(function () {
    /* ---------- 1. arena backdrop ---------- */
    var scene = document.createElement('div');
    scene.className = 'epic-scene';
    scene.setAttribute('aria-hidden', 'true');
    scene.innerHTML =
      '<div class="epic-move m1"></div><div class="epic-move m2"></div>' +
      '<div class="epic-move m3"></div><div class="epic-move m4"></div>' +
      '<div class="epic-move-shade"></div>' +
      '<div class="epic-ceiling"></div>' +
      '<div class="epic-rings"><i></i><i></i><i></i></div>' +
      '<div class="epic-beam b1"></div><div class="epic-beam b2"></div>' +
      '<div class="epic-column c1"></div><div class="epic-column c2"></div>' +
      '<div class="epic-column c3"></div><div class="epic-column c4"></div>' +
      '<div class="epic-cone"></div><div class="epic-base"></div>' +
      '<div class="epic-floor"></div>' +
      '<div class="epic-scan"></div>';
    document.body.insertBefore(scene, document.body.firstChild);

    if (!reduced) {
      var sparkCount = window.innerWidth < 769 ? 26 : 64;
      for (var s = 0; s < sparkCount; s++) {
        var spark = document.createElement('span');
        spark.className = 'epic-spark';
        var size = 2 + Math.random() * 3;
        spark.style.width = size + 'px';
        spark.style.height = size + 'px';
        spark.style.left = (Math.random() * 100) + '%';
        spark.style.animationDuration = (7 + Math.random() * 9) + 's';
        spark.style.animationDelay = (-Math.random() * 14) + 's';
        scene.appendChild(spark);
      }
    }

    /* ---------- 2. hero corner brackets ---------- */
    document.querySelectorAll('.card.hero').forEach(function (hero) {
      ['tl', 'tr', 'bl', 'br'].forEach(function (pos) {
        var corner = document.createElement('span');
        corner.className = 'epic-corner ' + pos;
        corner.setAttribute('aria-hidden', 'true');
        hero.appendChild(corner);
      });
    });

    /* ---------- 2b. hologram rings: hero reactor + logo orbits ---------- */
    document.querySelectorAll('.card.hero').forEach(function (hero) {
      var ring = document.createElement('span');
      ring.className = 'holo-hero-ring';
      ring.setAttribute('aria-hidden', 'true');
      hero.appendChild(ring);
    });
    document.querySelectorAll('.logo').forEach(function (logo) {
      var orbit = document.createElement('span');
      orbit.className = 'holo-orbit';
      orbit.setAttribute('aria-hidden', 'true');
      orbit.innerHTML = '<i></i><i></i>';
      logo.appendChild(orbit);
    });

    /* ---------- 2c. pointer parallax + title glitch ---------- */
    if (finePointer && !reduced) {
      var parRaf = 0;
      window.addEventListener('pointermove', function (ev) {
        if (parRaf) return;
        parRaf = requestAnimationFrame(function () {
          parRaf = 0;
          scene.style.setProperty('--par-x',
            ((ev.clientX / window.innerWidth) - 0.5).toFixed(3));
          scene.style.setProperty('--par-y',
            ((ev.clientY / window.innerHeight) - 0.5).toFixed(3));
        });
      }, { passive: true });

      var titles = document.querySelectorAll('header h1, .mobile-header h1');
      if (titles.length) {
        setInterval(function () {
          if (document.hidden || Math.random() < 0.45) return;
          titles.forEach(function (t) {
            t.classList.add('epic-glitch');
            setTimeout(function () { t.classList.remove('epic-glitch'); }, 280);
          });
        }, 5200);
      }
    }

    /* ---------- 3. pointer tilt + tracked light ---------- */
    var tiltables = document.querySelectorAll(
      '.card, .home-highlight, #userProfileCard, .app-download-card'
    );
    tiltables.forEach(function (el) {
      el.classList.add('epic-tilt');
      if (!finePointer || reduced) return;
      var raf = 0;
      el.addEventListener('pointermove', function (ev) {
        if (raf) return;
        raf = requestAnimationFrame(function () {
          raf = 0;
          var r = el.getBoundingClientRect();
          if (!r.width || !r.height) return;
          var px = (ev.clientX - r.left) / r.width;
          var py = (ev.clientY - r.top) / r.height;
          el.style.setProperty('--mx', (px * 100) + '%');
          el.style.setProperty('--my', (py * 100) + '%');
          /* max ~4.5deg — epic, not seasick; hero tilts least */
          var max = el.classList.contains('hero') ? 3.6 : 7;
          el.style.setProperty('--ry', ((px - 0.5) * 2 * max).toFixed(2) + 'deg');
          el.style.setProperty('--rx', ((0.5 - py) * 2 * max).toFixed(2) + 'deg');
        });
      });
      el.addEventListener('pointerleave', function () {
        el.style.setProperty('--rx', '0deg');
        el.style.setProperty('--ry', '0deg');
      });
    });

    /* ---------- 4. scroll reveal ---------- */
    if (!reduced && 'IntersectionObserver' in window) {
      var revealables = document.querySelectorAll(
        '.container .card, .app-download-card, footer .download-app'
      );
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('epic-in');
            io.unobserve(entry.target);
          }
        });
      }, { threshold: 0.08, rootMargin: '0px 0px -4% 0px' });
      revealables.forEach(function (el, i) {
        /* anything already on screen at load shows immediately */
        var r = el.getBoundingClientRect();
        if (r.top < window.innerHeight * 0.92) return;
        el.classList.add('epic-reveal');
        el.style.transitionDelay = Math.min(i * 60, 240) + 'ms';
        io.observe(el);
      });
    }
  });
})();
