window.pageReady(() => {
    if (document.documentElement.hasAttribute('data-legacy-reading')) return;
    const scroller = document.querySelector('[data-article-scroll]');
    const articleContent = scroller?.querySelector('.article-content.prose');
    const tocLinks = document.querySelectorAll('.toc a[href^="#"]');
    const scrollBar = document.querySelector('[data-scrollbar]');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const shortViewport = window.siteShortViewport;
    const isDocumentScroll = () => !!shortViewport?.active;

     

    let target = scroller?.scrollTop || 0;
    let current = target;
    let rafId = null;
    let animating = false;
    let stopped = false;
    let tocTarget = null;
    let docTocTargetTop = null;
    let tocReleaseTimer = null;
    let readingSnapshot = { top: 0, anchor: null };

    function captureReading() {
        if (!scroller || !shortViewport) return;
        readingSnapshot = shortViewport.captureReadingAnchor(scroller, articleContent, isDocumentScroll());
    }

    function maxScroll() {
        return scroller ? scroller.scrollHeight - scroller.clientHeight : 0;
    }

    function clampScroll(value) {
        return Math.max(0, Math.min(maxScroll(), value));
    }

    function tick() {
        animating = true;

        const diff = target - current;

        if (Math.abs(diff) < 0.5) {
            current = target;
            scroller.scrollTop = clampScroll(current);
            animating = false;
            rafId = null;
            releaseTocTarget();
            return;
        }

        current += diff * 0.2;
        scroller.scrollTop = clampScroll(current);
        rafId = requestAnimationFrame(tick);
    }

    function startTick() {
        if (!rafId && !stopped) {
            rafId = requestAnimationFrame(tick);
        }
    }

    function scrollTo(value, options) {
        if (!scroller) return;

        const opts = options || {};
        const destination = clampScroll(value);
        if (opts.tocTarget && !stopped) {
            tocTarget = opts.tocTarget;
            highlightToc(tocTarget);
        }

        if (opts.immediate || reducedMotion.matches) {
            target = destination;
            current = destination;
            if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            animating = false;
            scroller.scrollTop = destination;
            releaseTocTarget();
            return;
        }

        target = destination;
        current = scroller.scrollTop;
        startTick();
    }

    const articleScroll = {
        scrollTo,
        stop() {
            stopped = true;
            if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            if (tocTarget) animating = false;
            releaseTocTarget();
        },
        start() {
            stopped = false;
        },
        get isStopped() {
            return stopped;
        },
        resize() {},
    };

    const pageSignal = window.__pageAbort?.signal;
    const scrollPauses = new Set();
    document.querySelector('.site-main')?.addEventListener('site:page-interaction', event => {
        const { reason, phase } = event.detail;
        if (reason !== 'menu' && reason !== 'route') return;
        if (phase === 'pause') {
            scrollPauses.add(reason);
            scrollTo(scroller?.scrollTop || 0, { immediate: true });
            articleScroll.stop();
        } else if (phase === 'resume') {
            scrollPauses.delete(reason);
            if (!scrollPauses.size) articleScroll.start();
        }
    }, { signal: pageSignal });
    document.addEventListener('astral:article-scroll-stop', articleScroll.stop, { signal: pageSignal });
    document.addEventListener('astral:article-scroll-start', articleScroll.start, { signal: pageSignal });
    reducedMotion.addEventListener('change', () => {
        if (scroller) scrollTo(scroller.scrollTop, { immediate: true });
    }, { signal: pageSignal });
    pageSignal?.addEventListener('abort', articleScroll.stop, { once: true });

    if (scroller) {
        scroller.addEventListener('wheel', (event) => {
            if (event.ctrlKey || stopped || isDocumentScroll()) return;
            interruptTocScroll();
            if (reducedMotion.matches) return;
            event.preventDefault();
            if (!animating && !rafId) current = target = scroller.scrollTop;
            target = clampScroll(target + event.deltaY);
            startTick();
        }, { passive: false, signal: pageSignal });

         
        scroller.addEventListener('scroll', () => {
            if (!animating) {
                current = scroller.scrollTop;
                target = scroller.scrollTop;
            }
            if (!isDocumentScroll()) captureReading();
        }, { passive: true, signal: pageSignal });

        window.addEventListener('scroll', () => {
            if (!isDocumentScroll()) return;
            captureReading();
            if (tocTarget && docTocTargetTop !== null && Math.abs(window.scrollY - docTocTargetTop) <= 2) {
                releaseTocTarget();
                return;
            }
            updateActiveToc();
        }, { passive: true, signal: pageSignal });

        window.addEventListener('scrollend', () => {
            if (isDocumentScroll() && tocTarget) releaseTocTarget();
        }, { passive: true, signal: pageSignal });

        window.addEventListener('wheel', () => {
            if (isDocumentScroll() && tocTarget) releaseTocTarget();
        }, { passive: true, signal: pageSignal });

        window.addEventListener('touchmove', () => {
            if (isDocumentScroll() && tocTarget) releaseTocTarget();
        }, { passive: true, signal: pageSignal });

        shortViewport?.onChange(() => {
            const toDocument = isDocumentScroll();
            if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            animating = false;
            releaseTocTarget();
            shortViewport.restoreReadingAnchor(scroller, readingSnapshot, toDocument);
            current = target = scroller.scrollTop;
            captureReading();
            updateActiveToc();
        }, pageSignal);
    }

     

    // ---- scrollbar ----

    if (scroller) window.createReaderScrollbar(scroller, {
        track: scrollBar,
        scrollTo: value => scrollTo(value, { immediate: true }),
        canScroll: () => !stopped,
        signal: pageSignal
    });

     

    // ---- navigator ----

    const headings = scroller
        ? Array.from(scroller.querySelectorAll('h2[id], h3[id]'))
        : [];

    function highlightToc(heading) {
        tocLinks.forEach(link => {
            link.classList.toggle('is-active', link.getAttribute('href') === `#${heading.id}`);
        });
    }

    function releaseTocTarget() {
        clearTimeout(tocReleaseTimer);
        tocReleaseTimer = null;
        docTocTargetTop = null;
        if (!tocTarget) return;
        tocTarget = null;
        if (!pageSignal?.aborted) updateActiveToc();
    }

    function interruptTocScroll() {
        if (!tocTarget) return;
        if (isDocumentScroll()) {
            window.scrollTo({ top: window.scrollY, left: window.scrollX, behavior: 'instant' });
            releaseTocTarget();
            return;
        }
        scrollTo(scroller.scrollTop, { immediate: true });
    }

    function updateActiveToc() {
        if (tocTarget || !scroller || headings.length === 0) return;

        const scrollerTop = isDocumentScroll() ? 0 : scroller.getBoundingClientRect().top;
        let currentHeading = headings[0];

        headings.forEach((heading) => {
            if (heading.getBoundingClientRect().top - scrollerTop <= 72) {
                currentHeading = heading;
            }
        });

        highlightToc(currentHeading);
    }

    if (scroller && headings.length > 0) {
        scroller.addEventListener('scroll', updateActiveToc, { passive: true, signal: pageSignal });
        scroller.addEventListener('touchmove', interruptTocScroll, { passive: true, signal: pageSignal });
        document.addEventListener('keydown', event => {
            if (!tocTarget || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
            const element = event.target;
            if (!isDocumentScroll() && !scroller.contains(element) && !element.closest?.('.toc')) return;
            if (element.isContentEditable || element.closest?.('input, textarea, select')) return;
            if (event.key === ' ' && element.closest?.('button, [role="button"]')) return;
            if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) interruptTocScroll();
        }, { signal: pageSignal });
        requestAnimationFrame(updateActiveToc);
    }

    tocLinks.forEach((link) => {
        link.addEventListener('click', (event) => {
            const targetNode = document.getElementById(link.getAttribute('href').slice(1));
            if (!targetNode) return;

            event.preventDefault();

            if (scroller && !isDocumentScroll()) {
                const top = scroller.scrollTop
                    + targetNode.getBoundingClientRect().top
                    - scroller.getBoundingClientRect().top
                    - 24;
                scrollTo(top, { tocTarget: targetNode });
            } else {
                const max = Math.max(0, (document.scrollingElement?.scrollHeight || 0) - window.innerHeight);
                const top = Math.max(0, Math.min(max, window.scrollY + targetNode.getBoundingClientRect().top - 24));
                if (stopped || reducedMotion.matches) {
                    releaseTocTarget();
                    window.scrollTo({ top, behavior: 'instant' });
                    updateActiveToc();
                } else {
                    tocTarget = targetNode;
                    docTocTargetTop = top;
                    highlightToc(tocTarget);
                    clearTimeout(tocReleaseTimer);
                    tocReleaseTimer = setTimeout(releaseTocTarget, 1200);
                    window.scrollTo({ top, behavior: 'smooth' });
                }
            }

        }, { signal: pageSignal });
    });
});
