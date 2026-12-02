import { createDiscoPagination } from './disco-pagination.js';
import { cancelOnMultiTouch, touchDistance, TOUCH_COMMIT_PX, verticalIntent } from './disco-touch.js';

(function () {

// ============================================================
// mobile
// ============================================================
window.pageReady(() => {
    if (document.documentElement.hasAttribute('data-legacy-reading')) return;
    const mobile = window.matchMedia('(width < 48rem)');
    const shortViewport = window.siteShortViewport;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const root = document.querySelector('[data-single-mobile]');
    const pageSignal = window.__pageAbort?.signal;
    if (!root || pageSignal?.aborted || root.__singleMobileController) return;

    const lifecycle = new AbortController();
    const signal = lifecycle.signal;
    const main = root.closest('.site-main');
    const frame = root.closest('[data-single-mobile-frame]');
    const mainRegion = root.querySelector('[data-single-mobile-main]');
    const viewport = root.querySelector('[data-single-mobile-viewport]');
    const nav = root.querySelector('[data-single-mobile-nav]');
    const pagination = nav && createDiscoPagination(nav, page => {
        if (!canInteract() || operation) return;
        clearWheel();
        goToPage(page);
    }, signal);
    const WHEEL_THRESHOLD_PX = 20;
    const WHEEL_IDLE_MS = 450;
    const measurements = new Map();
    const typographyProperties = [
        'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontStretch',
        'fontVariationSettings', 'fontOpticalSizing', 'fontFeatureSettings', 'fontKerning',
        'fontVariantLigatures', 'lineHeight', 'letterSpacing', 'wordSpacing',
        'textTransform', 'whiteSpace', 'wordBreak', 'overflowWrap', 'textWrap', 'writingMode', 'direction'
    ];

    let slides = [];
    let currentPage = 0;
    let operation = null;
    let disposed = false;
    const paused = new Set();
    let initialized = false;
    let touchGesture = null;
    let wheelBurst = null;
    let wheelTimer = null;
    let measurementRevision = 0;
    let layoutFrame = null;
    let forceInvalidation = false;
    let layoutSnapshot = new Map();
    let rootWidth = 0;
    let resizeObserver = null;
    let styleObserver = null;
    let checkingCapacity = false;
    let suspendedScroll = null;
    let readingScroll = null;
    let shortReading = { top: 0, anchor: null };
    let scrollFocus = null;
    const historyPath = window.location.pathname + window.location.search;
    let historyStructure = '';

    function restoreHistoryView() {
        currentPage = 0;
        const entry = history.state?.discoSingle;
        const saved = entry?.path === historyPath ? entry.mobile : null;
        if (!saved || !Number.isInteger(saved.page) || saved.page < 0) return;
        const legacySlides = slides.filter(slide => slide.dataset.singleMobileSlide !== 'listen');
        const restoredSlides = saved.structure === historyStructure ? slides
            : saved.structure === JSON.stringify(legacySlides.map(slide => slide.dataset.singleMobileSlide)) ? legacySlides : null;
        if (!restoredSlides || saved.page >= restoredSlides.length) return;
        currentPage = slides.indexOf(restoredSlides[saved.page]);
    }

    function saveHistoryView() {
        if (!mobile.matches || disposed || signal.aborted || pageSignal?.aborted
            || window.location.pathname + window.location.search !== historyPath) return;
        const entry = history.state?.discoSingle;
        try {
            history.replaceState({
                ...(history.state || {}),
                discoSingle: {
                    ...(entry?.path === historyPath ? entry : {}),
                    path: historyPath,
                    mobile: { page: currentPage, structure: historyStructure }
                }
            }, '', window.location.href);
        } catch (error) {
            console.warn('Single 视口历史状态保存失败:', error);
        }
    }

    function measurementKey(element) {
        if (!element || !mobile.matches) return null;
        if (root.getBoundingClientRect().width <= 0) return null;
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        const style = getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden') return null;
        return JSON.stringify([rect.width, ...typographyProperties.map((property) => style[property])]);
    }

    function hasMeasurementView(record) {
        const children = Array.from(record.element.childNodes);
        return !record.viewNodes || (children.length === record.viewNodes.length
            && children.every((node, index) => node === record.viewNodes[index]));
    }

    function restoreMeasurement(record) {
        if (hasMeasurementView(record)) record.element.replaceChildren(...record.originalNodes);
    }

    function cachedMeasurement(element) {
        const record = measurements.get(element);
        if (!record) return null;
        const key = measurementKey(element);
        if (key && record.revision === measurementRevision && record.key === key && hasMeasurementView(record)) return record;
        restoreMeasurement(record);
        measurements.delete(element);
        return null;
    }

    function rememberMeasurement(element, build) {
        const record = {
            element, originalNodes: Array.from(element.childNodes), viewNodes: null,
            revision: measurementRevision, key: null, targets: []
        };
        measurements.set(element, record);
        element.replaceChildren();

        try {
            record.targets = build(record.originalNodes);
            record.viewNodes = Array.from(element.childNodes);
            record.key = measurementKey(element);
            if (!record.key || record.targets.includes(element)) {
                restoreMeasurement(record);
                measurements.delete(element);
                return [element];
            }
            return record.targets;
        } catch (error) {
            record.element.replaceChildren(...record.originalNodes);
            measurements.delete(element);
            throw error;
        }
    }

    function measurementSources() {
        const sources = Array.from(root.querySelectorAll(
            '.track-number, .track-title, .credit-role, .credit-name, [data-single-mobile-note-title], [data-single-mobile-note-content]'
        ));
        root.querySelectorAll('[data-single-mobile-note-content]').forEach((content) => {
            sources.push(...content.querySelectorAll('p, h2, h3, h4, li'));
        });
        return sources;
    }

    function readLayout() {
        const snapshot = new Map();
        if (!mobile.matches) return { width: 0, snapshot };
        const width = root.getBoundingClientRect().width;
        measurementSources().forEach((element) => {
            const key = measurementKey(element);
            if (key) snapshot.set(element, key);
        });
        return { width, snapshot };
    }

    function captureLayout() {
        const layout = readLayout();
        rootWidth = layout.width;
        layoutSnapshot = layout.snapshot;
    }

    function invalidateMeasurements() {
        if (disposed || signal.aborted) return;
        forceInvalidation = false;
        if (operation && slides[currentPage]?.dataset.singleMobileSlide !== 'identity') cancelOperation();
        const scroll = captureScroll(slides[currentPage]);
        measurements.forEach(restoreMeasurement);
        measurements.clear();
        measurementRevision++;
        restoreScroll(scroll);
        updateCapacity();
        captureLayout();
    }

    function checkLayout() {
        if (disposed || signal.aborted || !initialized) return;
        if (paused.has('page-wipe') || operation?.wipeActive) return;
        const layout = readLayout();
        const changed = layout.width !== rootWidth || Array.from(layout.snapshot).some(([element, key]) => {
            return layoutSnapshot.has(element) && layoutSnapshot.get(element) !== key;
        });
        if (forceInvalidation || changed) {
            forceInvalidation = false;
            invalidateMeasurements();
        } else {
            layoutSnapshot = layout.snapshot;
            updateCapacity();
        }
    }

    function scheduleLayoutCheck(force = false) {
        if (disposed || signal.aborted) return;
        forceInvalidation ||= force;
        if (paused.has('page-wipe') || operation?.wipeActive) return;
        if (layoutFrame !== null) return;
        layoutFrame = requestAnimationFrame(() => {
            layoutFrame = null;
            checkLayout();
        });
    }

    // ---- 容量 ----

    function capacityAttribute(element, name, value) {
        if (!element || element.getAttribute(name) === value) return;
        if (value === null) element.removeAttribute(name);
        else element.setAttribute(name, value);
    }

    function primaryScrollOwner(slide = slides[currentPage]) {
        if (root.hasAttribute('data-single-mobile-escape')) return mainRegion;
        if (!slide) return null;
        if (slide.getAttribute('data-single-mobile-overflow') === 'flow') return slide;
        return slide.querySelector('[data-single-mobile-scroll], [data-single-mobile-note-scroll]') || slide;
    }

    function captureScroll(slide) {
        if (!slide) return null;
        const elements = new Set([mainRegion, slide, ...slide.querySelectorAll('[data-single-mobile-scroll], [data-single-mobile-note-scroll]')]);
        const anchor = slide.querySelector('[data-single-mobile-note-content], .track-row, .credit-row')
            || slide.querySelector('[data-single-mobile-group]') || slide;
        const rect = anchor.getBoundingClientRect();
        const group = slide.querySelector('[data-single-mobile-group]');
        const rootRect = mainRegion.getBoundingClientRect();
        return {
            slide,
            entries: Array.from(elements, (element) => ({ element, top: element.scrollTop })),
            owner: primaryScrollOwner(slide), anchor, anchorTop: rect.top,
            measurable: rect.width > 0 && rect.height > 0,
            geometry: JSON.stringify([rootRect.width, rootRect.height, group?.getBoundingClientRect().height, group?.scrollHeight,
                ...Array.from(elements, (element) => [element.clientHeight, element.scrollHeight])])
        };
    }

    function restoreScroll(scroll, transfer = false) {
        if (!scroll) return;
        scroll.entries.forEach(({ element, top }) => {
            if (element.scrollTop !== top) element.scrollTop = top;
        });
        const owner = primaryScrollOwner();
        const distance = scroll.entries.reduce((sum, entry) => sum + Math.max(0, entry.top), 0);
        if (!transfer || !owner || !distance || !root.contains(scroll.anchor)) return;
        if (!scroll.measurable && owner === scroll.owner) return;
        const delta = scroll.measurable ? scroll.anchor.getBoundingClientRect().top - scroll.anchorTop : distance;
        if (delta) owner.scrollTop += delta;
    }

    function clearCapacity() {
        updateScrollFocus(null);
        capacityAttribute(root, 'data-single-mobile-escape', null);
        capacityAttribute(frame, 'data-single-mobile-compact', null);
        slides.forEach((slide) => capacityAttribute(slide, 'data-single-mobile-overflow', null));
    }

    function minimumReadingLine(slide) {
        const text = slide.querySelector('[data-single-mobile-title], .track-title, .credit-name, [data-single-mobile-note-content], [data-single-mobile-heading]') || slide;
        const style = getComputedStyle(text);
        return Math.max(1, parseFloat(style.lineHeight) || parseFloat(style.fontSize) || 1);
    }

    function availableHeight() {
        const top = root.querySelector('[data-single-mobile-footer]').getBoundingClientRect().height;
        const bottom = document.getElementById('mobile-navigation').getBoundingClientRect().height;
        return Math.max(0, frame.closest('.site-shell').clientHeight - 2 * Math.max(top, bottom));
    }

    function updateScrollFocus(owner) {
        const next = owner && owner.scrollHeight > owner.clientHeight + 1 ? owner : null;
        if (scrollFocus?.element === next) return;
        const focused = scrollFocus?.element === document.activeElement;
        if (scrollFocus) capacityAttribute(scrollFocus.element, 'tabindex', scrollFocus.original);
        scrollFocus = next ? { element: next, original: next.getAttribute('tabindex') } : null;
        if (next && scrollFocus.original === null) next.setAttribute('tabindex', '0');
        if (focused && next && !paused.size) next.focus({ preventScroll: true });
    }

    function updateCapacity(cancelOnChange = true) {
        if (disposed || signal.aborted || checkingCapacity || !viewport || !frame) return;
        if (!mobile.matches) { clearCapacity(); return; }
        if (shortViewport?.isMobile) {
            clearCapacity();
            pagination?.position(slides[currentPage], true);
            return;
        }
        const slide = slides[currentPage];
        const group = slide?.querySelector('[data-single-mobile-group]');
        if (!group || root.getBoundingClientRect().width <= 0) return;
        const currentScroll = captureScroll(slide);
        const currentDistance = currentScroll.entries.reduce((sum, entry) => sum + Math.max(0, entry.top), 0);
        const previousDistance = readingScroll?.entries.reduce((sum, entry) => sum + Math.max(0, entry.top), 0) || 0;
        const useReading = readingScroll?.slide === slide && readingScroll.geometry !== currentScroll.geometry
            && previousDistance > 0 && (!currentDistance || Math.abs(previousDistance - currentDistance) < 1);
        const scroll = suspendedScroll || (useReading
            ? readingScroll : currentScroll);
        suspendedScroll = null;
        const previousMode = slide.getAttribute('data-single-mobile-overflow');
        const previousEscape = root.hasAttribute('data-single-mobile-escape');
        const previousCompact = frame.hasAttribute('data-single-mobile-compact');
        checkingCapacity = true;

        try {
            capacityAttribute(root, 'data-single-mobile-escape', null);
            capacityAttribute(frame, 'data-single-mobile-compact', null);
            capacityAttribute(slide, 'data-single-mobile-overflow', null);
            const line = minimumReadingLine(slide);
            const room = availableHeight();
            const transform = getComputedStyle(group).transform;
            const offset = transform === 'none' ? 0 : Math.abs(new DOMMatrix(transform).m42);
            let mode = Math.max(group.getBoundingClientRect().height, group.scrollHeight) + 2 * offset > room + 1 ? 'compact' : null;
            if (mode) capacityAttribute(slide, 'data-single-mobile-overflow', mode);
            if (room + 1 < line) {
                capacityAttribute(frame, 'data-single-mobile-compact', '');
            }
            const escape = viewport.clientHeight + 1 < line;

            if (escape) {
                mode = 'flow';
            } else {
                const bounds = viewport.getBoundingClientRect();
                const content = group.getBoundingClientRect();
                const top = content.top + slide.scrollTop;
                if (top < bounds.top - 1 || top + Math.max(content.height, group.scrollHeight) > bounds.top + bounds.height + 1) {
                    mode = 'compact';
                    capacityAttribute(slide, 'data-single-mobile-overflow', mode);
                }
                const body = slide.querySelector('[data-single-mobile-scroll], [data-single-mobile-note-scroll]');
                if (body && body.clientHeight + 1 < Math.min(body.scrollHeight, line)) mode = 'flow';
            }

            const compact = frame.hasAttribute('data-single-mobile-compact');
            const changed = mode !== previousMode || escape !== previousEscape || compact !== previousCompact;
            if (changed && cancelOnChange && operation) cancelOperation();
            capacityAttribute(slide, 'data-single-mobile-overflow', mode);
            capacityAttribute(root, 'data-single-mobile-escape', escape ? '' : null);
            if (changed) {
                touchGesture = null;
                if (wheelBurst) wheelBurst.blocked = true;
                if (escape) clearWheel();
            }
            restoreScroll(scroll, true);
            pagination?.position(group, !!mode || escape);
            updateScrollFocus(primaryScrollOwner(slide));
            readingScroll = captureScroll(slide);
            if (changed) captureLayout();
        } finally {
            checkingCapacity = false;
        }
    }

    function tokenize(text, element) {
        const tokens = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(text)
            ? Array.from(text)
            : text.split(/(\s+)/).filter(Boolean);

        const width = element.getBoundingClientRect().width;
        if (!width) {
            return tokens.flatMap((token) => {
                return token.trim() && token.length > 24 ? Array.from(token) : [token];
            });
        }

        const probe = document.createElement('span');
        probe.style.position = 'absolute';
        probe.style.visibility = 'hidden';
        probe.style.whiteSpace = 'nowrap';

        return tokens.flatMap((token) => {
            if (!token.trim()) return [token];

            probe.textContent = token;
            element.appendChild(probe);
            const tokenWidth = probe.getBoundingClientRect().width;
            probe.remove();

            return tokenWidth > width ? Array.from(token) : [token];
        });
    }

    function splitLines(element) {
        if (!element) return [];
        const cached = cachedMeasurement(element);
        if (!measurementKey(element)) return [element];
        if (cached) return cached.targets;
        if (element.querySelector('*')) return wrapBlock(element);

        const text = element.textContent.trim();
        if (!text) return [element];

        return rememberMeasurement(element, () => {
            void element.offsetWidth;

            const pieces = tokenize(text, element).map((token) => {
                const piece = document.createElement('span');
                piece.textContent = token;
                element.appendChild(piece);
                return piece;
            });

            const lines = [];
            let current = null;

            pieces.forEach((piece) => {
                if (!piece.textContent.trim()) {
                    if (current) current.elements.push(piece);
                    return;
                }

                const top = Math.round(piece.getBoundingClientRect().top);

                if (!current || Math.abs(top - current.top) > 2) {
                    current = { top, elements: [] };
                    lines.push(current);
                }

                current.elements.push(piece);
            });

            element.textContent = '';

            if (!lines.length) {
                element.textContent = text;
                return [element];
            }

            const targets = lines.map((line) => {
                const mask = document.createElement('span');
                mask.className = 'single-mobile-line-mask';

                const inner = document.createElement('span');
                inner.className = 'single-mobile-line-inner';

                line.elements.forEach((piece) => inner.appendChild(piece));
                mask.appendChild(inner);
                element.appendChild(mask);

                return inner;
            });

            return targets;
        });
    }

    function wrapBlock(element) {
        if (!element) return [];
        const cached = cachedMeasurement(element);
        if (!measurementKey(element)) return [element];
        if (cached) return cached.targets;

        return rememberMeasurement(element, (originalNodes) => {
            const mask = document.createElement('span');
            mask.className = 'single-mobile-line-mask';

            const inner = document.createElement('span');
            inner.className = 'single-mobile-line-inner';

            originalNodes.forEach((node) => inner.appendChild(node));
            mask.appendChild(inner);
            element.appendChild(mask);
            return [inner];
        });
    }

    function textBlockTargets(block) {
        const cached = cachedMeasurement(block);
        if (cached) return cached.targets;
        return block.querySelector('*') ? wrapBlock(block) : splitLines(block);
    }

    function splitNoteLines(block, op) {
        if (!measurementKey(block)) return [block];
        if (block.querySelector(':not(a, em, strong, b, i, s, del, span, code, br), [id]')) {
            return wrapBlock(block);
        }

        const range = document.createRange();
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
        const fragments = [];
        const lineHeight = parseFloat(getComputedStyle(block).lineHeight) || 0;
        let lineStart = { node: block, offset: 0 };
        let lineTop = null;
        let node;

        function captureLine(endNode, endOffset) {
            range.setStart(lineStart.node, lineStart.offset);
            range.setEnd(endNode, endOffset);
            fragments.push(range.cloneContents());
            lineStart = { node: endNode, offset: endOffset };
            lineTop = null;
        }

        while ((node = walker.nextNode())) {
            if (node.nodeType === Node.ELEMENT_NODE) {
                if (node.tagName === 'BR') {
                    const parent = node.parentNode;
                    const index = Array.prototype.indexOf.call(parent.childNodes, node);
                    captureLine(parent, index);
                    lineStart = { node: parent, offset: index + 1 };
                }
                continue;
            }

            let offset = 0;

            for (const character of node.textContent) {
                const end = offset + character.length;
                range.setStart(node, offset);
                range.setEnd(node, end);
                const rect = Array.from(range.getClientRects()).find((item) => item.width > 0 && item.height > 0);

                if (rect) {
                    const threshold = Math.max(lineHeight, rect.height) / 2;
                    if (lineTop !== null && Math.abs(rect.top - lineTop) > threshold) {
                        captureLine(node, offset);
                    }
                    if (lineTop === null) lineTop = rect.top;
                }

                offset = end;
            }
        }

        if (lineTop !== null) captureLine(block, block.childNodes.length);
        if (!fragments.length) return [];

        const original = document.createDocumentFragment();
        while (block.firstChild) original.appendChild(block.firstChild);
        op.restores.push(() => block.replaceChildren(original));

        const targets = fragments.map((fragment) => {
            const mask = document.createElement('span');
            mask.className = 'single-mobile-line-mask';

            const inner = document.createElement('span');
            inner.className = 'single-mobile-line-inner';
            if (!fragment.textContent.trim()) fragment.appendChild(document.createElement('br'));
            inner.appendChild(fragment);
            mask.appendChild(inner);
            block.appendChild(mask);

            return inner;
        });

        return targets;
    }

    function noteBodyTargets(slide, op) {
        const content = slide.querySelector('[data-single-mobile-note-content]');
        if (!content) return [];

        const blocks = Array.from(content.children).filter((block) => block.tagName !== 'BR');
        if (!blocks.length) return [content];

        return blocks.flatMap((block) => {
            if (block.matches('p, h2, h3, h4')) return splitNoteLines(block, op);

            if (block.matches('ul, ol')) {
                return Array.from(block.children).flatMap((item) => splitNoteLines(item, op));
            }

            return [block];
        });
    }

    function slideTargets(slide, op) {
        if (!slide) return [];

        const type = slide.getAttribute('data-single-mobile-slide');
        let targets = [];

        if (type === 'tracks' || type === 'credits') {
            const heading = slide.querySelector('[data-single-mobile-heading]');
            if (heading) targets.push(heading);
        }

        if (type === 'tracks') {
            targets.push(...Array.from(slide.querySelectorAll('.track-row')).flatMap((row) => {
                const number = row.querySelector('.track-number');
                const title = row.querySelector('.track-title');
                const rowTargets = [];

                rowTargets.push(...wrapBlock(number));
                rowTargets.push(...splitLines(title));

                return rowTargets;
            }));
        }

        if (type === 'credits') {
            targets.push(...Array.from(slide.querySelectorAll('.credit-row')).flatMap((row) => {
                return [row.querySelector('.credit-role'), row.querySelector('.credit-name')]
                    .filter(Boolean)
                    .flatMap(textBlockTargets);
            }));
        }

        if (type === 'listen') {
            targets.push(...slide.querySelectorAll('[data-single-mobile-heading], [data-single-mobile-listen] a'));
        }

        if (type === 'note') {
            const label = slide.querySelector('[data-single-mobile-note-label]');
            const title = slide.querySelector('[data-single-mobile-note-title]');

            if (label) targets.push(label);
            targets.push(...splitLines(title));
            targets.push(...noteBodyTargets(slide, op));
        }

        return targets;
    }

    function resetSlideScroll(slide) {
        if (!slide) return;
        mainRegion.scrollTo(0, 0);
        slide.scrollTo(0, 0);
        slide.querySelectorAll('[data-single-mobile-scroll], [data-single-mobile-note-scroll]').forEach((element) => element.scrollTo(0, 0));
    }

    function showSlide(index, resetScroll = true) {
        currentPage = index;

        slides.forEach((slide, slideIndex) => {
            const active = slideIndex === index;
            slide.hidden = !active;
            slide.setAttribute('aria-hidden', active ? 'false' : 'true');
        });

        if (resetScroll) {
            readingScroll = null;
            resetSlideScroll(slides[index]);
            shortReading = { top: 0, anchor: null };
            if (shortViewport?.isMobile) shortViewport.resetScroll();
            publishNoteReading();
        }
        pagination?.update(currentPage, slides.length);
        updateCapacity(false);
    }

    function canInteract() {
        return initialized && !disposed && !signal.aborted && !paused.size && mobile.matches
            && !document.body.classList.contains('page-loading')
            && !document.body.classList.contains('page-leaving');
    }

    function ownsOperation(op) {
        return operation === op && !op.controller.signal.aborted && !disposed && !signal.aborted;
    }

    function normalize(op) {
        op.restoreStage?.();
        op.restoreStage = null;
        op.targets.forEach((element) => {
            element.style.opacity = '';
            element.style.translate = '';
        });
        showSlide(currentPage, false);
    }

    function cancelOperation() {
        touchGesture = null;
        const op = operation;
        if (!op) return;
        try {
            op.controller.abort();
            normalize(op);
        } catch (error) {
            console.error('Single 归一失败:', error);
        } finally {
            operation = null;
            scheduleLayoutCheck(forceInvalidation);
        }
    }

    function pageMotion(direction) {
        return {
            roll: true,
            verticalDirection: direction,
            duration: 330,
            gap: 0,
            easing: 'cubic-bezier(0.37, 0, 0.63, 1)'
        };
    }

    async function fadeIdentity(slide, direction, motion, op) {
        const identity = slide?.querySelector('[data-single-mobile-identity]');
        if (!identity) return { status: 'completed' };

        if (!identity.dataset.baseOpacity) {
            identity.dataset.baseOpacity = getComputedStyle(identity).opacity;
        }

        const baseOpacity = Number(identity.dataset.baseOpacity);
        const duration = motion.duration || 330;
        const easing = motion.easing;
        const incoming = direction === 'in';

        op.targets.add(identity);
        identity.style.opacity = incoming ? '0' : String(baseOpacity);

        const animation = identity.animate(
            incoming
                ? [{ opacity: 0 }, { opacity: baseOpacity }]
                : [{ opacity: baseOpacity }, { opacity: 0 }],
            { duration, easing, fill: 'both' }
        );

        let finishAbort;
        const aborted = new Promise((resolve) => { finishAbort = resolve; });
        const onAbort = () => {
            animation.cancel();
            finishAbort({ status: 'cancelled' });
        };
        const opSignal = op.controller.signal;
        const finished = animation.finished.catch(() => {}).then(() => {
            if (!ownsOperation(op)) return { status: 'cancelled' };
            identity.style.opacity = incoming ? '' : '0';
            return { status: 'completed' };
        });

        opSignal.addEventListener('abort', onAbort, { once: true });
        if (opSignal.aborted) onAbort();

        try {
            return await Promise.race([finished, aborted]);
        } finally {
            opSignal.removeEventListener('abort', onAbort);
            animation.cancel();
        }
    }

    function noteScrollForCurrentPage() {
        const slide = slides[currentPage];
        if (slide?.getAttribute('data-single-mobile-slide') !== 'note') return null;
        return slide.querySelector('[data-single-mobile-note-scroll]');
    }

    async function transitionSlide(slide, direction, preserveHeading, op) {
        const scroll = captureScroll(slide);
        const restore = () => {
            op.restores.splice(0).forEach((restoreNodes) => restoreNodes());
            restoreScroll(scroll);
            captureLayout();
        };
        op.restoreStage = restore;

        try {
            if (measurements.size) {
                measurements.forEach(restoreMeasurement);
                measurements.clear();
                measurementRevision++;
            }
            restoreScroll(scroll);
            if (typeof window.transitionPageWipe === 'function') {
                return await window.transitionPageWipe(slide, direction, {
                    signal: op.controller.signal,
                    exclude: preserveHeading ? '[data-single-mobile-heading]' : null
                });
            }
            return { status: 'completed' };
        } finally {
            if (operation === op && op.restoreStage === restore) {
                restore();
                op.restoreStage = null;
            }
        }
    }

    async function goToPage(page) {
        if (!canInteract() || operation) return;
        const immediate = reducedMotion.matches;
        if (!immediate) checkLayout();

        const nextPage = Math.max(0, Math.min(page, slides.length - 1));
        if (nextPage === currentPage) return;
        touchGesture = null;
        if (immediate && measurements.size) invalidateMeasurements();

        const op = {
            controller: new AbortController(),
            from: currentPage,
            target: nextPage,
            phase: 'exiting',
            wipeActive: true,
            targets: new Set(),
            restores: [],
            restoreStage: null
        };
        operation = op;

        const outgoing = slides[currentPage];
        const incoming = slides[nextPage];
        const preserveHeading = outgoing.dataset.singleMobileSlide === 'tracks'
            && incoming.dataset.singleMobileSlide === 'tracks';

        try {
            if (immediate) {
                showSlide(nextPage);
                saveHistoryView();
                op.phase = 'completed';
                return { status: 'instant' };
            }

            const exited = await transitionSlide(outgoing, 'out', preserveHeading, op);
            if (!ownsOperation(op) || !mobile.matches || exited?.status === 'cancelled') return { status: 'cancelled' };

            showSlide(nextPage);
            saveHistoryView();
            op.phase = 'entering';
            const entered = await transitionSlide(incoming, 'in', preserveHeading, op);
            if (!ownsOperation(op) || entered?.status === 'cancelled') return { status: 'cancelled' };
            op.phase = 'completed';
            return { status: 'completed' };
        } catch (error) {
            if (ownsOperation(op)) console.error('Single 转场失败:', error);
        } finally {
            if (operation === op) {
                try {
                    if (op.phase !== 'completed') op.controller.abort();
                    normalize(op);
                } catch (error) {
                    console.error('Single 归一失败:', error);
                } finally {
                    operation = null;
                    scheduleLayoutCheck(forceInvalidation);
                }
            }
        }
    }

    // ---- 输入 ----

    function inputTarget(event) {
        const target = event.target;
        return target?.nodeType === 3 ? target.parentElement || target.parentNode : target;
    }

    function nativeInput(event) {
        if (event.defaultPrevented || window.getSelection?.()?.isCollapsed === false) return true;
        const target = inputTarget(event);
        const slide = target?.closest?.('[data-single-mobile-slide]');
        if (slide && slide !== slides[currentPage]) return true;
        const controls = 'a, button, input, textarea, select, option, label, summary, audio, video, iframe, '
            + '[contenteditable="true"], [contenteditable=""], [draggable="true"], '
            + '[role="button"], [role="link"], [role="slider"], [role="textbox"], '
            + '[role="combobox"], [role="spinbutton"], [role="checkbox"], [role="switch"], [role="tab"]';
        return !!(target?.isContentEditable || target?.closest?.(controls)
            || event.composedPath?.().some((node) => node.matches?.(controls)));
    }

    function scrollOwners(target) {
        const owners = [];
        for (let element = target; element && root.contains(element); element = element.parentElement || element.parentNode) {
            const style = getComputedStyle(element);
            const max = Math.max(0, element.scrollHeight - element.clientHeight);
            const outerFlow = root.hasAttribute('data-single-mobile-escape')
                || element.closest('[data-single-mobile-overflow="flow"]');
            if ((!outerFlow && element.matches('[data-single-mobile-note-scroll]'))
                || (max > 1 && /^(auto|scroll)$/.test(style.overflowY))) {
                const top = Math.max(0, Math.min(element.scrollTop, max));
                owners.push({ element, atTop: top <= 1, atBottom: max - top <= 1 });
            }
            if (element === root) break;
        }
        return owners;
    }

    function legalPage(direction) {
        const target = currentPage + direction;
        return target >= 0 && target < slides.length;
    }

    function canOwnDirection(owners, direction) {
        return legalPage(direction) && owners.every((owner) => direction < 0 ? owner.atTop : owner.atBottom);
    }

    function clearWheel() {
        clearTimeout(wheelTimer);
        wheelTimer = null;
        wheelBurst = null;
    }

    function wheelDelta(event) {
        let scale = 1;
        const mode = event.deltaMode ?? 0;
        if (mode === 1) {
            const style = getComputedStyle(inputTarget(event) || root);
            scale = parseFloat(style.lineHeight) || parseFloat(style.fontSize) || 16;
        } else if (mode === 2) {
            scale = scrollOwners(inputTarget(event))[0]?.element.clientHeight
                || slides[currentPage]?.clientHeight || root.clientHeight;
        } else if (mode !== 0) return null;
        const x = (event.deltaX ?? 0) * scale;
        const y = event.deltaY * scale;
        return Number.isFinite(x) && Number.isFinite(y) && (x || y) ? { x, y } : null;
    }

    function pagingDistance(gesture, point) {
        return touchDistance(gesture, point, (axis, direction) => {
            if (axis === 'y' && shortViewport?.isMobile) return false;
            return axis === 'x' ? legalPage(direction) : canOwnDirection(gesture.owners, direction);
        }, gesture.target, root);
    }

    function canTrackTouch() {
        return canInteract() && (shortViewport?.isMobile || !root.hasAttribute('data-single-mobile-escape'))
            && (!operation || operation.phase === 'entering');
    }

    function bindInput() {
        root.addEventListener('scroll', (event) => {
            if (disposed || signal.aborted || !mobile.matches || operation || checkingCapacity
                || event.target !== primaryScrollOwner()) return;
            const owner = primaryScrollOwner();
            if (owner.clientHeight + 1 < Math.min(owner.scrollHeight, minimumReadingLine(slides[currentPage]))) return;
            readingScroll = captureScroll(slides[currentPage]);
            captureShortReading();
        }, { passive: true, capture: true, signal });

        root.addEventListener('wheel', (event) => {
            if (shortViewport?.isMobile) return;
            if (!canInteract() || root.hasAttribute('data-single-mobile-escape') || slides.length <= 1) return;
            const delta = wheelDelta(event);
            if (!delta) return;
            const native = nativeInput(event) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
                || event.cancelable === false;
            if (!wheelBurst) {
                wheelBurst = {
                    page: currentPage, owners: native ? [] : scrollOwners(inputTarget(event)),
                    blocked: !!native || !!operation, owned: false, direction: null
                };
            }
            clearTimeout(wheelTimer);
            const timer = setTimeout(() => {
                if (wheelTimer !== timer) return;
                wheelTimer = null;
                wheelBurst = null;
            }, WHEEL_IDLE_MS);
            wheelTimer = timer;

            if (native) {
                wheelBurst.blocked = true;
                return;
            }
            if (wheelBurst.blocked) return;
            if (wheelBurst.owned) {
                if (currentPage !== wheelBurst.page && currentPage !== wheelBurst.page + wheelBurst.direction) {
                    wheelBurst.blocked = true;
                    return;
                }
                if (verticalIntent(delta.x, delta.y)) event.preventDefault();
                return;
            }
            if (wheelBurst.page !== currentPage || operation) {
                wheelBurst.blocked = true;
                return;
            }
            if (Math.max(Math.abs(delta.x), Math.abs(delta.y)) < WHEEL_THRESHOLD_PX) return;
            const direction = delta.y > 0 ? 1 : -1;
            if (!verticalIntent(delta.x, delta.y) || !canOwnDirection(wheelBurst.owners, direction)) {
                wheelBurst.blocked = true;
                return;
            }
            wheelBurst.direction = direction;
            wheelBurst.owned = true;
            event.preventDefault();
            goToPage(currentPage + direction);
        }, { passive: false, signal });

        cancelOnMultiTouch(() => { touchGesture = null; }, signal);
        root.addEventListener('touchstart', (event) => {
            touchGesture = null;
            clearWheel();
            if (!canTrackTouch() || event.touches?.length !== 1 || nativeInput(event)) return;
            const touch = event.touches[0];
            const target = inputTarget(event);
            touchGesture = {
                id: touch.identifier, x: touch.clientX, y: touch.clientY, page: currentPage,
                target, owners: scrollOwners(target)
            };
        }, { passive: true, signal });

        root.addEventListener('touchmove', (event) => {
            const gesture = touchGesture;
            if (!gesture) return;
            if (!canTrackTouch() || event.touches?.length !== 1 || nativeInput(event) || event.cancelable === false) {
                touchGesture = null;
                return;
            }
            const touch = event.touches[0];
            if (touch.identifier !== gesture.id) { touchGesture = null; return; }
            if (pagingDistance(gesture, touch) > 0) event.preventDefault();
        }, { passive: false, signal });

        root.addEventListener('touchend', (event) => {
            const gesture = touchGesture;
            touchGesture = null;
            if (!gesture || !canTrackTouch() || gesture.page !== currentPage || nativeInput(event)
                || event.cancelable === false || event.touches?.length || event.changedTouches?.length !== 1) return;
            const touch = event.changedTouches[0];
            if (touch.identifier !== gesture.id) return;
            if (pagingDistance(gesture, touch) < TOUCH_COMMIT_PX || !legalPage(gesture.direction)) return;
            if (gesture.axis === 'x') event.preventDefault();
            if (operation) cancelOperation();
            goToPage(currentPage + gesture.direction);
        }, { passive: false, signal });

        root.addEventListener('touchcancel', () => {
            touchGesture = null;
        }, { signal });
        root.addEventListener('pointercancel', (event) => {
            if (event.pointerType === 'touch') touchGesture = null;
        }, { signal });
    }

    function init() {
        if (initialized || !mobile.matches) return;

        slides = Array.from(root.querySelectorAll('[data-single-mobile-slide]'));
        if (!slides.length) return;

        historyStructure = JSON.stringify(slides.map(slide => slide.getAttribute('data-single-mobile-slide')));
        restoreHistoryView();
        initialized = true;
        if (document.body.classList.contains('mobile-menu-open')) paused.add('menu');
        void root.offsetWidth;
        showSlide(currentPage, false);
        adoptDesktopNote();
        bindInput();
        captureLayout();

        if (typeof ResizeObserver === 'function') {
            resizeObserver = new ResizeObserver(() => scheduleLayoutCheck());
            const observed = new Set([root, frame, viewport, nav, root.querySelector('[data-single-mobile-footer]'),
                ...root.querySelectorAll('[data-single-mobile-group], [data-single-mobile-scroll], [data-single-mobile-note-scroll]'),
                ...measurementSources()]);
            observed.forEach((element) => { if (element) resizeObserver.observe(element); });
        }
        if (typeof MutationObserver === 'function') {
            styleObserver = new MutationObserver((records) => {
                if (disposed || signal.aborted) return;
                const sources = measurementSources();
                const inlineChange = records.some(({ target }) => {
                    if (target.matches('.single-mobile-line-mask, .single-mobile-line-inner')) return false;
                    return sources.some((source) => source !== target && source.contains(target));
                });
                scheduleLayoutCheck(inlineChange);
            });
            styleObserver.observe(root, { attributes: true, attributeFilter: ['class', 'style'], subtree: true });
        }
        window.addEventListener('resize', () => scheduleLayoutCheck(), { signal });
        document.fonts?.addEventListener('loadingdone', () => scheduleLayoutCheck(true), { signal });
        document.fonts?.addEventListener('loadingerror', () => scheduleLayoutCheck(true), { signal });
        document.fonts?.ready?.then(() => scheduleLayoutCheck(true));
    }

    function dispose() {
        if (disposed) return;
        clearWheel();
        cancelOperation();
        measurements.forEach(restoreMeasurement);
        measurements.clear();
        clearCapacity();
        suspendedScroll = null;
        readingScroll = null;
        disposed = true;
        if (layoutFrame !== null) cancelAnimationFrame(layoutFrame);
        layoutFrame = null;
        resizeObserver?.disconnect();
        styleObserver?.disconnect();
        layoutSnapshot.clear();
        lifecycle.abort();
        pageSignal?.removeEventListener('abort', dispose);
        if (root.__singleMobileController === controller) delete root.__singleMobileController;
    }

    const controller = { dispose, invalidateMeasurements };
    root.__singleMobileController = controller;
    pageSignal?.addEventListener('abort', dispose, { once: true });

    function captureShortReading() {
        if (!mobile.matches || !initialized || operation || paused.size || !shortViewport) return;
        const slide = slides[currentPage];
        const content = slide.querySelector('[data-single-mobile-note-content]')
            || slide.querySelector('[data-single-mobile-scroll]') || slide.querySelector('[data-single-mobile-group]');
        shortReading = shortViewport.captureReadingAnchor(primaryScrollOwner(slide), content, shortViewport.isMobile);
        publishNoteReading();
    }

    function publishNoteReading() {
        const slide = slides[currentPage];
        if (!mobile.matches || slide?.dataset.singleMobileSlide !== 'note') return;
        const content = slide.querySelector('[data-single-mobile-note-content]');
        frame.__singleNoteReading = {
            mobile: true, short: !!shortViewport?.isMobile, top: shortReading.top,
            index: shortReading.anchor ? Array.from(content.children).indexOf(shortReading.anchor.element) : -1,
            relativeTop: shortReading.anchor?.relativeTop
        };
    }

    function adoptDesktopNote() {
        const saved = frame.__singleNoteReading;
        if (!mobile.matches || !saved || saved.mobile || (!saved.short && !shortViewport?.isMobile)
            || !frame.querySelector('[data-single-note].is-active')) return;
        const page = slides.findIndex(slide => slide.dataset.singleMobileSlide === 'note');
        if (page < 0) return;
        suspendedScroll = null;
        readingScroll = null;
        showSlide(page, false);
        const element = slides[page].querySelector('[data-single-mobile-note-content]').children[saved.index];
        shortReading = { top: saved.top, anchor: element ? { element, relativeTop: saved.relativeTop } : null };
        shortViewport.restoreReadingAnchor(primaryScrollOwner(), shortReading, shortViewport.isMobile);
        captureShortReading();
    }

    window.addEventListener('scroll', () => {
        if (shortViewport?.isMobile) captureShortReading();
    }, { passive: true, signal });
    shortViewport?.onChange(() => {
        touchGesture = null;
        clearWheel();
        cancelOperation();
        if (!mobile.matches || !initialized) return;
        adoptDesktopNote();
        const snapshot = shortReading;
        updateCapacity();
        shortViewport.restoreReadingAnchor(primaryScrollOwner(), snapshot, shortViewport.isMobile);
        readingScroll = captureScroll(slides[currentPage]);
        suspendedScroll = null;
    }, signal);

    main?.addEventListener('site:page-interaction', (event) => {
        const detail = event.detail;
        if (detail.signal !== pageSignal || !initialized || disposed) return;
        if (detail.reason === 'history' && detail.phase === 'restore') {
            clearWheel();
            cancelOperation();
            readingScroll = null;
            suspendedScroll = null;
            restoreHistoryView();
            showSlide(currentPage, false);
            captureLayout();
        } else if (detail.phase === 'pause') {
            if (!mobile.matches && !operation) return;
            paused.add(detail.reason);
            clearWheel();
            cancelOperation();
            if (detail.reason === 'page-wipe') invalidateMeasurements();
            detail.handled = true;
        } else if (detail.phase === 'resume') {
            paused.delete(detail.reason);
            if (detail.reason === 'page-wipe') scheduleLayoutCheck(true);
        }
    }, { signal });

    mobile.addEventListener('change', (event) => {
        if (!event.matches) {
            const scroll = captureScroll(slides[currentPage]);
            suspendedScroll = scroll?.measurable ? scroll : readingScroll?.slide === slides[currentPage] ? readingScroll : scroll;
        }
        touchGesture = null;
        clearWheel();
        if (event.matches) init();
        else cancelOperation();
        invalidateMeasurements();
    }, { signal });
    reducedMotion.addEventListener('change', () => {
        if (disposed || signal.aborted) return;
        cancelOperation();
        invalidateMeasurements();
    }, { signal });
    if (mobile.matches) init();
});
})();


