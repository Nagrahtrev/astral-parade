window.pageReady(() => {
    if (document.documentElement.hasAttribute('data-legacy-reading')) return;
    const frame = document.querySelector('[data-blog-list-frame]');
    const viewport = frame?.querySelector('[data-blog-list-scroll]');
    const list = frame?.querySelector('[data-blog-list]');
    const source = frame?.querySelector('[data-blog-list-source]');
    const pager = frame?.querySelector('[data-blog-pagination]');
    const content = frame?.querySelector('[data-blog-list-content]');
    const panel = frame?.querySelector('[data-blog-filter-panel]');
    const filterTitle = panel?.querySelector('[data-blog-filter-title]');
    const filterOptions = panel?.querySelector('[data-blog-filter-options]');
    const filterButtons = Array.from(frame?.querySelectorAll('[data-blog-filter-toggle]') || []);
    const pageSignal = window.__pageAbort?.signal;
    if (!list || !viewport || !source || !pager || !content || !panel || pageSignal?.aborted || frame.__blogListController) return;

    const lifecycle = new AbortController();
    const signal = lifecycle.signal;
    const main = frame.closest('.site-main');
    const mobile = window.matchMedia('(width < 48rem)');
    const shortViewport = window.siteShortViewport;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const entries = Array.from(source.content.children);
    const desktopPageSize = Number(frame.dataset.blogPageSize);
    const pageURLs = JSON.parse(frame.dataset.blogPages).map((url) => new URL(url, window.location.href));
    if (!pageURLs.length) pageURLs.push(new URL(window.location.pathname, window.location.href));
    const roman = Array.from(pager.querySelectorAll('.page-btn')).map((node) => node.cloneNode(true));
    const arrow = pager.querySelector('.nav-prev').innerHTML;
    const nextArrow = pager.querySelector('.nav-next').innerHTML;
    const originalTabIndex = viewport.getAttribute('tabindex');
    const paused = new Set(document.body.classList.contains('mobile-menu-open') ? ['menu'] : []);
    let renderedSize = desktopPageSize;
    let renderedPage = Number(frame.dataset.blogServerPage) || 1;
    let renderedMobile = mobile.matches;
    let anchorIndex = (renderedPage - 1) * desktopPageSize;
    let currentPage = 1;
    let displayedURL = new URL(pageURLs[renderedPage - 1] || pageURLs[0]);
    if (displayedURL.pathname === window.location.pathname) displayedURL.search = window.location.search;
    let scrollTimer = null;
    let layoutPending = false;
    let disposed = false;
    let filterKind = null;
    let filterTrigger = null;
    let filterOperation = null;
    let articleScrollTop = 0;
    let readingSnapshot = { top: 0, anchor: null };
    let articleReading = null;

    const mobileScrollOwner = () => shortViewport?.isMobile ? document.scrollingElement : viewport;
    function captureReading() {
        if (!shortViewport || !canInteract() || filterOperation) return;
        readingSnapshot = shortViewport.captureReadingAnchor(viewport, filterKind ? filterOptions : list, shortViewport.active);
    }

    const pageSize = () => mobile.matches ? Math.max(1, entries.length) : desktopPageSize;
    const totalPages = () => Math.max(1, Math.ceil(entries.length / pageSize()));
    const boundedPage = (page) => Math.max(1, Math.min(totalPages(), page));
    const canInteract = () => !disposed && !signal.aborted && !paused.size
        && !document.body.classList.contains('mobile-menu-open')
        && !document.body.classList.contains('page-loading')
        && !document.body.classList.contains('page-leaving');

    // ============================================================
    // pagination
    // ============================================================

    function archiveIndex(url) {
        return url.origin === window.location.origin ? pageURLs.findIndex((page) => page.pathname === url.pathname) : -1;
    }

    function indexFromURL(url) {
        const serverPage = archiveIndex(url);
        const mobilePage = Number(url.searchParams.get('blogPage'));
        const first = url.searchParams.has('blogPage') && Number.isInteger(mobilePage) && mobilePage > 0
            ? (Math.min(Math.max(1, Math.ceil(entries.length / 6)), mobilePage) - 1) * 6
            : Math.max(0, serverPage) * desktopPageSize;
        return first;
    }

    function pageFromURL(url) {
        return boundedPage(Math.floor(indexFromURL(url) / pageSize()) + 1);
    }

    function urlForPage(page) {
        const first = (page - 1) * pageSize();
        const url = new URL(pageURLs[Math.min(pageURLs.length - 1, Math.floor(first / desktopPageSize))]);
        url.search = displayedURL.search;
        url.searchParams.delete('blogPage');
        url.hash = '';
        return url;
    }

    function replaceLocation(url) {
        if (disposed || signal.aborted || pageSignal?.aborted
            || window.location.origin !== displayedURL.origin
            || window.location.pathname.replace(/\/+$/, '') + window.location.search
                !== displayedURL.pathname.replace(/\/+$/, '') + displayedURL.search) return;
        history.replaceState({ ...(history.state || {}), spa: true, scrollY: 0 }, '', url.href);
        displayedURL = url;
    }

    function updateArrow(direction, enabled, page) {
        const previous = pager.querySelector(`.nav-${direction}`);
        const focused = document.activeElement === previous;
        const control = document.createElement(enabled ? 'a' : 'button');
        control.className = `nav-btn nav-${direction}`;
        control.setAttribute('aria-label', direction === 'prev' ? 'Previous page' : 'Next page');
        control.innerHTML = direction === 'prev' ? arrow : nextArrow;
        if (enabled) control.href = urlForPage(page).href;
        else {
            control.type = 'button';
            control.disabled = true;
        }
        previous.replaceWith(control);
        if (focused) (enabled ? control : viewport).focus({ preventScroll: true });
    }

    function updatePager() {
        const total = totalPages();
        pager.classList.toggle('hidden', mobile.matches || total <= 1);
        if (mobile.matches) return;
        updateArrow('prev', currentPage > 1, currentPage - 1);
        updateArrow('next', currentPage < total, currentPage + 1);

        pager.querySelectorAll('.page-btn').forEach((node) => node.remove());
        const before = pager.querySelector('.nav-prev');
        roman.forEach((template, index) => {
            const active = index + 1 === currentPage;
            const node = document.createElement(active ? 'span' : 'a');
            node.className = `page-btn max-md:hidden${active ? ' active' : ''}`;
            node.innerHTML = template.innerHTML;
            node.setAttribute('aria-label', `Page ${index + 1}`);
            if (active) node.setAttribute('aria-current', 'page');
            else node.href = pageURLs[index].href;
            pager.insertBefore(node, before);
        });
    }

    function renderPage() {
        const start = (currentPage - 1) * pageSize();
        const visible = mobile.matches ? entries : entries.slice(start, start + pageSize());
        list.replaceChildren(...visible.map((entry) => entry.cloneNode(true)));
        renderedSize = pageSize();
        renderedPage = currentPage;
        renderedMobile = mobile.matches;
        viewport.scrollTop = 0;
        if (mobile.matches) viewport.setAttribute('tabindex', '0');
        else if (originalTabIndex === null) viewport.removeAttribute('tabindex');
        else viewport.setAttribute('tabindex', originalTabIndex);
        updatePager();
    }

    function syncLocation(url) {
        displayedURL = url;
        anchorIndex = indexFromURL(url);
        currentPage = pageFromURL(url);
        const ordinaryDesktop = !mobile.matches && !url.searchParams.has('blogPage')
            && currentPage === renderedPage && renderedSize === desktopPageSize;
        if (!ordinaryDesktop) renderPage();
        if (mobile.matches) restoreMobileScroll();
    }

    // ============================================================
    // scroll
    // ============================================================

    function saveMobileScroll(beforeTraversal = false) {
        const path = displayedURL.pathname + displayedURL.search;
        if (!mobile.matches || disposed || signal.aborted || pageSignal?.aborted
            || window.location.pathname + window.location.search !== path) return;
        const top = filterKind || filterOperation ? articleScrollTop : mobileScrollOwner().scrollTop;
        const reading = filterKind || filterOperation ? articleReading : readingSnapshot;
        const anchor = reading?.anchor && list.contains(reading.anchor.element)
            ? { index: Array.from(list.children).indexOf(reading.anchor.element), offset: reading.anchor.relativeTop } : null;
        const entry = window.navigation?.currentEntry;
        const entryState = entry?.getState();
        const traversalScroll = entryState?.blogListScroll;
        const saved = history.state?.blogListScroll;
        try {
            if (beforeTraversal) {
                const latest = traversalScroll?.path === path ? traversalScroll : saved;
                if (entry && (latest?.path !== path || latest.top !== top)) {
                    window.navigation.updateCurrentEntry({ state: { ...entryState, blogListScroll: { path, top, anchor } } });
                }
                return;
            }
            if (saved?.path === path && saved.top === top
                && (traversalScroll?.path !== path || traversalScroll.top === top)) return;
            history.replaceState({
                ...(history.state || {}),
                blogListScroll: { path, top, anchor }
            }, '', window.location.href);
        } catch (error) {
            console.warn('Blog 滚动位置保存失败:', error);
        }
    }

    function restoreMobileScroll() {
        const path = displayedURL.pathname + displayedURL.search;
        const traversalScroll = window.navigation?.currentEntry?.getState()?.blogListScroll;
        const saved = traversalScroll?.path === path ? traversalScroll : history.state?.blogListScroll;
        if (saved?.path === path && Number.isFinite(saved.top) && saved.top >= 0) {
            mobileScrollOwner().scrollTo({ top: saved.top, behavior: 'instant' });
            const element = saved.anchor && list.children[saved.anchor.index];
            if (element && shortViewport) shortViewport.restoreReadingAnchor(viewport, {
                top: saved.top, anchor: { element, relativeTop: saved.anchor.offset }
            }, shortViewport.isMobile);
        }
        articleScrollTop = mobileScrollOwner().scrollTop;
        captureReading();
    }

    function navigate(url, mode) {
        if (!mobile.matches || mode !== 'none' || url.hash || archiveIndex(url) < 0) return false;
        if (paused.size || document.body.classList.contains('mobile-menu-open')) return false;
        clearTimeout(scrollTimer);
        resetFilter();
        syncLocation(url);
        return true;
    }

    // ============================================================
    // filter
    // ============================================================

    function syncFilterControls() {
        const active = !!filterKind || !!filterOperation;
        frame.toggleAttribute('data-blog-filter-open', active);
        content.inert = active;
        panel.inert = !filterKind || !!filterOperation;
        filterButtons.forEach((button) => {
            const expanded = !filterOperation?.route && button.dataset.blogFilterToggle === filterKind;
            button.setAttribute('aria-expanded', String(expanded));
            if (mobile.matches) button.closest('[data-filter-dropdown]').classList.remove('is-open');
        });
    }

    function renderFilter(resetScroll = false) {
        const changed = panel.dataset.blogFilterKind !== filterKind;
        const wasHidden = panel.hidden;
        if (filterKind && changed) {
            const button = filterButtons.find((item) => item.dataset.blogFilterToggle === filterKind);
            filterTitle.textContent = button.textContent;
            const links = Array.from(button.closest('[data-filter-dropdown]').querySelectorAll('.filter-option:not([data-blog-filter-desktop-only])'));
            filterOptions.replaceChildren(...links.map((link) => {
                const option = link.cloneNode(true);
                const selected = link.classList.contains('is-active');
                option.className = `hover-short-color${selected ? ' is-active' : ''}`;
                option.setAttribute('data-transition-row', '');
                if (selected) option.setAttribute('aria-current', 'page');
                return option;
            }));
            panel.dataset.blogFilterKind = filterKind;
        }
        content.hidden = !!filterKind;
        content.inert = !!filterKind;
        panel.hidden = !filterKind;
        panel.inert = !filterKind;
        if (!filterKind) {
            mobileScrollOwner().scrollTo({ top: articleScrollTop, behavior: 'instant' });
            if (articleReading && shortViewport) shortViewport.restoreReadingAnchor(viewport, articleReading, shortViewport.isMobile);
            readingSnapshot = articleReading || { top: articleScrollTop, anchor: null };
        } else if (resetScroll || changed || wasHidden) {
            if (shortViewport?.isMobile) shortViewport.resetScroll();
            else viewport.scrollTop = 0;
            readingSnapshot = { top: 0, anchor: null };
        }
        syncFilterControls();
    }

    function restoreFilterStyles(op) {
        op.styles.forEach((style, element) => {
            element.style.opacity = style.opacity;
            element.style.translate = style.translate;
            if (style.motion === null) element.removeAttribute('data-transition-motion');
            else element.setAttribute('data-transition-motion', style.motion);
        });
        op.styles.clear();
    }

    function cancelFilterTransition() {
        const op = filterOperation;
        if (!op) return;
        op.controller.abort();
        restoreFilterStyles(op);
        if (op.route) viewport.removeAttribute('data-blog-filter-route-fade');
        filterOperation = null;
        renderFilter();
    }

    function resetFilter() {
        if (!filterKind && !filterOperation) return;
        cancelFilterTransition();
        filterKind = null;
        renderFilter();
        filterTrigger = null;
    }

    function focusFilter() {
        if (!mobile.matches || !canInteract()) return;
        const target = filterKind ? filterOptions.querySelector('a') : filterTrigger;
        target?.focus({ preventScroll: true });
    }

    function fadeFilterSurface(op, surface, direction) {
        if (!op.styles.has(surface)) op.styles.set(surface, {
            opacity: surface.style.opacity, translate: surface.style.translate,
            motion: surface.getAttribute('data-transition-motion')
        });
        surface.dataset.transitionMotion = 'fade';
        const timing = getComputedStyle(document.documentElement).getPropertyValue('--hover-short').trim()
            .match(/^([\d.]+)(ms|s)\s+(.+)$/);
        return window.transitionRows([surface], direction, {
            duration: timing ? Number(timing[1]) * (timing[2] === 's' ? 1000 : 1) : undefined,
            easing: timing?.[3], gap: 0, signal: op.controller.signal
        });
    }

    function fadeFilterForNavigation(selectedPanel) {
        if (!mobile.matches || selectedPanel !== panel || panel.hidden || !filterKind
            || reducedMotion.matches || typeof window.transitionRows !== 'function') return;
        const op = { controller: new AbortController(), styles: new Map(), route: true };
        filterOperation = op;
        viewport.setAttribute('data-blog-filter-route-fade', '');
        syncFilterControls();
        return fadeFilterSurface(op, panel, 'out');
    }

    async function toggleFilter(kind, button) {
        if (!mobile.matches || !canInteract()) return;
        cancelFilterTransition();
        const outgoing = filterKind ? panel : content;
        if (!filterKind) {
            captureReading();
            articleScrollTop = mobileScrollOwner().scrollTop;
            articleReading = readingSnapshot;
        }
        filterKind = kind === filterKind ? null : kind;
        if (button) filterTrigger = button;
        const op = { controller: new AbortController(), styles: new Map() };
        filterOperation = op;
        syncFilterControls();
        try {
            if (!reducedMotion.matches && typeof window.transitionRows === 'function') {
                await fadeFilterSurface(op, outgoing, 'out');
                if (filterOperation !== op || op.controller.signal.aborted) return;
            }
            renderFilter(true);
            if (!reducedMotion.matches && typeof window.transitionRows === 'function') {
                await fadeFilterSurface(op, filterKind ? panel : content, 'in');
            }
        } finally {
            if (filterOperation === op) {
                op.controller.abort();
                restoreFilterStyles(op);
                filterOperation = null;
                renderFilter();
                focusFilter();
            }
        }
    }

    frame.addEventListener('click', (event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const button = event.target.closest('[data-blog-filter-toggle]');
        if (button && mobile.matches) {
            event.preventDefault();
            toggleFilter(button.dataset.blogFilterToggle, button);
            return;
        }
        const option = event.target.closest('[data-blog-filter-options] a');
        if (option && filterKind && new URL(option.href, window.location.href).href === window.location.href) {
            event.preventDefault();
            toggleFilter(null, filterTrigger);
            return;
        }
        if (mobile.matches && (filterKind === 'category' || filterKind === 'year' || filterKind === 'tags')
            && !event.target.closest('a, button')) {
            event.preventDefault();
            toggleFilter(null, filterTrigger);
        }
    }, { signal });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || (!filterKind && !filterOperation)
            || !mobile.matches || !canInteract()) return;
        event.preventDefault();
        toggleFilter(null, filterTrigger);
    }, { signal });

    // ============================================================
    // input
    // ============================================================

    const AXIS_RATIO = 1.25;
    const WHEEL_THRESHOLD_PX = 17;
    const WHEEL_WINDOW_MS = 450;
    const verticalIntent = (x, y) => Math.abs(y) >= Math.abs(x) * AXIS_RATIO;
    let wheelBurst = null;

    viewport.addEventListener('scroll', () => {
        if (!shortViewport?.isMobile) captureReading();
        if (!mobile.matches || !canInteract() || filterKind || filterOperation) return;
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(saveMobileScroll, 150);
    }, { passive: true, signal });

    window.addEventListener('scroll', () => {
        if (!shortViewport?.active) return;
        captureReading();
        if (!mobile.matches || !canInteract() || filterKind || filterOperation) return;
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(saveMobileScroll, 150);
    }, { passive: true, signal });
    shortViewport?.onChange(() => {
        if (!mobile.matches || renderedMobile !== mobile.matches) return;
        const snapshot = readingSnapshot;
        cancelFilterTransition();
        shortViewport.restoreReadingAnchor(viewport, snapshot, shortViewport.isMobile);
        captureReading();
    }, signal);

    pager.addEventListener('wheel', (event) => {
        if (mobile.matches || shortViewport?.isDesktop || !canInteract() || filterKind || filterOperation) return;
        if (event.defaultPrevented || !event.cancelable
            || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
            || window.getSelection?.()?.isCollapsed === false) return;
        const scale = event.deltaMode === 1 ? parseFloat(getComputedStyle(pager).lineHeight) || 16
            : event.deltaMode === 2 ? viewport.clientHeight : 1;
        const x = event.deltaX * scale;
        const y = event.deltaY * scale;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !y || !verticalIntent(x, y)) return;
        const direction = Math.sign(y);
        const link = pager.querySelector(direction > 0 ? 'a.nav-next' : 'a.nav-prev');
        if (!link || link.getAttribute('aria-disabled') === 'true') {
            wheelBurst = null;
            return;
        }
        const now = performance.now();
        if (wheelBurst?.direction !== direction || now >= wheelBurst.expiresAt) {
            wheelBurst = { direction, total: 0, expiresAt: now + WHEEL_WINDOW_MS };
        }
        wheelBurst.total += Math.abs(y);
        if (wheelBurst.total < WHEEL_THRESHOLD_PX) return;
        wheelBurst = null;
        event.preventDefault();
        link.click();
    }, { passive: false, signal });

    // ============================================================
    // lifecycle
    // ============================================================

    function applyBreakpoint() {
        wheelBurst = null;
        clearTimeout(scrollTimer);
        if (paused.size) { layoutPending = true; return; }
        const snapshot = filterKind ? articleReading : readingSnapshot;
        const first = snapshot?.anchor ? Array.from(list.children).indexOf(snapshot.anchor.element) : -1;
        const readingIndex = first < 0 ? -1 : (renderedPage - 1) * renderedSize + first;
        resetFilter();
        if (!mobile.matches && renderedSize !== desktopPageSize) {
            const top = shortViewport?.active ? 0 : viewport.getBoundingClientRect().top;
            const firstVisible = Array.from(list.children).findIndex(entry => entry.getBoundingClientRect().bottom > top);
            if (firstVisible >= 0) anchorIndex = firstVisible;
        }
        if (readingIndex >= 0) anchorIndex = readingIndex;
        currentPage = boundedPage(Math.floor(anchorIndex / pageSize()) + 1);
        renderPage();
        if (mobile.matches) restoreMobileScroll();
        else replaceLocation(urlForPage(currentPage));
        const element = readingIndex >= 0 && list.children[readingIndex - (currentPage - 1) * pageSize()];
        if (element && snapshot?.top > 0 && shortViewport) {
            shortViewport.restoreReadingAnchor(viewport, {
                top: snapshot.top, anchor: { element, relativeTop: snapshot.anchor.relativeTop }
            }, shortViewport.active);
            captureReading();
        }
        layoutPending = false;
    }

    function dispose() {
        if (disposed) return;
        resetFilter();
        clearTimeout(scrollTimer);
        disposed = true;
        lifecycle.abort();
        pageSignal?.removeEventListener('abort', dispose);
        if (frame.__blogListController === controller) delete frame.__blogListController;
    }

    const controller = { navigate, fadeFilterForNavigation, get location() { return displayedURL.pathname + displayedURL.search; } };
    frame.__blogListController = controller;
    pageSignal?.addEventListener('abort', dispose, { once: true });
    window.navigation?.addEventListener('navigate', (event) => {
        if (event.navigationType === 'traverse' && event.destination.sameDocument) saveMobileScroll(true);
    }, { signal });
    main?.addEventListener('site:page-interaction', (event) => {
        const detail = event.detail;
        if (detail.signal !== pageSignal) return;
        if (detail.phase === 'pause') {
            wheelBurst = null;
            paused.add(detail.reason);
            clearTimeout(scrollTimer);
            cancelFilterTransition();
            saveMobileScroll();
            detail.handled = true;
        } else if (detail.phase === 'resume') {
            paused.delete(detail.reason);
            if (detail.reason === 'route' && filterOperation?.route) {
                cancelFilterTransition();
                focusFilter();
            }
            if (layoutPending && !paused.size) applyBreakpoint();
        }
    }, { signal });
    document.addEventListener('site:page', (event) => {
        resetFilter();
        syncLocation(new URL(event.detail.url, window.location.href));
    }, { signal });
    mobile.addEventListener('change', applyBreakpoint, { signal });
    window.addEventListener('resize', () => {
        if (!filterOperation?.route) cancelFilterTransition();
    }, { signal });
    reducedMotion.addEventListener('change', () => {
        if (filterOperation?.route) {
            filterOperation.controller.abort();
            panel.style.opacity = '0';
            return;
        }
        const switchingFilter = !!filterOperation;
        cancelFilterTransition();
        if (switchingFilter) focusFilter();
    }, { signal });

    syncLocation(displayedURL);
});
