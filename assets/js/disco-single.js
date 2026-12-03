(function () {
if (document.documentElement.hasAttribute('data-legacy-reading')) return;

// ============================================================
// desktop
// ============================================================
const desktop = window.matchMedia('(min-width: 48rem)');
const WHEEL_IDLE_MS = 450;
let initialized = false;

function init() {
    if (initialized || !desktop.matches) return;

    const root = document.querySelector('[data-single-desktop]');
    const viewToggle = root?.querySelector('[data-disco-view-toggle]');
    const infoLabel = viewToggle?.querySelector('.disco-view-option--details')?.textContent.trim();
    const views = root ? Array.from(root.querySelectorAll('[data-disco-view]')) : [];

    if (!root || !views.length) return;

    initialized = true;

    root.querySelectorAll('[data-disco-note-content] > *').forEach((element) => {
        if (element.tagName !== 'BR') element.setAttribute('data-transition-row', '');
    });

    let currentView = views.find(view => view.classList.contains('is-active'))?.getAttribute('data-disco-view') || 'details';
    const pageSignal = window.__pageAbort?.signal;
    const lifecycle = new AbortController();
    const signal = lifecycle.signal;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const shortViewport = window.siteShortViewport;
    const isShort = () => !!shortViewport?.isDesktop;
    const main = root.closest('.site-main');
    const frame = root.closest('.page-frame');
    const viewport = root.querySelector('[data-single-desktop-viewport]');
    const noteView = root.querySelector('[data-single-note]');
    const noteContent = root.querySelector('[data-disco-note-content]');
    const wheelScope = root.closest('.site-shell') || viewport;
    const slides = Array.from(root.querySelectorAll('[data-single-desktop-slide]'));
    const nav = root.querySelector('[data-single-desktop-nav]');
    const paused = new Set(document.body.classList.contains('mobile-menu-open') ? ['menu'] : []);
    let currentPage = 0;
    let operation = null;
    let wheelBurst = null;
    let wheelResumeAt = 0;
    let hasWheeled = false;
    let layoutFrame = null;
    let pendingLayout = false;
    let noteSnapshot = { top: 0, anchor: null };

    function captureNoteReading() {
        if (!desktop.matches || !noteView || !shortViewport || currentView !== 'notes') return;
        noteSnapshot = shortViewport.captureReadingAnchor(noteView, noteContent, isShort());
        frame.__singleNoteReading = {
            mobile: false, short: isShort(), top: noteSnapshot.top,
            index: noteSnapshot.anchor ? Array.from(noteContent.children).indexOf(noteSnapshot.anchor.element) : -1,
            relativeTop: noteSnapshot.anchor?.relativeTop
        };
    }

    function adoptMobileNote() {
        const saved = frame.__singleNoteReading;
        const mobileNote = frame.querySelector('[data-single-mobile-slide="note"]');
        if (!desktop.matches || !saved?.mobile || (!saved.short && !isShort()) || !mobileNote || mobileNote.hidden || !noteContent) return;
        currentView = 'notes';
        const element = noteContent.children[saved.index];
        noteSnapshot = { top: saved.top, anchor: element ? { element, relativeTop: saved.relativeTop } : null };
        render();
        shortViewport.restoreReadingAnchor(noteView, noteSnapshot, isShort());
        captureNoteReading();
    }
    const historyPath = window.location.pathname + window.location.search;
    const initialView = currentView;
    const historyStructure = JSON.stringify([
        slides.map(slide => slide.getAttribute('data-single-desktop-slide')),
        views.map(view => view.getAttribute('data-disco-view'))
    ]);

    function restoreHistoryView() {
        viewToggle?.removeAttribute('data-disco-roll-up');
        currentPage = 0;
        currentView = initialView;
        const entry = history.state?.discoSingle;
        const saved = entry?.path === historyPath ? entry.desktop : null;
        if (!saved || saved.structure !== historyStructure || !Number.isInteger(saved.page)
            || saved.page < 0 || saved.page >= slides.length
            || !['details', 'notes'].includes(saved.view)
            || !views.some(view => view.getAttribute('data-disco-view') === saved.view)) return;
        currentPage = saved.page;
        currentView = saved.view;
    }

    function saveHistoryView() {
        if (!desktop.matches || signal.aborted || pageSignal?.aborted
            || window.location.pathname + window.location.search !== historyPath) return;
        const entry = history.state?.discoSingle;
        try {
            history.replaceState({
                ...(history.state || {}),
                discoSingle: {
                    ...(entry?.path === historyPath ? entry : {}),
                    path: historyPath,
                    desktop: { page: currentPage, view: currentView, structure: historyStructure }
                }
            }, '', window.location.href);
        } catch (error) {
            console.warn('Single 视口历史状态保存失败:', error);
        }
    }

    function canInteract() {
        return desktop.matches && !signal.aborted && !paused.size && !pageSignal?.aborted
            && !document.body.classList.contains('mobile-menu-open')
            && !document.body.classList.contains('page-loading')
            && !document.body.classList.contains('page-leaving');
    }

    function render() {
        views.forEach(view => view.classList.toggle('is-active', view.getAttribute('data-disco-view') === currentView));
        slides.forEach((slide, index) => {
            const inactive = index !== currentPage;
            if (slide.dataset.singleDesktopSlide === 'tracks') {
                slide.hidden = false;
                slide.toggleAttribute('data-single-slide-inactive', inactive);
            } else {
                slide.hidden = inactive;
            }
            if (inactive || currentView !== 'details') slide.removeAttribute('data-track-pointer-focus');
        });
        viewToggle?.setAttribute('aria-pressed', currentView === 'notes' ? 'true' : 'false');
        viewToggle?.setAttribute('aria-label', currentView === 'notes' ? infoLabel : 'Artist Note');
        updateCapacity();
        if (!nav) return;
        nav.hidden = currentView === 'notes' || slides.length <= 1;
        nav.querySelectorAll('[data-single-desktop-page]').forEach((button) => {
            const active = Number(button.dataset.singleDesktopPage) === currentPage;
            button.classList.toggle('active', active);
            if (active) button.setAttribute('aria-current', 'page');
            else button.removeAttribute('aria-current');
        });
        nav.querySelector('.nav-prev').disabled = currentPage === 0;
        nav.querySelector('.nav-next').disabled = currentPage === slides.length - 1;
    }

    function cancelOperation() {
        const op = operation;
        if (!op) return;
        op.controller.abort();
        operation = null;
        if (wheelBurst?.blockedBy === op) {
            const resumeAt = wheelBurst.idleUntil;
            clearWheel();
            wheelResumeAt = resumeAt;
        }
        render();
    }

    async function transition(scope, direction, op) {
        if (reducedMotion.matches || typeof window.transitionPageWipe !== 'function') return;
        const result = await window.transitionPageWipe(scope, direction, { signal: op.controller.signal });
        if (result.status === 'cancelled') op.controller.abort();
    }

    async function switchContent(page, name = currentView) {
        if (!canInteract() || operation) return;
        const current = views.find(view => view.getAttribute('data-disco-view') === currentView);
        const next = views.find(view => view.getAttribute('data-disco-view') === name);
        const paging = name === currentView;
        if (!next || page < 0 || page >= slides.length || (paging && page === currentPage)) return;
        const outgoing = currentView === 'details' ? slides[currentPage] : current;
        const incoming = name === 'details' ? slides[page] : next;
        const op = { controller: new AbortController(), enteringInfo: !paging && name === 'details' };
        let completed = false;
        operation = op;
        try {
            await transition(outgoing, 'out', op);
            if (operation !== op || op.controller.signal.aborted) return;
            currentPage = page;
            currentView = name;
            if (!paging) {
                viewToggle?.toggleAttribute('data-disco-roll-up', name === 'details');
                op.viewCommitted = true;
            }
            render();
            saveHistoryView();
            if (isShort()) {
                noteSnapshot = { top: 0, anchor: null };
                shortViewport.resetScroll();
            } else if (paging) {
                slides[currentPage].scrollTop = 0;
            }
            await transition(incoming, 'in', op);
            completed = !op.controller.signal.aborted;
        } catch (error) {
            if (!op.controller.signal.aborted) console.error('Discography 视口切换失败:', error);
        } finally {
            if (operation === op) {
                cancelOperation();
                if (completed && op.toggleQueued) toggleView();
            }
            if (pendingLayout && !operation && !signal.aborted && !pageSignal?.aborted) {
                pendingLayout = false;
                scheduleLayout();
            }
        }
    }

    function clearWheel() {
        wheelBurst = null;
        wheelResumeAt = 0;
    }

    function scrollableAncestors(target, direction) {
        for (let element = target; element && wheelScope.contains(element); element = element.parentElement) {
            const max = element.scrollHeight - element.clientHeight;
            if (max > 1 && /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)) {
                if (direction < 0 ? element.scrollTop > 1 : max - element.scrollTop > 1) return true;
            }
            if (element === wheelScope) break;
        }
        return false;
    }

    if (viewport) wheelScope.addEventListener('wheel', (event) => {
        if (!canInteract() || currentView !== 'details' || isShort() || frame.hasAttribute('data-single-desktop-escape')) return;
        const target = event.target?.nodeType === 3 ? event.target.parentElement : event.target;
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
            || !event.cancelable || window.getSelection?.()?.isCollapsed === false) return;
        const button = target?.closest('button');
        const pagerButton = button && nav?.contains(button);
        if (!pagerButton && (target?.isContentEditable || target?.closest('a, button, input, textarea, select, summary, audio, video, iframe, [contenteditable], [role="button"]:not(.track-play-btn), [role="slider"]'))) return;
        const scale = event.deltaMode === 1 ? parseFloat(getComputedStyle(target).lineHeight) || 16
            : event.deltaMode === 2 ? viewport.clientHeight : 1;
        const x = event.deltaX * scale;
        const y = event.deltaY * scale;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !y) return;
        const now = performance.now();
        if (now < wheelResumeAt) return;
        const direction = Math.sign(y);
        if (Math.abs(y) < Math.abs(x) * 1.25) { clearWheel(); return; }
        if (operation) {
            if (operation.enteringInfo) wheelBurst = { blockedBy: operation, idleUntil: now + WHEEL_IDLE_MS };
            return;
        }
        if (slides.length <= 1) return;
        if (wheelBurst?.direction !== direction || now >= wheelBurst.expiresAt) {
            wheelBurst = { direction, total: 0, expiresAt: now + WHEEL_IDLE_MS, canWrapBack: hasWheeled };
        }
        hasWheeled = true;
        if (scrollableAncestors(target, direction)) wheelBurst.blocked = true;
        if (wheelBurst.blocked) return;
        wheelBurst.total += Math.abs(y);
        if (wheelBurst.total < 17) return;
        let page = currentPage + direction;
        if (page >= slides.length) page = 0;
        else if (page < 0 && wheelBurst.canWrapBack) page = slides.length - 1;
        if (page < 0) { clearWheel(); return; }
        clearWheel();
        event.preventDefault();
        switchContent(page);
    }, { passive: false, signal });

    function toggleView() {
        if (!canInteract()) return;
        if (operation) {
            if (operation.viewCommitted) operation.toggleQueued = true;
            return;
        }
        clearWheel();
        switchContent(currentPage, currentView === 'notes' ? 'details' : 'notes');
    }

    viewToggle?.addEventListener('click', toggleView, { signal });

    slides.filter(slide => slide.dataset.singleDesktopSlide === 'tracks').forEach(slide => {
        const tracks = slide.querySelectorAll('.track-play-btn[data-audio]');
        if (!tracks.length) return;
        slide.tabIndex = -1;
        tracks.forEach(track => {
            track.tabIndex = 0;
            track.setAttribute('role', 'button');
        });
    });

    viewport?.addEventListener('keydown', event => {
        if (event.defaultPrevented || (event.key !== 'Enter' && event.key !== ' ')) return;
        const track = event.target.closest('.track-play-btn[data-audio]');
        const slide = track?.closest('[data-single-desktop-slide="tracks"]');
        if (!slide || slide.hidden || slide.hasAttribute('data-single-slide-inactive') || currentView !== 'details' || !canInteract()) return;
        if (event.key === ' ' && slide.hasAttribute('data-track-pointer-focus')) return;
        event.preventDefault();
        if (!event.repeat) track.click();
    }, { signal });

    viewport?.addEventListener('click', event => {
        const track = event.target.closest('.track-play-btn[data-audio]');
        const slide = track?.closest('[data-single-desktop-slide="tracks"]');
        if (event.detail && slide && (document.activeElement === slide || document.activeElement === track)) {
            slide.setAttribute('data-track-pointer-focus', '');
        }
    }, { capture: true, signal });
    viewport?.addEventListener('focusout', event => {
        event.target.closest('[data-single-desktop-slide="tracks"]')?.removeAttribute('data-track-pointer-focus');
    }, { signal });

    nav?.addEventListener('click', (event) => {
        const button = event.target.closest('button');
        if (!button || !nav.contains(button) || button.disabled || currentView !== 'details') return;
        clearWheel();
        const page = button.hasAttribute('data-single-desktop-page') ? Number(button.dataset.singleDesktopPage)
            : currentPage + (button.classList.contains('nav-prev') ? -1 : 1);
        switchContent(page);
    }, { signal });

    function updateCapacity() {
        frame.removeAttribute('data-single-desktop-escape');
        if (!desktop.matches || isShort()) return;
        const active = views.find(view => view.getAttribute('data-disco-view') === currentView);
        const header = document.querySelector('.site-header');
        const top = header.getBoundingClientRect().height + parseFloat(getComputedStyle(header).marginBottom);
        const bottom = root.querySelector('footer').getBoundingClientRect().height;
        const room = frame.closest('.site-shell').clientHeight - 2 * Math.max(top, bottom);
        if (active.clientHeight < 48 || (currentView === 'details' && root.querySelector('[data-single-desktop-content]').scrollHeight > room + 1)) {
            frame.setAttribute('data-single-desktop-escape', '');
        }
    }

    function layout() {
        pendingLayout = false;
        cancelOperation();
        clearWheel();
        updateCapacity();
    }

    function scheduleLayout() {
        if (layoutFrame !== null || signal.aborted || pageSignal?.aborted) return;
        layoutFrame = requestAnimationFrame(() => {
            layoutFrame = null;
            if (signal.aborted || pageSignal?.aborted) {
                pendingLayout = false;
                return;
            }
            if (operation) {
                pendingLayout = true;
                return;
            }
            layout();
        });
    }

    const observer = new ResizeObserver(() => {
        scheduleLayout();
    });
    observer.observe(frame);
    noteView?.addEventListener('scroll', () => {
        if (!isShort()) captureNoteReading();
    }, { passive: true, signal });
    window.addEventListener('scroll', () => {
        if (desktop.matches && isShort() && currentView === 'notes') captureNoteReading();
    }, { passive: true, signal });
    shortViewport?.onChange(() => {
        clearWheel();
        cancelOperation();
        updateCapacity();
        adoptMobileNote();
        if (desktop.matches && currentView === 'notes' && noteView) {
            shortViewport.restoreReadingAnchor(noteView, noteSnapshot, isShort());
            captureNoteReading();
        }
    }, signal);
    desktop.addEventListener('change', layout, { signal });
    reducedMotion.addEventListener('change', cancelOperation, { signal });
    document.fonts?.addEventListener('loadingdone', updateCapacity, { signal });
    main?.addEventListener('site:page-interaction', (event) => {
        if (event.detail.signal !== pageSignal) return;
        if (event.detail.reason === 'history' && event.detail.phase === 'restore') {
            cancelOperation();
            restoreHistoryView();
            render();
            layout();
        } else if (event.detail.phase === 'pause') {
            paused.add(event.detail.reason);
            clearWheel();
            cancelOperation();
            event.detail.handled = true;
        } else paused.delete(event.detail.reason);
    }, { signal });
    pageSignal?.addEventListener('abort', () => {
        pendingLayout = false;
        clearWheel();
        cancelOperation();
        observer.disconnect();
        if (layoutFrame !== null) {
            cancelAnimationFrame(layoutFrame);
            layoutFrame = null;
        }
        lifecycle.abort();
    }, { once: true });
    restoreHistoryView();
    render();
    adoptMobileNote();
    layout();
}

window.pageReady(() => {
    if (desktop.matches) {
        init();
    } else {
        desktop.addEventListener('change', (event) => {
            if (event.matches) init();
        }, { signal: window.__pageAbort?.signal });
    }
});

})();
