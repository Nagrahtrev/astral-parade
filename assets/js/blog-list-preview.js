window.pageReady(() => {
    if (document.documentElement.hasAttribute('data-legacy-reading')) return;
    const pageSignal = window.__pageAbort?.signal;
    if (pageSignal?.aborted) return;
    const desktop = window.matchMedia('(min-width: 48rem)');
    const shortViewport = window.siteShortViewport;
    const footer = document.querySelector('[data-blog-footer]');
    const panels = Array.from(footer?.querySelectorAll('[data-filter-dropdown] > div') || []);
    if (footer && panels.length) {
        const reserveFilterSpace = () => {
            if (!shortViewport?.isDesktop) {
                footer.style.removeProperty('padding-top');
                return;
            }
            const height = Math.max(...panels.map(panel => panel.getBoundingClientRect().height));
            footer.style.paddingTop = `calc(var(--region-bottom-gap) + ${height}px)`;
        };
        const observer = new ResizeObserver(reserveFilterSpace);
        panels.forEach(panel => observer.observe(panel));
        shortViewport?.onChange(reserveFilterSpace, pageSignal);
        pageSignal?.addEventListener('abort', () => {
            observer.disconnect();
            footer.style.removeProperty('padding-top');
        }, { once: true });
        reserveFilterSpace();
    }
    let deactivate = null;
    let refresh = null;
    const paused = new Set();
    document.querySelector('.site-main')?.addEventListener('site:page-interaction', event => {
        const detail = event.detail;
        if (detail.signal !== pageSignal) return;
        if (detail.phase === 'pause') paused.add(detail.reason);
        else if (detail.phase === 'resume') {
            const wasPaused = paused.delete(detail.reason);
            if (wasPaused && !paused.size) refresh?.();
        }
    }, { signal: pageSignal });

    function syncBreakpoint() {
        if (deactivate) {
            deactivate();
            deactivate = null;
        }
        if (!desktop.matches) return;
        deactivate = initPreview();
    }

    function initPreview() {
        const preview = document.querySelector('[data-blog-preview]');
        const list = document.querySelector('[data-blog-list]');

        if (!preview || !list) return;

        const titleNode = preview.querySelector('[data-blog-preview-title]');
        const categoryNode = preview.querySelector('[data-blog-preview-category]');
        const excerptNode = preview.querySelector('[data-blog-preview-excerpt]');

        if (!titleNode || !categoryNode || !excerptNode) return;

        const defaultState = {
            href: preview.getAttribute('href') || '',
            title: titleNode.textContent,
            category: categoryNode.textContent,
            excerpt: excerptNode.textContent
        };

        function show(item) {
            preview.setAttribute('href', item.getAttribute('href') || defaultState.href);
            titleNode.textContent = item.dataset.title || defaultState.title;
            categoryNode.textContent = item.dataset.category || defaultState.category;
            excerptNode.textContent = item.dataset.excerpt || defaultState.excerpt;
        }

        function reset() {
            show({
                getAttribute: () => defaultState.href,
                dataset: {
                    title: defaultState.title,
                    category: defaultState.category,
                    excerpt: defaultState.excerpt
                }
            });
        }

        const lifecycle = new AbortController();
        const signal = lifecycle.signal;
        refresh = () => {
            const item = list.querySelector('[data-blog-preview-item]:hover')
                || document.activeElement?.closest('[data-blog-preview-item]');
            if (item && list.contains(item)) show(item);
            else reset();
        };
        list.addEventListener('mouseover', (event) => {
            if (paused.size) return;
            const item = event.target.closest('[data-blog-preview-item]');
            if (item && list.contains(item) && !item.contains(event.relatedTarget)) show(item);
        }, { signal });
        list.addEventListener('focusin', (event) => {
            if (paused.size) return;
            const item = event.target.closest('[data-blog-preview-item]');
            if (item && list.contains(item)) show(item);
        }, { signal });

        list.addEventListener('mouseleave', () => {
            if (!paused.size) reset();
        }, { signal });
        list.addEventListener('focusout', event => {
            if (paused.size) return;
            if (!list.contains(event.relatedTarget)) reset();
        }, { signal });

        return () => {
            lifecycle.abort();
            refresh = null;
            reset();
        };
    }

    desktop.addEventListener('change', syncBreakpoint, { signal: pageSignal });
    pageSignal?.addEventListener('abort', () => {
        deactivate?.();
        deactivate = null;
    }, { once: true });
    syncBreakpoint();
});
