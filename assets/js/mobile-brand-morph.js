import { createBrandMorphPaths } from './brand-morph-geometry.js';

function initMobileBrandMorph() {
  if (document.documentElement.hasAttribute('data-legacy-reading')) return;
  const button = document.getElementById('mobile-menu-btn');
  const paths = Array.from(button?.querySelectorAll(':scope > svg > path') || []);
  if (paths.length !== 3) return;

  const brandMorphPaths = createBrandMorphPaths(paths.map(path => path.getAttribute('d')));
  const desktop = window.matchMedia('(min-width: 48rem)');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const timing = getComputedStyle(button).getPropertyValue('--hover-short').trim();
  const [, amount, unit, easing] = timing.match(/^([\d.]+)(ms|s)\s+(.+)$/) || [];
  const duration = Number(amount) * (unit === 's' ? 1000 : 1);
  const effect = duration > 0 ? new KeyframeEffect(null, [], { duration, easing, fill: 'both' }) : null;
  const clock = effect ? new Animation(effect, null) : null;

  let phase = 0;
  let target = 0;
  let frame = null;

  function render(nextPhase) {
    phase = nextPhase;
    let progress = phase;
    if (clock && phase > 0 && phase < 1) {
      clock.currentTime = phase * duration;
      progress = effect.getComputedTiming().progress;
    }
    brandMorphPaths(progress).forEach((d, index) => paths[index].setAttribute('d', d));
  }

  function stop() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  }

  function sync(immediate = false) {
    const next = button.getAttribute('aria-expanded') === 'true' ? 1 : 0;
    if (immediate || desktop.matches || reducedMotion.matches || !clock) {
      stop();
      target = next;
      if (phase !== target) render(target);
      return;
    }
    if (next === target) return;

    stop();
    target = next;
    const from = phase;
    const remaining = Math.abs(target - from);
    if (!remaining) return;

    const started = performance.now();
    function tick(now) {
      const elapsed = Math.max(0, now - started) / duration;
      if (elapsed >= remaining) {
        frame = null;
        render(target);
      } else {
        render(from + Math.sign(target - from) * elapsed);
        frame = requestAnimationFrame(tick);
      }
    }
    frame = requestAnimationFrame(tick);
  }

  const observer = new MutationObserver(() => sync());
  observer.observe(button, { attributeFilter: ['aria-expanded'] });
  desktop.addEventListener('change', () => sync(true));
  reducedMotion.addEventListener('change', () => sync(true));
  window.addEventListener('pagehide', () => sync(true));
  window.addEventListener('pageshow', event => {
    if (event.persisted) sync(true);
  });
  sync(true);
}

initMobileBrandMorph();
