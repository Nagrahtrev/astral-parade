(function () {
    if (!document.documentElement.hasAttribute('data-legacy-reading')) return;
    if (window.__legacyReadingReady) return;
    window.__legacyReadingReady = true;

    // ============================================================
    // discography
    // ============================================================

    function initDiscoList() {
        const grid = document.getElementById('discography-grid');
        if (!grid || grid.dataset.legacyReady === 'true') return;
        grid.dataset.legacyReady = 'true';

        for (const [category, label] of [['Releases', 'Releases'], ['Participations', 'Appearances']]) {
            const items = grid.querySelectorAll(`.disco-item[data-category="${category}"]`);
            if (!items.length) continue;
            const heading = document.createElement('h2');
            heading.className = 'meta-label';
            heading.textContent = label;
            grid.append(heading, ...items);
        }
    }

    function initDiscoSingle() {
        const desktop = document.querySelector('[data-single-desktop]');
        if (!desktop || desktop.dataset.legacyReady === 'true') return;
        desktop.dataset.legacyReady = 'true';

        desktop.querySelectorAll('[data-single-desktop-slide][hidden]').forEach(slide => {
            slide.hidden = false;
        });

        for (const [slideType, entrySelector, labelText] of [
            ['tracks', '.track-row', 'Tracklist'],
            ['credits', '.credit-row', 'Credits']
        ]) {
            const slide = desktop.querySelector(`[data-single-desktop-slide="${slideType}"]`);
            if (!slide || !slide.querySelector(entrySelector)) continue;
            const container = slide.querySelector('[data-single-desktop-entries]') || slide;
            if (container.querySelector('[data-legacy-section-label]')) continue;
            const label = document.createElement('span');
            label.className = 'meta-label';
            label.setAttribute('data-legacy-section-label', '');
            label.textContent = labelText;
            container.prepend(label);
        }

        const desktopListen = desktop.querySelector('[data-single-desktop-listen]');
        const listenSource = desktop.querySelector('[data-legacy-listen-source]');
        if (desktopListen && listenSource?.content) {
            const listenWrap = desktopListen.parentElement;
            if (listenWrap && !Array.from(listenWrap.children).some(el => el.classList.contains('meta-label'))) {
                const label = document.createElement('span');
                label.className = 'meta-label';
                label.setAttribute('data-legacy-section-label', '');
                label.textContent = 'Listen';
                listenWrap.prepend(label);
            }
            desktopListen.hidden = true;
            if (!listenWrap?.querySelector('[data-legacy-listen]')) {
                desktopListen.after(listenSource.content.cloneNode(true));
            }
        }
    }

    // ============================================================
    // blog
    // ============================================================

    function initBlogList() {
        const frame = document.querySelector('[data-blog-list-frame]');
        if (!frame || frame.dataset.legacyReady === 'true') return;
        const list = frame.querySelector('[data-blog-list]');
        const source = frame.querySelector('[data-blog-list-source]');
        if (!list || !source?.content) return;
        frame.dataset.legacyReady = 'true';
        list.replaceChildren(source.content.cloneNode(true));
    }

    // ============================================================
    // language
    // ============================================================

    function initAboutLanguage() {
        const frame = document.querySelector('[data-about-frame]');
        if (!frame || frame.dataset.legacyReady === 'true') return;
        frame.dataset.legacyReady = 'true';

        const descEn = frame.querySelector('#desc-en');
        const descZh = frame.querySelector('#desc-zh');
        const panels = Array.from(frame.querySelectorAll('[data-about-chapter-panel]'));
        const toggle = frame.querySelector('[data-legacy-about-lang]');
        const privacyLink = frame.querySelector('[data-about-footer] [data-language-preference]');
        const basePrivacyHref = privacyLink?.getAttribute('href') || '';

        function apply(lang) {
            const current = lang === 'zh' ? 'zh' : 'en';
            const next = current === 'zh' ? 'en' : 'zh';
            frame.setAttribute('data-legacy-lang', current);

            if (descEn) {
                descEn.style.display = current === 'en' ? 'block' : 'none';
                descEn.hidden = current !== 'en';
                descEn.setAttribute('aria-hidden', String(current !== 'en'));
            }
            if (descZh) {
                descZh.style.display = current === 'zh' ? 'block' : 'none';
                descZh.hidden = current !== 'zh';
                descZh.setAttribute('aria-hidden', String(current !== 'zh'));
            }

            panels.forEach(panel => {
                const panelLang = panel.dataset.chapterLang;
                const index = panel.dataset.aboutChapterPanel;
                const inactive = panelLang !== current;
                panel.hidden = inactive;
                panel.setAttribute('aria-hidden', String(inactive));
                panel.removeAttribute('role');
                if (panelLang && index != null) {
                    panel.setAttribute('aria-labelledby', `about-heading-${panelLang}-${index}`);
                }
            });

            if (toggle) {
                toggle.dataset.legacyLangTarget = next;
                toggle.textContent = next === 'zh' ? '中文' : 'English';
                toggle.lang = next === 'zh' ? 'zh-CN' : 'en';
                toggle.setAttribute('aria-label', next === 'zh' ? '切换至中文' : 'Switch to English');
            }

            if (privacyLink && basePrivacyHref) {
                const targetHref = current === 'zh'
                    ? basePrivacyHref.replace(/\/privacy\/?$/, '/privacy/zh/')
                    : basePrivacyHref.replace(/\/privacy\/zh\/?$/, '/privacy/');
                privacyLink.setAttribute('href', targetHref);
            }
        }

        const initial = window.siteLanguage?.get?.() === 'zh' ? 'zh' : 'en';
        apply(initial);

        toggle?.addEventListener('click', () => {
            const next = frame.getAttribute('data-legacy-lang') === 'zh' ? 'en' : 'zh';
            window.siteLanguage?.set?.(next);
            apply(next);
        });
    }

    function initPrivacyLanguage() {
        const link = document.querySelector('a[data-legacy-lang-switch]');
        if (!link || link.dataset.legacyReady === 'true') return;
        link.dataset.legacyReady = 'true';

        link.addEventListener('click', () => {
            const target = link.dataset.legacyLangTarget;
            if (target) window.siteLanguage?.set?.(target);
        });
    }

    // ============================================================
    // init
    // ============================================================

    function initLegacyReading() {
        initDiscoList();
        initDiscoSingle();
        initBlogList();
        initAboutLanguage();
        initPrivacyLanguage();
    }

    window.pageReady(initLegacyReading);
})();
