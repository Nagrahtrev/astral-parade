export function createDiscoPagination(nav, goToPage, signal) {
    const track = nav.querySelector('[data-disco-pagination-markers]');
    const buttons = Array.from(track.querySelectorAll(':scope > button'));
    const bottom = document.getElementById('mobile-menu-btn');
    const shell = nav.closest('.site-shell');
    let targetVisible = nav.hasAttribute('data-pagination-visible');
    let handoff = nav.hasAttribute('data-pagination-persist') ? {} : null;

    function apply(page, count) {
        const visible = count > 1;
        const previousLength = buttons.length;
        const focused = buttons.indexOf(document.activeElement);
        while (buttons.length < count && visible) {
            const button = document.createElement('button');
            button.type = 'button';
            button.setAttribute('aria-label', `Page ${buttons.length + 1}`);
            button.inert = true;
            buttons.push(button);
            track.append(button);
        }
        if (nav.hasAttribute('data-pagination-visible') && buttons.length > previousLength) void track.offsetWidth;
        buttons.forEach((button, index) => {
            const available = visible && index < count;
            button.inert = !available;
            button.toggleAttribute('data-pagination-mark', available);
            if (available && index === page) button.setAttribute('aria-current', 'page');
            else button.removeAttribute('aria-current');
        });
        nav.inert = !visible;
        nav.toggleAttribute('data-pagination-visible', visible);
        if (visible && focused >= count) buttons[page]?.focus({ preventScroll: true });
    }

    function update(page, count) {
        targetVisible = count > 1;
        if (handoff) {
            handoff.page = page;
            handoff.count = count;
            if (!handoff.queued) {
                handoff.queued = true;
                const flush = () => {
                    if (!handoff || signal?.aborted) return;
                    const { page: nextPage, count: nextCount } = handoff;
                    handoff = null;
                    apply(nextPage, nextCount);
                };
                if (typeof window.queuePageStateSwitch === 'function') window.queuePageStateSwitch(flush);
                else flush();
            }
            return;
        }
        apply(page, count);
    }

    function position(content, overflow) {
        if (window.siteShortViewport?.isMobile) {
            nav.setAttribute('data-pagination-flow', '');
            return;
        }
        if (!targetVisible) return;
        const height = shell?.clientHeight ?? window.innerHeight;
        const center = height * .85;
        const priorFlow = nav.hasAttribute('data-pagination-flow');
        const contentBottom = content.getBoundingClientRect().bottom + (priorFlow ? nav.offsetHeight : 0);
        const menuTop = bottom?.getBoundingClientRect().top ?? height;
        nav.toggleAttribute('data-pagination-flow', overflow || contentBottom > center - 17 || center + 38 > menuTop);
    }

    track.addEventListener('click', event => {
        const button = event.target.closest('button');
        const index = buttons.indexOf(button);
        if (index >= 0 && !button.inert && !nav.inert) goToPage(index);
    }, { signal });
    return { update, position };
}
