import { createDiscoPagination } from './disco-pagination.js';
import { cancelOnMultiTouch, touchDistance, TOUCH_COMMIT_PX, verticalIntent } from './disco-touch.js';

window.pageReady(() => {
    if (document.documentElement.hasAttribute('data-legacy-reading')) return;
    const pageSignal = window.__pageAbort?.signal;
    const grid = document.getElementById('discography-grid');
    if (!grid || pageSignal?.aborted || grid.__discoListController) return;
    const lifecycle = new AbortController();
    const signal = lifecycle.signal;
    const main = grid.closest('.site-main');
    const scope = grid.closest('.page-frame') || main || document;
    const buttons = scope.querySelectorAll('[data-filter]');
    const items = Array.from(grid.querySelectorAll('.disco-item'));
    const paginationContainer = scope.querySelector('#pagination-ctrls');
    const mobileNav = scope.querySelector('[data-disco-list-nav]');
    const mobilePagination = mobileNav && createDiscoPagination(mobileNav, index => {
        if (isDesktop() || !canInteract() || operation) return;
        clearWheel();
        goToPage(index + 1);
    }, signal);
    const listViewport = scope.querySelector('[data-disco-list-viewport]');
    const wheelScope = grid.closest('.site-shell') || listViewport;
    const mainRegion = scope.querySelector('[data-disco-list-main]');
    const footer = scope.querySelector('[data-disco-list-footer]');
    const capacityEnabled = scope.hasAttribute?.('data-disco-list-frame') && listViewport?.hasAttribute('data-disco-list-viewport');
    const desktop = window.matchMedia('(width >= 48rem)');
    const shortViewport = window.siteShortViewport;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const titleSources = new Map();
    const controlTransitions = new Map();
    const graphemeSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
    let stableMinHeight = '';

    const isDesktop = () => desktop.matches;
    const pageSize = () => {
        if (!isDesktop()) return 4;
        return currentFilter === 'Releases' ? 4 : 6;
    };

    function measureCategoryHeight(category) {
        const wasShowing = document.documentElement.classList.contains('show-participations');
        const filtered = items.filter(item => item.getAttribute('data-category') === category);
        const previous = filtered.map(item => item.style.display);
        const visibility = grid.style.visibility;
        const wasMeasuring = document.documentElement.classList.contains('disco-measuring');

        document.documentElement.classList.toggle('show-participations', category === 'Participations');
        document.documentElement.classList.add('disco-measuring');
        grid.style.visibility = 'hidden';

        try {
            const gap = parseFloat(getComputedStyle(grid).rowGap) || 0;
            const heights = filtered.map(item => item.getBoundingClientRect().height);
            const perPage = pageSize();
            let maxHeight = 0;

            for (let index = 0; index < heights.length; index += perPage) {
                const pageHeights = heights.slice(index, index + perPage);
                const height = pageHeights.reduce((sum, value) => sum + value, 0)
                    + gap * Math.max(0, pageHeights.length - 1);
                maxHeight = Math.max(maxHeight, height);
            }
            return maxHeight;
        } finally {
            filtered.forEach((item, index) => { item.style.display = previous[index]; });
            document.documentElement.classList.toggle('disco-measuring', wasMeasuring);
            document.documentElement.classList.toggle('show-participations', wasShowing);
            grid.style.visibility = visibility;
        }
    }

    function stabilizeGridHeight() {
        if (!grid) return;

        if (isDesktop() || shortViewport?.isMobile) {
            stableMinHeight = '';
            grid.style.minHeight = '';
            return;
        }

        const maxHeight = Math.max(
            measureCategoryHeight('Releases'),
            measureCategoryHeight('Participations')
        );

        stableMinHeight = maxHeight ? `${maxHeight}px` : '';
        grid.style.minHeight = listViewport?.hasAttribute('data-disco-list-overflow') ? '' : stableMinHeight;
    }

    function getStorage(key) {
        try { return sessionStorage.getItem(key); }
        catch { return null; }
    }

    function setStorage(key, val) {
        try { sessionStorage.setItem(key, val); }
        catch { }
    }

    function updateControlMotion() {
        const controls = new Set([...buttons, ...(paginationContainer?.children || [])].filter(Boolean));
        controlTransitions.forEach((original, element) => {
            if (reducedMotion.matches && controls.has(element)) return;
            element.style.transition = original;
            controlTransitions.delete(element);
        });
        if (!reducedMotion.matches) return;
        controls.forEach((element) => {
            if (controlTransitions.has(element)) return;
            controlTransitions.set(element, element.style.transition);
            element.style.transition = 'none';
        });
    }

    const listState = history.state?.discoList;
    let currentPage = parseInt(listState?.page ?? getStorage('discoPage'), 10) || 1;
    let currentFilter = listState?.filter ?? (getStorage('discoFilter') || 'Releases');

    function saveListState() {
        if (disposed || signal.aborted || pageSignal?.aborted
            || window.location.pathname.replace(/\/+$/, '') + window.location.search !== historyPath) return;
        try {
            history.replaceState({ ...(history.state || {}), discoList: { filter: currentFilter, page: currentPage } }, '', window.location.href);
        } catch (error) {
            console.warn('Discography 列表状态保存失败:', error);
        }
    }

    if (!['Releases', 'Participations'].includes(currentFilter)) {
        currentFilter = 'Releases';
    }

    const url = new URL(window.location);
    if (url.searchParams.has('filter')) {
        url.searchParams.delete('filter');
        window.history.replaceState({ ...(window.history.state || {}) }, '', `${url.pathname}${url.search}${url.hash}`);
    }
    const historyPath = url.pathname.replace(/\/+$/, '') + url.search;

    setStorage('discoFilter', currentFilter);
    document.documentElement.classList.toggle('show-participations', currentFilter === 'Participations');

    let currentTotalPages = 0;
    let pagerTotalPages = -1;
    let operation = null;
    let disposed = false;
    let resizePending = false;
    let resizeFrame = null;
    let resizeObserver = null;
    let measuredWidth = null;
    let measuredWindowWidth = window.innerWidth;
    let measuredDesktop = isDesktop();
    let capacityPending = false;
    let checkingCapacity = false;
    let readingScroll = null;
    let suspendedScroll = null;
    let scrollFocus = null;
    let touchGesture = null;
    let wheelBurst = null;
    let wheelTimer = null;
    let lastWheelAt = null;
    let hasWheeled = false;
    let shortReading = { top: 0, anchor: null };
    let mobileShort = !!shortViewport?.isMobile;
    const paused = new Set(document.body.classList.contains('mobile-menu-open') ? ['menu'] : []);

    updateControlMotion();
    buttons.forEach(btn => {
        const active = btn.getAttribute('data-filter') === currentFilter;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    function renderGrid(resetScroll = false) {
        items.forEach(item => {
            item.style.opacity = '';
            item.style.translate = '';
        });

        const filteredItems = items.filter(item => item.getAttribute('data-category') === currentFilter);
        const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize()));
        const previousPage = currentPage;

        if (currentPage > totalPages) currentPage = totalPages;
        if (currentPage < 1) currentPage = 1;

        showPageItems(filteredItems);

        renderPagination(totalPages);
        mobilePagination?.update(currentPage - 1, totalPages);
        updateControlMotion();
        if (resetScroll && capacityEnabled && !isDesktop()) {
            readingScroll = null;
            mainRegion.scrollTo(0, 0);
            listViewport?.scrollTo?.(0, 0);
        }
        updateCapacity(false);
        if (!resetScroll && isDesktop() !== measuredDesktop && currentPage !== previousPage) saveListState();
    }

    function showPageItems(filteredItems) {
        const start = (currentPage - 1) * pageSize();
        const visible = filteredItems.slice(start, start + pageSize());
        items.forEach(item => { item.style.display = visible.includes(item) ? '' : 'none'; });
    }

    function resetTitleLines() {
        titleSources.forEach((nodes, root) => {
            root.replaceChildren(...nodes);
            delete root.dataset.titleText;
        });
        titleSources.clear();
    }

    function capacityAttribute(element, name, value) {
        if (!element || element.getAttribute(name) === value) return;
        if (value === null) element.removeAttribute(name);
        else element.setAttribute(name, value);
    }

    function scrollOwner() {
        if (!capacityEnabled || isDesktop()) return null;
        if (scope.hasAttribute('data-disco-list-escape')) return mainRegion;
        return listViewport.getAttribute('data-disco-list-overflow') === 'scroll' ? listViewport : null;
    }

    function captureScroll() {
        if (!capacityEnabled || isDesktop()) return null;
        const anchor = pageItems()[0] || grid;
        const rect = anchor.getBoundingClientRect();
        return {
            key: `${currentFilter}:${currentPage}`, owner: scrollOwner(), anchor, anchorTop: rect.top,
            measurable: rect.width > 0 && rect.height > 0,
            frame: mainRegion.scrollTop, viewport: listViewport.scrollTop,
            geometry: JSON.stringify([mainRegion.clientHeight, listViewport.clientHeight, grid.getBoundingClientRect().width,
                grid.getBoundingClientRect().height, footer?.getBoundingClientRect().height])
        };
    }

    function reliableScroll() {
        const current = captureScroll();
        if (current && suspendedScroll?.key === current.key) return suspendedScroll;
        if (!current || readingScroll?.key !== current.key) return current;
        const distance = current.frame + current.viewport;
        const previous = readingScroll.frame + readingScroll.viewport;
        return readingScroll.geometry !== current.geometry && previous > 0
            && (!distance || Math.abs(previous - distance) < 1) ? readingScroll : current;
    }

    function restoreScroll(scroll) {
        if (!scroll || scroll.key !== `${currentFilter}:${currentPage}`) return;
        if (mainRegion.scrollTop !== scroll.frame) mainRegion.scrollTop = scroll.frame;
        if (listViewport.scrollTop !== scroll.viewport) listViewport.scrollTop = scroll.viewport;
        const owner = scrollOwner();
        if (!owner || !(scroll.frame + scroll.viewport) || !scope.contains(scroll.anchor)) return;
        if (!scroll.measurable && owner === scroll.owner) return;
        const delta = scroll.measurable ? scroll.anchor.getBoundingClientRect().top - scroll.anchorTop : scroll.frame + scroll.viewport;
        if (delta) owner.scrollTop += delta;
    }

    function updateScrollFocus(owner) {
        if (scrollFocus?.element === owner) return;
        const focused = scrollFocus?.element === document.activeElement;
        if (scrollFocus) capacityAttribute(scrollFocus.element, 'tabindex', scrollFocus.original);
        scrollFocus = owner ? { element: owner, original: owner.getAttribute('tabindex') } : null;
        if (owner && scrollFocus.original === null) owner.setAttribute('tabindex', '0');
        if (owner && focused && !paused.size) owner.focus({ preventScroll: true });
    }

    function clearCapacity() {
        if (!capacityEnabled) return;
        updateScrollFocus(null);
        listViewport.style.paddingBlock = '';
        capacityAttribute(scope, 'data-disco-list-escape', null);
        capacityAttribute(scope, 'data-disco-list-compact', null);
        capacityAttribute(listViewport, 'data-disco-list-overflow', null);
    }

    function availableHeight(centered = true) {
        const shell = scope.closest('.site-shell');
        const navigation = document.getElementById('mobile-navigation');
        const top = footer.getBoundingClientRect().height;
        const bottom = navigation.getBoundingClientRect().height;
        return Math.max(0, shell.clientHeight - (centered ? 2 * Math.max(top, bottom) : top + bottom));
    }

    function contentHeight() {
        const rect = grid.getBoundingClientRect();
        if (!rect.height) return 0;
        const center = rect.top + rect.height / 2;
        const viewportRect = listViewport.getBoundingClientRect();
        return rect.height + 2 * Math.abs(center + listViewport.scrollTop - viewportRect.top - viewportRect.height / 2);
    }

    function centerUnreadList(center) {
        const rect = grid.getBoundingClientRect();
        const viewportRect = listViewport.getBoundingClientRect();
        if (rect.height / 2 + Math.abs(center - viewportRect.top - viewportRect.height / 2) > viewportRect.height / 2 + 1) return;
        const style = getComputedStyle(listViewport);
        const target = center - viewportRect.top;
        const top = Math.max(parseFloat(style.paddingTop) || 0, target - rect.height / 2);
        const bottom = Math.max(parseFloat(style.paddingBottom) || 0, viewportRect.height - target - rect.height / 2);
        listViewport.style.paddingBlock = `${top}px ${bottom}px`;
        const positioned = grid.getBoundingClientRect();
        listViewport.scrollTop = Math.max(0, listViewport.scrollTop + positioned.top + positioned.height / 2 - center);
    }

    function updateCapacity(cancelOnChange = true) {
        if (!capacityEnabled || disposed || signal.aborted || checkingCapacity) return;
        if (shortViewport?.isMobile) {
            clearCapacity();
            grid.style.minHeight = '';
            mobilePagination?.position(grid, true);
            return;
        }
        if (isDesktop()) {
            clearCapacity();
            stableMinHeight = '';
            if (grid.style.minHeight !== '') grid.style.minHeight = '';
            return;
        }
        if (grid.getBoundingClientRect().width <= 0) return;
        const scroll = suspendedScroll || reliableScroll();
        suspendedScroll = null;
        const previous = listViewport.getAttribute('data-disco-list-overflow');
        const wasCompact = scope.hasAttribute('data-disco-list-compact');
        const wasEscape = scope.hasAttribute('data-disco-list-escape');
        checkingCapacity = true;
        try {
            clearCapacityFlags();
            if (grid.style.minHeight !== stableMinHeight) grid.style.minHeight = stableMinHeight;
            let room = availableHeight();
            const text = pageItems()[0]?.querySelector('[data-disco-title]') || grid;
            const style = getComputedStyle(text);
            const line = Math.max(1, parseFloat(style.lineHeight) || parseFloat(style.fontSize) || 1);
            if (room + 1 < line) {
                listViewport.style.paddingBlock = '';
                capacityAttribute(scope, 'data-disco-list-compact', '');
                room = listViewport.clientHeight;
            }
            let escape = room + 1 < line;
            const rect = grid.getBoundingClientRect();
            const preferredCenter = rect.top + rect.height / 2 + listViewport.scrollTop;
            let mode = null;
            if (escape || contentHeight() > room + 1) {
                grid.style.minHeight = '';
                mode = contentHeight() <= room + 1 ? 'compact' : 'scroll';
            }
            if (escape) mode = 'scroll';
            capacityAttribute(listViewport, 'data-disco-list-overflow', mode);
            capacityAttribute(scope, 'data-disco-list-escape', escape ? '' : null);
            if (mode === 'scroll' && !escape && listViewport.clientHeight > availableHeight(false) + 1) {
                capacityAttribute(scope, 'data-disco-list-compact', '');
                escape = listViewport.clientHeight > availableHeight(false) + 1;
                capacityAttribute(scope, 'data-disco-list-escape', escape ? '' : null);
            }
            const compact = scope.hasAttribute('data-disco-list-compact');
            const changed = previous !== mode || wasCompact !== compact || wasEscape !== escape;
            if (changed) {
                if (cancelOnChange && operation) cancelOperation();
                touchGesture = null;
                if (wheelBurst) wheelBurst.blocked = true;
                if (escape) clearWheel();
            }
            restoreScroll(scroll);
            if (mode === 'scroll' && !escape && scroll && !(scroll.frame + scroll.viewport)) centerUnreadList(preferredCenter);
            mobilePagination?.position(grid, !!mode || escape);
            const owner = scrollOwner();
            updateScrollFocus(owner && owner.scrollHeight > owner.clientHeight + 1 ? owner : null);
            readingScroll = captureScroll();
        } finally {
            checkingCapacity = false;
        }
    }

    function clearCapacityFlags() {
        listViewport.style.paddingBlock = '';
        capacityAttribute(scope, 'data-disco-list-escape', null);
        capacityAttribute(scope, 'data-disco-list-compact', null);
        capacityAttribute(listViewport, 'data-disco-list-overflow', null);
    }

    function splitTitleLines(root) {
        if (root.hasAttribute('data-disco-single-line')) return [root];

        const existing = root.querySelectorAll('.disco-title-line-inner');
        if (existing.length) return Array.from(existing);

        const text = root.textContent.trim();
        if (!text) return [root];
        if (!graphemeSegmenter && /[\ud800-\udbff\u200d\u0300-\u036f\ufe00-\ufe0f]/.test(text)) return [root];

        titleSources.set(root, Array.from(root.childNodes));
        root.dataset.titleText = text;

        const rootStyle = getComputedStyle(root);
        const fontSize = parseFloat(rootStyle.fontSize) || 0;
        const lineHeight = parseFloat(rootStyle.lineHeight) || fontSize * 1.2;
        const bleed = fontSize * 0.05;

        root.textContent = '';

        const characters = (value) => graphemeSegmenter
            ? Array.from(graphemeSegmenter.segment(value), (part) => part.segment) : Array.from(value);
        const available = root.getBoundingClientRect().width;
        const tokens = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(text)
            ? characters(text)
            : text.split(/(\s+)/).filter(Boolean).flatMap((token) => {
                if (!token.trim()) return [token];
                const probe = document.createElement('span');
                probe.textContent = token;
                probe.style.position = 'absolute';
                probe.style.visibility = 'hidden';
                probe.style.whiteSpace = 'pre';
                root.appendChild(probe);
                try { return probe.getBoundingClientRect().width > available ? characters(token) : [token]; }
                finally { probe.remove(); }
            });

        const pieces = tokens.map((token) => {
            const piece = document.createElement('span');
            piece.textContent = token;
            root.appendChild(piece);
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

        root.textContent = '';

        lines.forEach((line) => {
            const wrapper = document.createElement('span');
            wrapper.className = 'disco-title-line';
            wrapper.style.height = `${lineHeight + bleed}px`;
            wrapper.style.marginBottom = `${-bleed}px`;

            const inner = document.createElement('span');
            inner.className = 'disco-title-line-inner';

            line.elements.forEach((piece) => inner.appendChild(piece));
            wrapper.appendChild(inner);
            root.appendChild(wrapper);
        });

        return Array.from(root.querySelectorAll('.disco-title-line-inner'));
    }

    function pageItems() {
        return items.filter(item => item.style.display !== 'none');
    }

    function pageTitles() {
        return pageItems()
            .flatMap((item) => {
                return Array.from(item.querySelectorAll('[data-disco-title], [data-disco-from]'))
                    .flatMap(root => splitTitleLines(root));
            });
    }

    function pageTargets() {
        return isDesktop() ? pageItems() : pageTitles();
    }

    function pageMotion(direction) {
        if (isDesktop()) return undefined;

        return {
            roll: true,
            verticalDirection: direction,
            duration: 330,
            gap: 0,
            easing: 'cubic-bezier(0.37, 0, 0.63, 1)',
        };
    }

    function beginPagerExit(button) {
        if (!isDesktop()) return;
        if (button) button.classList.add('is-pressed');

        const active = paginationContainer?.querySelector('.page-btn.active');
        if (!active) return;

        active.classList.remove('active');
    }

    function canInteract() {
        return !disposed && !signal.aborted && !paused.size
            && !document.body.classList.contains('mobile-menu-open')
            && !document.body.classList.contains('page-loading')
            && !document.body.classList.contains('page-leaving');
    }

    function ownsOperation(op) {
        return operation === op && !op.controller.signal.aborted && !disposed && !signal.aborted;
    }

    function syncFilter() {
        buttons.forEach((button) => {
            const active = button.getAttribute('data-filter') === currentFilter;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        document.documentElement.classList.toggle('show-participations', currentFilter === 'Participations');
    }

    function normalize(op, restoreTitles) {
        const scroll = reliableScroll();
        op.targets.forEach((element) => {
            element.style.opacity = '';
            element.style.translate = '';
        });
        if (restoreTitles) resetTitleLines();
        op.button?.classList.remove('is-pressed');
        syncFilter();
        renderGrid();
        restoreScroll(scroll);
        readingScroll = captureScroll();
    }

    function cancelOperation() {
        touchGesture = null;
        const op = operation;
        if (!op) return;
        op.controller.abort();
        try { normalize(op, true); }
        catch (error) { console.error('Discography 归一失败:', error); }
        finally { if (operation === op) operation = null; }
    }

    function commit(op) {
        const previous = { filter: currentFilter, page: currentPage };
        currentFilter = op.target.filter;
        currentPage = op.target.page;
        try {
            syncFilter();
            if (op.kind === 'filter') {
                resetTitleLines();
                stabilizeGridHeight();
            }
            renderGrid(true);
        } catch (error) {
            currentFilter = previous.filter;
            currentPage = previous.page;
            syncFilter();
            throw error;
        }
        if (op.kind === 'filter') setStorage('discoFilter', currentFilter);
        setStorage('discoPage', currentPage);
        saveListState();
        if (shortViewport?.active) shortViewport.resetScroll();
        shortReading = { top: 0, anchor: null };
        op.phase = 'entering';
    }

    async function transition(op, direction) {
        const scroll = captureScroll();
        resetTitleLines();
        restoreScroll(scroll);
        if (direction === 'in') grid.getBoundingClientRect();
        if (typeof window.transitionPageWipe !== 'function') return { status: 'completed' };
        return window.transitionPageWipe(grid, direction, { signal: op.controller.signal });
    }

    async function switchState(kind, target, button) {
        if (!canInteract() || operation) return;
        if (grid.getBoundingClientRect().width <= 0) {
            resizePending = true;
            return;
        }
        flushPendingResize();
        if (resizePending) return;
        if (kind === 'page') target.page = Math.max(1, Math.min(target.page, currentTotalPages));
        if (target.filter === currentFilter && target.page === currentPage) return;
        const op = {
            kind, target, button, controller: new AbortController(), phase: 'exiting', targets: new Set(),
            from: { filter: currentFilter, page: currentPage }
        };
        operation = op;
        touchGesture = null;
        beginPagerExit(button);

        try {
            if (reducedMotion.matches) {
                resetTitleLines();
                commit(op);
                op.phase = 'completed';
                return { status: 'instant' };
            }
            const exited = await transition(op, 'out');
            if (!ownsOperation(op) || exited?.status === 'cancelled') return { status: 'cancelled' };
            commit(op);
            const entered = await transition(op, 'in');
            if (!ownsOperation(op) || entered?.status === 'cancelled') return { status: 'cancelled' };
            op.phase = 'completed';
            return { status: 'completed' };
        } catch (error) {
            if (ownsOperation(op)) console.error('Discography 切换失败:', error);
        } finally {
            if (operation === op) {
                try {
                    if (op.phase !== 'completed') op.controller.abort();
                    normalize(op, op.phase !== 'completed');
                } catch (error) {
                    console.error('Discography 归一失败:', error);
                } finally {
                    operation = null;
                    flushPendingResize();
                }
            }
        }
    }

    function goToPage(page, button) {
        return switchState('page', { filter: currentFilter, page }, button);
    }

    function changeFilter(filter) {
        if (!['Releases', 'Participations'].includes(filter) || filter === currentFilter) return;
        return switchState('filter', { filter, page: 1 });
    }

    function flushPendingResize() {
        if (paused.size || disposed || signal.aborted || grid.getBoundingClientRect().width <= 0) return;
        if (capacityPending) {
            capacityPending = false;
            updateCapacity();
        }
        if (!resizePending || operation) return;
        try {
            const scroll = reliableScroll();
            resetTitleLines();
            stabilizeGridHeight();
            renderGrid();
            restoreScroll(scroll);
            readingScroll = captureScroll();
            measuredWidth = grid.getBoundingClientRect().width;
            measuredWindowWidth = window.innerWidth;
            measuredDesktop = isDesktop();
            resizePending = false;
        } catch (error) {
            console.error('Discography 测量失败:', error);
        }
    }

    function scheduleMeasurement(event) {
        if (disposed || signal.aborted) return;
        resizePending = true;
        const sizeUnchanged = grid.getBoundingClientRect().width === measuredWidth
            && window.innerWidth === measuredWindowWidth && isDesktop() === measuredDesktop;
        const heightOnly = event?.type === 'resize' && sizeUnchanged;
        const viewportUnchanged = window.innerWidth === measuredWindowWidth && isDesktop() === measuredDesktop;
        const fontDuringWipe = event?.type === 'font' && viewportUnchanged && operation;
        const filterLayout = event?.type === 'layout' && viewportUnchanged
            && operation?.kind === 'filter' && operation.phase === 'entering';
        touchGesture = null;
        if (!heightOnly && !fontDuringWipe && !filterLayout) cancelOperation();
        queueMeasureFrame();
    }

    function queueMeasureFrame() {
        if (resizeFrame !== null) return;
        const frame = requestAnimationFrame(() => {
            if (resizeFrame !== frame) return;
            resizeFrame = null;
            flushPendingResize();
        });
        resizeFrame = frame;
    }

    function scheduleCapacity() {
        if (!capacityEnabled || isDesktop() || disposed || signal.aborted) return;
        capacityPending = true;
        queueMeasureFrame();
    }

    function scheduleFontMeasurement() {
        scheduleMeasurement({ type: 'font' });
    }

    function pagerArrow(direction) {
        return `<svg class="pager-arrow pager-arrow--${direction}" viewBox="0 0 16 18" fill="none" aria-hidden="true"><path d="M8 1.5C6.3 6.1 4.5 9.4 1.5 13.2C5.1 12.1 6.9 10.8 8 8.9C9.1 10.8 10.9 12.1 14.5 13.2C11.5 9.4 9.7 6.1 8 1.5Z" fill="currentColor"/></svg>`;
    }

    function buildPagination(totalPages) {
        paginationContainer.innerHTML = '';

        if (totalPages <= 1) return;

        for (let i = 1; i <= totalPages; i++) {
            const btn = document.createElement('button');
            btn.className = 'page-btn';
            btn.type = 'button';
            btn.setAttribute('aria-label', `Page ${i}`);

            const template = document.querySelector(`template[data-roman="${i}"]`);
            btn.innerHTML = template ? template.innerHTML : String(i);

            btn.dataset.page = String(i);
            paginationContainer.appendChild(btn);
        }

        const prev = document.createElement('button');
        prev.className = 'nav-btn nav-prev';
        prev.type = 'button';
        prev.setAttribute('aria-label', 'Previous page');
        prev.innerHTML = pagerArrow('prev');
        paginationContainer.appendChild(prev);

        const next = document.createElement('button');
        next.className = 'nav-btn nav-next';
        next.type = 'button';
        next.setAttribute('aria-label', 'Next page');
        next.innerHTML = pagerArrow('next');
        paginationContainer.appendChild(next);
    }

    function updatePagination(totalPages) {
        if (totalPages <= 1) return;

        const prev = paginationContainer.querySelector('.nav-prev');
        const next = paginationContainer.querySelector('.nav-next');

        prev.disabled = currentPage === 1;
        next.disabled = currentPage === totalPages;

        paginationContainer.querySelectorAll('.page-btn').forEach((btn) => {
            const page = Number(btn.dataset.page);

            if (page === currentPage) {
                btn.classList.add('active');
                btn.setAttribute('aria-current', 'page');
                return;
            }

            btn.removeAttribute('aria-current');
            btn.classList.remove('active');
        });
    }

    function renderPagination(totalPages) {
        if (!paginationContainer) return;

        currentTotalPages = totalPages;

        if (!isDesktop()) {
            paginationContainer.innerHTML = '';
            pagerTotalPages = -1;
            return;
        }

        if (pagerTotalPages !== totalPages) {
            buildPagination(totalPages);
            pagerTotalPages = totalPages;
        }

        updatePagination(totalPages);
    }

    buttons.forEach(button => {
        button.addEventListener('click', () => {
            clearWheel();
            touchGesture = null;
            changeFilter(button.getAttribute('data-filter'));
        }, { signal });
    });

    paginationContainer?.addEventListener('click', (event) => {
        const button = event.target.closest?.('.page-btn, .nav-prev, .nav-next');
        if (!button || !paginationContainer.contains(button) || button.disabled) return;
        clearWheel();
        touchGesture = null;
        if (button.classList.contains('page-btn')) goToPage(Number(button.dataset.page), button);
        else goToPage(currentPage + (button.classList.contains('nav-prev') ? -1 : 1));
    }, { signal });

    function stepPage(direction) {
        if (!canInteract() || operation) return;

        const nextPage = currentPage + direction;
        if (nextPage < 1 || nextPage > currentTotalPages) return;

        goToPage(nextPage);
    }

    const WHEEL_THRESHOLD_PX = 17;
    const DESKTOP_WHEEL_WINDOW_MS = 450;
    const WHEEL_COOLDOWN_MS = 450;
    const WHEEL_IDLE_MS = 180;

    function canGesture() {
        return !isDesktop() && canInteract() && (shortViewport?.isMobile || !scope.hasAttribute('data-disco-list-escape'));
    }

    function inputTarget(event) {
        return event.target?.nodeType === 3 ? event.target.parentElement || event.target.parentNode : event.target;
    }

    function pagingLink(link) {
        const href = link?.getAttribute('href');
        const target = link?.getAttribute('target');
        return !!(href && !href.startsWith('#') && grid.contains(link) && link.closest('.disco-item')
            && !link.hasAttribute('download') && (!target || target.toLowerCase() === '_self'));
    }

    function nativeInput(event, allowPagerButton = false) {
        if (event.defaultPrevented || window.getSelection?.()?.isCollapsed === false) return true;
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return true;
        const target = inputTarget(event);
        const item = target?.closest?.('.disco-item');
        if (item?.style.display === 'none') return true;
        const button = allowPagerButton && target?.closest?.('button');
        if (button && paginationContainer?.contains(button)) return false;
        const link = target?.closest?.('a');
        if (link && !pagingLink(link)) return true;
        const controls = 'button, input, textarea, select, option, label, summary, audio, video, iframe, '
            + '[contenteditable="true"], [contenteditable=""], [draggable="true"], '
            + '[role="button"], [role="link"], [role="slider"], [role="textbox"], [role="combobox"], [role="spinbutton"], '
            + '[role="checkbox"], [role="switch"], [role="tab"]';
        return !!(target?.isContentEditable || target?.closest?.(controls)
            || event.composedPath?.().some((node) => node?.matches?.(controls)
                || (node?.matches?.('a') && !pagingLink(node))));
    }

    function scrollOwners(target, boundary = scope) {
        const owners = [];
        for (let element = target; element && boundary.contains(element); element = element.parentElement || element.parentNode) {
            const max = Math.max(0, element.scrollHeight - element.clientHeight);
            if (max > 1 && /^(auto|scroll)$/.test(getComputedStyle(element).overflowY)) {
                const top = Math.max(0, Math.min(max, element.scrollTop));
                owners.push({ atTop: top <= 1, atBottom: max - top <= 1 });
            }
            if (element === boundary) break;
        }
        return owners;
    }

    function canOwnDirection(owners, direction) {
        const next = currentPage + direction;
        return next >= 1 && next <= currentTotalPages
            && owners.every((owner) => direction < 0 ? owner.atTop : owner.atBottom);
    }

    function clearWheel(resetClock = false) {
        clearTimeout(wheelTimer);
        wheelTimer = null;
        wheelBurst = null;
        if (resetClock) lastWheelAt = null;
    }

    function wheelDelta(event) {
        let scale = 1;
        const mode = event.deltaMode ?? 0;
        if (mode === 1) {
            const style = getComputedStyle(inputTarget(event) || listViewport);
            scale = parseFloat(style.lineHeight) || parseFloat(style.fontSize) || 1;
        } else if (mode === 2) {
            scale = scrollOwner()?.clientHeight || listViewport.clientHeight || listViewport.getBoundingClientRect().height || 1;
        } else if (mode !== 0) return null;
        const x = (event.deltaX ?? 0) * scale;
        const y = event.deltaY * scale;
        return Number.isFinite(x) && Number.isFinite(y) && (x || y) ? { x, y } : null;
    }

    wheelScope?.addEventListener('wheel', (event) => {
        if (shortViewport?.active) return;
        const desktopWheel = isDesktop();
        if (desktopWheel ? !canInteract() : !canGesture() || !listViewport?.contains(event.target)) return;
        const delta = wheelDelta(event);
        if (!delta) return;
        const native = nativeInput(event, desktopWheel) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.cancelable === false;
        const now = performance.now();
        if (desktopWheel) {
            if (operation || shortViewport?.isDesktop) return;
            if (native || !delta.y || !verticalIntent(delta.x, delta.y) || currentTotalPages <= 1) {
                clearWheel();
                return;
            }
            const direction = Math.sign(delta.y);
            if (wheelBurst?.direction !== direction || now >= wheelBurst.expiresAt) {
                clearWheel();
                wheelBurst = { direction, total: 0, expiresAt: now + DESKTOP_WHEEL_WINDOW_MS, canWrapBack: hasWheeled };
            }
            hasWheeled = true;
            if (!scrollOwners(inputTarget(event), wheelScope).every(owner => direction < 0 ? owner.atTop : owner.atBottom)) {
                wheelBurst.blocked = true;
            }
            if (wheelBurst.blocked) return;
            wheelBurst.total += Math.abs(delta.y);
            if (wheelBurst.total < WHEEL_THRESHOLD_PX) return;
            let page = currentPage + direction;
            if (page > currentTotalPages) page = 1;
            else if (page < 1 && wheelBurst.canWrapBack) page = currentTotalPages;
            if (page < 1) { clearWheel(); return; }
            clearWheel();
            event.preventDefault();
            goToPage(page);
            return;
        }
        if (wheelBurst?.direction) clearWheel();
        if (!wheelBurst) wheelBurst = {
            filter: currentFilter, page: currentPage,
            owners: native ? [] : scrollOwners(inputTarget(event)), blocked: !!native || !!operation, owned: false
        };
        clearTimeout(wheelTimer);
        const timer = setTimeout(() => {
            if (wheelTimer !== timer) return;
            wheelTimer = null;
            wheelBurst = null;
        }, WHEEL_IDLE_MS);
        wheelTimer = timer;
        if (native) { wheelBurst.blocked = true; return; }
        if (wheelBurst.blocked) return;
        if (wheelBurst.owned) {
            if (wheelBurst.filter !== currentFilter || (currentPage !== wheelBurst.page && currentPage !== wheelBurst.targetPage)) {
                wheelBurst.blocked = true;
                return;
            }
            if (verticalIntent(delta.x, delta.y)) event.preventDefault();
            return;
        }
        if (operation || wheelBurst.filter !== currentFilter || wheelBurst.page !== currentPage) { wheelBurst.blocked = true; return; }
        if (Math.max(Math.abs(delta.x), Math.abs(delta.y)) < WHEEL_THRESHOLD_PX) return;
        const direction = delta.y > 0 ? 1 : -1;
        const nextPage = currentPage + direction;
        if (!verticalIntent(delta.x, delta.y) || !canOwnDirection(wheelBurst.owners, direction)
            || (lastWheelAt !== null && now - lastWheelAt < WHEEL_COOLDOWN_MS)) {
            wheelBurst.blocked = true;
            return;
        }
        wheelBurst.targetPage = nextPage;
        wheelBurst.owned = true;
        lastWheelAt = now;
        event.preventDefault();
        goToPage(nextPage);
    }, { passive: false, signal });

    function pagingDistance(gesture, point) {
        return touchDistance(gesture, point, (axis, direction) => {
            if (axis === 'y' && shortViewport?.isMobile) return false;
            return canOwnDirection(axis === 'x' ? [] : gesture.owners, direction);
        }, gesture.target, listViewport);
    }

    function canTrackTouch() {
        return canGesture() && (!operation || operation.phase === 'entering');
    }

    if (listViewport) cancelOnMultiTouch(() => { touchGesture = null; }, signal);
    listViewport?.addEventListener('touchstart', (event) => {
        touchGesture = null;
        clearWheel();
        if (!canTrackTouch() || event.touches?.length !== 1 || nativeInput(event)) return;
        const point = event.touches[0];
        const target = inputTarget(event);
        touchGesture = {
            id: point.identifier, x: point.clientX, y: point.clientY, page: currentPage, filter: currentFilter,
            target, owners: scrollOwners(target)
        };
    }, { passive: true, signal });

    listViewport?.addEventListener('touchmove', (event) => {
        const gesture = touchGesture;
        if (!gesture) return;
        if (!canTrackTouch() || nativeInput(event) || event.cancelable === false || event.touches?.length !== 1) {
            touchGesture = null;
            return;
        }
        const point = event.touches[0];
        if (point.identifier !== gesture.id) { touchGesture = null; return; }
        if (pagingDistance(gesture, point) > 0) event.preventDefault();
    }, { passive: false, signal });

    listViewport?.addEventListener('touchend', (event) => {
        const gesture = touchGesture;
        touchGesture = null;
        if (!gesture || !canGesture() || (operation && (operation.kind !== 'page' || operation.phase !== 'entering'))
            || nativeInput(event) || event.cancelable === false
            || gesture.page !== currentPage || gesture.filter !== currentFilter || event.touches?.length || event.changedTouches?.length !== 1) return;
        const point = event.changedTouches[0];
        if (point.identifier !== gesture.id) return;
        if (pagingDistance(gesture, point) < TOUCH_COMMIT_PX
            || !canOwnDirection(gesture.axis === 'x' ? [] : gesture.owners, gesture.direction)) return;
        event.preventDefault();
        if (operation) cancelOperation();
        stepPage(gesture.direction);
    }, { passive: false, signal });

    listViewport?.addEventListener('touchcancel', () => { touchGesture = null; }, { passive: true, signal });
    listViewport?.addEventListener('pointercancel', (event) => {
        if (event.pointerType === 'touch') touchGesture = null;
    }, { signal });
    listViewport?.addEventListener('contextmenu', () => { touchGesture = null; clearWheel(); }, { signal });

    scope.addEventListener('scroll', (event) => {
        if (disposed || signal.aborted || operation || checkingCapacity || event.target !== scrollOwner()) return;
        readingScroll = captureScroll();
        if (shortViewport) shortReading = shortViewport.captureReadingAnchor(scrollOwner() || listViewport, grid);
    }, { passive: true, capture: true, signal });

    window.addEventListener('scroll', () => {
        if (shortViewport?.active && !operation && !paused.size) {
            shortReading = shortViewport.captureReadingAnchor(listViewport, grid, true);
        }
    }, { passive: true, signal });

    function dispose() {
        if (disposed) return;
        clearWheel(true);
        cancelOperation();
        resetTitleLines();
        controlTransitions.forEach((original, element) => { element.style.transition = original; });
        controlTransitions.clear();
        clearCapacity();
        readingScroll = null;
        suspendedScroll = null;
        disposed = true;
        if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
        resizeFrame = null;
        resizeObserver?.disconnect();
        lifecycle.abort();
        pageSignal?.removeEventListener('abort', dispose);
        if (grid.__discoListController === controller) delete grid.__discoListController;
    }

    const controller = { dispose };
    grid.__discoListController = controller;
    pageSignal?.addEventListener('abort', dispose, { once: true });
    main?.addEventListener('site:page-interaction', (event) => {
        const detail = event.detail;
        if (detail.signal !== pageSignal || disposed) return;
        if (detail.phase === 'pause') {
            paused.add(detail.reason);
            clearWheel(true);
            cancelOperation();
            if (detail.reason === 'page-wipe') resetTitleLines();
            detail.handled = true;
        } else if (detail.phase === 'resume') {
            paused.delete(detail.reason);
            flushPendingResize();
        }
    }, { signal });

    window.addEventListener('resize', scheduleMeasurement, { signal });
    desktop.addEventListener('change', (event) => {
        if (isDesktop()) suspendedScroll = readingScroll;
        touchGesture = null;
        clearWheel(true);
        scheduleMeasurement(event);
    }, { signal });
    shortViewport?.onChange(() => {
        clearWheel(true);
        touchGesture = null;
        const migrate = mobileShort || shortViewport.isMobile;
        mobileShort = shortViewport.isMobile;
        if (!migrate) return;
        const snapshot = shortReading;
        cancelOperation();
        updateCapacity();
        shortViewport.restoreReadingAnchor(scrollOwner() || listViewport, snapshot, shortViewport.active);
        readingScroll = captureScroll();
        suspendedScroll = null;
    }, signal);
    reducedMotion.addEventListener('change', () => {
        if (disposed || signal.aborted) return;
        updateControlMotion();
        scheduleMeasurement();
    }, { signal });
    document.fonts?.addEventListener('loadingdone', scheduleFontMeasurement, { signal });
    document.fonts?.addEventListener('loadingerror', scheduleFontMeasurement, { signal });
    document.fonts?.ready?.then(scheduleFontMeasurement);

    try {
        stabilizeGridHeight();
        renderGrid();
        saveListState();
        measuredWidth = grid.getBoundingClientRect().width;
    } catch (error) {
        dispose();
        console.error('Discography 初始化失败:', error);
        return;
    }

        if (typeof ResizeObserver === 'function') {
        let width = grid.getBoundingClientRect().width;
        resizeObserver = new ResizeObserver(() => {
            if (disposed || signal.aborted) return;
            const next = grid.getBoundingClientRect().width;
            if (next !== width) {
                width = next;
                if (next !== measuredWidth || resizePending) scheduleMeasurement({ type: 'layout' });
            }
            scheduleCapacity();
        });
        new Set([grid, capacityEnabled ? scope : null, capacityEnabled ? listViewport : null, footer])
            .forEach((element) => { if (element) resizeObserver.observe(element); });
    }
});
