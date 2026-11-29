window.pageReady(() => {
    if (document.documentElement.hasAttribute('data-legacy-reading')) return;
    document.querySelector('[data-home-frame]')?.closest('.site-shell')?.scrollTo(0, 0);
    const meta = document.querySelector('[data-home-meta]');
    const from = meta?.querySelector('[data-home-from]');

    if (!meta || !from) return;

    const pageSignal = window.__pageAbort?.signal;
    let frame = 0;

    function update() {
        meta.classList.remove('is-stacked');

        const lineHeight = parseFloat(getComputedStyle(from).lineHeight) || 0;
        const height = from.getBoundingClientRect().height;

        if (lineHeight && height > lineHeight * 1.5) {
            meta.classList.add('is-stacked');
        }
    }

    function schedule() {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(update);
    }

    schedule();
    window.addEventListener('resize', schedule, { passive: true, signal: pageSignal });

    if (document.fonts?.ready) {
        document.fonts.ready.then(() => {
            if (!pageSignal?.aborted) schedule();
        });
    }
});
