if (!document.documentElement.hasAttribute('data-legacy-reading') && 'scrollRestoration' in history) {
    history.scrollRestoration = 'manual';
}

window.pageReady(() => {
    if (document.documentElement.hasAttribute('data-legacy-reading')) return;
    const frame = document.querySelector('[data-about-frame]');
    const pageSignal = window.__pageAbort?.signal;
    if (!frame || frame.__aboutReady || pageSignal?.aborted) return;
    frame.__aboutReady = true;
    const shell = frame.closest('.site-shell');

    const views = Array.from(frame.querySelectorAll('[data-about-view]'));
    const viewButtons = Array.from(frame.querySelectorAll('[data-about-view-btn]'));
    const langButtons = Array.from(document.querySelectorAll('[data-about-lang]'));
    const navGroups = Array.from(frame.querySelectorAll('[data-chapter-nav]'));
    const chapterButtons = Array.from(frame.querySelectorAll('[data-about-chapter]'));
    const chapterPanels = Array.from(frame.querySelectorAll('[data-about-chapter-panel]'));
    const chapterLabel = frame.querySelector('[data-about-chapter-label]');
    const directory = frame.querySelector('[data-about-directory]');
    const reader = frame.querySelector('[data-about-reader]');
    const descZh = frame.querySelector('#desc-zh');
    const descEn = frame.querySelector('#desc-en');
    for (const description of [descEn, descZh]) {
        description?.querySelectorAll(':scope > [data-page-wipe-text]').forEach(row => {
            const contact = row.querySelector('a[href^="mailto:"]');
            if (!contact || contact.childElementCount) return;
            row.__prepareWipeDecoration = (template, bounds, registerCleanup) => {
                const paint = getComputedStyle(contact);
                if (paint.textDecorationLine !== 'underline' || paint.textDecorationStyle !== 'dashed'
                    || !CSS.supports('-webkit-text-fill-color', 'transparent')) return null;
                const layer = document.createElement('span');
                layer.inert = true;
                layer.setAttribute('aria-hidden', 'true');
                Object.assign(layer.style, {
                    position: 'absolute', left: '0', top: '0', width: `${bounds.width}px`,
                    pointerEvents: 'none', visibility: 'hidden', opacity: '1'
                });
                const copy = template.cloneNode(true);
                copy.removeAttribute('data-page-wipe-text');
                copy.removeAttribute('data-transition-row');
                const decoration = copy.querySelector('a[href^="mailto:"]');
                decoration.style.setProperty('visibility', 'visible', 'important');
                decoration.style.setProperty('-webkit-text-fill-color', 'transparent', 'important');
                decoration.style.setProperty('text-shadow', 'none', 'important');
                decoration.style.setProperty('text-decoration-color', paint.textDecorationColor, 'important');
                layer.append(copy);
                row.append(layer);
                const original = [...contact.getClientRects()];
                const drawn = [...decoration.getClientRects()];
                if (!original.length || original.length !== drawn.length || original.some((rect, index) =>
                    ['left', 'top', 'width', 'height'].some(key => Math.abs(rect[key] - drawn[index][key]) > 0.1))) {
                    layer.remove();
                    return null;
                }
                const property = 'text-decoration-color';
                const value = contact.style.getPropertyValue(property);
                const priority = contact.style.getPropertyPriority(property);
                registerCleanup(() => {
                    layer.remove();
                    if (value) contact.style.setProperty(property, value, priority);
                    else contact.style.removeProperty(property);
                });
                contact.style.setProperty(property, 'transparent', 'important');
                template.querySelector('a[href^="mailto:"]').style.setProperty(property, 'transparent', 'important');
                return layer;
            };
        });
    }
    frame.querySelectorAll('.about-chapter-content ul > li').forEach(item => {
        item.__prepareWipeDecoration = (_template, _bounds, registerCleanup, mount) => {
            const marker = getComputedStyle(item, '::before');
            const width = parseFloat(marker.width);
            const height = parseFloat(marker.height);
            if (!width || !height || marker.content === 'none' || marker.display === 'none') return null;
            const top = parseFloat(marker.top);
            const left = parseFloat(marker.left);
            const dot = document.createElement('span');
            dot.setAttribute('data-about-list-dot-structure', '');
            dot.setAttribute('aria-hidden', 'true');
            dot.inert = true;
            Object.assign(dot.style, {
                position: 'absolute',
                top: mount ? `${mount.top + (Number.isFinite(top) ? top : 0)}px` : marker.top,
                left: mount ? `${mount.left + (Number.isFinite(left) ? left : 0)}px` : marker.left,
                width: marker.width,
                height: marker.height,
                borderRadius: marker.borderRadius,
                backgroundColor: marker.backgroundColor,
                transform: marker.transform,
                opacity: marker.opacity,
                pointerEvents: 'none',
                visibility: 'visible'
            });
            (mount?.container || item).append(dot);
            registerCleanup(() => dot.remove());
            return dot;
        };
    });
    const mobile = window.matchMedia('(width < 48rem)');
    const shortViewport = window.siteShortViewport;
    const isDesktopShort = () => !mobile.matches && !!shortViewport?.isDesktop;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const paused = new Set(document.body.classList.contains('mobile-menu-open') ? ['menu'] : []);
    const listenerOptions = pageSignal ? { signal: pageSignal } : {};
    let currentLang = window.siteLanguage.about();
    let currentView = 'intro';
    let currentChapter = 0;
    let chapterOffset = 0;
    let operation = null;
    let wheelBurst = null;
    let hasWheeled = false;
    let readerSnapshot = { top: 0, anchor: null };

    function captureReaderReading() {
        if (!shortViewport || operation || paused.size) return;
        if (currentView === 'intro') {
            readerSnapshot = shortViewport.captureReadingAnchor(views[0], views[0].firstElementChild, shortViewport.active);
            return;
        }
        const top = shortViewport.active ? 0 : reader.getBoundingClientRect().top;
        const panel = mobile.matches ? chapterPanels.find(panel => panel.classList.contains('is-active')
            && panel.getBoundingClientRect().bottom > top) : activePanel();
        const container = panel?.querySelector('.about-chapter-content');
        readerSnapshot = shortViewport.captureReadingAnchor(reader, container, shortViewport.active);
    }

    const activeView = () => views.find(view => view.dataset.aboutView === currentView);
    const activePanel = () => chapterPanels.find(panel => panel.dataset.chapterLang === currentLang
        && Number(panel.dataset.aboutChapterPanel) === currentChapter);
    const activeButton = () => chapterButtons.find(button => button.dataset.chapterLang === currentLang
        && Number(button.dataset.aboutChapter) === currentChapter);
    const canInteract = () => !pageSignal?.aborted && !paused.size
        && !document.body.classList.contains('mobile-menu-open')
        && !document.body.classList.contains('page-loading')
        && !document.body.classList.contains('page-leaving');

    // ============================================================
    // state
    // ============================================================

    function syncState() {
        const readerLayout = currentView === 'details';
        frame.removeAttribute('data-page-wipe-inactive');
        const layout = readerLayout ? 'reader' : 'centered';
        const layoutChanged = frame.dataset.layout !== layout;
        frame.dataset.layout = layout;
        document.body.classList.add('layout-regions');
        document.body.classList.toggle('layout-regions-reader', readerLayout);
        document.body.classList.toggle('layout-regions-centered', !readerLayout);
        if (layoutChanged) shell.scrollTop = 0;
        views.forEach(view => {
            const active = view.dataset.aboutView === currentView;
            view.classList.toggle('is-active', active);
            view.toggleAttribute('data-mobile-page-fade', mobile.matches && active && view.dataset.aboutView === 'details');
        });
        viewButtons.forEach(button => {
            const active = button.dataset.aboutViewBtn === currentView;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', String(active));
        });
        descZh.style.display = currentLang === 'zh' ? 'block' : 'none';
        descZh.hidden = currentLang !== 'zh';
        descEn.style.display = currentLang === 'en' ? 'block' : 'none';
        descEn.hidden = currentLang !== 'en';
        document.documentElement.lang = currentLang === 'zh' ? 'zh-CN' : 'en';
        window.siteLanguage.sync(currentLang);
        navGroups.forEach(group => {
            const inactive = group.dataset.chapterNav !== currentLang;
            group.classList.toggle('hidden', inactive);
            group.hidden = inactive;
        });
        chapterPanels.forEach(panel => {
            const language = panel.dataset.chapterLang;
            const index = panel.dataset.aboutChapterPanel;
            const inactiveLang = language !== currentLang;
            panel.hidden = inactiveLang;
            panel.classList.toggle('is-active', !inactiveLang && (mobile.matches || panel === activePanel()));
            if (mobile.matches) panel.removeAttribute('role');
            else panel.setAttribute('role', 'tabpanel');
            panel.setAttribute('aria-labelledby', `about-${mobile.matches ? 'heading' : 'tab'}-${language}-${index}`);
        });
        chapterButtons.forEach(button => {
            const active = button === activeButton();
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-selected', String(active));
            button.tabIndex = !mobile.matches && button.dataset.chapterLang === currentLang ? 0 : -1;
        });
        chapterLabel.textContent = activeButton()?.dataset.title || '';
        chapterLabel.lang = currentLang === 'zh' ? 'zh-CN' : 'en';
        directory.inert = mobile.matches;
        reader.inert = false;
        reader.tabIndex = mobile.matches ? 0 : -1;
        views[0].tabIndex = mobile.matches ? 0 : -1;
    }

    function rowsForView(view) {
        if (!view) return [];
        if (view.matches('[data-transition-row]')) return [view];
        return Array.from(view.querySelectorAll('[data-transition-row]'));
    }

    // ============================================================
    // transitions
    // ============================================================

    function restoreStyles(op) {
        op.styles.forEach((style, element) => {
            element.style.opacity = style.opacity;
            element.style.translate = style.translate;
            if (style.motion === null) element.removeAttribute('data-transition-motion');
            else element.setAttribute('data-transition-motion', style.motion);
        });
        op.styles.clear();
    }

    function cancelTransition(returnFocus = false) {
        const op = operation;
        if (!op) return;
        op.controller.abort();
        restoreStyles(op);
        op.commit();
        operation = null;
        if (returnFocus === true && canInteract()) op.focus?.()?.focus({ preventScroll: true });
    }

    async function transition(op, targets, direction) {
        if (op.wipe) {
            const scope = typeof op.wipe === 'function' ? op.wipe() : activeView();
            const result = await window.transitionPageWipe(scope, direction, { signal: op.controller.signal });
            if (result.status === 'cancelled') op.controller.abort();
            return result;
        }
        targets.forEach(element => {
            if (!op.styles.has(element)) op.styles.set(element, {
                opacity: element.style.opacity, translate: element.style.translate,
                motion: element.getAttribute('data-transition-motion')
            });
            if (op.fade) element.dataset.transitionMotion = 'fade';
        });
        const options = { signal: op.controller.signal, offset: op.offset };
        if (op.fade) {
            const timing = getComputedStyle(document.documentElement).getPropertyValue('--hover-short').trim()
                .match(/^([\d.]+)(ms|s)\s+(.+)$/);
            options.duration = timing ? Number(timing[1]) * (timing[2] === 's' ? 1000 : 1) : undefined;
            options.easing = timing?.[3];
            options.gap = 0;
        }
        return window.transitionRows(targets, direction, options);
    }

    async function changeContent(commit, targets, focus, offset = 0, wipe = false) {
        let committed = false;
        const op = {
            controller: new AbortController(), styles: new Map(), fade: mobile.matches, offset, focus, wipe,
            commit() {
                if (committed) return;
                committed = true;
                commit();
                syncState();
            }
        };
        operation = op;
        const animate = !reducedMotion.matches && typeof window[op.wipe ? 'transitionPageWipe' : 'transitionRows'] === 'function';
        try {
            if (animate) {
                await transition(op, targets(), 'out');
                if (operation !== op || op.controller.signal.aborted) return;
            }
            op.commit();
            if (animate) {
                await transition(op, targets(), 'in');
            }
        } finally {
            if (operation === op) {
                op.controller.abort();
                restoreStyles(op);
                operation = null;
                if (canInteract()) focus?.()?.focus({ preventScroll: true });
            }
        }
    }

    // ============================================================
    // controls
    // ============================================================

    function showView(name) {
        if (!canInteract()) return;
        clearWheel();
        cancelTransition();
        if (name === currentView) return;
        changeContent(() => {
            currentView = name;
            readerSnapshot = { top: 0, anchor: null };
            if (shortViewport?.active) shortViewport.resetScroll();
        }, () => mobile.matches ? [activeView()] : rowsForView(activeView()), null, 0, true);
    }

    function showChapter(index) {
        if (mobile.matches || !canInteract()) return;
        cancelTransition();
        const total = chapterPanels.filter(panel => panel.dataset.chapterLang === currentLang).length;
        const nextChapter = Math.max(0, Math.min(index, total - 1));
        if (nextChapter === currentChapter) return;
        const offset = chapterOffset;
        changeContent(() => {
            currentChapter = nextChapter;
            reader.scrollTop = 0;
            readerSnapshot = { top: 0, anchor: null };
            if (shortViewport?.active) shortViewport.resetScroll();
            chapterOffset = 1 - chapterOffset;
        }, () => [...rowsForView(activePanel()), chapterLabel.closest('[data-transition-row]')],
         null, offset, () => reader);
    }

    function setLanguage() {
        if (!canInteract()) return;
        clearWheel();
        cancelTransition();
        const nextLang = currentLang === 'en' ? 'zh' : 'en';
        const entryURL = location.href;
        const focusInDirectory = directory.contains(document.activeElement);
        changeContent(() => {
            if (location.href !== entryURL) return;
            history.replaceState({ ...history.state, aboutLanguage: nextLang }, '', entryURL);
            window.siteLanguage.set(nextLang);
            currentLang = nextLang;
            reader.scrollTop = 0;
            directory.scrollTop = 0;
            views[0].scrollTop = 0;
            readerSnapshot = { top: 0, anchor: null };
            if (shortViewport?.active) shortViewport.resetScroll();
            else if (currentView === 'intro') shell.scrollTop = 0;
        }, () => mobile.matches ? [activeView()] : rowsForView(activeView()),
        focusInDirectory ? activeButton : null, 0, true);
    }

    langButtons.forEach(button => button.addEventListener('click', setLanguage, listenerOptions));
    viewButtons.forEach(button => button.addEventListener('click', () => showView(button.dataset.aboutViewBtn), listenerOptions));
    chapterButtons.forEach(button => button.addEventListener('click', () => {
        clearWheel();
        showChapter(Number(button.dataset.aboutChapter));
    }, listenerOptions));

    // ---- wheel ----

    const WHEEL_WINDOW_MS = 450;
    const WHEEL_THRESHOLD_PX = 17;

    function clearWheel() {
        wheelBurst = null;
    }

    function scrollableAncestors(target, direction) {
        for (let element = target; element && shell.contains(element); element = element.parentElement) {
            const max = element.scrollHeight - element.clientHeight;
            if (max > 1 && /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)) {
                if (direction < 0 ? element.scrollTop > 1 : max - element.scrollTop > 1) return true;
            }
            if (element === shell) break;
        }
        return false;
    }

    shell.addEventListener('wheel', event => {
        if (mobile.matches || isDesktopShort() || currentView !== 'details' || !canInteract() || operation) return;
        const target = event.target?.nodeType === 3 ? event.target.parentElement : event.target;
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
            || !event.cancelable || window.getSelection?.()?.isCollapsed === false) return;
        const chapterButton = target?.closest('button[data-about-chapter]');
        if (!(chapterButton && directory.contains(chapterButton)) && (target?.isContentEditable
            || target?.closest('a, button, input, textarea, select, summary, audio, video, iframe, [contenteditable], [role="button"], [role="slider"]'))) return;
        const scale = event.deltaMode === 1 ? parseFloat(getComputedStyle(target).lineHeight) || 16
            : event.deltaMode === 2 ? reader.clientHeight : 1;
        const x = event.deltaX * scale;
        const y = event.deltaY * scale;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !y) return;
        if (Math.abs(y) < Math.abs(x) * 1.25) { clearWheel(); return; }
        const total = chapterPanels.filter(panel => panel.dataset.chapterLang === currentLang).length;
        if (total <= 1) return;
        const direction = Math.sign(y);
        const now = performance.now();
        if (wheelBurst?.direction !== direction || now >= wheelBurst.expiresAt) {
            wheelBurst = { direction, total: 0, expiresAt: now + WHEEL_WINDOW_MS, canWrapBack: hasWheeled };
        }
        hasWheeled = true;
        if (scrollableAncestors(target, direction)) wheelBurst.blocked = true;
        if (wheelBurst.blocked) return;
        wheelBurst.total += Math.abs(y);
        if (wheelBurst.total < WHEEL_THRESHOLD_PX) return;
        let chapter = currentChapter + direction;
        if (chapter >= total) chapter = 0;
        else if (chapter < 0 && wheelBurst.canWrapBack) chapter = total - 1;
        clearWheel();
        if (chapter < 0) return;
        event.preventDefault();
        showChapter(chapter);
    }, { ...listenerOptions, passive: false });

    directory.addEventListener('keydown', event => {
        const button = event.target.closest('[data-about-chapter]');
        if (!button || mobile.matches || event.defaultPrevented) return;
        const buttons = chapterButtons.filter(item => item.dataset.chapterLang === currentLang);
        const index = buttons.indexOf(button);
        if (index < 0) return;
        let next;
        if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % buttons.length;
        else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index + buttons.length - 1) % buttons.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = buttons.length - 1;
        else return;
        window.finishPageEntrance?.();
        if (!canInteract()) return;
        event.preventDefault();
        buttons[next].focus({ preventScroll: true });
    }, listenerOptions);

    frame.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || !canInteract()) return;
        clearWheel();
        cancelTransition();
    }, listenerOptions);

    // ============================================================
    // lifecycle
    // ============================================================

    frame.closest('.site-main')?.addEventListener('site:page-interaction', event => {
        if (event.detail.signal !== pageSignal) return;
        if (event.detail.phase === 'pause') {
            paused.add(event.detail.reason);
            clearWheel();
            cancelTransition();
        } else paused.delete(event.detail.reason);
    }, listenerOptions);

    reader.addEventListener('scroll', () => {
        if (!shortViewport?.active && currentView === 'details') captureReaderReading();
    }, { ...listenerOptions, passive: true });
    views[0].addEventListener('scroll', () => {
        if (!shortViewport?.active && currentView === 'intro') captureReaderReading();
    }, { ...listenerOptions, passive: true });
    window.addEventListener('scroll', () => {
        if (shortViewport?.active) captureReaderReading();
    }, { ...listenerOptions, passive: true });
    shortViewport?.onChange(() => {
        clearWheel();
        cancelTransition();
        if (!mobile.matches && currentView === 'details') {
            const panel = readerSnapshot.anchor?.element.closest('[data-about-chapter-panel]');
            if (panel) currentChapter = Number(panel.dataset.aboutChapterPanel);
        }
        syncState();
        shortViewport.restoreReadingAnchor(currentView === 'intro' ? views[0] : reader, readerSnapshot, shortViewport.active);
        captureReaderReading();
    }, pageSignal);

    mobile.addEventListener('change', () => {
        clearWheel();
        cancelTransition();
        const focused = document.activeElement;
        syncState();
        if (!canInteract()) return;
        if (mobile.matches && directory.contains(focused)) reader.focus({ preventScroll: true });
        else if (!mobile.matches && reader.contains(focused) && !activePanel()?.contains(focused)) activeButton()?.focus({ preventScroll: true });
    }, listenerOptions);

    reducedMotion.addEventListener('change', () => {
        if (reducedMotion.matches) cancelTransition(true);
    }, listenerOptions);
    pageSignal?.addEventListener('abort', () => {
        clearWheel();
        cancelTransition();
    }, { once: true });

    document.addEventListener('site:reload-scroll-context', event => {
        const { phase, context } = event.detail;
        if (phase === 'save') context.about = { lang: currentLang, view: currentView, chapter: currentChapter };
        else if (context?.about) {
            clearWheel();
            cancelTransition();
            currentLang = window.siteLanguage.about();
            currentView = context.about.view === 'details' ? 'details' : 'intro';
            const total = chapterPanels.filter(panel => panel.dataset.chapterLang === currentLang).length;
            currentChapter = Math.max(0, Math.min(context.about.chapter, total - 1));
            syncState();
        }
    }, listenerOptions);

    shell.scrollTop = 0;
    syncState();
});
