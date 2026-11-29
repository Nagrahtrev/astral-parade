(() => {
    if (window.createReaderScrollbar || document.documentElement.hasAttribute('data-legacy-reading')) return;
    const bindings = new WeakMap();
    const registrations = new Set();
    const desktop = window.matchMedia('(min-width: 48rem)');

    function createDesktopScrollbar(source, options) {
        const resolve = typeof source === 'function' ? source : () => source;
        const horizontal = options.axis === 'x';
        const position = horizontal ? 'scrollLeft' : 'scrollTop';
        const viewportSize = horizontal ? 'clientWidth' : 'clientHeight';
        const contentSize = horizontal ? 'scrollWidth' : 'scrollHeight';
        const extent = horizontal ? 'width' : 'height';
        const coordinate = horizontal ? 'clientX' : 'clientY';
        const ownerAttribute = horizontal ? 'data-reader-scroll-x-owner' : 'data-reader-scroll-owner';
        const pageSignal = options.signal || window.__pageAbort?.signal;
        if (pageSignal?.aborted) return;
        const mount = document.querySelector('.site-main');
        if (!mount) return;

        const lifecycle = new AbortController();
        const signal = lifecycle.signal;
        const generated = !options.track;
        const track = options.track || document.createElement('div');
        if (generated) {
            track.className = 'pointer-events-none absolute z-20 w-1 opacity-0 transition-opacity';
            track.dataset.scrollbar = '';
            track.setAttribute('aria-hidden', 'true');
            track.innerHTML = '<div data-scrollbar-thumb class="pointer-events-auto absolute right-0 top-0 w-full cursor-grab bg-color-black/30 transition-colors hover:bg-color-black/50"></div>';
            mount.append(track);
        }
        track.dataset.readerScrollbar = generated ? 'generated' : '';
        track.dataset.readerScrollbarAxis = horizontal ? 'x' : 'y';
        const thumb = track.querySelector('[data-scrollbar-thumb]');
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        svg.setAttribute('aria-hidden', 'true');
        path.setAttribute('fill', '#222222');
        path.setAttribute('opacity', '0.35');
        svg.append(path);
        thumb.append(svg);
        const scope = options.scope || mount;
        let owner = null;
        let frame = null;
        let disposed = false;
        let drag = null;
        let drawnLength = null;

        function draw(length) {
            if (length === drawnLength) return;
            drawnLength = length;
            svg.setAttribute('width', horizontal ? length : 8);
            svg.setAttribute('height', horizontal ? 8 : length);
            svg.setAttribute('viewBox', horizontal ? `0 0 ${length} 8` : `0 0 8 ${length}`);
            path.setAttribute('d', horizontal
                ? `M1 4 L8 5.5 L${length - 8} 5.5 L${length - 1} 4 L${length - 8} 2.5 L8 2.5 Z`
                : `M4 1 L5.5 8 L5.5 ${length - 8} L4 ${length - 1} L2.5 ${length - 8} L2.5 8 Z`);
        }

        function schedule() {
            if (!disposed && frame === null) frame = requestAnimationFrame(update);
        }

        const resize = new ResizeObserver(schedule);
        const mutations = new MutationObserver(records => {
            if (records.some(record => !(record.target.closest?.('[data-reader-scrollbar]')
                || record.target.parentElement?.closest('[data-reader-scrollbar]')))) schedule();
        });

        function releaseDrag() {
            if (drag && thumb.hasPointerCapture(drag.id)) thumb.releasePointerCapture(drag.id);
            drag = null;
        }

        function nativeWheel(event) {
            if ((Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey)
                && owner.scrollWidth > owner.clientWidth) event.stopPropagation();
        }

        function bind(next) {
            releaseDrag();
            if (owner) {
                owner.removeEventListener('scroll', schedule);
                owner.removeEventListener('wheel', nativeWheel);
                owner.removeAttribute(ownerAttribute);
            }
            owner = next;
            resize.disconnect();
            resize.observe(scope);
            if (!owner) return;
            owner.setAttribute(ownerAttribute, '');
            owner.addEventListener('scroll', schedule, { passive: true });
            if (horizontal && options.nativeWheel) owner.addEventListener('wheel', nativeWheel, { passive: true });
            resize.observe(owner);
            Array.from(owner.children).forEach(child => resize.observe(child));
        }

        function canScroll() {
            return owner && !disposed && !owner.closest('[inert]')
                && !document.body.matches('.mobile-menu-open, .page-loading, .page-leaving')
                && (!options.canScroll || options.canScroll());
        }

        function hide() {
            releaseDrag();
            track.style.opacity = '0';
            thumb.style.pointerEvents = 'none';
        }

        function update() {
            frame = null;
            if (disposed) return;
            const next = resolve();
            if (next !== owner) bind(next);
            if (!owner || !owner.getClientRects().length) { hide(); return; }
            const style = getComputedStyle(owner);
            const rect = owner.getBoundingClientRect();
            const limit = owner[contentSize] - owner[viewportSize];
            if (!/auto|scroll/.test(horizontal ? style.overflowX : style.overflowY) || style.visibility !== 'visible'
                || limit <= 0 || rect.height <= 0 || rect.width <= 0) { hide(); return; }

            if (generated && horizontal) {
                const host = mount.getBoundingClientRect();
                const border = parseFloat(style.borderBottomWidth) || 0;
                const gutter = owner.offsetHeight - owner.clientHeight - owner.clientTop - border;
                const top = gutter > 0 ? rect.bottom - border - (gutter + 8) / 2 : rect.bottom - border;
                let left = rect.left + owner.clientLeft;
                let right = rect.right - (owner.offsetWidth - owner.clientWidth - owner.clientLeft);
                for (let ancestor = owner.parentElement; ancestor; ancestor = ancestor.parentElement) {
                    const bounds = ancestor.getBoundingClientRect();
                    const css = getComputedStyle(ancestor);
                    if (/auto|scroll|hidden|clip/.test(css.overflowY)
                        && (top < bounds.top + ancestor.clientTop || top + 8 > bounds.bottom)) { hide(); return; }
                    if (/auto|scroll|hidden|clip/.test(css.overflowX)) {
                        left = Math.max(left, bounds.left + ancestor.clientLeft);
                        right = Math.min(right, bounds.right - (ancestor.offsetWidth - ancestor.clientWidth - ancestor.clientLeft));
                    }
                }
                track.style.top = `${top - host.top + mount.scrollTop}px`;
                track.style.left = `${left - host.left + mount.scrollLeft}px`;
                track.style.width = `${Math.max(0, right - left)}px`;
            } else if (generated) {
                let top = rect.top + owner.clientTop;
                let bottom = rect.bottom - (owner.offsetHeight - owner.clientHeight - owner.clientTop);
                for (let ancestor = owner.parentElement; ancestor; ancestor = ancestor.parentElement) {
                    if (/auto|scroll|hidden|clip/.test(getComputedStyle(ancestor).overflowY)) {
                        const bounds = ancestor.getBoundingClientRect();
                        top = Math.max(top, bounds.top + ancestor.clientTop);
                        bottom = Math.min(bottom, bounds.bottom - (ancestor.offsetHeight - ancestor.clientHeight - ancestor.clientTop));
                    }
                }
                if (bottom <= top) { hide(); return; }
                const host = mount.getBoundingClientRect();
                const width = track.getBoundingClientRect().width;
                const border = parseFloat(style.borderRightWidth) || 0;
                const gutter = owner.offsetWidth - owner.clientWidth - owner.clientLeft - border;
                const child = owner.firstElementChild?.getBoundingClientRect();
                const contentGap = child?.width > 0 ? rect.right - border - child.right : 0;
                const inside = Math.max(gutter, parseFloat(style.paddingRight) || 0, contentGap) >= width;
                const left = inside || rect.right + 2 * width > host.right
                    ? rect.right - border - width : rect.right + width;
                track.style.top = `${top - host.top + mount.scrollTop}px`;
                track.style.left = `${left - host.left + mount.scrollLeft}px`;
                track.style.height = `${bottom - top}px`;
            }

            const length = track.getBoundingClientRect()[extent];
            if (length < 16) { hide(); return; }
            const thumbLength = Math.min(Math.floor(length), Math.max(24, Math.round(length * owner[viewportSize] / owner[contentSize])));
            const travel = Math.max(0, length - thumbLength);
            thumb.style[extent] = `${thumbLength}px`;
            thumb.style.transform = `translate${horizontal ? 'X' : 'Y'}(${owner[position] / limit * travel}px)`;
            draw(thumbLength);
            thumb.style.pointerEvents = canScroll() ? 'auto' : 'none';
            track.style.opacity = '1';
        }

        thumb.addEventListener('pointerdown', event => {
            if (event.button !== 0 || !canScroll()) return;
            drag = { id: event.pointerId, point: event[coordinate], start: owner[position],
                travel: Math.max(1, track.getBoundingClientRect()[extent] - thumb.getBoundingClientRect()[extent]) };
            thumb.setPointerCapture(event.pointerId);
            event.preventDefault();
        }, { signal });
        thumb.addEventListener('pointermove', event => {
            if (!drag) return;
            if (!canScroll()) { releaseDrag(); return; }
            const limit = owner[contentSize] - owner[viewportSize];
            const value = Math.max(0, Math.min(limit, drag.start + (event[coordinate] - drag.point) / drag.travel * limit));
            if (options.scrollTo) options.scrollTo(value);
            else owner[position] = value;
        }, { signal });
        thumb.addEventListener('pointerup', releaseDrag, { signal });
        thumb.addEventListener('pointercancel', releaseDrag, { signal });
        thumb.addEventListener('lostpointercapture', () => { drag = null; }, { signal });
        window.addEventListener('scroll', schedule, { capture: true, passive: true, signal });
        window.addEventListener('resize', schedule, { passive: true, signal });
        window.addEventListener('load', schedule, { capture: true, signal });
        document.fonts?.addEventListener('loadingdone', schedule, { signal });
        mutations.observe(mount, { childList: true, subtree: true, characterData: true,
            attributes: true, attributeFilter: ['class', 'style', 'hidden', 'inert', 'data-layout',
                'data-single-mobile-overflow', 'data-single-mobile-escape'] });
        mutations.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
        mutations.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });

        function dispose() {
            if (disposed) return;
            disposed = true;
            releaseDrag();
            if (frame !== null) cancelAnimationFrame(frame);
            resize.disconnect();
            mutations.disconnect();
            if (owner) {
                owner.removeEventListener('scroll', schedule);
                owner.removeEventListener('wheel', nativeWheel);
                owner.removeAttribute(ownerAttribute);
            }
            lifecycle.abort();
            pageSignal?.removeEventListener('abort', dispose);
            svg.remove();
            if (generated) track.remove();
            else {
                track.removeAttribute('data-reader-scrollbar');
                track.removeAttribute('data-reader-scrollbar-axis');
                track.style.opacity = '0';
                thumb.style.pointerEvents = 'none';
            }
        }

        const api = { update: schedule, dispose };
        pageSignal?.addEventListener('abort', dispose, { once: true });
        schedule();
        return api;
    }

    window.createReaderScrollbar = (source, options = {}) => {
        const initial = typeof source === 'function' ? null : source;
        if (initial && bindings.has(initial)) return bindings.get(initial);
        const signal = options.signal || window.__pageAbort?.signal;
        if (signal?.aborted) return;
        const track = options.track;
        const parent = track?.parentNode;
        const next = track?.nextSibling;
        let instance = null;
        let disposed = false;

        function sync() {
            if (disposed) return;
            if (!desktop.matches) {
                instance?.dispose();
                instance = null;
                track?.remove();
            } else if (!instance) {
                if (track && !track.parentNode && parent?.isConnected) {
                    parent.insertBefore(track, next?.parentNode === parent ? next : null);
                }
                instance = createDesktopScrollbar(source, options);
            }
        }

        function dispose() {
            if (disposed) return;
            disposed = true;
            instance?.dispose();
            registrations.delete(sync);
            signal?.removeEventListener('abort', dispose);
            if (initial) bindings.delete(initial);
        }

        const api = { update() { sync(); instance?.update(); }, dispose };
        if (initial) bindings.set(initial, api);
        registrations.add(sync);
        signal?.addEventListener('abort', dispose, { once: true });
        sync();
        return api;
    };

    desktop.addEventListener('change', () => registrations.forEach(sync => sync()));

    function initialize() {
        document.querySelectorAll('[data-reader-scroll]').forEach(scroller => {
            window.createReaderScrollbar(scroller);
        });
        document.querySelectorAll('[data-prose-table-scroll]').forEach(scroller => {
            window.createReaderScrollbar(scroller, { axis: 'x' });
        });
        document.querySelectorAll('.article-content.prose pre, .article-content.prose .highlight > div').forEach(scroller => {
            if (scroller.closest('.mermaid-wrapper, .mermaid, .not-prose, .tooltip-box, [data-prose-table-scroll]')) return;
            if (scroller.tagName === 'PRE' && scroller.closest('.highlight > div')) return;
            scroller.setAttribute('data-reader-code-scroll', '');
            window.createReaderScrollbar(scroller, { axis: 'x', nativeWheel: true });
        });
    }

    window.pageReady(initialize);
    document.addEventListener('site:page', initialize);
})();
