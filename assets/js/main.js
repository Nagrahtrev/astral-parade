// ---- page transitions ----
(function () {

    const ROW_IN_MS = 420;
    const ROW_OUT_MS = 340;
    const ROW_GAP_MS = 120;
    const EXIT_FALLBACK_PAD_MS = 450;
    const PAGE_READY_CLEANUP_MS = 600;
    const ENTRY_FALLBACK_MS = 8000;
    const DEFAULT_MEDIA_WIPE_MS = 1000;
    const DEFAULT_STRUCTURE_IN_MS = 1500;
    if (document.documentElement.hasAttribute('data-legacy-reading')) {
        window.pageReady(initYoutubeFacade);
        return;
    }

    const mobilePage = window.matchMedia('(width < 48rem)');
    const desktopShortQuery = window.matchMedia('(min-width: 48rem) and (height < 42rem)');
    const mobileShortQuery = window.matchMedia('(width < 48rem) and (height < 30rem)');
    const headerNavSelector = '.site-header nav, #mobile-menu-dropdown :is(nav, [data-mobile-menu-home])';
    const backListSelector = '[data-blog-list-frame], [data-disco-list-frame]';
    const pagerWipeSelector = '.pager, .page-btn, .nav-btn, .pager-arrow, [data-single-desktop-nav], [data-single-mobile-nav], [data-disco-list-nav]';

    function readWipeTiming(style, name, fallbackDuration, fallbackEasing = 'ease') {
        const rawDuration = style.getPropertyValue(`--${name}-duration`).trim();
        const unit = rawDuration.match(/^\+?(?:\d*\.)?\d+(?:e[+-]?\d+)?(ms|s)$/i)?.[1].toLowerCase();
        const duration = unit ? parseFloat(rawDuration) * (unit === 's' ? 1000 : 1) : NaN;
        const rawEasing = style.getPropertyValue(`--${name}-easing`).trim();
        let easing = fallbackEasing;
        if (rawEasing) {
            try {
                easing = new KeyframeEffect(null, [], { easing: rawEasing }).getTiming().easing;
            } catch (error) { }
        }
        return {
            duration: Number.isFinite(duration) && duration <= (0x7fffffff - ENTRY_FALLBACK_MS) / 2
                ? duration : fallbackDuration,
            easing,
            fill: 'both'
        };
    }

    function readWipeTimings() {
        const style = getComputedStyle(document.documentElement);
        return {
            text: readWipeTiming(style, 'text-wipe', 1000),
            media: readWipeTiming(style, 'media-wipe', DEFAULT_MEDIA_WIPE_MS),
            pager: readWipeTiming(style, 'pager-wipe', 200, 'linear'),
            structure: {
                in: readWipeTiming(style, 'structure-fade-in', DEFAULT_STRUCTURE_IN_MS),
                out: readWipeTiming(style, 'structure-fade-out', 800)
            }
        };
    }

    function wipePhaseDuration(timings, direction, hasStructure = true) {
        return Math.max(timings.text.duration, timings.media.duration, timings.pager.duration,
            hasStructure ? timings.structure[direction].duration : 0);
    }

    function routePath(url) {
        return url.pathname.replace(/\/+$/, '') + url.search;
    }

    function isCurrentHeaderRoute(link, url) {
        return (link.closest(headerNavSelector) || link.matches('.site-header a:has(> .brand-name)'))
            && !url.hash && url.origin === location.origin
            && routePath(url) === routePath(location);
    }

    const restoredScroll = new WeakMap();

    function restoreScrollPosition(element, options) {
        const left = element.scrollLeft;
        const top = element.scrollTop;
        element.scrollTo(options);
        if (element.scrollLeft !== left || element.scrollTop !== top) {
            restoredScroll.set(element, [element.scrollLeft, element.scrollTop]);
        }
    }

    function captureReadingAnchor(scroller, container, fromDocument = false) {
        const owner = fromDocument ? document.scrollingElement : scroller;
        if (!owner || owner.scrollTop <= 0) return { top: 0, anchor: null };
        const topEdge = fromDocument ? 0 : scroller.getBoundingClientRect().top;
        const blocks = container ? Array.from(container.children).filter(child => child.offsetHeight > 0) : [];
        const target = blocks.find(child => child.getBoundingClientRect().bottom > topEdge);
        return {
            top: owner.scrollTop,
            anchor: target ? { element: target, relativeTop: target.getBoundingClientRect().top - topEdge } : null
        };
    }

    function restoreReadingAnchor(scroller, snapshot, toDocument = false) {
        if (!snapshot || snapshot.top <= 0) return;
        const owner = toDocument ? document.scrollingElement : scroller;
        if (!owner) return;
        const max = Math.max(0, owner.scrollHeight - owner.clientHeight);
        let destination = snapshot.top;
        if (snapshot.anchor?.element?.isConnected) {
            const topEdge = toDocument ? 0 : scroller.getBoundingClientRect().top;
            destination = owner.scrollTop + snapshot.anchor.element.getBoundingClientRect().top - topEdge - snapshot.anchor.relativeTop;
        }
        const clamped = Math.max(0, Math.min(max, destination));
        restoreScrollPosition(owner, { left: owner.scrollLeft, top: clamped, behavior: 'instant' });
        if (!toDocument && document.scrollingElement && document.scrollingElement.scrollTop !== 0) {
            restoreScrollPosition(document.scrollingElement, { left: 0, top: 0, behavior: 'instant' });
        }
    }

    const shortViewport = {
        desktop: desktopShortQuery,
        mobile: mobileShortQuery,
        get isDesktop() { return desktopShortQuery.matches; },
        get isMobile() { return mobileShortQuery.matches; },
        get active() { return desktopShortQuery.matches || mobileShortQuery.matches; },
        onChange(listener, signal) {
            desktopShortQuery.addEventListener('change', listener, signal ? { signal } : undefined);
            mobileShortQuery.addEventListener('change', listener, signal ? { signal } : undefined);
        },
        resetScroll() {
            if (document.scrollingElement) restoreScrollPosition(document.scrollingElement, { left: 0, top: 0, behavior: 'instant' });
            else window.scrollTo(0, 0);
        },
        captureReadingAnchor,
        restoreReadingAnchor
    };
    window.siteShortViewport = shortViewport;

    const SPA_TRANSIENT_CLASSES = new Set([
        'page-loading',
        'page-leaving',
        'page-transition-ready',
        'mobile-menu-open',
        'overflow-hidden'
    ]);

    function isLangSwitchPath(pathname) {
        return /^\/(?:about|privacy(?:\/zh)?)\/?$/.test(pathname);
    }

    function pageFadeTarget(main, mobileOnly = true) {
        if (mobileOnly && !mobilePage.matches) return null;
        return main?.querySelector('[data-blog-list-scroll], [data-blog-single-frame] [data-article-shell], [data-mobile-page-fade]');
    }

    function menuFadeTarget(main, mobileOnly = true) {
        if (mobileOnly && !mobilePage.matches) return null;
        return pageFadeTarget(main, false) || main?.querySelector('[data-404-wipe], [data-about-view].is-active');
    }

    const SPA_HEAD_SELECTORS = [
        'meta[name="description"]',
        'link[rel="canonical"]',
        'meta[property^="og:"]',
        'meta[name^="twitter:"]',
        'meta[name="robots"]',
        'link[rel="alternate"][hreflang]',
        'link[rel="alternate"][type="application/rss+xml"]',
        'link[rel="sitemap"]',
        'script[type="application/ld+json"]'
    ].join(',');

    function syncPageHead(nextDocument) {
        document.title = window.formatPageTitle
            ? window.formatPageTitle(nextDocument.title)
            : nextDocument.title;
        document.head.querySelectorAll(SPA_HEAD_SELECTORS).forEach((node) => node.remove());
        nextDocument.head.querySelectorAll(SPA_HEAD_SELECTORS).forEach((node) => {
            document.head.appendChild(node.cloneNode(true));
        });
    }

    function syncPageHeader(nextDocument) {
        const nextRight = nextDocument.querySelector('[data-header-right]');
        const right = document.querySelector('[data-header-right]');
        if (nextRight && right) right.innerHTML = nextRight.innerHTML;

        const nextMobileNav = nextDocument.querySelector('[data-mobile-nav]');
        const mobileNav = document.querySelector('[data-mobile-nav]');
        if (nextMobileNav && mobileNav) mobileNav.innerHTML = nextMobileNav.innerHTML;

        window.refreshMobileNav?.();
    }

    const paginationStateAttributes = new Set(['data-pagination-visible', 'data-pagination-flow', 'data-pagination-persist', 'inert']);

    function adoptPagination(previous) {
        const next = document.querySelector('.site-main [data-disco-pagination]');
        if (!previous || !next) return;
        Array.from(previous.attributes).forEach((attribute) => {
            if (!paginationStateAttributes.has(attribute.name)) previous.removeAttribute(attribute.name);
        });
        Array.from(next.attributes).forEach((attribute) => {
            if (!paginationStateAttributes.has(attribute.name)) previous.setAttribute(attribute.name, attribute.value);
        });
        next.replaceWith(previous);
    }

    function notifyPageInteraction(reason, phase, signal = window.__pageAbort?.signal) {
        const detail = { reason, phase, signal, handled: false };
        document.querySelector('.site-main')?.dispatchEvent(new CustomEvent('site:page-interaction', { detail }));
        return detail;
    }

    function resetMobileMenu() {
        const body = document.body;
        const menu = document.getElementById('mobile-menu-dropdown');
        const main = document.querySelector('.site-main');

        body.classList.remove('mobile-menu-open', 'overflow-hidden');

        if (menu) {
            menu.classList.remove('is-open');
            menu.removeAttribute('data-menu-links-visible');
            menu.setAttribute('aria-hidden', 'true');
            menu.inert = true;
            menu.setAttribute('inert', '');
        }

        if (main) main.inert = false;
        const targets = Array.from(main?.querySelectorAll('[data-transition-row], [data-transition-fade]') || []);
        if (main?.matches('[data-transition-row], [data-transition-fade]')) targets.push(main);
        const pageFade = menuFadeTarget(main, false);
        if (pageFade) targets.push(pageFade);
        targets.push(...(menu?.querySelectorAll('.mobile-menu-link') || []));
        targets.forEach((element) => {
            element.style.opacity = '';
            element.style.translate = '';
        });
    }

    function runPageScripts(container, signal) {
        document.querySelectorAll('script[data-spa-page-script]').forEach((script) => script.remove());

        const scripts = Array.from(container.querySelectorAll('script'));
        scripts.forEach((script) => script.remove());

        return scripts.reduce((chain, source) => chain.then(() => new Promise((resolve, reject) => {
            if (signal?.aborted) {
                resolve();
                return;
            }
            const type = source.getAttribute('type') || '';
            const sourceSrc = source.getAttribute('src');
            if (type && type !== 'module' && !/javascript|ecmascript/i.test(type)) {
                resolve();
                return;
            }

            const script = document.createElement('script');
            Array.from(source.attributes).forEach((attribute) => {
                if (attribute.name === 'defer' || attribute.name === 'async') return;
                script.setAttribute(attribute.name, attribute.value);
            });
            script.async = false;
            script.dataset.spaPageScript = 'true';
            const done = (error) => {
                script.removeEventListener('load', loaded);
                script.removeEventListener('error', failed);
                signal?.removeEventListener('abort', aborted);
                if (error) reject(error);
                else resolve();
            };
            const loaded = () => done();
            const failed = () => done(new Error(`Page script failed to load: ${script.src}`));
            const aborted = () => {
                script.remove();
                done();
            };

            if (sourceSrc) {
                script.addEventListener('load', loaded, { once: true });
                script.addEventListener('error', failed, { once: true });
                signal?.addEventListener('abort', aborted, { once: true });
            } else {
                script.textContent = source.textContent;
            }

            try {
                document.body.appendChild(script);
            } catch (cause) {
                done(new Error(`Page script failed to insert: ${sourceSrc ? script.src : '(inline)'}`, { cause }));
                return;
            }

            if (!sourceSrc) done();
        })), Promise.resolve());
    }

    function initPageTransitions() {
        const body = document.body;
        const mainContent = document.querySelector('.site-main');
        if (!mainContent) return;
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

        if ('scrollRestoration' in history) {
            history.scrollRestoration = 'manual';
        }

        const rawDuration = getComputedStyle(document.documentElement)
            .getPropertyValue('--hover-short')
            .trim();
        const durationMatch = rawDuration.match(/([\d.]+)\s*(ms|s)/);
        const exitDuration = durationMatch
            ? (durationMatch[2] === 's' ? parseFloat(durationMatch[1]) * 1000 : parseFloat(durationMatch[1]))
            : 300;

        let leaving = false;
        let exitTimer = null;
        let enterTimer = null;
        let loadedPagePath = routePath(window.location);
        let initializingPage = false;
        let navigation = null;
        let exitCompletion = null;
        let loadController = null;
        let gapTimer = null;
        let finishGap = null;
        let pendingState = null;
        let cancelPageWipe = null;
        let documentEntry = null;
        const entryFooter = 'footer[data-layout-controls]';
        const pageFrames = new Set();

        function queuePageFrame(callback) {
            const scope = window.__pageAbort?.signal;
            const frame = requestAnimationFrame(() => {
                if (!pageFrames.delete(frame)) return;
                if (scope?.aborted || scope !== window.__pageAbort?.signal) return;
                callback();
            });
            pageFrames.add(frame);
        }

        function clearPageFrames() {
            pageFrames.forEach((frame) => cancelAnimationFrame(frame));
            pageFrames.clear();
        }

        function skipGap() {
            clearTimeout(gapTimer);
            gapTimer = null;
            finishGap?.();
            finishGap = null;
        }

        function applyPendingState() {
            const state = pendingState;
            if (!state) return;
            if (state.signal?.aborted || state.signal !== window.__pageAbort?.signal) {
                pendingState = null;
                return;
            }
            state.switches.splice(0).forEach((switchState) => switchState());
            pendingState = null;
        }

        window.queuePageStateSwitch = (callback) => {
            if (typeof callback !== 'function') return;
            if (pendingState && pendingState.signal === window.__pageAbort?.signal && !pendingState.signal?.aborted) {
                pendingState.switches.push(callback);
            } else {
                callback();
            }
        };

        function clearPaginationPersist() {
            mainContent.querySelectorAll('[data-pagination-persist]').forEach((element) => element.removeAttribute('data-pagination-persist'));
        }

        function paginationHandoff(url) {
            if (!mobilePage.matches || url.origin !== window.location.origin || body.classList.contains('mobile-menu-open')) return false;
            const path = url.pathname.replace(/\/+$/, '');
            if (mainContent.querySelector('[data-disco-list-frame]')) return path.startsWith('/discography/');
            return !!mainContent.querySelector('[data-single-mobile-frame]') && path === '/discography';
        }

        function clearEntrance() {
            const wasLoading = body.classList.contains('page-loading');
            clearPaginationPersist();
            clearTimeout(enterTimer);
            enterTimer = null;
            body.classList.remove('page-loading', 'page-transition-ready');
            body.removeAttribute('data-preserve-lang-switch');
            body.removeAttribute('data-preserve-back');
            if (documentEntry) {
                documentEntry.abort();
                documentEntry = null;
            }
            if (body.hasAttribute('data-document-entry')) {
                body.removeAttribute('data-document-entry');
                mainContent.querySelectorAll('[data-entry-content]').forEach(element => element.removeAttribute('data-entry-content'));
                body.dispatchEvent(new Event('site:document-entry-settled'));
            }
            cancelPageWipe?.();
            mainContent.querySelectorAll('[data-404-wipe-shown]').forEach(element => element.removeAttribute('data-404-wipe-shown'));
            mainContent.querySelector('[data-blog-page-wipe]')?.removeAttribute('data-blog-wipe-shown');
            mainContent.querySelector('[data-blog-page-wipe]')?.removeAttribute('data-blog-wipe-local');
            mainContent.querySelector('[data-blog-page-wipe]')?.removeAttribute('data-blog-wipe-content-only');
            mainContent.querySelector('[data-single-page-wipe]')?.removeAttribute('data-single-wipe-shown');
            mainContent.querySelector('[data-page-wipe]')?.removeAttribute('data-page-wipe-shown');
            document.querySelectorAll('.header-entering, .nav-entering').forEach((element) => {
                element.classList.remove('header-entering', 'nav-entering');
            });
            if (wasLoading) document.dispatchEvent(new Event('site:entrance-settled'));
        }

        mainContent.addEventListener('site:page-interaction', (event) => {
            if (event.detail.reason !== 'menu' || event.detail.phase !== 'pause') return;
            if (event.detail.signal !== window.__pageAbort?.signal || event.detail.signal?.aborted) return;
            clearPageFrames();
            applyPendingState();
            clearEntrance();
        });

        function recoverNavigation(op, error) {
            if (navigation !== op) return;
            exitCompletion?.cancel();
            loadController?.abort();
            clearPageFrames();
            skipGap();
            applyPendingState();
            clearEntrance();
            body.classList.remove('page-leaving');
            const focusInside = document.getElementById('mobile-menu-dropdown')?.contains(document.activeElement);
            resetMobileMenu();
            navigation = null;
            leaving = false;
            notifyPageInteraction('menu', 'resume');
            notifyPageInteraction('route', 'resume');
            if (focusInside) document.getElementById('mobile-menu-btn')?.focus({ preventScroll: true });
            if (error) console.error('页面导航失败:', error);
        }

        function isVisible(element) {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
        }

        function getSequenceOrder(element) {
            const sequence = element.closest('[data-transition-sequence]');
            if (!sequence) return null;

            const sequenceRows = Array.from(sequence.querySelectorAll('[data-transition-row]'))
                .filter(isVisible);

            const index = sequenceRows.indexOf(element);
            return index >= 0 ? index : null;
        }

        function collectRows() {
            document.querySelectorAll('.about-chapter-content > *, [data-single-desktop] [data-disco-note-content] > *').forEach((element) => {
                if (element.tagName !== 'BR') element.setAttribute('data-transition-row', '');
            });

            let elements = Array.from(document.querySelectorAll('[data-transition-row]'))
                .filter(element => !element.closest('[data-blog-page-wipe]:not([data-blog-wipe-local]), [data-single-page-wipe], [data-page-wipe]:not([data-page-wipe-inactive])')).filter(isVisible);

            if (!elements.length) {
                const fades = Array.from(document.querySelectorAll('[data-transition-fade]')).filter(isVisible);
                if (!fades.length && !pageWipeSurface()) {
                    mainContent.setAttribute('data-transition-row', '');
                    elements = [mainContent];
                }
            }

            const groups = [];

            elements.forEach((element) => {
                const top = Math.round(element.getBoundingClientRect().top / 4) * 4;
                let group = groups.find((item) => Math.abs(item.top - top) <= 4);

                if (!group) {
                    group = { top, elements: [] };
                    groups.push(group);
                }

                group.elements.push(element);
            });

            groups.sort((a, b) => a.top - b.top);

            groups.forEach((group, index) => {
                group.elements.forEach((element) => {
                    const explicitOrder = element.getAttribute('data-row-order');
                    const sequenceOrder = getSequenceOrder(element);
                    const rowNumber = explicitOrder !== null
                        ? Number(explicitOrder)
                        : sequenceOrder !== null
                            ? sequenceOrder
                            : index;
                    const odd = rowNumber % 2 === 0;

                    element.classList.toggle('row-odd', odd);
                    element.classList.toggle('row-even', !odd);
                });
            });

            return groups.flatMap((group) => group.elements);
        }

        function updateCenteredOverflow() {
            if (body.classList.contains('page-leaving')) return;
            mainContent.querySelectorAll('[data-centered-viewport]').forEach((viewport) => {
                const content = viewport.firstElementChild;
                if (content) content.style.transform = '';
                viewport.removeAttribute('tabindex');
                if (!content) return;
                const bounds = viewport.getBoundingClientRect();
                const rect = content.getBoundingClientRect();
                if (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1) {
                    content.style.transform = 'none';
                    if (viewport.scrollHeight > viewport.clientHeight + 1) viewport.tabIndex = 0;
                }
            });
        }

        const actionSelector = 'a[href], button, input:not([type="hidden"]), select, textarea, label, summary, [role="button"], [role="link"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [role="combobox"], [data-back], .inline-audio-progress-container';
        const pressSelector = 'input[type="range"], #player-progress-container, .inline-audio-progress-container';

        function finishPageEntrance() {
            if (!body.classList.contains('page-loading') || body.classList.contains('page-leaving')) return false;
            clearEntrance();
            return true;
        }

        function onEntranceAction(event) {
            if (!body.classList.contains('page-loading') || body.classList.contains('page-leaving')
                || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
            const path = event.composedPath();
            if (path.some(node => node.matches?.('[inert], [aria-disabled="true"], :disabled'))) return;
            const control = path.find(node => node.matches?.(actionSelector));
            if (!control || control.matches('a[href], [role="link"], [data-back], #mobile-menu-btn, [data-privacy-lang]')) return;
            if (event.type === 'keydown') {
                const activation = ['Enter', ' '].includes(event.key) && control.matches('[role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"]')
                    && !control.matches('button, input');
                const adjustment = ['ArrowLeft', 'ArrowRight'].includes(event.key) && control.matches(pressSelector);
                if (!activation && !adjustment) return;
            } else if (event.type === 'input') {
                if (!control.matches('input, select, textarea')) return;
            } else if (event.type !== 'click') {
                if (!control.matches(pressSelector) || (event.type === 'mousedown' && event.button !== 0)
                    || (event.type === 'touchstart' && event.touches.length !== 1)) return;
            } else if (event.button !== 0 || (control.matches('label') && (!control.control || control.control.disabled))) return;
            finishPageEntrance();
        }

        for (const type of ['click', 'keydown', 'mousedown', 'touchstart', 'input']) {
            window.addEventListener(type, onEntranceAction, { capture: true, passive: true });
        }

        function watchEntranceScroll(signal, finish) {
            const owners = [document.scrollingElement, mainContent.closest('.site-shell'), mainContent,
            ...mainContent.querySelectorAll('[data-reader-scroll], [data-article-scroll], [data-blog-list-scroll], [data-single-desktop-slide], [data-single-mobile-main], [data-single-mobile-slide], [data-single-mobile-scroll], [data-single-mobile-note-scroll], [data-page-wipe-content], [data-disco-list-viewport], [data-prose-table-scroll], [data-reader-code-scroll], .mermaid, pre')];
            const positions = new Map(owners.filter(Boolean).map(owner => [owner, [owner.scrollLeft, owner.scrollTop]]));
            window.addEventListener('scroll', event => {
                const owner = event.target === document ? document.scrollingElement : event.target;
                const previous = positions.get(owner);
                if (!previous) return;
                const { scrollLeft, scrollTop } = owner;
                const restored = restoredScroll.get(owner);
                restoredScroll.delete(owner);
                if (scrollLeft === previous[0] && scrollTop === previous[1]) return;
                if (restored && scrollLeft === restored[0] && scrollTop === restored[1]) {
                    positions.set(owner, restored);
                    return;
                }
                finish();
            }, { capture: true, passive: true, signal });
        }

        window.addEventListener('resize', updateCenteredOverflow, { passive: true });

        // ---- 页面扫描 ----

        function pageWipeSurface() {
            return mainContent.querySelector('[data-404-wipe], [data-blog-page-wipe]:not([data-blog-wipe-local]), [data-single-page-wipe], [data-page-wipe]:not([data-page-wipe-inactive])');
        }

        function animatePageWipe(direction, options = {}) {
            if (options.signal?.aborted) return Promise.resolve({ status: 'cancelled' });
            cancelPageWipe?.();
            const local = !!options.scope;
            const menu = options.menu === true;
            const entryFrame = options.entryPhase === 'frame';
            const entryContent = options.entryPhase === 'content';
            const entrySync = options.entryPhase === 'sync';
            const pageSurface = options.scope || pageWipeSurface();
            const surface = pageSurface || (options.entryPhase ? mainContent : null);
            if (!surface || reducedMotion.matches) return Promise.resolve({ status: 'completed' });
            const timings = options.timings ?? readWipeTimings();
            const blog = surface.hasAttribute('data-blog-page-wipe');
            const single = !!surface.closest('[data-single-page-wipe]');
            const batch = !!surface.closest('[data-page-wipe]');
            const reading = batch && !!surface.closest('[data-article-frame], [data-about-frame]');
            const prosePage = reading && !!surface.closest('[data-article-frame]');
            const inPlace = blog || single || batch || menu;
            const localAttribute = menu ? 'data-menu-wipe-active' : single ? 'data-single-wipe-local' : 'data-page-wipe-local';
            const shownAttribute = blog ? 'data-blog-wipe-shown' : single ? 'data-single-wipe-shown'
                : batch ? 'data-page-wipe-shown' : 'data-404-wipe-shown';
            const footer = entryContent || local || (blog && surface.hasAttribute('data-blog-wipe-content-only'))
                ? null : mainContent.querySelector(blog ? '[data-blog-footer]' : single
                    ? (mobilePage.matches ? '[data-single-mobile-footer]' : '[data-single-desktop] [data-single-wipe-footer]')
                    : batch ? '[data-page-wipe-footer]' : '[data-404-wipe-footer]');
            const incoming = direction === 'in';
            const menuPlayback = options.menuPlayback;
            const lineTopMarginRatio = 0.04;
            const lineBottomMarginRatio = incoming ? 0.02 : lineTopMarginRatio;
            const pauseBlogPreview = blog && incoming;
            const lifecycle = new AbortController();
            const signal = lifecycle.signal;
            const pageSignal = window.__pageAbort?.signal;
            const masks = [];
            const scanBounds = new Map();
            const footerStyles = new Map();
            const blockStyles = new Map();
            const directTargets = new Set();
            const elementTargets = new Set();
            const mediaTargets = new Set();
            const pagerMasks = new Set();
            const animations = [];
            const figureRestores = [];
            const textPainters = [];
            const stripeTargets = [];
            const structureTargets = [];
            const structurePainters = [];
            let stripeFrame = null;
            let fontWaitTimer;
            let resizeObserver = null;
            let previewObserver = null;
            let complete;
            let settled = false;
            let batchPaused = false;
            const finished = new Promise(resolve => { complete = resolve; });

            function settle(status) {
                if (settled) return;
                settled = true;
                if (menuPlayback) {
                    menuPlayback.onTargetChange = null;
                    menuPlayback.reversed = menuPlayback.isReversed();
                }
                clearTimeout(fontWaitTimer);
                lifecycle.abort();
                resizeObserver?.disconnect();
                previewObserver?.disconnect();
                if (stripeFrame !== null) cancelAnimationFrame(stripeFrame);
                animations.forEach(animation => animation.cancel());
                masks.forEach(mask => mask.remove());
                blockStyles.forEach((style, element) => {
                    if (menu) {
                        const { transition, ...rest } = style;
                        Object.assign(element.style, rest);
                        element.getBoundingClientRect();
                        element.style.transition = transition;
                    } else Object.assign(element.style, style);
                });
                footerStyles.forEach((style, element) => Object.assign(element.style, style));
                figureRestores.reverse().forEach(restore => restore());
                if (local) surface.removeAttribute(localAttribute);
                if (options.takeover) surface.removeAttribute('data-page-wipe-takeover');
                if (!entryFrame && pageSurface && !local && incoming && body.classList.contains('page-loading')) {
                    surface.setAttribute(shownAttribute, '');
                    if (!inPlace) footer?.setAttribute(shownAttribute, '');
                }
                if ((!entryFrame && single && !local) || batchPaused || pauseBlogPreview) notifyPageInteraction('page-wipe', 'resume', pageSignal);
                if (cancelPageWipe === settle) cancelPageWipe = null;
                complete({ status: status === 'completed' ? 'completed' : 'cancelled' });
            }

            cancelPageWipe = settle;
            if (options.exclude) surface.querySelectorAll(options.exclude).forEach(element => {
                blockStyles.set(element, { visibility: element.style.visibility });
                element.style.visibility = 'visible';
            });
            if (local) surface.setAttribute(localAttribute, '');
            if (menu) surface.removeAttribute('data-menu-links-visible');
            if (options.takeover) surface.setAttribute('data-page-wipe-takeover', '');
            if ((!entryFrame && single && !local) || pauseBlogPreview) notifyPageInteraction('page-wipe', 'pause', pageSignal);
            window.addEventListener('resize', settle, { signal });
            reducedMotion.addEventListener('change', settle, { signal });
            pageSignal?.addEventListener('abort', settle, { once: true, signal });
            options.signal?.addEventListener('abort', settle, { once: true, signal });
            if (menuPlayback) menuPlayback.onTargetChange = () => {
                if (menuPlayback.isReversed()) settle('completed');
            };
            const pageEntrance = incoming && !local && !options.takeover && body.classList.contains('page-loading');
            if (pageEntrance && !options.entryPhase) watchEntranceScroll(signal, clearEntrance);
            if (pageSignal?.aborted) settle();
            if (local && incoming) surface.getBoundingClientRect();
            const ready = incoming ? document.fonts?.ready : null;
            if (!settled && ready && options.fontWaitTimeout) {
                fontWaitTimer = setTimeout(settle, options.fontWaitTimeout);
            }
            Promise.resolve(ready).then(async () => {
                if (settled) return;
                clearTimeout(fontWaitTimer);
                fontWaitTimer = undefined;
                if (!entryFrame && batch && !local) {
                    if (incoming) await new Promise(resolve => requestAnimationFrame(resolve));
                    if (settled) return;
                    batchPaused = true;
                    notifyPageInteraction('page-wipe', 'pause', pageSignal);
                }
                const origin = surface.getBoundingClientRect();
                const range = document.createRange();
                const scroller = blog ? surface.querySelector('[data-blog-list-scroll]') : null;
                const viewport = scroller?.getBoundingClientRect();
                if (!pageEntrance && blog && incoming) {
                    const scrollTop = scroller.scrollTop;
                    scroller.addEventListener('scroll', () => {
                        if (scroller.scrollTop !== scrollTop) settle();
                    }, { passive: true, signal });
                }
                if (!pageEntrance && !entryFrame && (single || batch) && (incoming || prosePage)) {
                    const owners = [surface, ...surface.querySelectorAll('[data-reader-scroll], [data-article-scroll], [data-single-desktop-slide], [data-single-mobile-main], [data-single-mobile-slide], [data-single-mobile-scroll], [data-single-mobile-note-scroll], [data-page-wipe-content], [data-disco-list-viewport]')];
                    if (prosePage) owners.push(...surface.querySelectorAll('[data-prose-table-scroll], [data-reader-code-scroll], .mermaid'));
                    if (batch) owners.push(surface.closest('.site-shell'));
                    if (shortViewport.active && document.scrollingElement) owners.push(document.scrollingElement);
                    const positions = new Map(owners.filter(Boolean).map(owner => [owner, { top: owner.scrollTop, left: owner.scrollLeft }]));
                    (batch || shortViewport.active ? window : surface).addEventListener('scroll', event => {
                        const owner = event.target === document ? document.scrollingElement : event.target;
                        const position = positions.get(owner);
                        if (position && (position.top !== owner.scrollTop || (prosePage && position.left !== owner.scrollLeft))) settle();
                    }, { capture: true, passive: true, signal });
                }
                const blocks = menu ? Array.from(surface.querySelectorAll('.mobile-menu-link, [data-mobile-menu-home]')) : blog
                    ? Array.from(surface.querySelectorAll('[data-blog-wipe-text], [data-blog-filter-title], [data-blog-filter-options] a'))
                    : single ? Array.from(surface.querySelectorAll('[data-single-wipe-text], [data-single-wipe-element], [data-single-wipe-media], [data-single-wipe-prose] > *, [data-single-mobile-heading]'))
                        : batch ? Array.from(surface.querySelectorAll('[data-page-wipe-text], [data-page-wipe-element], [data-page-wipe-prose] > *, .toc a'))
                            : Array.from(surface.children);
                const clipOwners = new Map();
                function groupTextRows(rects, lineHeight) {
                    const groups = [];
                    rects.sort((a, b) => a.top - b.top).forEach(rect => {
                        const last = groups[groups.length - 1];
                        if (last && Math.abs((rect.top + rect.bottom - last.top - last.bottom) / 2)
                            < Math.max(lineHeight, rect.height, last.height) / 2) {
                            last.top = Math.min(last.top, rect.top);
                            last.bottom = Math.max(last.bottom, rect.bottom);
                            last.height = last.bottom - last.top;
                        } else {
                            groups.push({ top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height });
                        }
                    });
                    return groups;
                }
                function measureCodeRows(element, clip) {
                    const rects = [];
                    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
                    let node;
                    while ((node = walker.nextNode())) {
                        if (!node.textContent.trim()) continue;
                        const bounds = node.parentElement.getBoundingClientRect();
                        if (bounds.bottom <= clip.top || bounds.top >= clip.bottom) continue;
                        range.selectNodeContents(node);
                        rects.push(...Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0));
                    }
                    return groupTextRows(rects, parseFloat(getComputedStyle(element).lineHeight) || 0);
                }
                function prepareNativeText(element, unit, bounds, clip) {
                    const saved = ['clip-path', 'visibility'].map(property => ({
                        property, value: element.style.getPropertyValue(property), priority: element.style.getPropertyPriority(property)
                    }));
                    figureRestores.push(() => saved.forEach(({ property, value, priority }) => {
                        if (value) element.style.setProperty(property, value, priority);
                        else element.style.removeProperty(property);
                    }));
                    if (!CSS.supports('clip-path', 'polygon(0px 0px, 1px 0px, 1px 1px)') || getComputedStyle(element).clipPath !== 'none') {
                        console.warn('Component Wipe：文字裁切不可用或已有自定义裁切，保留原文字。', element);
                        element.style.setProperty('visibility', 'visible', 'important');
                        return;
                    }
                    prepareTextDecorations(unit);
                    const rows = groupTextRows(unit.rects(range), parseFloat(getComputedStyle(element).lineHeight) || 0)
                        .filter(row => row.bottom > clip.top && row.top < clip.bottom);
                    const lines = rows.map(row => ({
                        top: row.top - bounds.top - row.height * lineTopMarginRatio,
                        bottom: row.bottom - bounds.top + row.height * lineBottomMarginRatio
                    }));
                    if (unit.type === 'list' && rows.length) {
                        const item = element.closest('li');
                        const first = rows[0];
                        if (item && !firstListLines.has(item)) firstListLines.set(item, {
                            top: first.top - first.height * lineTopMarginRatio, bottom: first.bottom + first.height * lineTopMarginRatio
                        });
                    }
                    const gutter = parseFloat(getComputedStyle(element).fontSize) || 14;
                    const right = Math.max(element.scrollWidth, bounds.width) + gutter;
                    const paint = progress => {
                        const points = [];
                        const point = (x, y) => `${x.toFixed(3)}px ${y.toFixed(3)}px`;
                        lines.forEach(line => {
                            const edge = line.top + (line.bottom - line.top) * progress;
                            const top = incoming ? line.top : edge;
                            const bottom = incoming ? edge : line.bottom;
                            points.push(point(-gutter, top), point(right, top), point(right, bottom), point(-gutter, bottom));
                        });
                        element.style.setProperty('clip-path', points.length ? `polygon(${points.join(', ')})` : 'polygon(0px 0px, 0px 0px, 0px 0px)', 'important');
                    };
                    paint(0);
                    element.style.setProperty('visibility', 'visible', 'important');
                    textPainters.push(paint);
                }
                function prepareTextDecorations(unit) {
                    if (unit?.prepareDecorations) {
                        structureTargets.push(...unit.prepareDecorations(restore => figureRestores.push(restore), surface, visibleWindow));
                    }
                }
                function visibleWindow(element) {
                    let top = 0;
                    let bottom = innerHeight;
                    let left = 0;
                    let right = innerWidth;
                    for (let owner = element.parentElement; owner; owner = owner === surface ? null : owner.parentElement) {
                        if (!clipOwners.has(owner)) {
                            let clip = null;
                            const style = getComputedStyle(owner);
                            const clipsY = /^(auto|scroll|hidden|clip)$/.test(style.overflowY);
                            const clipsX = (prosePage || owner === surface) && /^(auto|scroll|hidden|clip)$/.test(style.overflowX);
                            if (clipsY || clipsX) {
                                const bounds = owner.getBoundingClientRect();
                                const borderX = (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.borderRightWidth) || 0);
                                const borderY = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
                                const scrollW = Math.max(0, owner.offsetWidth - owner.clientWidth - Math.round(borderX));
                                const scrollH = Math.max(0, owner.offsetHeight - owner.clientHeight - Math.round(borderY));
                                const innerW = Math.floor(Math.min(owner.clientWidth, Math.max(0, bounds.width - borderX - scrollW)));
                                const innerH = Math.floor(Math.min(owner.clientHeight, Math.max(0, bounds.height - borderY - scrollH)));
                                clip = prosePage ? {
                                    top: clipsY ? bounds.top + owner.clientTop : -Infinity,
                                    bottom: clipsY ? bounds.top + owner.clientTop + innerH : Infinity,
                                    left: clipsX ? bounds.left + owner.clientLeft : -Infinity,
                                    right: clipsX ? bounds.left + owner.clientLeft + innerW : Infinity
                                } : {
                                    top: bounds.top + owner.clientTop,
                                    bottom: bounds.top + owner.clientTop + innerH,
                                    left: bounds.left + owner.clientLeft,
                                    right: bounds.left + owner.clientLeft + innerW
                                };
                            }
                            clipOwners.set(owner, clip);
                        }
                        const clip = clipOwners.get(owner);
                        if (clip) {
                            top = Math.max(top, clip.top);
                            bottom = Math.min(bottom, clip.bottom);
                            left = Math.max(left, clip.left);
                            right = Math.min(right, clip.right);
                        }
                    }
                    return { top, bottom, left, right };
                }
                function prepareFigureStripes(element, bounds, clip, bands, fullImage = false) {
                    const sample = 'linear-gradient(to bottom, black, transparent)';
                    const prefix = CSS.supports('mask-image', sample) ? 'mask'
                        : CSS.supports('-webkit-mask-image', sample) ? '-webkit-mask' : null;
                    if (!prefix || getComputedStyle(element).getPropertyValue(`${prefix}-image`) !== 'none') {
                        console.warn('Figure Wipe：Mask 不可用或已有自定义 Mask，保留整体裁切。', element);
                        return false;
                    }
                    const properties = ['image', 'position', 'size', 'repeat', 'origin', 'clip'].map(name => `${prefix}-${name}`);
                    properties.push('visibility');
                    const saved = properties.map(property => ({ property, value: element.style.getPropertyValue(property), priority: element.style.getPropertyPriority(property) }));
                    figureRestores.push(() => saved.forEach(({ property, value, priority }) => {
                        if (value) element.style.setProperty(property, value, priority);
                        else element.style.removeProperty(property);
                    }));
                    const top = fullImage ? 0 : Math.max(0, clip.top - bounds.top);
                    const bottom = fullImage ? bounds.height : Math.min(bounds.height, clip.bottom - bounds.top);
                    const bandHeight = (bottom - top) / bands;
                    const edgeWidth = fullImage && element.matches('img') &&
                        (bands === 8 || (single && element.matches('[data-single-wipe-media]')))
                        ? Math.min(100, 100 / (bandHeight * window.devicePixelRatio)) : 0;
                    element.style.setProperty(`${prefix}-position`, `0px ${top}px`, 'important');
                    element.style.setProperty(`${prefix}-size`, `100% ${bandHeight}px`, 'important');
                    element.style.setProperty(`${prefix}-repeat`, 'repeat-y', 'important');
                    element.style.setProperty(`${prefix}-origin`, 'border-box', 'important');
                    element.style.setProperty(`${prefix}-clip`, 'border-box', 'important');
                    const paint = progress => {
                        const fraction = Math.max(0, Math.min(1, progress));
                        const before = incoming ? '#000' : 'transparent';
                        const after = incoming ? 'transparent' : '#000';
                        if (edgeWidth) {
                            const end = fraction * (100 + edgeWidth);
                            const start = (fraction - 1) * (100 + edgeWidth) + 100;
                            element.style.setProperty(`${prefix}-image`, `linear-gradient(to bottom, ${before} ${start}%, ${after} ${end}%)`, 'important');
                            return;
                        }
                        const stop = fraction * 100;
                        element.style.setProperty(`${prefix}-image`, `linear-gradient(to bottom, ${before} 0%, ${before} ${stop}%, ${after} ${stop}%, ${after} 100%)`, 'important');
                    };
                    paint(0);
                    element.style.setProperty('visibility', 'visible', 'important');
                    stripeTargets.push(paint);
                    return true;
                }
                const proseUnits = new Map();
                const firstListLines = new Map();
                const collectedProse = new Set();
                const multiColLayers = new Map();
                function getMultiColLayer(block) {
                    if (!inPlace || !reading) return null;
                    const container = block.closest('.about-chapter-content.is-two-col');
                    if (!container) return null;
                    if (multiColLayers.has(container)) return multiColLayers.get(container);
                    const host = container.closest('[data-about-reader]');
                    const columns = parseInt(getComputedStyle(container).columnCount, 10);
                    if (!host || !(columns > 1)) {
                        multiColLayers.set(container, null);
                        return null;
                    }
                    const hostRect = host.getBoundingClientRect();
                    const clipsHost = /^(auto|scroll|hidden|clip)$/.test(getComputedStyle(host).overflowY);
                    const layer = document.createElement('div');
                    layer.className = 'about-chapter-content';
                    const lang = container.closest('[lang]')?.getAttribute('lang');
                    if (lang) layer.setAttribute('lang', lang);
                    layer.setAttribute('data-about-multicol-wipe-layer', '');
                    layer.setAttribute('aria-hidden', 'true');
                    layer.inert = true;
                    Object.assign(layer.style, {
                        position: 'absolute',
                        left: `${host.scrollLeft}px`,
                        top: `${host.scrollTop}px`,
                        width: '100%',
                        height: '100%',
                        overflow: clipsHost ? 'hidden' : 'visible',
                        pointerEvents: 'none',
                        visibility: 'hidden'
                    });
                    const entry = {
                        host,
                        layer,
                        rect: { left: hostRect.left + host.clientLeft, top: hostRect.top + host.clientTop },
                        lists: new Map()
                    };
                    multiColLayers.set(container, entry);
                    return entry;
                }
                function getMultiColMaskHost(entry, block) {
                    const list = block.matches('li') ? block.parentElement : null;
                    if (!list?.matches('ul, ol')) return entry.layer;
                    if (!entry.lists.has(list)) {
                        const wrapper = document.createElement(list.tagName);
                        Object.assign(wrapper.style, { position: 'static', margin: '0', padding: '0' });
                        entry.layer.append(wrapper);
                        entry.lists.set(list, wrapper);
                    }
                    return entry.lists.get(list);
                }
                const preparedBlocks = blocks.flatMap(block => {
                    if (entryFrame && !block.closest(entryFooter)) return [];
                    if (entryContent && block.closest(entryFooter)) return [];
                    const owner = block.__collectWipeUnits ? block : block.closest('.article-content.prose');
                    if (typeof owner?.__collectWipeUnits !== 'function') return [{ block }];
                    if (collectedProse.has(owner)) return [];
                    collectedProse.add(owner);
                    return owner.__collectWipeUnits().map(unit => {
                        if (unit.mode !== 'structure') proseUnits.set(unit.element, unit);
                        return { block: unit.element, proseUnit: unit };
                    });
                });
                const listItems = new Map();
                const scanBlocks = preparedBlocks.flatMap(target => {
                    const { block } = target;
                    if (!reading || !block.matches('ol, ul') || !block.closest('.about-chapter-content')
                        || block.querySelector('li ol, li ul')) return [target];
                    const items = Array.from(block.children).filter(item => item.matches('li'));
                    const step = block.reversed ? -1 : 1;
                    let ordinal = block.hasAttribute('start') ? block.start : block.reversed ? items.length : 1;
                    items.forEach(item => {
                        if (item.hasAttribute('value')) ordinal = item.value;
                        listItems.set(item, block.matches('ol') ? ordinal : null);
                        ordinal += step;
                    });
                    return items.map(block => ({ block }));
                });
                scanBlocks.forEach(({ block, proseUnit }) => {
                    if ((options.exclude && block.closest(options.exclude)) || block.closest('[data-pagination-persist]')) return;
                    const bounds = block.getBoundingClientRect();
                    if (!bounds.width || !bounds.height) return;
                    if ((entryContent || entrySync) && !pageSurface) {
                        directTargets.add(block);
                        elementTargets.add(block);
                        return;
                    }
                    if (blog && (bounds.bottom <= Math.max(0, viewport.top) || bounds.top >= Math.min(innerHeight, viewport.bottom))) return;
                    let clipTop = 0;
                    let clipBottom = innerHeight;
                    if (reading) {
                        if (bounds.bottom <= clipTop || bounds.top >= clipBottom) return;
                        const clip = visibleWindow(block);
                        clipTop = clip.top;
                        clipBottom = clip.bottom;
                        if (clipBottom <= clipTop || bounds.bottom <= clipTop || bounds.top >= clipBottom) return;
                    }
                    if (proseUnit?.mode === 'native-lines') {
                        prepareNativeText(block, proseUnit, bounds, { top: clipTop, bottom: clipBottom });
                        return;
                    }
                    if (['code', 'table', 'mermaid'].includes(proseUnit?.mode)) {
                        const prepared = proseUnit.prepare(restore => figureRestores.push(restore), surface, visibleWindow,
                            {
                                incoming, lineTopMarginRatio, lineBottomMarginRatio, measure: measureCodeRows,
                                group: groupTextRows, range, stripes: prepareFigureStripes
                            });
                        structureTargets.push(...prepared.layers);
                        (proseUnit.mode === 'mermaid' ? stripeTargets : textPainters).push(...prepared.painters);
                        return;
                    }
                    if (proseUnit?.mode === 'structure') {
                        structureTargets.push(...proseUnit.prepare(restore => figureRestores.push(restore), surface, visibleWindow, paint => {
                            const update = progress => paint(incoming ? progress : 1 - progress);
                            update(0);
                            structurePainters.push(update);
                        }));
                        return;
                    }
                    const cover = single && block.matches('[data-single-wipe-media]');
                    if (cover || proseUnit?.mode === 'stripes') {
                        if (proseUnit?.prepare) structureTargets.push(...proseUnit.prepare(restore => figureRestores.push(restore), surface, visibleWindow));
                        if (prepareFigureStripes(block, bounds, { top: clipTop, bottom: clipBottom }, cover ? 4 : proseUnit.bands, block.matches('img'))) return;
                        directTargets.add(block);
                        elementTargets.add(block);
                        mediaTargets.add(block);
                        return;
                    }
                    if (proseUnit?.mode === 'element') {
                        directTargets.add(block);
                        elementTargets.add(block);
                        if (proseUnit.type === 'media') mediaTargets.add(block);
                        return;
                    }
                    const tocLink = reading && block.matches('.toc a');
                    const aboutList = reading && block.matches('ol, ul, li') && !!block.closest('.about-chapter-content');
                    const inlineText = proseUnit ? proseUnit.mode === 'lines' : ((single && block.matches('p, h1, h2, h3, h4, h5, h6'))
                        || (batch && block.matches('span, p, h1, h2, h3, h4, h5, h6')) || tocLink || aboutList) && block.childElementCount > 0
                        && !block.querySelector(aboutList
                            ? ':not(ol, ul, li, a, em, strong, b, i, s, del, span, code, br), [id], [role], [tabindex], [contenteditable]'
                            : ':not(a, em, strong, b, i, s, del, span, code, br), [id], [role], [tabindex], [contenteditable]')
                        && !Array.from(block.querySelectorAll('*')).some(element =>
                            Array.from(element.attributes).some(attribute => /^(data-|on)/.test(attribute.name)
                                && !(batch && /^data-disco-(title|single-line)$/.test(attribute.name))));
                    if (single || batch) {
                        if (bounds.bottom <= 0 || bounds.top >= innerHeight) return;
                        const titleLines = block.matches('.track-title') ? Array.from(block.querySelectorAll('.track-title-line')) : [];
                        if (titleLines.length) {
                            titleLines.forEach(line => directTargets.add(line));
                            return;
                        }
                        const headingId = reading && block.matches('h1, h2, h3, h4, h5, h6, p');
                        if (!proseUnit && (block.matches('[data-single-wipe-element], [data-page-wipe-element], button, img, svg, video, audio, iframe, pre, table, hr')
                            || (block.matches('a') && !tocLink) || (block.hasAttribute('id') && !headingId)
                            || (block.childElementCount && !inlineText))) {
                            directTargets.add(block);
                            if (block.matches('[data-single-wipe-element], [data-page-wipe-element], img, svg, video, audio, iframe, pre, table, hr')
                                || block.querySelector('svg, img, video, audio, iframe, pre, table')
                                || (reading && block.childElementCount && !inlineText)) elementTargets.add(block);
                            return;
                        }
                    }
                    range.selectNodeContents(block);
                    let rects = inlineText ? [] : Array.from(range.getClientRects());
                    if (inlineText) {
                        prepareTextDecorations(proseUnit);
                        rects = proseUnit ? proseUnit.rects(range) : [];
                        if (!proseUnit) {
                            const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
                            let node;
                            while ((node = walker.nextNode())) {
                                if (!node.textContent.trim()) continue;
                                range.selectNodeContents(node);
                                rects.push(...Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0));
                            }
                        }
                        const lineHeight = parseFloat(getComputedStyle(block).lineHeight) || 0;
                        rects = groupTextRows(rects, lineHeight);
                    }
                    const lines = rects.filter(rect => rect.width > 0 && rect.height > 0)
                        .filter(rect => !inPlace || (rect.top < bounds.bottom - 1 && rect.bottom > bounds.top + 1))
                        .filter(rect => !(single || batch) || (rect.top < innerHeight && rect.bottom > 0))
                        .filter(rect => !reading || (rect.top < clipBottom && rect.bottom > clipTop))
                        .sort((a, b) => a.top - b.top)
                        .filter((rect, index, rects) => !index || Math.abs(rect.top - rects[index - 1].top) > 2);
                    if (!lines.length) return;
                    if (proseUnit?.type === 'list') {
                        const item = block.closest('li');
                        if (item && !firstListLines.has(item)) {
                            const first = lines[0];
                            firstListLines.set(item, { top: first.top - first.height * 0.04, bottom: first.bottom + first.height * 0.04 });
                        }
                    }
                    const menuColor = menu ? getComputedStyle(block).color : null;
                    const multiCol = getMultiColLayer(block);
                    if (inPlace && !multiCol) {
                        const style = { position: block.style.position };
                        if (menu) Object.assign(style, {
                            color: block.style.color, visibility: block.style.visibility, transition: block.style.transition
                        });
                        blockStyles.set(block, style);
                        if (getComputedStyle(block).position === 'static') block.style.position = 'relative';
                        if (menu) Object.assign(block.style, { transition: 'none', color: 'transparent', visibility: 'visible' });
                    }
                    const template = proseUnit ? proseUnit.render() : inPlace ? block.cloneNode(true) : block;
                    if (inPlace && block.__prepareWipeDecoration) {
                        const mount = multiCol ? {
                            container: multiCol.layer,
                            left: bounds.left - multiCol.rect.left,
                            top: bounds.top - multiCol.rect.top
                        } : null;
                        const layer = block.__prepareWipeDecoration(template, bounds, restore => figureRestores.push(restore), mount);
                        if (layer) structureTargets.push(layer);
                    }
                    const pager = block.closest(pagerWipeSelector);
                    const maskHost = multiCol ? getMultiColMaskHost(multiCol, block) : block;
                    lines.forEach((line, index) => {
                        const top = index ? (lines[index - 1].bottom + line.top) / 2 - bounds.top
                            : Math.min(0, line.top - bounds.top);
                        const bottom = index + 1 < lines.length ? (line.bottom + lines[index + 1].top) / 2 - bounds.top
                            : Math.max(bounds.height, line.bottom - bounds.top);
                        const mask = document.createElement('span');
                        mask.setAttribute(blog ? 'data-blog-wipe-line' : single ? 'data-single-wipe-line'
                            : (batch || menu) ? 'data-page-wipe-line' : 'data-404-wipe-line', '');
                        mask.setAttribute('aria-hidden', 'true');
                        mask.inert = true;
                        Object.assign(mask.style, {
                            left: `${multiCol ? bounds.left - multiCol.rect.left : inPlace ? 0 : bounds.left - origin.left}px`,
                            top: `${multiCol ? bounds.top - multiCol.rect.top + top : inPlace ? top : bounds.top - origin.top + top}px`,
                            width: `${bounds.width}px`, height: `${bottom - top}px`,
                            clipPath: incoming ? 'inset(0 0 100% 0)' : 'inset(0 0 0% 0)'
                        });
                        const copy = template.cloneNode(true);
                        if (listItems.has(block)) {
                            copy.style.display = 'list-item';
                            const ordinal = listItems.get(block);
                            if (ordinal !== null) copy.setAttribute('value', String(ordinal));
                        }
                        if (inPlace) {
                            copy.removeAttribute('href');
                            copy.removeAttribute('id');
                            copy.removeAttribute('data-blog-wipe-text');
                            copy.removeAttribute('data-single-wipe-text');
                            copy.removeAttribute('data-page-wipe-text');
                            copy.removeAttribute('data-transition-row');
                            copy.setAttribute('tabindex', '-1');
                            copy.style.opacity = '1';
                            if (menu) {
                                copy.style.color = menuColor;
                                copy.style.transition = 'none';
                            }
                            if (inlineText) copy.querySelectorAll('a').forEach(link => {
                                link.removeAttribute('href');
                                link.setAttribute('tabindex', '-1');
                            });
                        }
                        Object.assign(copy.style, {
                            position: 'absolute', left: '0', top: `${-top}px`, margin: '0',
                            width: `${bounds.width}px`, visibility: 'visible'
                        });
                        mask.append(copy);
                        masks.push(mask);
                        if (pager) pagerMasks.add(mask);
                        if (inPlace) maskHost.append(mask);
                        scanBounds.set(mask, {
                            height: bottom - top,
                            top: Math.max(0, line.top - bounds.top - top - line.height * lineTopMarginRatio),
                            bottom: Math.min(bottom - top, line.bottom - bounds.top - top + line.height * lineBottomMarginRatio)
                        });
                    });
                });
                multiColLayers.forEach(entry => {
                    if (!entry || !entry.layer.childElementCount) return;
                    let savedPosition = null;
                    if (getComputedStyle(entry.host).position === 'static') {
                        savedPosition = {
                            value: entry.host.style.getPropertyValue('position'),
                            priority: entry.host.style.getPropertyPriority('position')
                        };
                        entry.host.style.position = 'relative';
                    }
                    entry.host.append(entry.layer);
                    figureRestores.push(() => {
                        entry.layer.remove();
                        if (savedPosition) {
                            if (savedPosition.value) entry.host.style.setProperty('position', savedPosition.value, savedPosition.priority);
                            else entry.host.style.removeProperty('position');
                        }
                    });
                });
                if (!inPlace) surface.append(...masks);
                if (!entryFrame) {
                    surface.removeAttribute(shownAttribute);
                    if (!inPlace) footer?.removeAttribute(shownAttribute);
                }
                const footerTargets = (blog
                    ? Array.from(footer?.querySelectorAll('.footer-left > [data-filter-dropdown], .pager > *, .meta-label') || [])
                    : single ? Array.from(footer?.querySelectorAll('.footer-left > *, [data-single-desktop-nav] > *, :scope > a') || [])
                        : batch ? Array.from(footer?.querySelectorAll('[data-page-wipe-control], [data-lang-switch], .page-btn, .nav-btn') || [])
                            : Array.from(footer?.children || [])).filter(element => {
                                const bounds = element.getBoundingClientRect();
                                return bounds.width > 0 && bounds.height > 0;
                            });
                const externalTargets = (entryFrame && !options.skipEntryHeader) || entrySync
                    ? Array.from(document.querySelectorAll('.site-header a:not(#header-player a), .site-header [data-lang-switch], #mobile-menu-btn, #header-player')).filter(element => {
                        const bounds = element.getBoundingClientRect();
                        return bounds.width > 0 && bounds.height > 0;
                    }) : !entryContent && batch && !local && surface.matches('[data-about-frame], [data-article-frame]')
                        ? Array.from(document.querySelectorAll('[data-header-right] [data-lang-switch]')).filter(element => {
                            const bounds = element.getBoundingClientRect();
                            return bounds.width > 0 && bounds.height > 0;
                        }) : [];
                const originalTargets = [...directTargets, ...footerTargets, ...externalTargets].filter(element =>
                    (!body.hasAttribute('data-preserve-lang-switch') || !element.matches('[data-lang-switch]'))
                    && (!body.hasAttribute('data-preserve-back') || !element.matches('[data-back]')));
                (options.entryPhase ? new Set(originalTargets) : originalTargets).forEach(element => {
                    const bounds = element.getBoundingClientRect();
                    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
                    const rects = [];
                    let node;
                    while (!elementTargets.has(element) && (node = walker.nextNode())) {
                        if (!node.textContent.trim()) continue;
                        if (!single && !batch && node.parentElement.closest('[aria-hidden="true"]')) continue;
                        const option = single ? node.parentElement.closest('.disco-view-option') : null;
                        if (option && getComputedStyle(option).opacity === '0') continue;
                        if (blog && node.parentElement.closest('[data-filter-dropdown] > div')) continue;
                        range.selectNodeContents(node);
                        rects.push(...Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0));
                    }
                    const margin = rects.length ? Math.max(...rects.map(rect => rect.height)) * 0.04 : 0;
                    scanBounds.set(element, {
                        height: bounds.height,
                        top: rects.length ? Math.min(...rects.map(rect => rect.top)) - bounds.top - margin : 0,
                        bottom: rects.length ? Math.max(...rects.map(rect => rect.bottom)) - bounds.top + margin : bounds.height
                    });
                    if (element.matches('[data-disco-pagination]')) {
                        const markers = element.querySelector('[data-disco-pagination-markers]')?.getBoundingClientRect();
                        if (markers?.height) {
                            const center = (markers.top + markers.bottom) / 2 - bounds.top;
                            scanBounds.set(element, { height: bounds.height, top: center - 1, bottom: center + 1 });
                        }
                    }
                    if ((entryFrame || entrySync) && element.matches('.site-header a')) {
                        const logoBounds = element.querySelector(':scope > .brand-logo')?.getBoundingClientRect();
                        if (logoBounds?.height) {
                            const height = parseFloat(getComputedStyle(element).height);
                            const toLocalY = y => (y - bounds.top) * height / bounds.height;
                            scanBounds.set(element, {
                                height,
                                top: toLocalY(logoBounds.top),
                                bottom: toLocalY(logoBounds.bottom)
                            });
                        }
                    }
                    if (proseUnits.has(element) && elementTargets.has(element) && proseUnits.get(element).type !== 'button') {
                        const clip = visibleWindow(element);
                        const first = proseUnits.get(element).type === 'list' ? firstListLines.get(element.closest('li')) : null;
                        scanBounds.set(element, {
                            height: bounds.height,
                            top: first ? first.top - bounds.top : Math.max(0, clip.top - bounds.top),
                            bottom: first ? first.bottom - bounds.top : Math.min(bounds.height, clip.bottom - bounds.top)
                        });
                    }
                    footerStyles.set(element, { clipPath: element.style.clipPath, visibility: element.style.visibility });
                    element.style.clipPath = incoming ? 'inset(0 -1em 100% -1em)' : 'inset(0% -1em 0 -1em)';
                    element.style.visibility = 'visible';
                });
                const startTime = document.timeline.currentTime;
                const structureTiming = timings.structure[direction];
                let textClock;
                let stripeClock;
                [...masks, ...originalTargets].forEach(mask => {
                    const side = footerStyles.has(mask) || batch ? '-1em' : '0';
                    const bounds = scanBounds.get(mask);
                    const matrix = mask.matches('.accordion-icon') ? mask.getScreenCTM() : null;
                    const flipped = matrix && matrix.d < 0 && Math.abs(matrix.b) < 1e-8 && Math.abs(matrix.c) < 1e-8;
                    const inset = (top, bottom) => `inset(${flipped ? bottom : top}px ${side} ${flipped ? top : bottom}px ${side})`;
                    const frames = incoming
                        ? [bounds.top, bounds.bottom].map(edge => ({
                            clipPath: inset(Math.min(0, bounds.top), bounds.height - edge)
                        }))
                        : [bounds.top, bounds.bottom].map(edge => ({
                            clipPath: inset(edge, Math.min(0, bounds.height - bounds.bottom))
                        }));
                    mask.style.clipPath = frames[0].clipPath;
                    const pager = pagerMasks.has(mask) || !!mask.closest(pagerWipeSelector);
                    const media = mediaTargets.has(mask);
                    const animation = mask.animate(frames, pager ? timings.pager : media ? timings.media : timings.text);
                    if (startTime !== null) animation.startTime = startTime;
                    animations.push(animation);
                    if (!pager) {
                        if (media) stripeClock ??= animation;
                        else textClock ??= animation;
                    }
                });
                function createWipeClock(timing) {
                    const clock = document.createElement('span');
                    clock.setAttribute('aria-hidden', 'true');
                    clock.inert = true;
                    Object.assign(clock.style, { position: 'absolute', width: '0', height: '0', visibility: 'hidden', pointerEvents: 'none' });
                    surface.append(clock);
                    masks.push(clock);
                    const animation = clock.animate([{ opacity: 0 }, { opacity: 1 }], timing);
                    if (startTime !== null) animation.startTime = startTime;
                    animations.push(animation);
                    return animation;
                }
                if (textPainters.length) textClock ??= createWipeClock(timings.text);
                if (stripeTargets.length) stripeClock ??= createWipeClock(timings.media);
                let structureClock;
                structureTargets.forEach(layer => {
                    const opacity = Number(layer.style.opacity);
                    const animation = layer.animate([{ opacity: incoming ? 0 : opacity }, { opacity: incoming ? opacity : 0 }],
                        structureTiming);
                    if (startTime !== null) animation.startTime = startTime;
                    animations.push(animation);
                    structureClock ??= animation;
                });
                if (structurePainters.length) structureClock ??= createWipeClock(structureTiming);
                const update = (clock, targets) => {
                    const progress = clock?.effect.getComputedTiming().progress;
                    if (progress != null) targets.forEach(paint => paint(progress));
                };
                const paintProgress = () => {
                    update(textClock, textPainters);
                    update(stripeClock, stripeTargets);
                    if (structurePainters.length) update(structureClock, structurePainters);
                };
                function playMenuWipe() {
                    menuPlayback.onTargetChange = null;
                    const duration = animations.reduce((max, animation) => Math.max(max, animation.effect.getComputedTiming().endTime), 0);
                    animations.forEach(animation => {
                        animation.pause();
                        animation.currentTime = 0;
                    });
                    let time = 0;
                    let previous = performance.now();
                    const tick = now => {
                        if (settled) return;
                        const reversed = menuPlayback.isReversed();
                        const delta = Math.max(0, now - previous);
                        previous = Math.max(previous, now);
                        time = Math.max(0, Math.min(duration, time + (reversed ? -delta : delta)));
                        animations.forEach(animation => { animation.currentTime = time; });
                        paintProgress();
                        if (time === (reversed ? 0 : duration)) settle('completed');
                        else stripeFrame = requestAnimationFrame(tick);
                    };
                    paintProgress();
                    stripeFrame = requestAnimationFrame(tick);
                }
                if (!menuPlayback && (textPainters.length || stripeTargets.length || structurePainters.length)) {
                    const paint = () => {
                        if (settled) return;
                        paintProgress();
                        stripeFrame = requestAnimationFrame(paint);
                    };
                    stripeFrame = requestAnimationFrame(paint);
                }
                if (!entryFrame) resizeObserver = new ResizeObserver(() => {
                    const bounds = surface.getBoundingClientRect();
                    if (Math.abs(bounds.width - origin.width) > 0.1 || Math.abs(bounds.height - origin.height) > 0.1) settle();
                });
                resizeObserver?.observe(surface);
                const preview = blog ? surface.querySelector('[data-blog-preview]') : null;
                const observed = preview ? [preview] : reading ? Array.from(surface.querySelectorAll('[data-page-wipe-prose]')) : [];
                if (!entryFrame && observed.length) {
                    previewObserver = new MutationObserver(settle);
                    observed.forEach(element => previewObserver.observe(element, { childList: true, characterData: true, subtree: true }));
                }
                if (!entryFrame && reading) {
                    surface.addEventListener('load', event => {
                        if (!(event.target instanceof HTMLImageElement)) return;
                        const bounds = event.target.getBoundingClientRect();
                        if (bounds.bottom > 0 && bounds.top < innerHeight) settle();
                    }, { capture: true, signal });
                }
                if (entryFrame || entrySync) {
                    document.fonts?.addEventListener('loading', () => {
                        if (document.fonts.status === 'loading') settle();
                    }, { signal });
                } else {
                    document.fonts?.addEventListener('loadingdone', settle, { signal });
                    document.fonts?.addEventListener('loadingerror', settle, { signal });
                }
                if (menuPlayback) playMenuWipe();
                options.onPrepared?.();
                if (menuPlayback) return;
                return Promise.all(animations.map(animation => options.entryPhase ? animation.finished : animation.finished.catch(() => { })))
                    .then(() => settle('completed'), () => settle());
            }).catch(error => {
                settle();
                console.error('页面扫描失败:', error);
            });
            return finished;
        }

        window.transitionPageWipe = (scope, direction, options = {}) => animatePageWipe(direction, { ...options, scope });
        window.finishPageWipe = () => {
            if (!finishPageEntrance()) cancelPageWipe?.();
        };
        window.finishPageEntrance = finishPageEntrance;

        function holdEntryContent(holdFooter = false) {
            const footers = Array.from(mainContent.querySelectorAll(entryFooter));
            function mark(root) {
                for (const child of root.children) {
                    if (footers.some(footer => footer !== child && child.contains(footer))) mark(child);
                    else if (holdFooter || !footers.includes(child)) child.setAttribute('data-entry-content', '');
                }
            }
            mark(mainContent);
        }

        function startDocumentEntry(spaHome = false) {
            const sequential = spaHome || body.hasAttribute('data-document-entry-sequential');
            body.removeAttribute('data-document-entry-sequential');
            if (!body.hasAttribute('data-document-entry') || reducedMotion.matches) {
                body.removeAttribute('data-document-entry');
                updateCenteredOverflow();
                clearEntrance();
                return;
            }

            documentEntry = new AbortController();
            const { signal } = documentEntry;
            const timings = readWipeTimings();
            window.addEventListener('resize', clearEntrance, { signal });
            watchEntranceScroll(signal, clearEntrance);
            body.addEventListener('site:cancel-document-entry', clearEntrance, { signal });
            window.__pageAbort?.signal.addEventListener('abort', clearEntrance, { once: true, signal });
            if (spaHome) {
                const frameBudget = wipePhaseDuration(timings, 'in', false);
                const contentBudget = wipePhaseDuration(timings, 'in');
                const extra = Math.max(0, frameBudget + contentBudget - DEFAULT_MEDIA_WIPE_MS - DEFAULT_STRUCTURE_IN_MS);
                const fallback = setTimeout(clearEntrance, ENTRY_FALLBACK_MS + extra);
                signal.addEventListener('abort', () => clearTimeout(fallback), { once: true });
            } else if (sequential) {
                holdEntryContent();
            }

            const run = async () => {
                if (signal.aborted) return;
                try {
                    updateCenteredOverflow();
                    collectRows();
                    const wipe = (entryPhase, visiblePhase) => animatePageWipe('in', {
                        entryPhase, signal, timings, skipEntryHeader: spaHome, onPrepared: () => {
                            if (spaHome && entryPhase === 'frame') {
                                mainContent.querySelectorAll(`${entryFooter}[data-entry-content]`).forEach(footer => footer.removeAttribute('data-entry-content'));
                            }
                            body.setAttribute('data-document-entry', visiblePhase);
                        }
                    });
                    if (!sequential) {
                        await wipe('sync', 'sync');
                        return;
                    }
                    const frame = await wipe('frame', 'frame');
                    if (signal.aborted || frame.status !== 'completed') return;
                    body.setAttribute('data-document-entry', 'content-pending');
                    await wipe('content', 'content');
                } catch (error) {
                    console.error('页面入场失败:', error);
                } finally {
                    if (!signal.aborted) clearEntrance();
                }
            };
            if (spaHome) return run();
            queuePageFrame(() => queuePageFrame(run));
        }

        function prepareRows() {
            if (!body.classList.contains('page-loading')) return;
            updateCenteredOverflow();
            clearTimeout(enterTimer);
            if (reducedMotion.matches || body.classList.contains('mobile-menu-open')) {
                clearEntrance();
                return;
            }
            collectRows();
            body.classList.add('page-transition-ready');
            if (pageWipeSurface()) {
                const signal = window.__pageAbort?.signal;
                const entryNavigation = navigation;
                return animatePageWipe('in', { fontWaitTimeout: ENTRY_FALLBACK_MS }).then(() => {
                    if (signal === window.__pageAbort?.signal && !signal?.aborted
                        && (!leaving || navigation === entryNavigation) && body.classList.contains('page-loading')) clearEntrance();
                });
            }

            const pageFade = pageFadeTarget(mainContent);
            const targets = (pageFade
                ? Array.from(new Set([pageFade, ...mainContent.querySelectorAll('[data-transition-fade]')]))
                : Array.from(document.querySelectorAll('[data-transition-row], [data-transition-fade]'))).filter(isVisible);
            if (!targets.length || targets.every((element) => getComputedStyle(element).animationName === 'none')) {
                clearEntrance();
                return;
            }
            const timer = setTimeout(() => {
                if (enterTimer !== timer) return;
                enterTimer = null;
                const wasLoading = body.classList.contains('page-loading');
                body.classList.remove('page-loading', 'page-transition-ready');
                clearPaginationPersist();
                body.removeAttribute('data-preserve-lang-switch');
                body.removeAttribute('data-preserve-back');
                mainContent.querySelectorAll('[data-404-wipe-shown]').forEach(element => element.removeAttribute('data-404-wipe-shown'));
                mainContent.querySelector('[data-blog-page-wipe]')?.removeAttribute('data-blog-wipe-local');
                if (wasLoading) document.dispatchEvent(new Event('site:entrance-settled'));
            }, PAGE_READY_CLEANUP_MS);
            enterTimer = timer;
        }

        function rememberNavEntry(mode) {
            const activeNav = document.querySelector('.site-header nav a[aria-current="page"], #mobile-menu-dropdown nav a[aria-current="page"]');

            try {
                sessionStorage.setItem('navEntryMode', mode);

                if (activeNav) {
                    sessionStorage.setItem('navEntryFrom', new URL(activeNav.href).pathname);
                } else {
                    sessionStorage.removeItem('navEntryFrom');
                }
            } catch (e) { }
        }

        function startPageTransition(navigate, mode = 'link', options = {}) {
            if (leaving) return;
            if (body.hasAttribute('data-document-entry')) clearEntrance();
            leaving = true;
            const op = {};
            navigation = op;
            const pageSignal = window.__pageAbort?.signal;
            notifyPageInteraction('route', 'pause', pageSignal);
            clearPageFrames();
            skipGap();
            clearTimeout(exitTimer);
            clearTimeout(enterTimer);
            enterTimer = null;

            const blogFooter = document.querySelector('[data-blog-footer]');
            mainContent.querySelector('[data-blog-page-wipe]')?.removeAttribute('data-blog-wipe-local');
            mainContent.querySelector('[data-blog-page-wipe]')?.toggleAttribute('data-blog-wipe-content-only', !!options.preserveBlogFooter);
            cancelPageWipe?.();
            if (blogFooter) {
                if (options.preserveBlogFooter) {
                    blogFooter.removeAttribute('data-transition-fade');
                } else {
                    blogFooter.setAttribute('data-transition-fade', '');
                }
            }

            body.toggleAttribute('data-preserve-lang-switch', !!options.preserveLangSwitch);
            body.toggleAttribute('data-preserve-back', !!options.privacyLanguage);

            rememberNavEntry(mode);

            const menuOpen = body.classList.contains('mobile-menu-open');
            clearPaginationPersist();
            if (options.preservePagination && !menuOpen) {
                mainContent.querySelector('[data-disco-pagination][data-pagination-visible]')?.setAttribute('data-pagination-persist', '');
            }
            const exitRows = (menuOpen ? [] : collectRows()).filter(isVisible);
            body.classList.remove('page-transition-ready');

            const wipeSurface = reducedMotion.matches ? null : menuOpen
                ? document.getElementById('mobile-menu-dropdown') : pageWipeSurface();
            const timings = wipeSurface ? readWipeTimings() : null;
            const pageFade = menuOpen || wipeSurface ? null : pageFadeTarget(mainContent);
            const fadeOnly = !!pageFade || exitRows.length === 0;
            const exitTargets = menuOpen ? [] : pageFade
                ? Array.from(new Set([pageFade, ...mainContent.querySelectorAll('[data-transition-fade]')])).filter(isVisible)
                : fadeOnly
                    ? Array.from(document.querySelectorAll('[data-transition-fade]')).filter(isVisible)
                    : exitRows;
            const exitAnimation = fadeOnly ? 'fade-leave' : 'row-leave';
            const remaining = new Set(exitTargets.filter(element => !wipeSurface?.contains(element)));
            if (wipeSurface) remaining.add(wipeSurface);
            const filterPanel = options.blogFilterPanel;
            const filterFade = filterPanel && wipeSurface?.contains(filterPanel)
                ? wipeSurface.__blogListController?.fadeFilterForNavigation(filterPanel) : null;
            if (filterFade) remaining.add(filterPanel);
            const animationTarget = menuOpen ? document : mainContent;

            let finished = false;

            function cleanup() {
                animationTarget.removeEventListener('animationend', onAnimationEnd);
                animationTarget.removeEventListener('animationcancel', onAnimationEnd);
                clearTimeout(exitTimer);
                exitTimer = null;
                if (wipeSurface) cancelPageWipe?.();
                if (exitCompletion?.finish === finish) exitCompletion = null;
            }

            function finish() {
                if (finished || !leaving || navigation !== op) return;
                finished = true;
                cleanup();

                let result;
                try {
                    result = typeof navigate === 'function' ? navigate(op) : null;
                } catch (error) {
                    recoverNavigation(op, error);
                    return;
                }
                const resume = () => {
                    if (navigation !== op) return;
                    navigation = null;
                    leaving = false;
                    notifyPageInteraction('route', 'resume', pageSignal);
                };
                Promise.resolve(result).then(resume, (error) => recoverNavigation(op, error));
            }

            function onAnimationEnd(event) {
                if (event.animationName !== exitAnimation || !remaining.has(event.target)) return;
                remaining.delete(event.target);
                if (remaining.size === 0) finish();
            }

            animationTarget.addEventListener('animationend', onAnimationEnd);
            animationTarget.addEventListener('animationcancel', onAnimationEnd);
            exitCompletion = { finish, cancel: cleanup };
            body.classList.add('page-leaving');
            remaining.forEach((element) => {
                if (element === wipeSurface || (filterFade && element === filterPanel)) return;
                if (!isVisible(element) || getComputedStyle(element).animationName === 'none') remaining.delete(element);
            });
            function finishTarget(element) {
                if (navigation !== op || finished) return;
                remaining.delete(element);
                if (!remaining.size) finish();
            }
            if (wipeSurface) animatePageWipe('out', {
                timings, ...(menuOpen ? { scope: wipeSurface, menu: true } : {}),
                exclude: filterFade ? '[data-blog-filter-panel]' : undefined
            }).then(() => finishTarget(wipeSurface));
            if (filterFade) filterFade.then(() => finishTarget(filterPanel), error => {
                if (!finished) recoverNavigation(op, error);
            });

            if (reducedMotion.matches || !remaining.size) finish();
            else exitTimer = setTimeout(finish, Math.max(exitDuration, timings ? wipePhaseDuration(timings, 'out') : 0) + EXIT_FALLBACK_PAD_MS);
        }

        let focusRevision = 0;
        document.addEventListener('focusin', () => { focusRevision++; });

        async function loadPage(op, url, historyMode, restoreScroll, options) {
            if (body.hasAttribute('data-document-entry')) clearEntrance();
            loadController?.abort();
            const controller = new AbortController();
            loadController = controller;
            const checkLoad = () => {
                if (controller.signal.aborted || loadController !== controller) {
                    throw new DOMException('Navigation cancelled', 'AbortError');
                }
            };
            const response = await fetch(url, {
                credentials: 'same-origin',
                headers: { 'X-Requested-With': 'spa' },
                signal: controller.signal
            });
            checkLoad();

            if (!response.ok) throw new Error(`Navigation failed: ${response.status}`);
            if (historyMode === 'push' && response.redirected) {
                const destination = new URL(response.url);
                if (destination.origin === window.location.origin) {
                    if (routePath(destination) === routePath(window.location)) {
                        recoverNavigation(op);
                        return;
                    }
                    url = destination.href;
                }
            }

            const html = await response.text();
            checkLoad();
            const nextDocument = new DOMParser().parseFromString(html, 'text/html');
            const nextMain = nextDocument.querySelector('.site-main');

            if (!nextMain) throw new Error('Navigation target has no main content');
            const nextAbout = nextMain.querySelector('[data-about-frame]');
            const aboutLanguage = historyMode === 'push' ? options.aboutLanguage : window.siteLanguage.about();
            if (nextAbout && aboutLanguage === 'zh') {
                nextAbout.querySelector('#desc-en').style.display = 'none';
                nextAbout.querySelector('#desc-zh').style.display = 'block';
            }

            const oldFooter = mainContent.querySelector('[data-blog-footer]');
            const oldPagination = mainContent.querySelector('[data-disco-pagination][data-pagination-persist]');
            const openFilterKinds = oldFooter
                ? Array.from(oldFooter.querySelectorAll('[data-filter-dropdown]'))
                    .filter((group) => group.classList.contains('is-open')
                        && (group.matches(':hover') || group.contains(document.activeElement)))
                    .map((group) => group.dataset.filterKind)
                    .filter(Boolean)
                : [];
            const oldArrowOpacity = {};
            const oldFilterState = [];

            if (oldFooter) {
                ['prev', 'next'].forEach((direction) => {
                    const arrow = oldFooter.querySelector(`.nav-${direction}`);
                    if (arrow) oldArrowOpacity[direction] = getComputedStyle(arrow).opacity;
                });

                oldFooter.querySelectorAll('[data-filter-dropdown]').forEach((group) => {
                    if (!group.dataset.filterKind) return;
                    const active = group.querySelector('.filter-option.is-active');
                    oldFilterState.push({
                        kind: group.dataset.filterKind,
                        href: active ? active.getAttribute('href') : null
                    });
                });
            }

            const oldPagerLabel = oldFooter
                ?.querySelector('.pager .page-btn.active')
                ?.getAttribute('aria-label');
            const oldNavHref = document
                .querySelector('.site-header nav a[aria-current="page"]')
                ?.getAttribute('href');
            const previousPrivacyLanguage = options.privacyLanguage && !reducedMotion.matches
                ? document.querySelector('[data-privacy-lang]')?.dataset.privacyLang : null;
            const stateSwitches = [];

            let listSource;
            if (historyMode === 'push') {
                const list = mainContent.querySelector(backListSelector);
                const kind = list?.matches('[data-blog-list-frame]') ? 'blog' : list ? 'discography' : null;
                const sourceState = { ...(history.state || {}), spa: true, scrollY: window.scrollY };
                if (kind && nextMain.querySelector(`[data-back-list="${kind}"]`)) {
                    listSource = {
                        kind, url: window.location.href, scrollY: sourceState.scrollY,
                        blogListScroll: sourceState.blogListScroll, discoList: sourceState.discoList
                    };
                }
                try {
                    history.replaceState(sourceState, '', window.location.href);
                } catch (e) { }
            }

            window.__pageAbort?.abort();
            window.__pageAbort = new AbortController();
            resetMobileMenu();

            document.documentElement.lang = nextDocument.documentElement.lang;
            document.documentElement.className = nextDocument.documentElement.className;
            syncPageHead(nextDocument);

            const nextBodyClasses = nextDocument.body.className
                .split(/\s+/)
                .filter((className) => className && !SPA_TRANSIENT_CLASSES.has(className));
            body.className = [...nextBodyClasses, 'page-loading'].join(' ');
            body.toggleAttribute('data-preserve-lang-switch', !!options.preserveLangSwitch && !!nextDocument.querySelector('[data-lang-switch]'));
            body.toggleAttribute('data-preserve-back', !!options.privacyLanguage && !!nextDocument.querySelector('[data-back]'));
            const sequentialHome = nextBodyClasses.includes('page-home') && !reducedMotion.matches;

            const nextAttributes = Array.from(nextMain.attributes);
            Array.from(mainContent.attributes).forEach((attribute) => {
                if (!nextAttributes.some((nextAttribute) => nextAttribute.name === attribute.name)) {
                    mainContent.removeAttribute(attribute.name);
                }
            });
            nextAttributes.forEach((attribute) => {
                mainContent.setAttribute(attribute.name, attribute.value);
            });
            mainContent.innerHTML = nextMain.innerHTML;
            adoptPagination(oldPagination);
            const committedURL = new URL(url, window.location.href);
            loadedPagePath = routePath(committedURL);
            if (sequentialHome) {
                body.setAttribute('data-document-entry', 'frame');
                holdEntryContent(true);
            }
            mainContent.querySelector('[data-blog-page-wipe]')?.removeAttribute('data-blog-wipe-local');
            mainContent.querySelector('[data-blog-page-wipe]')?.toggleAttribute('data-blog-wipe-content-only', !!options.preserveBlogFooter);

            const nextFooter = mainContent.querySelector('[data-blog-footer]');
            if (oldFooter && nextFooter && options.preserveBlogFooter) {
                oldFooter.removeAttribute('data-transition-fade');
                oldFooter.innerHTML = nextFooter.innerHTML;
                nextFooter.replaceWith(oldFooter);

                oldFooter.querySelectorAll('[data-filter-dropdown]').forEach((group) => {
                    if (openFilterKinds.includes(group.dataset.filterKind)) {
                        group.classList.add('is-open');
                    }
                });

                const newActivePage = oldFooter.querySelector('.pager .page-btn.active');
                const oldActivePage = oldPagerLabel
                    ? Array.from(oldFooter.querySelectorAll('.pager .page-btn'))
                        .find((page) => page.getAttribute('aria-label') === oldPagerLabel)
                    : null;

                if (oldActivePage && newActivePage && oldActivePage !== newActivePage) {
                    newActivePage.classList.remove('active');
                    newActivePage.removeAttribute('aria-current');
                    oldActivePage.classList.add('active');
                    oldActivePage.setAttribute('aria-current', 'page');

                    stateSwitches.push(() => {
                        oldActivePage.classList.remove('active');
                        oldActivePage.removeAttribute('aria-current');
                        newActivePage.classList.add('active');
                        newActivePage.setAttribute('aria-current', 'page');
                    });
                }

                oldFilterState.forEach((state) => {
                    const group = oldFooter.querySelector(`[data-filter-kind="${state.kind}"]`);
                    if (!group) return;

                    const newActive = group.querySelector('.filter-option.is-active');
                    const oldActive = state.href
                        ? Array.from(group.querySelectorAll('.filter-option'))
                            .find((option) => option.getAttribute('href') === state.href)
                        : null;

                    if (oldActive !== newActive) {
                        if (newActive) newActive.classList.remove('is-active');
                        if (oldActive) oldActive.classList.add('is-active');

                        stateSwitches.push(() => {
                            if (oldActive) oldActive.classList.remove('is-active');
                            if (newActive) newActive.classList.add('is-active');
                        });
                    }
                });

                ['prev', 'next'].forEach((direction) => {
                    const arrow = oldFooter.querySelector(`.nav-${direction}`);
                    const previousOpacity = oldArrowOpacity[direction];
                    if (!arrow || previousOpacity === undefined) return;

                    const nextOpacity = getComputedStyle(arrow).opacity;
                    if (previousOpacity === nextOpacity) return;

                    arrow.style.transition = 'none';
                    arrow.style.opacity = previousOpacity;
                    void arrow.offsetWidth;

                    stateSwitches.push(() => {
                        arrow.style.transition = '';
                        arrow.style.opacity = '';
                    });
                });
            }

            syncPageHeader(nextDocument);

            const nav = document.querySelector('.site-header nav');
            const newActiveNav = nav?.querySelector('a[aria-current="page"]');
            const oldActiveNav = oldNavHref && nav
                ? Array.from(nav.querySelectorAll('a[href]'))
                    .find((link) => link.getAttribute('href') === oldNavHref)
                : null;

            const setNavActive = (link) => {
                link.classList.remove('text-color-black/50');
                link.classList.add('text-color-black');
                link.setAttribute('aria-current', 'page');
            };
            const setNavInactive = (link) => {
                link.classList.remove('text-color-black');
                link.classList.add('text-color-black/50');
                link.removeAttribute('aria-current');
            };

            if (oldActiveNav && newActiveNav !== oldActiveNav) {
                setNavActive(oldActiveNav);
                if (newActiveNav) setNavInactive(newActiveNav);

                stateSwitches.push(() => {
                    setNavInactive(oldActiveNav);
                    if (newActiveNav) setNavActive(newActiveNav);
                });
            } else if (!oldActiveNav && newActiveNav) {
                setNavInactive(newActiveNav);

                stateSwitches.push(() => {
                    setNavActive(newActiveNav);
                });
            }
            const state = {
                signal: window.__pageAbort?.signal,
                switches: stateSwitches
            };
            pendingState = state;
            if (reducedMotion.matches) applyPendingState();

            if (historyMode === 'push') {
                const aboutState = nextAbout ? { aboutLanguage } : null;
                history.pushState({ spa: true, scrollY: restoreScroll, ...options.listState, listSource, ...aboutState }, '', url);
            } else if (historyMode === 'replace') {
                history.replaceState(history.state, '', url);
                window.siteLanguage.set(options.privacyLanguage);
            }
            if (previousPrivacyLanguage && previousPrivacyLanguage !== options.privacyLanguage) {
                const labels = document.querySelectorAll('[data-privacy-lang] [data-lang-code]');
                labels.forEach(label => label.classList.toggle('is-active', label.dataset.langCode === previousPrivacyLanguage));
                labels.forEach(label => void getComputedStyle(label).color);
            }
            window.siteLanguage.sync();
            op.historyCommitted = true;

            initializingPage = true;
            await runPageScripts(mainContent, controller.signal);
            checkLoad();
            initializingPage = false;
            if (window.location.pathname === committedURL.pathname) {
                loadedPagePath = routePath(window.location);
            }

            initYoutubeFacade();
            initFilterDropdowns();
            window.headerPlayer?.refresh();
            document.dispatchEvent(new CustomEvent('site:page', { detail: { url: window.location.href } }));

            if (!reducedMotion.matches) {
                await new Promise((resolve) => {
                    finishGap = resolve;
                    const timer = setTimeout(() => {
                        if (gapTimer !== timer) return;
                        gapTimer = null;
                        finishGap = null;
                        resolve();
                    }, ROW_GAP_MS);
                    gapTimer = timer;
                });
            }
            checkLoad();

            const entryNavigation = navigation;
            const restoredBeforeEntrance = shortViewport.active;
            if (restoredBeforeEntrance) {
                const shell = mainContent.closest('.site-shell');
                if (shell && shell.scrollTop) shell.scrollTop = 0;
                if (document.scrollingElement) restoreScrollPosition(document.scrollingElement, { left: 0, top: restoreScroll, behavior: 'instant' });
                else window.scrollTo(0, restoreScroll);
            }
            const entrance = sequentialHome ? startDocumentEntry(true) : prepareRows();

            if (reducedMotion.matches) {
                applyPendingState();
            } else {
                if (state.switches.length) queuePageFrame(() => queuePageFrame(applyPendingState));
            }

            if (!restoredBeforeEntrance) {
                if (document.scrollingElement) restoreScrollPosition(document.scrollingElement, { left: 0, top: restoreScroll, behavior: 'instant' });
                else window.scrollTo(0, restoreScroll);
            }
            if (reducedMotion.matches && options.languageFocusRevision === undefined && !mainContent.contains(document.activeElement)) {
                if (!mainContent.hasAttribute('tabindex')) mainContent.setAttribute('tabindex', '-1');
                mainContent.focus({ preventScroll: true });
            }
            if (options.languageFocusRevision !== undefined) {
                Promise.resolve(entrance).then(() => {
                    if (controller.signal.aborted || loadController !== controller || state.signal !== window.__pageAbort?.signal
                        || (leaving && navigation !== entryNavigation) || focusRevision !== options.languageFocusRevision
                        || body.matches('.page-loading, .mobile-menu-open')) return;
                    Array.from(document.querySelectorAll('[data-privacy-lang]')).find(control =>
                        !control.disabled && !control.closest('[inert], [hidden], [aria-hidden="true"], [aria-disabled="true"]')
                        && isVisible(control))?.focus({ preventScroll: true });
                });
            }

            try {
                sessionStorage.removeItem('navEntryMode');
                sessionStorage.removeItem('navEntryFrom');
            } catch (e) { }
        }

        function navigateLink(url, mode, options = {}) {
            options = { ...options, preservePagination: paginationHandoff(url) };
            const historyMode = options.privacyLanguage ? 'replace' : 'push';
            startPageTransition(op => loadPage(op, url.href, historyMode, options.restoreScroll || 0, options).catch(error => {
                if (error?.name === 'AbortError' || navigation !== op) return;
                if (op.historyCommitted) window.location.reload();
                else if (historyMode === 'replace') window.location.replace(url.href);
                else window.location.assign(url.href);
                throw error;
            }), mode, options);
        }

        function followBack(control) {
            const source = history.state?.listSource;
            const kind = control.dataset.backList;
            const origin = kind && source?.kind === kind && source.url ? new URL(source.url, window.location.href) : null;
            const fromList = origin?.origin === window.location.origin;
            const target = fromList ? origin : new URL(control.dataset.backFallback || control.href || '/', window.location.href);
            if (routePath(target) === routePath(window.location) && target.origin === window.location.origin) return;
            const listState = fromList
                ? { blogListScroll: source.blogListScroll, discoList: source.discoList }
                : control.dataset.backFilter ? { discoList: { filter: control.dataset.backFilter, page: 1 } } : undefined;
            navigateLink(target, 'link', { listState, restoreScroll: fromList ? source.scrollY : 0 });
        }

        startDocumentEntry();

        reducedMotion.addEventListener('change', () => {
            if (!reducedMotion.matches) return;
            clearPageFrames();
            skipGap();
            applyPendingState();
            clearEntrance();
            exitCompletion?.finish();
        });

        document.addEventListener('click', (event) => {
            if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
            ) return;

            const backControl = event.target.closest?.('[data-back]');
            if (backControl) {
                event.preventDefault();
                followBack(backControl);
                return;
            }

            const languageControl = event.target.closest?.('[data-privacy-lang]');
            if (languageControl && (leaving || loadedPagePath !== routePath(window.location))) return;
            const privacyLanguage = languageControl ? (languageControl.dataset.privacyLang === 'en' ? 'zh' : 'en') : undefined;
            const link = languageControl || event.target.closest?.('a[href]');
            if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
            if (link.hasAttribute('onclick')) return;

            const rawHref = languageControl ? window.location.href : link.getAttribute('href');
            if (!rawHref || rawHref.startsWith('#')) return;

            const url = new URL(rawHref, window.location.href);
            if (privacyLanguage) url.pathname = privacyLanguage === 'zh' ? '/privacy/zh/' : '/privacy/';
            if (url.origin !== window.location.origin) return;
            if (url.hash && !languageControl) return;
            if (!languageControl && link.hasAttribute('data-language-preference') && /^\/privacy\/?$/.test(url.pathname)
                && window.siteLanguage.get() === 'zh') url.pathname = '/privacy/zh/';
            const localPagination = mainContent.querySelector('[data-blog-list-frame]')?.__blogListController;
            if (link.closest('.pager') && localPagination?.navigate(url, 'push')) {
                event.preventDefault();
                return;
            }
            if (routePath(url) === routePath(window.location)) {
                event.preventDefault();
                if (!leaving && !initializingPage) {
                    const displayedPath = localPagination
                        ? routePath(new URL(localPagination.location, window.location.href))
                        : loadedPagePath;
                    if (displayedPath !== routePath(window.location)) window.location.reload();
                }
                return;
            }

            const navMode = link.closest(headerNavSelector) ? 'nav' : 'link';
            const pager = link.closest('.pager');
            const filterGroup = link.closest('[data-filter-dropdown], [data-blog-filter-panel]');

            if (filterGroup) {
                filterGroup.classList.add('is-pressed');
            }

            const preserveBlogFooter = Boolean(pager || filterGroup);
            const blogPagination = Boolean(pager && mainContent.querySelector('[data-blog-page-wipe]'));
            const preserveLangSwitch = Boolean(document.querySelector('[data-lang-switch]'))
                && isLangSwitchPath(url.pathname);
            const languageFocusRevision = languageControl ? focusRevision : undefined;

            event.preventDefault();
            navigateLink(url, navMode, {
                preserveBlogFooter,
                blogPagination,
                blogFilterPanel: link.closest('[data-blog-filter-options]') ? filterGroup : null,
                preserveLangSwitch,
                languageFocusRevision,
                privacyLanguage,
                aboutLanguage: /^\/about\/?$/.test(url.pathname) ? window.siteLanguage.get() : undefined
            });
        }, true);

        window.addEventListener('popstate', (event) => {
            if (body.hasAttribute('data-document-entry')) clearEntrance();
            const target = new URL(window.location.href);
            if (leaving) {
                recoverNavigation(navigation);
            }
            const localPagination = initializingPage ? null : mainContent.querySelector('[data-blog-list-frame]')?.__blogListController;
            if (localPagination?.navigate(target, 'none')) {
                loadedPagePath = routePath(target);
                return;
            }
            if (!initializingPage && routePath(target) === (localPagination ? routePath(new URL(localPagination.location, target)) : loadedPagePath)) {
                if (mainContent.querySelector('[data-single-mobile-frame]')) {
                    cancelPageWipe?.();
                    notifyPageInteraction('history', 'restore');
                }
                return;
            }

            const preserveLangSwitch = Boolean(document.querySelector('[data-lang-switch]'))
                && isLangSwitchPath(target.pathname);
            const blogFrame = mainContent.querySelector('[data-blog-page-wipe]');
            const blogPagination = Boolean(blogFrame && JSON.parse(blogFrame.dataset.blogPages)
                .some(path => new URL(path, window.location.href).pathname === target.pathname));

            startPageTransition(op => loadPage(op, target.href, 'none', event.state?.scrollY || 0, {
                preserveBlogFooter: blogPagination,
                blogPagination,
                preserveLangSwitch
            }).catch((error) => {
                if (error?.name === 'AbortError' || navigation !== op) return;
                window.location.reload();
                throw error;
            }), 'pop', { preserveBlogFooter: blogPagination, blogPagination, preserveLangSwitch, preservePagination: paginationHandoff(target) });
        });

        window.addEventListener('pagehide', () => {
            navigation = null;
            exitCompletion?.cancel();
            loadController?.abort();
            clearPageFrames();
            skipGap();
            leaving = false;
            clearEntrance();
            body.classList.remove('page-leaving');
            notifyPageInteraction('route', 'resume');
        }, { capture: true });

        window.addEventListener('pageshow', (event) => {
            if (!event.persisted) return;
            navigation = null;
            exitCompletion?.cancel();
            loadController?.abort();
            clearPageFrames();
            skipGap();
            if (initializingPage) {
                window.location.reload();
                return;
            }
            applyPendingState();
            leaving = false;
            clearTimeout(exitTimer);
            body.classList.remove('page-leaving');
            notifyPageInteraction('route', 'resume');
            clearEntrance();
        });
    }

    window.transitionRows = async function (input, direction, options) {
        const signal = options?.signal;
        if (signal?.aborted) return { status: 'cancelled' };

        const running = new Set();
        let stopped = false;
        let gapTimer = null;
        let finishGap = null;
        let finishAbort;
        const aborted = signal ? new Promise((resolve) => { finishAbort = resolve; }) : null;

        function cancelRunning() {
            running.forEach((animation) => animation.cancel());
            running.clear();
        }

        function onAbort() {
            stopped = true;
            clearTimeout(gapTimer);
            gapTimer = null;
            finishGap?.();
            finishGap = null;
            cancelRunning();
            finishAbort();
        }

        signal?.addEventListener('abort', onAbort, { once: true });

        try {
            const incoming = direction === 'in';
            const offset = options?.offset || 0;
            const gap = incoming ? (options?.gap ?? ROW_GAP_MS) : 0;
            const duration = options?.duration ?? (incoming ? ROW_IN_MS : ROW_OUT_MS);
            const roll = options?.roll === true;
            const verticalDirection = options?.verticalDirection === 'up' ? -1 : 1;
            const easing = options?.easing ?? (incoming
                ? 'cubic-bezier(0.22, 0.61, 0.36, 1)'
                : 'cubic-bezier(0.37, 0, 0.63, 1)');

            const elements = Array.from(input || []).filter((element) => {
                if (!element) return false;
                const rect = element.getBoundingClientRect();
                const style = getComputedStyle(element);
                return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
            });

            if (stopped) return { status: 'cancelled' };
            if (!elements.length) return signal ? { status: 'completed' } : undefined;

            if (incoming && gap > 0) {
                elements.forEach((element) => {
                    element.style.opacity = '0';
                });

                await new Promise((resolve) => {
                    finishGap = resolve;
                    gapTimer = setTimeout(() => {
                        gapTimer = null;
                        finishGap = null;
                        resolve();
                    }, gap);
                });

                if (stopped) return { status: 'cancelled' };
            }

            function getSequenceOrder(element) {
                const sequence = element.closest('[data-transition-sequence]');
                if (!sequence) return null;

                const sequenceRows = Array.from(sequence.querySelectorAll('[data-transition-row]'))
                    .filter((row) => {
                        const rect = row.getBoundingClientRect();
                        const style = getComputedStyle(row);
                        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
                    });

                const index = sequenceRows.indexOf(element);
                return index >= 0 ? index : null;
            }

            const separate = options?.separate === true;
            const groups = [];

            if (separate) {
                elements.forEach((element, index) => {
                    groups.push({ top: index, elements: [element] });
                });
            } else {
                elements.forEach((element) => {
                    const top = Math.round(element.getBoundingClientRect().top / 4) * 4;
                    let group = groups.find((item) => Math.abs(item.top - top) <= 4);

                    if (!group) {
                        group = { top, elements: [] };
                        groups.push(group);
                    }

                    group.elements.push(element);
                });

                groups.sort((a, b) => a.top - b.top);
            }

            const animations = [];

            groups.forEach((group, groupIndex) => {
                const rowNumber = groupIndex + offset;

                group.elements.forEach((element) => {
                    if (stopped) return;

                    const explicitOrder = element.dataset.transitionOrder;
                    const explicitNumber = explicitOrder === undefined ? null : Number(explicitOrder);
                    const sequenceOrder = separate ? null : getSequenceOrder(element);
                    const directionNumber = explicitNumber !== null && !Number.isNaN(explicitNumber)
                        ? explicitNumber + offset
                        : sequenceOrder !== null
                            ? sequenceOrder
                            : rowNumber;
                    const incomingX = directionNumber % 2 === 0 ? -20 : 20;
                    const outgoingX = directionNumber % 2 === 0 ? 20 : -20;
                    const fade = element.dataset.transitionMotion === 'fade';
                    const incomingStart = fade ? '0 0' : roll
                        ? (verticalDirection === -1 ? '0 100%' : '0 -100%')
                        : `${incomingX}px 0`;
                    const outgoingEnd = fade ? '0 0' : roll
                        ? (verticalDirection === -1 ? '0 -100%' : '0 100%')
                        : `${outgoingX}px 0`;

                    if (incoming) {
                        element.style.opacity = '0';
                        element.style.translate = incomingStart;
                    } else {
                        element.style.opacity = '1';
                        element.style.translate = '0 0';
                    }

                    const animation = element.animate(
                        incoming
                            ? [
                                { opacity: 0, translate: incomingStart },
                                { opacity: 1, translate: '0 0' },
                            ]
                            : [
                                { opacity: 1, translate: '0 0' },
                                { opacity: 0, translate: outgoingEnd },
                            ],
                        { duration, easing, fill: 'both' }
                    );

                    running.add(animation);
                    animations.push(animation.finished.catch(() => { }).then(() => {
                        if (stopped) return;
                        element.style.opacity = incoming ? '1' : '0';
                        element.style.translate = '0 0';
                        running.delete(animation);
                        animation.cancel();
                    }));

                    if (stopped) cancelRunning();
                });
            });

            const completion = Promise.all(animations);
            const result = signal ? await Promise.race([completion, aborted]) : await completion;
            return signal ? { status: stopped ? 'cancelled' : 'completed' } : result;
        } finally {
            stopped = true;
            signal?.removeEventListener('abort', onAbort);
            clearTimeout(gapTimer);
            cancelRunning();
        }
    };

    // ---- mobile 菜单 ----
    function initMobileMenu() {
        const btn = document.getElementById('mobile-menu-btn');
        const menu = document.getElementById('mobile-menu-dropdown');
        const main = document.querySelector('.site-main');

        if (!btn || !menu || btn.__mobileMenuReady) return;
        btn.__mobileMenuReady = true;

        const desktopQuery = window.matchMedia('(min-width: 48rem)');
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
        const body = document.body;
        let navLinks = [];

        function refreshMobileNavLinks() {
            navLinks = Array.from(menu.querySelectorAll('.mobile-menu-link'));
        }

        refreshMobileNavLinks();
        window.refreshMobileNav = refreshMobileNavLinks;
        let touchStartY = 0;
        let targetOpen = isMenuSurface();
        let operation = null;
        let routeLeaving = false;

        function isMenuSurface() {
            return body.classList.contains('mobile-menu-open');
        }

        function isVisible(element) {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
        }

        function beginOperation(interaction) {
            const op = {
                controller: new AbortController(),
                pageSignal: interaction.signal,
                timings: readWipeTimings(),
                playback: null
            };
            operation = op;
            op.onPageAbort = () => {
                if (operation === op) stopOperation();
            };
            op.pageSignal?.addEventListener('abort', op.onPageAbort, { once: true });
            return op;
        }

        function armMenuWatchdog(op) {
            clearTimeout(op.watchdog);
            const watchdog = setTimeout(() => {
                if (ownsOperation(op) && op.watchdog === watchdog) settleOperation(op);
            }, op.playback.budget + EXIT_FALLBACK_PAD_MS);
            op.watchdog = watchdog;
        }

        function ownsOperation(op) {
            return operation === op && !routeLeaving && !op.controller.signal.aborted
                && op.pageSignal === window.__pageAbort?.signal && !op.pageSignal?.aborted;
        }

        function stopOperation() {
            const op = operation;
            if (!op) return;
            operation = null;
            op.pageSignal?.removeEventListener('abort', op.onPageAbort);
            clearTimeout(op.watchdog);
            op.controller.abort();
        }

        function syncMenuInteraction() {
            const visible = isMenuSurface();
            const interactive = targetOpen && visible;
            const expanded = String(targetOpen);
            if (btn.getAttribute('aria-expanded') !== expanded) {
                btn.setAttribute('aria-expanded', expanded);
                btn.setAttribute('aria-label', targetOpen ? 'Close menu' : 'Open menu');
            }
            menu.setAttribute('aria-hidden', String(!interactive));
            menu.inert = !interactive;
            body.classList.toggle('overflow-hidden', targetOpen || visible);
            if (main) main.inert = targetOpen || visible;
        }

        function setMenuTarget(open, returnFocus = false) {
            targetOpen = open;
            if (!open && (returnFocus || menu.contains(document.activeElement))) {
                btn.focus({ preventScroll: true });
            }
            syncMenuInteraction();
        }

        function showSurface(open, showLinks = false) {
            body.classList.toggle('mobile-menu-open', open);
            menu.classList.toggle('is-open', open);
            menu.toggleAttribute('data-menu-links-visible', open && showLinks);
            syncMenuInteraction();
        }

        function settleOperation(op) {
            if (!ownsOperation(op)) return;
            stopOperation();
            showSurface(targetOpen, targetOpen);
            if (targetOpen) {
                if (!menu.contains(document.activeElement)) {
                    menu.querySelector('.mobile-menu-link')?.focus({ preventScroll: menu.scrollHeight <= menu.clientHeight });
                }
            } else {
                notifyPageInteraction('menu', 'resume', op.pageSignal);
            }
        }

        reducedMotion.addEventListener('change', () => {
            if (reducedMotion.matches && operation) settleOperation(operation);
        });

        main?.addEventListener('site:page-interaction', (event) => {
            if (event.detail.reason !== 'route') return;
            if (event.detail.phase === 'pause') {
                routeLeaving = true;
                stopOperation();
                setMenuTarget(false);
                menu.toggleAttribute('data-menu-links-visible', isMenuSurface());
            } else if (routeLeaving) {
                routeLeaving = false;
                showSurface(targetOpen, targetOpen);
            }
        });

        async function runMenuTransition(op) {
            let visible = true;
            try {
                while (ownsOperation(op)) {
                    if (visible && isMenuSurface() === targetOpen) {
                        settleOperation(op);
                        return;
                    }
                    if (!visible && isMenuSurface() !== targetOpen) showSurface(targetOpen);
                    const menuContent = isMenuSurface();
                    const incoming = !visible;
                    const direction = incoming ? 'in' : 'out';
                    const playback = {
                        isReversed: () => (targetOpen === menuContent) !== incoming,
                        budget: wipePhaseDuration(op.timings, direction, !menuContent)
                    };
                    op.playback = playback;
                    armMenuWatchdog(op);
                    await window.transitionPageWipe(menuContent ? menu : null, direction, {
                        signal: op.controller.signal, timings: op.timings, menu: menuContent, takeover: !menuContent,
                        menuPlayback: playback,
                        onPrepared: () => { if (ownsOperation(op)) armMenuWatchdog(op); }
                    });
                    if (!ownsOperation(op)) return;
                    visible = incoming !== (playback.reversed === true);
                }
            } catch (error) {
                settleOperation(op);
                console.error('Menu 转场失败:', error);
            }
        }

        function requestMenu(open, returnFocus = false) {
            if (open === targetOpen || routeLeaving || window.__pageAbort?.signal.aborted) return;
            setMenuTarget(open, returnFocus);
            if (operation) {
                operation.playback?.onTargetChange?.();
                if (operation.playback) armMenuWatchdog(operation);
                return;
            }
            const op = beginOperation(notifyPageInteraction('menu', 'pause'));
            if (reducedMotion.matches || typeof window.transitionPageWipe !== 'function') settleOperation(op);
            else runMenuTransition(op);
        }

        btn.addEventListener('click', () => {
            if (desktopQuery.matches || body.classList.contains('page-leaving')) return;
            requestMenu(!targetOpen, true);
        });


        menu.addEventListener('click', (e) => {
            const action = e.target.closest('a, button');
            if (!action || (action.matches('a[href]') && (!e.defaultPrevented || isCurrentHeaderRoute(action, new URL(action.href))))) {
                requestMenu(false, true);
            }
        });


        menu.addEventListener('touchstart', (e) => {
            touchStartY = e.touches[0].clientY;
        }, { passive: true });

        menu.addEventListener('touchmove', (e) => {
            if (menu.scrollHeight > menu.clientHeight) return;
            if (touchStartY - e.touches[0].clientY > 70) {
                requestMenu(false, true);
            }
        }, { passive: true });

        document.addEventListener('keydown', (e) => {
            if (targetOpen && e.key === 'Escape') {
                requestMenu(false, true);
            }
            if (!targetOpen || e.key !== 'Tab' || routeLeaving) return;
            const focusable = [btn, ...menu.querySelectorAll('a[href], button')]
                .filter((element) => !element.disabled && !element.closest('[inert]') && isVisible(element));
            const index = focusable.indexOf(document.activeElement);
            const next = index < 0 ? (e.shiftKey ? focusable.length - 1 : 0)
                : (index + (e.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
            e.preventDefault();
            focusable[next]?.focus({ preventScroll: menu.scrollHeight <= menu.clientHeight });
        });


        const handleDesktopChange = (event) => {
            if (event.matches && (targetOpen || isMenuSurface() || operation)) {
                const focusInside = menu.contains(document.activeElement);
                stopOperation();
                targetOpen = false;
                showSurface(false);
                notifyPageInteraction('menu', 'resume');
                if (focusInside) document.querySelector('.site-header nav a[aria-current="page"], .site-header nav a')?.focus({ preventScroll: true });
            }
        };

        if (desktopQuery.addEventListener) {
            desktopQuery.addEventListener('change', handleDesktopChange);
        } else {
            desktopQuery.addListener(handleDesktopChange);
        }


        window.addEventListener('pageshow', (event) => {
            if (event.persisted) requestMenu(false);
        });
        window.addEventListener('pagehide', () => {
            stopOperation();
            targetOpen = false;
            showSurface(false);
            notifyPageInteraction('menu', 'resume');
        }, { capture: true });
    }

    // ---- YouTube facade ----
    function initYoutubeFacade() {
        const facades = document.querySelectorAll('[data-yt-facade]');
        facades.forEach(facade => {
            const btn = facade.querySelector('.youtube-facade-btn');
            if (!btn || btn.dataset.ytReady === 'true') return;
            btn.dataset.ytReady = 'true';

            btn.addEventListener('click', () => {
                const id = facade.getAttribute('data-yt-id');
                const title = facade.getAttribute('data-yt-title') || 'YouTube video';
                if (!id) return;

                const iframe = document.createElement('iframe');
                iframe.src = 'https://www.youtube-nocookie.com/embed/' + id +
                    '?autoplay=1&controls=1&end=0&loop=0&mute=0&start=0';
                iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen';
                iframe.referrerPolicy = 'strict-origin-when-cross-origin';
                iframe.title = title;
                iframe.setAttribute('allowfullscreen', '');
                iframe.setAttribute('loading', 'eager');

                facade.innerHTML = '';
                facade.appendChild(iframe);
            });
        });
    }

    // ---- filter dropdown ----
    function initFilterDropdowns() {
        const groups = Array.from(document.querySelectorAll('[data-filter-dropdown]'));
        const timers = new WeakMap();
        const mobile = window.matchMedia('(width < 48rem)');

        function close(group) {
            clearTimeout(timers.get(group));
            timers.delete(group);
            group.classList.remove('is-open');
        }

        function open(group) {
            if (mobile.matches && group.closest('[data-blog-list-frame]')) return;
            groups.forEach((other) => {
                if (other !== group) close(other);
            });

            clearTimeout(timers.get(group));
            group.classList.add('is-open');
        }

        function scheduleClose(group) {
            clearTimeout(timers.get(group));

            if (group.classList.contains('is-pressed')) return;

            timers.set(group, setTimeout(() => {
                group.classList.remove('is-open');
                timers.delete(group);
            }, 300));
        }

        groups.forEach((group) => {
            group.addEventListener('mouseenter', () => open(group));
            group.addEventListener('mouseleave', () => scheduleClose(group));
            group.addEventListener('focusin', () => open(group));
            group.addEventListener('focusout', (event) => {
                if (!group.contains(event.relatedTarget)) scheduleClose(group);
            });
        });
    }

    // ---- 刷新滚动恢复 ----
    function initReloadScroll() {
        const storageKey = 'siteReloadScroll';
        const createID = () => crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`;
        const layout = () => (window.matchMedia('(width < 48rem)').matches ? 'mobile'
            : window.matchMedia('(min-width: 80rem)').matches ? 'wide' : 'desktop')
            + (shortViewport.active ? ':short' : '');
        const excluded = 'pre, .highlight, .chroma, .mermaid-wrapper, .mermaid, [data-prose-table-scroll], [data-reader-code-scroll], .tooltip, [popover], dialog, [data-blog-filter-panel], [data-filter-dropdown]';

        function scrollable(element, allowHidden = false) {
            if (!element || element.clientHeight <= 0 || element.scrollHeight <= element.clientHeight + 1
                || !element.getClientRects().length || element.closest(excluded)) return false;
            const style = getComputedStyle(element);
            return (allowHidden || style.visibility !== 'hidden') && (/^(auto|scroll)$/.test(style.overflowY)
                || (element === document.scrollingElement && shortViewport.active && style.overflowY === 'visible')
                || (element.matches('.site-shell') && document.body.classList.contains('mobile-menu-open')));
        }

        function selector(element) {
            if (element === document.scrollingElement) return 'document';
            const parts = [];
            while (element && !element.matches('.site-shell')) {
                let index = 1;
                for (let sibling = element.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
                    if (sibling.localName === element.localName) index++;
                }
                parts.unshift(`${element.localName}:nth-of-type(${index})`);
                element = element.parentElement;
            }
            return ['.site-shell', ...parts].join(' > ');
        }

        function contentTop(element) {
            let top = 0;
            for (let node = element; node; node = node.offsetParent) top += node.offsetTop;
            return top;
        }

        function readingAnchor(element) {
            const articleHost = element.matches('[data-article-scroll]')
                ? element
                : (element === document.scrollingElement && shortViewport.active
                    ? document.querySelector('[data-blog-single-frame] [data-article-scroll]')
                    : null);
            if (!articleHost || element.scrollTop <= 0) return;
            const children = Array.from(articleHost.querySelector('.article-content.prose')?.children || []);
            const top = element === document.scrollingElement ? 0 : contentTop(element);
            const index = children.findIndex(child => child.offsetHeight > 0
                && contentTop(child) - top + child.offsetHeight > element.scrollTop);
            if (index < 0) return;
            return { index, offset: element.scrollTop - (contentTop(children[index]) - top) };
        }

        function ensureEntry() {
            let entry = history.state?.reloadScroll;
            if (entry?.url !== window.location.href) {
                entry = { id: createID(), url: window.location.href };
                history.replaceState({ ...(history.state || {}), reloadScroll: entry }, '', window.location.href);
            }
            return entry;
        }
        const entry = ensureEntry();
        document.addEventListener('site:page', ensureEntry);
        window.addEventListener('hashchange', ensureEntry);

        window.addEventListener('pagehide', () => {
            const positions = [];
            const elements = new Set([document.scrollingElement, ...document.querySelectorAll('.site-shell, .site-main, .site-main *')]);
            elements.forEach(element => {
                if (scrollable(element)) positions.push({
                    selector: selector(element), top: element.scrollTop,
                    anchor: readingAnchor(element)
                });
            });
            const context = {};
            document.dispatchEvent(new CustomEvent('site:reload-scroll-context', { detail: { phase: 'save', context } }));
            try {
                const snapshot = { id: ensureEntry().id, url: window.location.href, layout: layout(), positions, context };
                sessionStorage.setItem(storageKey, JSON.stringify(snapshot));
            } catch (e) { }
        });

        let saved;
        try {
            const snapshot = JSON.parse(sessionStorage.getItem(storageKey));
            if (snapshot?.id === entry.id) saved = snapshot;
        } catch (e) { }
        if (performance.getEntriesByType?.('navigation')[0]?.type !== 'reload'
            || saved?.url !== window.location.href || saved.layout !== layout()) return;
        const signal = window.__pageAbort?.signal;
        let cancelled = false;
        const cancel = () => { cancelled = true; };
        window.addEventListener('popstate', cancel, { once: true, signal });
        document.querySelector('.site-main')?.addEventListener('site:page-interaction', event => {
            if (event.detail.reason === 'route' && event.detail.phase === 'pause') cancel();
        }, { signal });
        const valid = () => !cancelled && !signal?.aborted && signal === window.__pageAbort?.signal
            && saved.url === window.location.href && saved.layout === layout()
            && saved.id === history.state?.reloadScroll?.id;

        const articleScroller = document.querySelector('[data-blog-single-frame] [data-article-scroll]');
        const activeArticleOwner = articleScroller
            ? (shortViewport.active ? document.scrollingElement : articleScroller)
            : null;
        const articlePosition = activeArticleOwner
            && saved.positions.find(position => position.selector === selector(activeArticleOwner));
        if (articlePosition) {
            history.scrollRestoration = 'manual';
            const lifecycle = new AbortController();
            const options = { signal: lifecycle.signal };
            const article = articleScroller.querySelector('.article-content.prose');
            let anchor = articlePosition.anchor;
            let fontsReady = !document.fonts;
            let loaded = document.readyState === 'complete';
            const observer = new ResizeObserver(correct);
            function stop() {
                cancel();
                observer.disconnect();
                lifecycle.abort();
            }
            function correct() {
                if (!valid()) { stop(); return; }
                saved.positions.forEach(position => {
                    const element = position.selector === 'document' ? document.scrollingElement
                        : document.querySelector(position.selector);
                    const hiddenByEntrance = (element === articleScroller || element === activeArticleOwner) && document.body.classList.contains('page-loading');
                    if (!scrollable(element, hiddenByEntrance)) return;
                    const baseTop = element === document.scrollingElement ? 0 : contentTop(element);
                    const child = element === activeArticleOwner && anchor ? article?.children[anchor.index] : null;
                    const top = child ? contentTop(child) - baseTop + anchor.offset : position.top;
                    restoreScrollPosition(element, {
                        top: Math.max(0, Math.min(top, element.scrollHeight - element.clientHeight)),
                        left: element.scrollLeft, behavior: 'instant'
                    });
                });
            }
            function hasPendingVisibleMermaid() {
                if (!article) return false;
                const ownerRect = activeArticleOwner === document.scrollingElement
                    ? { top: 0, bottom: window.innerHeight }
                    : activeArticleOwner.getBoundingClientRect();
                return Array.from(article.querySelectorAll('.mermaid-wrapper:not([data-mermaid-settled])')).some(wrapper => {
                    if (wrapper.hasAttribute('data-mermaid-loading')) return true;
                    const rect = wrapper.getBoundingClientRect();
                    return rect.bottom > ownerRect.top && rect.top < ownerRect.bottom;
                });
            }
            function finish() {
                correct();
                if (loaded && fontsReady && !hasPendingVisibleMermaid()) stop();
            }
            for (const type of ['wheel', 'touchstart', 'pointerdown']) {
                window.addEventListener(type, stop, { ...options, capture: true, passive: true });
            }
            window.addEventListener('keydown', event => {
                if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) stop();
            }, { ...options, capture: true });
            window.addEventListener('popstate', stop, options);
            window.addEventListener('pagehide', stop, options);
            signal?.addEventListener('abort', stop, { once: true, ...options });
            document.addEventListener('site:mermaid-settled', finish, options);
            correct();
            anchor ||= readingAnchor(activeArticleOwner);
            if (article) {
                observer.observe(article);
                Array.from(article.children).forEach(child => observer.observe(child));
            }
            document.fonts?.ready.then(() => { fontsReady = true; finish(); });
            if (!loaded) window.addEventListener('load', () => { loaded = true; finish(); }, { once: true, ...options });
            finish();
            return;
        }

        async function restore() {
            if (!valid()) return;
            document.dispatchEvent(new CustomEvent('site:reload-scroll-context', {
                detail: { phase: 'restore', context: saved.context }
            }));
            void document.querySelector('.site-shell')?.offsetHeight;
            await document.fonts?.ready;
            requestAnimationFrame(() => requestAnimationFrame(() => {
                if (!valid()) return;
                saved.positions.forEach(position => {
                    const element = position.selector === 'document' ? document.scrollingElement
                        : document.querySelector(position.selector);
                    if (!scrollable(element)) return;
                    restoreScrollPosition(element, {
                        top: Math.max(0, Math.min(position.top, element.scrollHeight - element.clientHeight)),
                        left: element.scrollLeft, behavior: 'instant'
                    });
                });
            }));
        }
        if (document.readyState === 'complete') restore();
        else window.addEventListener('load', restore, { once: true, signal });
    }

    // ---- init ----
    initReloadScroll();
    document.addEventListener('DOMContentLoaded', () => {
        initPageTransitions();
        initMobileMenu();
        initYoutubeFacade();
        initFilterDropdowns();
    });

})();
