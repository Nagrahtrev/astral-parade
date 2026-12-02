(() => {
    if (window.createReaderScrollbar || document.documentElement.hasAttribute('data-legacy-reading')) return;
    const bindings = new WeakMap();
    const registrations = new Set();
    const desktop = window.matchMedia('(min-width: 48rem)');

    function createDesktopScrollbar(source, options) {
        const resolve = typeof source === 'function' ? source : () => source;
        const isDocument = Boolean(options.document);
        const horizontal = !isDocument && options.axis === 'x';
        const position = horizontal ? 'scrollLeft' : 'scrollTop';
        const viewportSize = horizontal ? 'clientWidth' : 'clientHeight';
        const contentSize = horizontal ? 'scrollWidth' : 'scrollHeight';
        const extent = horizontal ? 'width' : 'height';
        const coordinate = horizontal ? 'clientX' : 'clientY';
        const ownerAttribute = horizontal ? 'data-reader-scroll-x-owner' : 'data-reader-scroll-owner';
        const pageSignal = options.persistent ? options.signal : (options.signal || window.__pageAbort?.signal);
        if (pageSignal?.aborted) return null;
        const mount = isDocument ? document.body : document.querySelector('.site-main');
        if (!mount) return null;

        const lifecycle = new AbortController();
        const signal = lifecycle.signal;
        const generated = !options.track;
        const track = options.track || document.createElement('div');
        if (generated) {
            track.className = isDocument
                ? 'pointer-events-none opacity-0'
                : 'pointer-events-none absolute z-20 w-1 opacity-0 transition-opacity';
            track.dataset.scrollbar = '';
            track.setAttribute('aria-hidden', 'true');
            track.innerHTML = '<div data-scrollbar-thumb class="pointer-events-auto absolute right-0 top-0 w-full cursor-grab bg-color-black/30 transition-colors hover:bg-color-black/50"></div>';
            mount.append(track);
        }
        track.dataset.readerScrollbar = isDocument ? 'document' : (generated ? 'generated' : '');
        track.dataset.readerScrollbarAxis = horizontal ? 'x' : 'y';
        const thumb = track.querySelector('[data-scrollbar-thumb]');
        if (!thumb) {
            if (generated) track.remove();
            return null;
        }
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
        let drawnSize = null;
        let drawnThickness = null;

        function draw(length) {
            const style = getComputedStyle(track);
            const size = parseFloat(style.getPropertyValue('--reader-scrollbar-size'));
            const thickness = parseFloat(style.getPropertyValue('--reader-scrollbar-thumb-size'));
            if (length === drawnLength && size === drawnSize && thickness === drawnThickness) return;
            drawnLength = length;
            drawnSize = size;
            drawnThickness = thickness;
            const center = size / 2;
            const low = center - thickness / 2;
            const high = center + thickness / 2;
            svg.setAttribute('width', horizontal ? length : size);
            svg.setAttribute('height', horizontal ? size : length);
            svg.setAttribute('viewBox', horizontal ? `0 0 ${length} ${size}` : `0 0 ${size} ${length}`);
            path.setAttribute('d', horizontal
                ? `M1 ${center} L8 ${high} L${length - 8} ${high} L${length - 1} ${center} L${length - 8} ${low} L8 ${low} Z`
                : `M${center} 1 L${high} 8 L${high} ${length - 8} L${center} ${length - 1} L${low} ${length - 8} L${low} 8 Z`);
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
            if (!isDocument) owner.addEventListener('scroll', schedule, { passive: true });
            if (horizontal && options.nativeWheel) owner.addEventListener('wheel', nativeWheel, { passive: true });
            resize.observe(owner);
            if (isDocument) {
                if (document.body && document.body !== owner) resize.observe(document.body);
                const shell = document.querySelector('.site-shell');
                const main = document.querySelector('.site-main');
                if (shell) resize.observe(shell);
                if (main) resize.observe(main);
            } else {
                Array.from(owner.children).forEach(child => resize.observe(child));
            }
        }

        function canScroll() {
            return owner && !disposed && !owner.closest('[inert]')
                && (!isDocument || (!document.querySelector('.site-shell')?.hasAttribute('inert')
                    && !document.querySelector('[data-single-wipe-local], [data-page-wipe-local], [data-blog-wipe-local]')))
                && !document.body.matches('.mobile-menu-open, .page-loading, .page-leaving')
                && (!options.canScroll || options.canScroll());
        }

        function hide() {
            releaseDrag();
            track.style.opacity = '0';
            thumb.style.pointerEvents = 'none';
            if (generated && !isDocument) track.hidden = true;
        }

        function update() {
            frame = null;
            if (disposed) return;
            const next = resolve();
            if (next !== owner) bind(next);
            if (!owner || !owner.getClientRects().length) { hide(); return; }
            if (isDocument && !canScroll()) { hide(); return; }
            const style = getComputedStyle(owner);
            const bodyStyle = isDocument ? getComputedStyle(document.body) : null;
            const rect = owner.getBoundingClientRect();
            const limit = owner[contentSize] - owner[viewportSize];
            if (!/auto|scroll/.test(horizontal ? style.overflowX : style.overflowY)
                || (isDocument && /hidden/.test(bodyStyle.overflowY))
                || style.visibility !== 'visible'
                || limit <= (isDocument ? 1 : 0) || rect.height <= 0 || rect.width <= 0) { hide(); return; }

            if (generated && !isDocument) track.hidden = false;
            if (generated && horizontal) {
                const host = mount.getBoundingClientRect();
                const thickness = track.getBoundingClientRect().height;
                const border = parseFloat(style.borderBottomWidth) || 0;
                const gutter = owner.offsetHeight - owner.clientHeight - owner.clientTop - border;
                const top = gutter > 0 ? rect.bottom - border - (gutter + thickness) / 2 : rect.bottom - border;
                let left = rect.left + owner.clientLeft;
                let right = rect.right - (owner.offsetWidth - owner.clientWidth - owner.clientLeft);
                for (let ancestor = owner.parentElement; ancestor; ancestor = ancestor.parentElement) {
                    if (ancestor === document.scrollingElement) break;
                    const bounds = ancestor.getBoundingClientRect();
                    const css = getComputedStyle(ancestor);
                    if (/auto|scroll|hidden|clip/.test(css.overflowY)
                        && (top < bounds.top + ancestor.clientTop || top + thickness > bounds.bottom)) { hide(); return; }
                    if (/auto|scroll|hidden|clip/.test(css.overflowX)) {
                        left = Math.max(left, bounds.left + ancestor.clientLeft);
                        right = Math.min(right, bounds.right - (ancestor.offsetWidth - ancestor.clientWidth - ancestor.clientLeft));
                    }
                }
                track.style.top = `${top - host.top + mount.scrollTop}px`;
                track.style.left = `${left - host.left + mount.scrollLeft}px`;
                track.style.width = `${Math.max(0, right - left)}px`;
            } else if (generated && !isDocument) {
                let top = rect.top + owner.clientTop;
                let bottom = rect.bottom - (owner.offsetHeight - owner.clientHeight - owner.clientTop);
                for (let ancestor = owner.parentElement; ancestor; ancestor = ancestor.parentElement) {
                    if (ancestor === document.scrollingElement) break;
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
            const progress = Math.max(0, Math.min(1, owner[position] / limit));
            thumb.style[extent] = `${thumbLength}px`;
            thumb.style.transform = `translate${horizontal ? 'X' : 'Y'}(${progress * travel}px)`;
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
            if (limit <= (isDocument ? 1 : 0)) { hide(); return; }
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
        if (isDocument) {
            const onPage = () => {
                releaseDrag();
                schedule();
            };
            document.addEventListener('site:page', onPage, { signal });
            document.addEventListener('site:mermaid-settled', schedule, { signal });
            document.addEventListener('astral:article-scroll-stop', schedule, { signal });
            document.addEventListener('astral:article-scroll-start', schedule, { signal });
        }
        const observedRoot = isDocument ? (document.querySelector('.site-shell') || mount) : mount;
        const observedAttributes = ['class', 'style', 'hidden', 'inert', 'data-layout',
            'data-single-mobile-overflow', 'data-single-mobile-escape'];
        if (isDocument) observedAttributes.push('data-single-wipe-local', 'data-page-wipe-local', 'data-blog-wipe-local');
        mutations.observe(observedRoot, { childList: true, subtree: true, characterData: true,
            attributes: true, attributeFilter: observedAttributes });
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
        if (isDocument) {
            try {
                update();
            } catch {
                dispose();
                return null;
            }
        } else {
            schedule();
        }
        return api;
    }

    window.createReaderScrollbar = (source, options = {}) => {
        const initial = typeof source === 'function' ? null : source;
        if (initial && bindings.has(initial)) return bindings.get(initial);
        const signal = options.persistent ? options.signal : (options.signal || window.__pageAbort?.signal);
        if (signal?.aborted) return;
        const active = options.isActive || (() => desktop.matches);
        const track = options.track;
        const parent = track?.parentNode;
        const next = track?.nextSibling;
        let instance = null;
        let disposed = false;

        function sync() {
            if (disposed) return;
            if (!active()) {
                instance?.dispose();
                instance = null;
                track?.remove();
            } else if (!instance) {
                if (track && !track.parentNode && parent?.isConnected) {
                    parent.insertBefore(track, next?.parentNode === parent ? next : null);
                }
                try {
                    instance = createDesktopScrollbar(source, options);
                } catch {
                    instance = null;
                }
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

    const syncRegistrations = () => registrations.forEach(sync => sync());
    desktop.addEventListener('change', syncRegistrations);

    let documentScrollbar = null;

    function ensureDocumentScrollbar() {
        if (documentScrollbar) {
            documentScrollbar.update();
            return;
        }
        if (typeof ResizeObserver !== 'function' || typeof MutationObserver !== 'function') return;
        const shortDesktop = window.siteShortViewport?.desktop
            || window.matchMedia('(min-width: 48rem) and (height < 42rem)');
        const forcedColors = window.matchMedia('(forced-colors: active)');
        shortDesktop.addEventListener('change', syncRegistrations);
        forcedColors.addEventListener('change', syncRegistrations);
        documentScrollbar = window.createReaderScrollbar(
            () => document.scrollingElement || document.documentElement,
            {
                document: true,
                persistent: true,
                isActive: () => shortDesktop.matches && !forcedColors.matches,
                scrollTo: value => window.scrollTo({ left: window.scrollX, top: value, behavior: 'instant' })
            }
        );
    }

    function initialize() {
        ensureDocumentScrollbar();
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
