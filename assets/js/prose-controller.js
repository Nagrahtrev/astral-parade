(function () {

// ---- 行内间距 ----
const INLINE_SPACING_SELECTOR = ':is(a, code, .tooltip)';
const INLINE_SPACING_BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, td, th, dt, dd, .article-content.prose';
const INLINE_ATOMIC_SELECTOR = 'img, svg:not([data-prose-marker]), video, audio, iframe, input';
const INLINE_SKIP_SELECTOR = '.tooltip-box, [data-prose-marker], [data-page-wipe-line], [data-blog-wipe-line], [data-single-wipe-line], script, style';

function findPreviousInlineContent(block, element) {
    let current = element;
    while (current && current !== block) {
        let sibling = current.previousSibling;
        while (sibling) {
            if (sibling.nodeType === Node.TEXT_NODE) {
                const index = sibling.textContent.search(/\S\s*$/);
                if (index !== -1) return { kind: 'text', node: sibling, index };
            } else if (sibling.nodeType === Node.ELEMENT_NODE) {
                if (sibling.tagName === 'BR') return { kind: 'br' };
                if (!sibling.hidden && !sibling.matches(INLINE_SKIP_SELECTOR)) {
                    if (sibling.matches(INLINE_ATOMIC_SELECTOR)) return { kind: 'element', node: sibling };
                    if (sibling.lastChild) {
                        sibling = sibling.lastChild;
                        continue;
                    }
                }
            }
            while (sibling && !sibling.previousSibling) {
                sibling = sibling.parentNode;
                if (sibling === current.parentNode || sibling === block) {
                    sibling = null;
                    break;
                }
            }
            if (sibling) sibling = sibling.previousSibling;
        }
        current = current.parentNode;
    }
    return { kind: 'start' };
}

function firstVisibleInlineRect(element) {
    const target = element.matches('.tooltip') ? (element.querySelector('.tooltip-trigger') || element) : element;
    for (const rect of target.getClientRects()) {
        if (rect.width > 0 && rect.height > 0) return rect;
    }
    return null;
}

function measurePreviousInlineRect(prev, range) {
    if (prev.kind === 'element') {
        const rect = prev.node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 ? rect : null;
    }
    range.setStart(prev.node, prev.index);
    range.setEnd(prev.node, prev.index + 1);
    const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
    return rects.length ? rects[rects.length - 1] : null;
}

function isWrappedBelow(first, prevRect) {
    if (first.top >= prevRect.bottom - 2) return true;
    const prevMidY = (prevRect.top + prevRect.bottom) / 2;
    return first.top >= prevMidY && first.left < prevRect.right - 2;
}

function syncInlineSpacing(scope = document) {
    const targets = scope.closest?.('.article-content.prose')
        ? scope.querySelectorAll(INLINE_SPACING_SELECTOR)
        : scope.querySelectorAll(`.article-content.prose ${INLINE_SPACING_SELECTOR}`);
    const range = document.createRange();
    const softCandidates = [];

    targets.forEach(element => {
        if (element.closest('pre, .highlight, .chroma, .not-prose, .tooltip-box') || element.matches('.btn')) return;
        const block = element.closest(INLINE_SPACING_BLOCK);
        if (!block) return;
        const prev = findPreviousInlineContent(block, element);
        if (prev.kind === 'start' || prev.kind === 'br') {
            element.setAttribute('data-prose-start', '');
        } else {
            element.removeAttribute('data-prose-start');
            softCandidates.push({ element, prev });
        }
    });

    softCandidates.forEach(({ element, prev }) => {
        const first = firstVisibleInlineRect(element);
        if (!first) return;
        const prevRect = measurePreviousInlineRect(prev, range);
        if (!prevRect || !isWrappedBelow(first, prevRect)) return;
        element.setAttribute('data-prose-start', '');
        const afterFirst = firstVisibleInlineRect(element);
        const afterPrev = measurePreviousInlineRect(prev, range);
        if (afterFirst && afterPrev && !isWrappedBelow(afterFirst, afterPrev)) {
            element.removeAttribute('data-prose-start');
        }
    });
}

function initInlineSpacing(articles) {
    const signal = window.__pageAbort?.signal;
    syncInlineSpacing();
    if (typeof ResizeObserver !== 'function') return;
    let frame = null;
    const observer = new ResizeObserver(() => {
        if (signal?.aborted || frame !== null) return;
        frame = requestAnimationFrame(() => {
            frame = null;
            if (signal?.aborted) return;
            articles.forEach(article => {
                if (!article.querySelector('[data-page-wipe-line]')) syncInlineSpacing(article);
            });
        });
    });
    articles.forEach(article => observer.observe(article));
    signal?.addEventListener('abort', () => {
        if (frame !== null) cancelAnimationFrame(frame);
        observer.disconnect();
    }, { once: true });
}

// ---- 行内周边空格 ----
const INLINE_TRIM_BOUNDARY = 'p, li, h1, h2, h3, h4, h5, h6, td, th, dt, dd, figcaption, blockquote, div, section, article, aside, header, footer, nav, main, ul, ol, dl, table, tr, thead, tbody, tfoot, pre, figure, hr, .tooltip, .tooltip-trigger, .tooltip-box, .article-content.prose, .article-content.prose > span';
const INLINE_OPAQUE_SELECTOR = 'a, code, .tooltip, .tooltip-trigger, .tooltip-box, pre, .highlight, .chroma, .not-prose, img, svg, video, audio, iframe, input, button, select, textarea';
const INLINE_BLOCK_TAGS = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DETAILS', 'DIALOG', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HGROUP', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'UL']);
const INLINE_OPEN_PUNCT = /[([{'"‘“（【《「『〈〔]/;
const INLINE_CLOSE_PUNCT = /[)\]}'"’”），。、；：！？.,;:!?】》」』〉〕…—]/;

function trimAdjacentWhitespace(boundary, element, direction) {
    const isBefore = direction === 'before';
    const step = isBefore ? 'previousSibling' : 'nextSibling';
    const edgeChild = isBefore ? 'lastChild' : 'firstChild';
    const pattern = isBefore ? /[ \t\r\n\f]+$/ : /^[ \t\r\n\f]+/;
    let current = element;
    let outerAnchor = element;
    let trimmed = false;
    let hasWbr = false;
    let adjacent = null;

    while (current && current !== boundary) {
        let sibling = current[step];
        while (sibling) {
            if (sibling.nodeType === Node.TEXT_NODE) {
                const value = sibling.nodeValue;
                if (value) {
                    const nextValue = value.replace(pattern, '');
                    if (nextValue.length !== value.length) {
                        trimmed = true;
                        sibling.nodeValue = nextValue;
                    }
                    if (nextValue.length > 0) {
                        adjacent = {
                            kind: 'text',
                            char: isBefore ? nextValue[nextValue.length - 1] : nextValue[0]
                        };
                        break;
                    }
                }
            } else if (sibling.nodeType === Node.ELEMENT_NODE) {
                if (sibling.tagName === 'BR' || INLINE_BLOCK_TAGS.has(sibling.tagName)) {
                    adjacent = { kind: 'break' };
                    break;
                }
                if (sibling.tagName === 'WBR') {
                    hasWbr = true;
                } else if (!sibling.hidden && !sibling.matches(INLINE_SKIP_SELECTOR)) {
                    if (sibling.matches(INLINE_OPAQUE_SELECTOR)) {
                        adjacent = { kind: 'element', node: sibling };
                        break;
                    }
                    if (sibling[edgeChild]) {
                        sibling = sibling[edgeChild];
                        continue;
                    }
                }
            }
            while (sibling && !sibling[step]) {
                sibling = sibling.parentNode;
                if (sibling === current.parentNode || sibling === boundary) {
                    sibling = null;
                    break;
                }
            }
            if (sibling) sibling = sibling[step];
        }
        if (adjacent) break;
        current = current.parentNode;
        if (current && current !== boundary) outerAnchor = current;
    }

    if (!trimmed || hasWbr || !adjacent || adjacent.kind === 'break') return;
    if (adjacent.kind === 'text') {
        if (isBefore ? INLINE_OPEN_PUNCT.test(adjacent.char) : INLINE_CLOSE_PUNCT.test(adjacent.char)) return;
    } else if (adjacent.kind === 'element' && adjacent.node.tagName === 'INPUT') {
        return;
    }
    const wbr = document.createElement('wbr');
    if (isBefore) outerAnchor.before(wbr);
    else outerAnchor.after(wbr);
}

function trimInlineSpaces(articles) {
    articles.forEach(article => {
        article.querySelectorAll(INLINE_SPACING_SELECTOR).forEach(element => {
            if (element.closest('pre, .highlight, .chroma, .not-prose, .tooltip-box') || element.matches('.btn')) return;
            const boundary = element.parentElement?.closest(INLINE_TRIM_BOUNDARY);
            if (!boundary) return;
            trimAdjacentWhitespace(boundary, element, 'before');
            trimAdjacentWhitespace(boundary, element, 'after');
        });
    });
}

// ---- 列表 ----
function createRomanMarker(number) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 48 28');
    if (number >= 1 && number <= 20) {
        const use = document.createElementNS(ns, 'use');
        use.setAttribute('href', `#roman-${number}`);
        svg.append(use);
        return svg;
    }
    if (number <= 0) {
        const text = document.createElementNS(ns, 'text');
        text.setAttribute('x', '24');
        text.setAttribute('y', '22');
        text.setAttribute('text-anchor', 'middle');
        text.textContent = number;
        svg.append(text);
        return svg;
    }
    const numerals = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'],
        [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'],
        [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
    let roman = '';
    for (const [value, glyphs] of numerals) {
        roman += glyphs.repeat(Math.floor(number / value));
        number %= value;
    }
    const widths = { i: 7.2, v: 11.4, x: 11.5, l: 11.5, c: 13, d: 14, m: 19 };
    const width = [...roman].reduce((sum, glyph) => sum + widths[glyph], 0);
    const canvas = Math.max(48, width + 4);
    svg.setAttribute('viewBox', `0 0 ${canvas} 28`);
    let x = (canvas - width) / 2;
    for (const glyph of roman) {
        const use = document.createElementNS(ns, 'use');
        use.setAttribute('href', `#roman-glyph-${glyph}`);
        use.setAttribute('x', x);
        svg.append(use);
        x += widths[glyph];
    }
    return svg;
}

function initProseLists() {
    const ns = 'http://www.w3.org/2000/svg';
    document.querySelectorAll('.article-content.prose :is(ol, ul)').forEach(list => {
        if (list.closest('.not-prose, pre, .highlight, .chroma, .mermaid')) return;
        const ordered = list.tagName === 'OL';
        const items = [...list.children].filter(child => child.tagName === 'LI');
        const step = list.reversed ? -1 : 1;
        let number = list.hasAttribute('start') ? list.start : list.reversed ? items.length : 1;
        if (!list.hasAttribute('role')) list.setAttribute('role', 'list');
        list.setAttribute('data-prose-list', '');
        items.forEach(item => {
            if (ordered && item.hasAttribute('value')) number = item.value;
            item.querySelector(':scope > [data-prose-marker]')?.remove();
            if (!item.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]')) {
                const svg = ordered ? createRomanMarker(number) : document.createElementNS(ns, 'svg');
                if (!ordered) {
                    svg.setAttribute('viewBox', '0 0 48 28');
                    const path = document.createElementNS(ns, 'path');
                    path.setAttribute('fill', 'currentColor');
                    path.setAttribute('d', 'M14.8 12.7 L19.4 11.2 H28.6 L33.2 12.7 L28.6 14.2 H19.4 Z');
                    svg.append(path);
                }
                svg.setAttribute('data-prose-marker', ordered ? 'ordered' : 'unordered');
                svg.setAttribute('aria-hidden', 'true');
                svg.setAttribute('focusable', 'false');
                item.prepend(svg);
            }
            number += step;
        });
    });
}

// ---- Tables ----
function initProseTables() {
    document.querySelectorAll('.article-content.prose table').forEach(table => {
        if (table.closest('.highlight, .chroma, .lntable, pre, .not-prose, .tooltip-box, [data-prose-table-scroll]')) return;
        const wrapper = document.createElement('div');
        wrapper.setAttribute('data-prose-table-scroll', '');
        wrapper.tabIndex = 0;
        table.before(wrapper);
        wrapper.append(table);
        wrapper.addEventListener('wheel', event => {
            if ((Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey)
                && wrapper.scrollWidth > wrapper.clientWidth) event.stopPropagation();
        }, { passive: true, signal: window.__pageAbort?.signal });
    });
}

// ---- Wipe 单位 ----

function collectProseWipeUnits(elements) {
    const units = [];
    let nativeDepth = 0;
    const inlineTags = new Set(['A', 'STRONG', 'EM', 'B', 'I', 'S', 'DEL', 'U', 'SPAN', 'CODE', 'BR', 'WBR', 'SMALL', 'MARK', 'SUB', 'SUP', 'KBD', 'SAMP']);
    const blockTags = 'p, h1, h2, h3, h4, h5, h6';
    const buttonSelector = 'a.btn, button.btn';
    const shortcodeSpan = 'span[data-prose-wipe-span]';

    function atomic(element, type) {
        units.push({ element, type, mode: 'element' });
    }

    function textUnit(element, content, type, measureOnly = false) {
        const textNodes = [];
        const boxes = [];
        const controls = [];
        const tooltips = new Map();
        const separated = new Set();

        function inspect(node) {
            if (node.nodeType === Node.TEXT_NODE) {
                textNodes.push(node);
                return true;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return true;
            if (measureOnly && (node.matches('.tooltip-box, .sr-only, [hidden], script, style')
                || node.style.visibility === 'hidden' || getComputedStyle(node).display === 'none')) return true;
            if (node.matches('input[type="checkbox"]')) {
                controls.push(node);
                return true;
            }
            if (node.matches('.tooltip')) {
                const trigger = node.querySelector(':scope > .tooltip-trigger');
                if (!trigger) return measureOnly ? Array.from(node.childNodes).every(inspect) : false;
                tooltips.set(node, trigger);
                boxes.push(trigger);
                return Array.from(trigger.childNodes).every(inspect);
            }
            if (measureOnly) {
                if (node.tagName === 'SVG') return true;
                if (node.tagName !== 'BR' && node.tagName !== 'WBR') boxes.push(node);
                return Array.from(node.childNodes).every(inspect);
            }
            if (!inlineTags.has(node.tagName) || node.matches('.tooltip, .btn, [id], [role], [tabindex], [contenteditable], [aria-controls], [aria-expanded]')) return false;
            if (Array.from(node.attributes).some(attribute => /^on/.test(attribute.name)
                || (attribute.name.startsWith('data-') && attribute.name !== 'data-prose-start'
                    && !(attribute.name === 'data-prose-wipe-span' && node.matches(shortcodeSpan))))) return false;
            if (node.tagName !== 'BR' && node.tagName !== 'WBR') boxes.push(node);
            return Array.from(node.childNodes).every(inspect);
        }

        if ((!measureOnly && (Array.from(element.attributes).some(attribute => /^on/.test(attribute.name)
            || (attribute.name.startsWith('data-') && !['data-prose-start', 'data-transition-row', 'data-page-wipe-text', 'data-prose-wipe-label'].includes(attribute.name)
                && !(attribute.name === 'data-prose-wipe-span' && element.matches(shortcodeSpan))))
            || element.matches('[contenteditable], [aria-controls], [aria-expanded]')))
            || !content.every(inspect)) return null;

        return {
            element, type, mode: 'lines',
            prepareDecorations(registerCleanup, host, visibleWindow) {
                const sources = boxes.filter(box => box.matches(`a[href], code, .tooltip-trigger, ${shortcodeSpan}`) && box.closest('.article-content.prose'));
                if (element.matches(shortcodeSpan)) sources.unshift(element);
                return sources.length ? structureUnit(element, sources, 'Inline').prepare(registerCleanup, host, visibleWindow, null, separated) : [];
            },
            rects(range) {
                const rects = [];
                const measured = new Map();
                textNodes.forEach(node => {
                    if (!node.textContent.trim()) return;
                    range.selectNodeContents(node);
                    const glyphs = Array.from(range.getClientRects()).filter(rect => rect.width && rect.height);
                    measured.set(node, glyphs);
                    rects.push(...glyphs);
                });
                boxes.forEach(box => {
                    if (separated.has(box)) return;
                    const style = getComputedStyle(box);
                    const underline = style.textDecorationLine.includes('underline');
                    if (box.tagName !== 'CODE' && !parseFloat(style.borderBottomWidth) && !underline) return;
                    const lines = textNodes.filter(node => box.contains(node)).flatMap(node => measured.get(node) || []);
                    if (!lines.length) return;
                    if (box.tagName === 'CODE') {
                        const bounds = box.getBoundingClientRect();
                        const first = lines.reduce((a, b) => a.top < b.top ? a : b);
                        const last = lines.reduce((a, b) => a.bottom > b.bottom ? a : b);
                        rects.push({ top: bounds.top, bottom: first.bottom, width: bounds.width, height: first.bottom - bounds.top });
                        rects.push({ top: last.top, bottom: bounds.bottom, width: bounds.width, height: bounds.bottom - last.top });
                        return;
                    }
                    const extra = underline ? Math.max(0, parseFloat(style.textUnderlineOffset) || 0)
                        + (parseFloat(style.textDecorationThickness) || 1) : 0;
                    Array.from(box.getClientRects()).filter(rect => rect.width && rect.height).forEach(fragment => {
                        const distance = line => Math.abs(line.top + line.bottom - fragment.top - fragment.bottom);
                        const glyph = lines.reduce((a, b) => distance(a) <= distance(b) ? a : b);
                        const top = Math.min(glyph.top, fragment.top);
                        const bottom = Math.max(glyph.bottom, fragment.bottom + extra);
                        rects.push({ top, bottom, width: Math.max(glyph.width, fragment.width), height: bottom - top });
                    });
                });
                return rects;
            },
            render() {
                const copy = element.cloneNode(false);
                function visualSpan(node) {
                    const span = document.createElement('span');
                    for (const name of ['class', 'style', 'lang', 'dir', 'data-prose-start']) {
                        if (node.hasAttribute(name)) span.setAttribute(name, node.getAttribute(name));
                    }
                    return span;
                }
                function clone(node) {
                    if (element.tagName === 'FIGCAPTION' && node.nodeType === Node.ELEMENT_NODE && node.tagName === 'A') {
                        const label = visualSpan(node);
                        const style = getComputedStyle(node);
                        for (const property of ['display', 'color', 'font', 'font-variation-settings', 'font-feature-settings',
                            'letter-spacing', 'line-height', 'text-decoration', 'text-underline-offset', 'border-bottom',
                            'padding', 'margin', 'vertical-align', 'background', 'white-space', 'word-break', 'overflow-wrap']) {
                            label.style.setProperty(property, style.getPropertyValue(property));
                        }
                        node.childNodes.forEach(child => label.appendChild(clone(child)));
                        return label;
                    }
                    if (tooltips.has(node)) {
                        const wrapper = visualSpan(node);
                        const trigger = tooltips.get(node);
                        const label = visualSpan(trigger);
                        trigger.childNodes.forEach(child => label.appendChild(clone(child)));
                        node.childNodes.forEach(child => {
                            if (child === trigger) wrapper.appendChild(label);
                            else if (child.nodeType === Node.TEXT_NODE) wrapper.appendChild(child.cloneNode(false));
                        });
                        return wrapper;
                    }
                    if (node.nodeType === Node.ELEMENT_NODE && node.matches('input[type="checkbox"]')) {
                        const placeholder = document.createElement('span');
                        const bounds = node.getBoundingClientRect();
                        const style = getComputedStyle(node);
                        Object.assign(placeholder.style, {
                            display: 'inline-block', width: `${bounds.width}px`, height: `${bounds.height}px`,
                            margin: style.margin, verticalAlign: style.verticalAlign
                        });
                        return placeholder;
                    }
                    const result = node.cloneNode(false);
                    node.childNodes.forEach(child => result.appendChild(clone(child)));
                    return result;
                }
                content.forEach(node => copy.appendChild(clone(node)));
                if (element.tagName === 'LI') copy.style.display = 'block';
                return copy;
            },
            controls
        };
    }

    function addText(element, content, type) {
        const unit = textUnit(element, content, type);
        if (!unit) {
            atomic(element, 'component');
            return false;
        }
        if (element.matches(`${shortcodeSpan}, .tooltip`) || (nativeDepth && element.matches('p, h1, h2, h3, h4, h5, h6, span'))) {
            unit.mode = 'native-lines';
            const rects = unit.rects;
            unit.rects = range => [...rects(range), ...unit.controls.flatMap(control => Array.from(control.getClientRects()).filter(rect => rect.width && rect.height))];
        }
        units.push(unit);
        if (unit.mode !== 'native-lines') unit.controls.forEach(control => atomic(control, 'list'));
        return true;
    }

    function visitList(list) {
        Array.from(list.children).filter(item => item.tagName === 'LI').forEach(item => {
            const marker = item.querySelector(':scope > [data-prose-marker]');
            const content = [];
            const children = [];
            let afterBlock = false;
            let mixed = false;
            item.childNodes.forEach(node => {
                if (node === marker) return;
                if (node.nodeType === Node.ELEMENT_NODE && (node.matches(`ol, ul, blockquote, ${blockTags}`)
                    || (nativeDepth && node.matches('figure, .highlight, .chroma, pre, [data-prose-table-scroll], table, .tab, .accordion, img, picture')))) {
                    children.push(node);
                    afterBlock = true;
                } else {
                    if (afterBlock && node.textContent.trim()) mixed = true;
                    content.push(node);
                }
            });
            if (mixed) {
                atomic(item, 'component');
                return;
            }
            if (content.some(node => node.textContent.trim() || (node.nodeType === Node.ELEMENT_NODE && node.matches('input')))) {
                if (!addText(item, content, 'list')) return;
            }
            if (marker) atomic(marker, 'list');
            children.forEach(child => visit(child, 'list'));
        });
    }

    function structureUnit(element, sources, kind, nativeQuoteAccent = false) {
        return {
            element, type: 'structure', mode: 'structure',
            prepare(registerCleanup, host, visibleWindow, registerProgress, separated) {
                const inline = kind === 'Inline';
                const saved = [];
                const layers = [];
                registerCleanup(() => {
                    layers.forEach(layer => layer.remove());
                    saved.reverse().forEach(({ element, property, value, priority }) => {
                        if (value) element.style.setProperty(property, value, priority);
                        else element.style.removeProperty(property);
                    });
                });
                function replace(element, property, value) {
                    saved.push({ element, property, value: element.style.getPropertyValue(property), priority: element.style.getPropertyPriority(property) });
                    element.style.setProperty(property, value, 'important');
                }
                sources.forEach(element => {
                    const style = getComputedStyle(element);
                    const shadow = style.boxShadow !== 'none' && !style.boxShadow.includes('inset');
                    const background = style.backgroundImage === 'none' && !['transparent', 'rgba(0, 0, 0, 0)'].includes(style.backgroundColor);
                    const sides = ['Top', 'Right', 'Bottom', 'Left'];
                    const border = style.borderImageSource === 'none' && sides.some(side => parseFloat(style[`border${side}Width`]) > 0 && style[`border${side}Style`] !== 'none');
                    if (style.backgroundImage !== 'none' || style.borderImageSource !== 'none' || style.boxShadow.includes('inset')) {
                        console.warn(`${kind} Wipe：背景图、border-image 或内阴影保留原绘制。`, element);
                    }
                    if (!shadow && !background && !border) return;
                    const paint = { backgroundColor: style.backgroundColor, boxShadow: style.boxShadow, borderRadius: style.borderRadius, opacity: style.opacity };
                    sides.forEach(side => {
                        for (const property of ['Width', 'Style', 'Color']) paint[`border${side}${property}`] = style[`border${side}${property}`];
                    });
                    const rectangles = kind === 'Code' || inline ? Array.from(element.getClientRects()) : [element.getBoundingClientRect()];
                    const translatedCode = inline && element.tagName === 'CODE'
                        && /^matrix\(1,\s*0,\s*0,\s*1,\s*[-\d.e+]+,\s*[-\d.e+]+\)$/i.test(style.transform);
                    if (inline && (style.backgroundImage !== 'none' || style.borderImageSource !== 'none'
                        || style.boxShadow !== 'none' || style.clipPath !== 'none' || (style.transform !== 'none' && !translatedCode)
                        || style.textDecorationLine.includes('underline')
                        || (element.tagName === 'A' && (!parseFloat(style.borderBottomWidth) || background))
                        || (rectangles.length > 1 && style.boxDecorationBreak !== 'clone'
                            && (parseFloat(style.borderLeftWidth) || parseFloat(style.borderRightWidth) || parseFloat(style.borderRadius))))) return;
                    const layerCount = layers.length;
                    const bottomBleed = inline && element.matches('.tooltip-trigger') ? 1 / window.devicePixelRatio : 0;
                    rectangles.forEach(bounds => {
                        if (!bounds.width || !bounds.height) return;
                        if (!layers.length) {
                            if (getComputedStyle(host).position === 'static') replace(host, 'position', 'relative');
                            replace(host, 'isolation', 'isolate');
                        }
                        const origin = host.getBoundingClientRect();
                        let clip = visibleWindow(element);
                        if (inline) clip = {
                            top: Math.max(clip.top, bounds.top), bottom: Math.min(clip.bottom, bounds.bottom + bottomBleed),
                            left: Math.max(clip.left, bounds.left), right: Math.min(clip.right, bounds.right)
                        };
                        if (clip.bottom <= clip.top || clip.right <= clip.left) return;
                        const layer = document.createElement('div');
                        layer.setAttribute(`data-${kind.toLowerCase()}-wipe-structure`, '');
                        layer.setAttribute('aria-hidden', 'true');
                        layer.inert = true;
                        Object.assign(layer.style, {
                            position: 'absolute', left: `${clip.left - origin.left - host.clientLeft + host.scrollLeft}px`,
                            top: `${clip.top - origin.top - host.clientTop + host.scrollTop}px`, width: `${clip.right - clip.left}px`, height: `${clip.bottom - clip.top}px`,
                            overflow: 'hidden', pointerEvents: 'none', visibility: 'visible', zIndex: '-1', opacity: paint.opacity
                        });
                        const drawing = document.createElement('div');
                        Object.assign(drawing.style, {
                            position: 'absolute', left: `${bounds.left - clip.left}px`, top: `${bounds.top - clip.top}px`,
                            width: `${bounds.width}px`, height: `${bounds.height}px`, boxSizing: 'border-box', borderRadius: paint.borderRadius
                        });
                        if (background) {
                            drawing.style.backgroundColor = paint.backgroundColor;
                            if (!inline) replace(element, 'background-color', 'transparent');
                        }
                        if (shadow) {
                            drawing.style.boxShadow = paint.boxShadow;
                            replace(element, 'box-shadow', 'none');
                        }
                        if (border) sides.forEach(side => {
                            drawing.style[`border${side}Width`] = paint[`border${side}Width`];
                            drawing.style[`border${side}Style`] = paint[`border${side}Style`];
                            const color = paint[`border${side}Color`];
                            const property = `border-${side.toLowerCase()}-color`;
                            const nativeAccent = side === 'Left' && (nativeQuoteAccent || (kind === 'Notice' && element.matches('.notice')));
                            drawing.style[`border${side}Color`] = nativeAccent ? 'transparent' : color;
                            if (!inline) replace(element, property, 'transparent');
                            if (nativeAccent) {
                                if (getComputedStyle(element).visibility === 'hidden') {
                                    Array.from(element.children).forEach(child => {
                                        if (getComputedStyle(child).visibility === 'hidden') replace(child, 'visibility', 'hidden');
                                    });
                                    replace(element, 'visibility', 'visible');
                                }
                                registerProgress(opacity => element.style.setProperty(property,
                                    `color-mix(in srgb, ${color} ${opacity * 100}%, transparent)`, 'important'));
                            }
                        });
                        layer.append(drawing);
                        layers.push(layer);
                        host.append(layer);
                    });
                    if (inline && layers.length > layerCount) {
                        replace(element, 'transition-property', 'none');
                        if (background) replace(element, 'background-color', 'transparent');
                        if (border) sides.forEach(side => replace(element, `border-${side.toLowerCase()}-color`, 'transparent'));
                        separated.add(element);
                    }
                });
                return layers;
            }
        };
    }

    function visitFigure(figure) {
        const image = figure.querySelector(':scope > img, :scope > a > img, :scope > picture > img');
        const caption = figure.querySelector(':scope > figcaption');
        if (!image) {
            atomic(figure, 'media');
            console.warn('Figure Wipe：非标准媒体结构保留整体扫描。', figure);
            return;
        }
        units.push(structureUnit(figure, [figure, image], 'Figure'));
        units.push({ element: image, type: 'media', mode: 'stripes', bands: 8 });
        if (caption) addText(caption, Array.from(caption.childNodes), 'text');
    }

    function visitCode(block) {
        units.push({
            element: block, type: 'code', mode: 'code',
            prepare(registerCleanup, host, visibleWindow, context) {
                const saved = [];
                registerCleanup(() => saved.reverse().forEach(({ element, property, value, priority }) => {
                    if (value) element.style.setProperty(property, value, priority);
                    else element.style.removeProperty(property);
                }));
                function replace(element, property, value) {
                    saved.push({ element, property, value: element.style.getPropertyValue(property), priority: element.style.getPropertyPriority(property) });
                    element.style.setProperty(property, value, 'important');
                }
                const pres = block.matches('pre') ? [block] : Array.from(block.querySelectorAll('pre'));
                const targets = pres.map(pre => pre.querySelector(':scope > code') || pre);
                const sources = [...new Set([block, ...block.querySelectorAll('pre, .highlight > div, .lntable, .lntd, .hl')])];
                const painters = [];
                const table = block.querySelector('.lntable');
                const numberTarget = table && targets.length === 2 ? targets[0] : null;
                const codeTarget = numberTarget ? targets[1] : targets[0];
                if (!codeTarget || (table ? targets.length !== 2 : targets.length !== 1)) {
                    console.warn('Code Wipe：非标准代码列结构，保留原文字，未完成逐行扫描。', block);
                    (targets.length ? targets : [block]).forEach(element => replace(element, 'visibility', 'visible'));
                    return { layers: structureUnit(block, sources, 'Code').prepare(registerCleanup, host, visibleWindow), painters };
                }

                function rows(element, extend, blank = false) {
                    const bounds = element.getBoundingClientRect();
                    const clip = visibleWindow(element);
                    if (!bounds.width || !bounds.height || bounds.bottom <= clip.top || bounds.top >= clip.bottom) return [];
                    const measured = context.measure(element, clip);
                    const blankRow = !measured.length && blank && !element.textContent.trim();
                    if (blankRow) measured.push(bounds);
                    const style = getComputedStyle(element);
                    const lineHeight = parseFloat(style.lineHeight) || 0;
                    const contentTop = bounds.top + (parseFloat(style.paddingTop) || 0) + (parseFloat(style.borderTopWidth) || 0);
                    return measured.filter(row => row.bottom > clip.top && row.top < clip.bottom).map(row => {
                        let top = row.top - (blankRow ? 0 : row.height * context.lineTopMarginRatio);
                        let bottom = row.bottom + (blankRow ? 0 : row.height * context.lineBottomMarginRatio);
                        if (extend && lineHeight) {
                            const band = contentTop + Math.max(0, Math.floor(((row.top + row.bottom) / 2 - contentTop) / lineHeight)) * lineHeight;
                            top = Math.min(top, band);
                            bottom = Math.max(bottom, Math.min(bounds.bottom, band + lineHeight));
                        }
                        return { top, bottom };
                    });
                }

                const logical = Array.from(codeTarget.querySelectorAll(':scope > .line'));
                const numbers = numberTarget ? Array.from(numberTarget.querySelectorAll('.lnt')) : [];
                const codeRows = [];
                const numberRows = [];
                if (logical.length) {
                    logical.forEach((line, index) => {
                        const content = rows(line, true, true);
                        const labels = numbers[index] ? rows(numbers[index], false) : [];
                        if (content.length && labels.length && content[0].top < labels[0].bottom && labels[0].top < content[0].bottom) {
                            const first = { top: Math.min(content[0].top, labels[0].top), bottom: Math.max(content[0].bottom, labels[0].bottom) };
                            content[0] = first;
                            labels[0] = first;
                        }
                        codeRows.push(...content);
                        numberRows.push(...labels);
                    });
                    numbers.slice(logical.length).forEach(number => numberRows.push(...rows(number, false)));
                } else {
                    codeRows.push(...rows(codeTarget, true));
                    if (numberTarget) numberRows.push(...rows(numberTarget, false));
                }

                const layers = structureUnit(block, sources, 'Code').prepare(registerCleanup, host, visibleWindow);
                const planes = [[codeTarget, codeRows], ...(numberTarget ? [[numberTarget, numberRows]] : [])];
                planes.forEach(([element, lines]) => {
                    replace(element, 'visibility', 'visible');
                    if (!CSS.supports('clip-path', 'polygon(0px 0px, 1px 0px, 1px 1px)') || getComputedStyle(element).clipPath !== 'none') {
                        console.warn('Code Wipe：裁切不可用或已有自定义裁切，文字保留原绘制，未完成逐行扫描。', element);
                        return;
                    }
                    const bounds = element.getBoundingClientRect();
                    const gutter = parseFloat(getComputedStyle(element).fontSize) || 13;
                    const left = -gutter;
                    const right = Math.max(element.scrollWidth, bounds.width) + gutter;
                    const local = lines.map(line => ({ top: line.top - bounds.top, bottom: line.bottom - bounds.top }));
                    saved.push({ element, property: 'clip-path', value: element.style.getPropertyValue('clip-path'), priority: element.style.getPropertyPriority('clip-path') });
                    const paint = progress => {
                        const points = [];
                        const point = (x, y) => `${x.toFixed(3)}px ${y.toFixed(3)}px`;
                        local.forEach(line => {
                            const edge = line.top + (line.bottom - line.top) * progress;
                            const top = context.incoming ? line.top : edge;
                            const bottom = context.incoming ? edge : line.bottom;
                            points.push(point(left, top), point(right, top), point(right, bottom), point(left, bottom));
                        });
                        element.style.setProperty('clip-path', points.length ? `polygon(${points.join(', ')})` : 'polygon(0px 0px, 0px 0px, 0px 0px)', 'important');
                    };
                    paint(0);
                    painters.push(paint);
                });
                return { layers, painters };
            }
        });
    }

    function visitTable(block) {
        const table = block.matches('table') ? block : block.querySelector(':scope > table');
        if (!table || table.closest('.highlight, .chroma, .lntable, pre')) return atomic(block, 'table');
        units.push({
            element: block, type: 'table', mode: 'table',
            prepare(registerCleanup, host, visibleWindow, context) {
                const saved = [];
                let layer = null;
                registerCleanup(() => {
                    layer?.remove();
                    saved.reverse().forEach(({ element, property, value, priority }) => {
                        if (value) element.style.setProperty(property, value, priority);
                        else element.style.removeProperty(property);
                    });
                });
                function replace(element, property, value) {
                    saved.push({ element, property, value: element.style.getPropertyValue(property), priority: element.style.getPropertyPriority(property) });
                    element.style.setProperty(property, value, 'important');
                }
                const rows = Array.from(table.rows);
                const cells = rows.flatMap(row => Array.from(row.cells));
                const complex = Array.from(table.querySelectorAll('table, caption, colgroup, pre, .highlight, .tab, .accordion, .mermaid-wrapper, figure, img, picture, video, audio, iframe, canvas, button, input:not([type="checkbox"]), select, textarea, [contenteditable], svg:not([data-prose-marker])'))
                    .some(element => !element.closest('.tooltip-box'));
                const sides = ['top', 'right', 'bottom', 'left'];
                const properties = ['display', 'opacity', 'background-color', 'background-image', 'background-size',
                    'background-position', 'background-repeat', 'background-origin', 'background-clip', 'box-shadow', 'border-radius',
                    'border-collapse', 'border-spacing', ...sides.flatMap(side => [`border-${side}-width`, `border-${side}-style`, `border-${side}-color`, `padding-${side}`])];
                const nodes = [table, ...table.querySelectorAll(':scope > thead, :scope > tbody, :scope > tfoot'), ...rows, ...cells];
                const styles = new Map(nodes.map(element => [element, getComputedStyle(element)]));
                const unsupported = complex || !rows.length || cells.some(cell => cell.rowSpan !== 1 || cell.colSpan !== 1)
                    || !['table', 'inline-table'].includes(styles.get(table).display)
                    || cells.some(cell => !['table-cell', 'none'].includes(styles.get(cell).display))
                    || nodes.some(element => styles.get(element).borderImageSource !== 'none' || styles.get(element).transform !== 'none');
                if (unsupported) {
                    console.warn('Table Wipe：合并单元格、复杂组件或非标准布局保留原视觉，未完成独立逐行扫描。', table);
                    replace(table, 'visibility', 'visible');
                    return { layers: [], painters: [] };
                }
                const bounds = new Map(nodes.map(element => [element, element.getBoundingClientRect()]));
                const paint = new Map(nodes.map(element => [element,
                    new Map(properties.map(property => [property, styles.get(element).getPropertyValue(property)]))]));
                const reference = rows.map(row => Array.from(row.cells).filter(cell => bounds.get(cell).width > 0))
                    .reduce((a, b) => a.length >= b.length ? a : b, []);
                if (!reference.length) {
                    console.warn('Table Wipe：没有可测量的可见列，保留原结构。', table);
                    replace(table, 'visibility', 'visible');
                    return { layers: [], painters: [] };
                }

                function skeleton(source) {
                    const copy = document.createElement(source.tagName.toLowerCase());
                    paint.get(source).forEach((value, property) => copy.style.setProperty(property, value, 'important'));
                    copy.style.setProperty('box-sizing', 'border-box', 'important');
                    if (source.matches('tr, th, td')) copy.style.setProperty('height', `${bounds.get(source).height}px`, 'important');
                    if (!source.matches('th, td')) Array.from(source.children).forEach(child => {
                        if (paint.has(child)) copy.append(skeleton(child));
                    });
                    return copy;
                }

                const drawing = skeleton(table);
                const columns = document.createElement('colgroup');
                reference.forEach(cell => {
                    const column = document.createElement('col');
                    column.style.width = `${bounds.get(cell).width}px`;
                    columns.append(column);
                });
                drawing.prepend(columns);
                const origin = host.getBoundingClientRect();
                const box = bounds.get(table);
                const clip = visibleWindow(table);
                layer = document.createElement('div');
                layer.setAttribute('data-table-wipe-structure', '');
                layer.setAttribute('aria-hidden', 'true');
                layer.inert = true;
                Object.assign(layer.style, {
                    position: 'absolute', left: `${clip.left - origin.left - host.clientLeft + host.scrollLeft}px`, top: `${clip.top - origin.top - host.clientTop + host.scrollTop}px`,
                    width: `${Math.max(0, clip.right - clip.left)}px`, height: `${Math.max(0, clip.bottom - clip.top)}px`,
                    overflow: 'hidden', pointerEvents: 'none', visibility: 'visible', zIndex: '-1'
                });
                layer.style.opacity = styles.get(table).opacity;
                Object.assign(drawing.style, {
                    position: 'absolute', left: `${box.left - clip.left}px`, top: `${box.top - clip.top}px`,
                    width: `${box.width}px`, height: `${box.height}px`, margin: '0', tableLayout: 'fixed'
                });
                drawing.style.setProperty('opacity', '1', 'important');
                layer.append(drawing);
                if (getComputedStyle(host).position === 'static') replace(host, 'position', 'relative');
                replace(host, 'isolation', 'isolate');
                host.append(layer);
                nodes.forEach(element => {
                    replace(element, 'background-color', 'transparent');
                    replace(element, 'background-image', 'none');
                    replace(element, 'box-shadow', 'none');
                    sides.forEach(side => replace(element, `border-${side}-color`, 'transparent'));
                });

                const painters = [];
                cells.forEach(cell => {
                    const box = bounds.get(cell);
                    const clip = visibleWindow(cell);
                    if (!box.width || !box.height || box.bottom <= clip.top || box.top >= clip.bottom || box.right <= clip.left || box.left >= clip.right) return;
                    replace(cell, 'visibility', 'visible');
                    if (!CSS.supports('clip-path', 'polygon(0px 0px, 1px 0px, 1px 1px)') || styles.get(cell).clipPath !== 'none') {
                        console.warn('Table Wipe：单元格裁切不可用或已有自定义裁切，保留原文字，未完成逐行扫描。', cell);
                        return;
                    }
                    const text = textUnit(cell, Array.from(cell.childNodes), 'table', true);
                    const rects = text.rects(context.range);
                    [...text.controls, ...cell.querySelectorAll('[data-prose-marker]')].filter(element => !element.closest('.tooltip-box'))
                        .forEach(element => rects.push(...Array.from(element.getClientRects()).filter(rect => rect.width && rect.height)));
                    const lines = context.group(rects, parseFloat(styles.get(cell).lineHeight) || 0)
                        .filter(row => row.bottom > clip.top && row.top < clip.bottom)
                        .map(row => ({ top: row.top - box.top - row.height * context.lineTopMarginRatio,
                            bottom: row.bottom - box.top + row.height * context.lineBottomMarginRatio }));
                    const gutter = parseFloat(styles.get(cell).fontSize) || 14;
                    const right = Math.max(cell.scrollWidth, box.width) + gutter;
                    saved.push({ element: cell, property: 'clip-path', value: cell.style.getPropertyValue('clip-path'), priority: cell.style.getPropertyPriority('clip-path') });
                    const paint = progress => {
                        const points = [];
                        const point = (x, y) => `${x.toFixed(3)}px ${y.toFixed(3)}px`;
                        lines.forEach(line => {
                            const edge = line.top + (line.bottom - line.top) * progress;
                            const top = context.incoming ? line.top : edge;
                            const bottom = context.incoming ? edge : line.bottom;
                            points.push(point(-gutter, top), point(right, top), point(right, bottom), point(-gutter, bottom));
                        });
                        cell.style.setProperty('clip-path', points.length ? `polygon(${points.join(', ')})` : 'polygon(0px 0px, 0px 0px, 0px 0px)', 'important');
                    };
                    paint(0);
                    painters.push(paint);
                });
                return { layers: [layer], painters };
            }
        });
    }

    function interactiveStructure(element, sources, controls, states, kind) {
        const unit = structureUnit(element, sources, kind);
        const prepare = unit.prepare;
        unit.prepare = (registerCleanup, host, visibleWindow) => {
            const indicators = [];
            const saved = controls.map(control => ({
                control, value: control.style.getPropertyValue('visibility'), priority: control.style.getPropertyPriority('visibility'),
                transition: control.style.getPropertyValue('transition-property'), transitionPriority: control.style.getPropertyPriority('transition-property')
            }));
            const snapshot = states.map(node => ({ node, active: node.classList.contains('active'), hidden: node.hidden, expanded: node.getAttribute('aria-expanded') }));
            const observer = new MutationObserver(() => {
                if (snapshot.some(({ node, active, hidden, expanded }) => node.classList.contains('active') !== active || node.hidden !== hidden || node.getAttribute('aria-expanded') !== expanded)) window.finishPageWipe?.();
            });
            registerCleanup(() => {
                observer.disconnect();
                indicators.forEach(({ control, value, layer }) => {
                    layer.remove();
                    if (value === null) control.removeAttribute('data-prose-wipe-indicator');
                    else control.setAttribute('data-prose-wipe-indicator', value);
                });
                saved.forEach(({ control, value, priority, transition, transitionPriority }) => {
                    if (value) control.style.setProperty('visibility', value, priority);
                    else control.style.removeProperty('visibility');
                    control.getBoundingClientRect();
                    if (transition) control.style.setProperty('transition-property', transition, transitionPriority);
                    else control.style.removeProperty('transition-property');
                });
            });
            controls.forEach(control => {
                control.style.setProperty('transition-property', 'color, background-color, border-color, box-shadow, transform, opacity', 'important');
                control.style.setProperty('visibility', 'visible', 'important');
            });
            states.forEach(node => observer.observe(node, { attributes: true, attributeFilter: ['class', 'hidden', 'aria-expanded'] }));
            const layers = prepare(registerCleanup, host, visibleWindow);
            if (kind === 'Tabs') controls.filter(control => control.classList.contains('active')).forEach(control => {
                const style = getComputedStyle(control, '::before');
                const clip = visibleWindow(control);
                if (style.content === 'none' || style.display === 'none' || clip.bottom <= clip.top || clip.right <= clip.left) return;
                const layer = document.createElement('span');
                layer.setAttribute('data-tabs-wipe-indicator', '');
                layer.setAttribute('aria-hidden', 'true');
                layer.inert = true;
                Object.assign(layer.style, {
                    position: 'absolute', inset: '0', pointerEvents: 'none', visibility: 'visible', zIndex: style.zIndex, opacity: style.opacity,
                    backgroundColor: style.backgroundColor, boxShadow: style.boxShadow, borderRadius: style.borderRadius
                });
                indicators.push({ control, value: control.getAttribute('data-prose-wipe-indicator'), layer });
                control.setAttribute('data-prose-wipe-indicator', '');
                control.append(layer);
                layers.push(layer);
            });
            return layers;
        };
        units.push(unit);
    }

    function visitTabs(tab) {
        const nav = tab.querySelector(':scope > .tab-nav');
        const content = tab.querySelector(':scope > .tab-content');
        if (!nav || !content) return atomic(tab, 'component');
        const buttons = Array.from(nav.children).filter(button => button.matches('.tab-nav-item'));
        const panels = Array.from(content.children).filter(panel => panel.matches('.tab-panel'));
        interactiveStructure(tab, [tab, nav, content], buttons, [...buttons, ...panels], 'Tabs');
        nativeDepth++;
        try {
            buttons.forEach(button => {
                const label = button.querySelector(':scope > [data-prose-wipe-label]');
                if (label) addText(label, Array.from(label.childNodes), 'text');
                else console.warn('Tabs Wipe：缺少独立标签文本容器，标签保留原绘制。', button);
            });
            panels.filter(panel => !panel.hidden && getComputedStyle(panel).display !== 'none')
                .forEach(panel => visitTextContainer(panel, 'Tabs'));
        } finally {
            nativeDepth--;
        }
    }

    function visitAccordion(accordion) {
        const header = accordion.querySelector(':scope > .accordion-header');
        const content = accordion.querySelector(':scope > .accordion-content');
        if (!header || !content) return atomic(accordion, 'component');
        const open = !content.hidden && getComputedStyle(content).display !== 'none';
        interactiveStructure(accordion, [accordion, header, ...(open ? [content] : [])], [header], [header, content], 'Accordion');
        nativeDepth++;
        try {
            const label = header.querySelector(':scope > span');
            if (label) addText(label, Array.from(label.childNodes), 'text');
            else console.warn('Accordion Wipe：缺少独立标题文本容器，标题保留原绘制。', header);
            const icon = header.querySelector(':scope > .accordion-icon');
            if (icon) atomic(icon, 'media');
            if (open) visitTextContainer(content, 'Accordion');
        } finally {
            nativeDepth--;
        }
    }

    function visitTextContainer(body, kind) {
        const complex = Array.from(body.querySelectorAll(`${buttonSelector}, blockquote, figure, .highlight, .chroma, pre, [data-prose-table-scroll], table, .tab, .accordion, .notice, .mermaid-wrapper, .mermaid, img, picture, video, audio, iframe, canvas, svg:not([data-prose-marker])`))
            .some(element => !element.closest('.tooltip-box'));
        if (!complex) {
            const unit = textUnit(body, Array.from(body.childNodes), 'text', true);
            const rects = unit.rects;
            unit.mode = 'native-lines';
            unit.rects = range => {
                const rows = rects(range);
                [...unit.controls, ...body.querySelectorAll('[data-prose-marker]')].filter(element => !element.closest('.tooltip-box'))
                    .forEach(element => rows.push(...Array.from(element.getClientRects()).filter(rect => rect.width && rect.height)));
                return rows;
            };
            units.push(unit);
        } else if (Array.from(body.childNodes).some(node => node.textContent.trim()
            && (node.nodeType === Node.TEXT_NODE || (node.nodeType === Node.ELEMENT_NODE && inlineTags.has(node.tagName) && !node.matches(buttonSelector))))) {
            console.warn(`${kind} Wipe：直接行内文字与复杂媒体混排保留整体退路，未完成逐行扫描。`, body);
            atomic(body, 'component');
        } else Array.from(body.children).forEach(child => visit(child));
    }

    function visitNotice(notice) {
        const head = notice.querySelector(':scope > .notice-head');
        const body = notice.querySelector(':scope > .notice-body');
        if (!head || !body) return atomic(notice, 'component');
        units.push(structureUnit(notice, [notice, head, body], 'Notice'));
        nativeDepth++;
        try {
            Array.from(head.children).forEach(child => visit(child));
            visitTextContainer(body, 'Notice');
        } finally {
            nativeDepth--;
        }
    }

    function visitMermaid(wrapper) {
        const scroller = wrapper.matches('.mermaid') ? wrapper : wrapper.querySelector('.mermaid');
        const svg = scroller?.querySelector(':scope > svg');
        if (!svg || wrapper.hasAttribute('data-mermaid-pending') || wrapper.hasAttribute('data-mermaid-loading')) {
            units.push({
                element: wrapper, type: 'structure', mode: 'structure',
                prepare(registerCleanup, host, visibleWindow, registerProgress) {
                    const { style } = wrapper;
                    const opacity = Number(getComputedStyle(wrapper).opacity);
                    const saved = ['visibility', 'opacity'].map(property =>
                        [property, style.getPropertyValue(property), style.getPropertyPriority(property)]);
                    registerCleanup(() => saved.forEach(([property, value, priority]) => {
                        if (value) style.setProperty(property, value, priority);
                        else style.removeProperty(property);
                    }));
                    registerProgress(progress => style.setProperty('opacity', opacity * progress, 'important'));
                    style.setProperty('visibility', 'visible', 'important');
                    return [];
                }
            });
            return;
        }
        units.push({
            element: wrapper, type: 'media', mode: 'mermaid',
            prepare(registerCleanup, host, visibleWindow, { incoming, group, range, stripes }) {
                const layers = structureUnit(wrapper, [...new Set([wrapper, scroller])], 'Mermaid').prepare(registerCleanup, host, visibleWindow);
                const painters = [];
                const bounds = svg.getBoundingClientRect();
                const clip = visibleWindow(svg);
                const visible = {
                    left: Math.max(bounds.left, clip.left), right: Math.min(bounds.right, clip.right),
                    top: Math.max(bounds.top, clip.top), bottom: Math.min(bounds.bottom, clip.bottom)
                };
                if (visible.right <= visible.left || visible.bottom <= visible.top) return { layers, painters };

                function replace(element, property, value) {
                    const old = element.style.getPropertyValue(property);
                    const priority = element.style.getPropertyPriority(property);
                    registerCleanup(() => {
                        if (old) element.style.setProperty(property, old, priority);
                        else element.style.removeProperty(property);
                    });
                    element.style.setProperty(property, value, 'important');
                }

                const height = (visible.bottom - visible.top) / 8;
                const bands = Array.from({ length: 8 }, (_, i) => ({ ...visible,
                    top: visible.top + i * height, bottom: visible.top + (i + 1) * height }));
                const targets = [];
                let failure = null;
                function reject(element, reason) {
                    failure = { element: element.localName, id: element.id || null, reason };
                    return false;
                }
                function collect(element) {
                    if (element.matches('defs, marker, style, title, desc, metadata') || getComputedStyle(element).display === 'none') return true;
                    if (element.matches('g, a, switch')) {
                        return element.matches('switch') ? reject(element, '条件 SVG 分支不支持安全分层') : Array.from(element.children).every(collect);
                    }
                    if (!element.matches('text, foreignObject, path, rect, circle, ellipse, line, polyline, polygon')
                        || getComputedStyle(element).clipPath !== 'none') return reject(element, '未知绘制节点或已有 clip-path');
                    const matrix = element.getScreenCTM();
                    if (!matrix || matrix.is2D === false || ![matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].every(Number.isFinite)
                        || !matrix.a || !matrix.d || Math.abs(matrix.b) > 1e-8 || Math.abs(matrix.c) > 1e-8) return reject(element, '无法安全转换的旋转、倾斜或非二维矩阵');
                    const inverse = matrix.inverse();
                    if (![inverse.a, inverse.d, inverse.e, inverse.f].every(Number.isFinite)) return reject(element, '逆矩阵不可用');
                    let rows = bands;
                    if (element.matches('text, foreignObject')) {
                        const box = element.getBoundingClientRect();
                        if (box.bottom <= visible.top || box.top >= visible.bottom || box.right <= visible.left || box.left >= visible.right) return true;
                        let rects = [];
                        if (element.matches('foreignObject')) {
                            if (element.querySelector('img, svg, canvas, video, input, button')) return reject(element, 'HTML 标签包含非文字或交互媒体');
                            rects = textUnit(element, Array.from(element.childNodes), 'text', true).rects(range);
                        } else {
                            if (!element.getExtentOfChar || element.querySelector('textPath')) return reject(element, 'SVG 文字测量不可用或使用 textPath');
                            for (let i = 0; i < element.getNumberOfChars(); i++) {
                                const char = element.getExtentOfChar(i);
                                if (!char.width || !char.height) continue;
                                const y = char.y * matrix.d + matrix.f;
                                const end = y + char.height * matrix.d;
                                rects.push({ top: Math.min(y, end), bottom: Math.max(y, end),
                                    width: Math.abs(char.width * matrix.a), height: Math.abs(end - y) });
                            }
                        }
                        rows = group(rects, 0).filter(row => row.bottom > visible.top && row.top < visible.bottom)
                            .map(row => ({ ...visible, top: Math.max(visible.top, row.top - row.height * 0.04),
                                bottom: Math.min(visible.bottom, row.bottom + row.height * 0.04) }));
                        if (!rects.length && element.textContent.trim()) return reject(element, '无法取得可见文字的行范围');
                    }
                    targets.push({ element, inverse, rows });
                    return true;
                }
                let separated = false;
                try {
                    separated = Array.from(svg.children).every(collect) && targets.length > 0;
                } catch (error) {
                    failure = { reason: error.message };
                    separated = false;
                }
                if (!separated) {
                    console.warn('Mermaid Wipe：SVG 无法安全分层，整图条带退路不含独立文字扫描。', failure || { reason: '没有可分层的绘制目标' }, svg);
                    if (!stripes(svg, bounds, visible, 8)) replace(svg, 'visibility', 'visible');
                    return { layers, painters };
                }

                const namespace = svg.namespaceURI;
                const defs = document.createElementNS(namespace, 'defs');
                registerCleanup(() => defs.remove());
                let serial = 0;
                const clips = targets.map(({ element, inverse, rows }) => {
                    const region = document.createElementNS(namespace, 'clipPath');
                    let id;
                    do { id = `prose-mermaid-wipe-${++serial}`; } while (document.getElementById(id));
                    region.id = id;
                    region.setAttribute('clipPathUnits', 'userSpaceOnUse');
                    const path = document.createElementNS(namespace, 'path');
                    region.append(path);
                    defs.append(region);
                    replace(element, 'clip-path', `url("#${id}")`);
                    return { inverse, rows, path };
                });
                svg.append(defs);
                const paint = progress => clips.forEach(({ inverse, rows, path }) => {
                    const x = value => value * inverse.a + inverse.e;
                    const y = value => value * inverse.d + inverse.f;
                    path.setAttribute('d', rows.map(row => {
                        const edge = row.top + (row.bottom - row.top) * progress;
                        const top = incoming ? row.top : edge;
                        const bottom = incoming ? edge : row.bottom;
                        return `M${x(row.left)} ${y(top)}H${x(row.right)}V${y(bottom)}H${x(row.left)}Z`;
                    }).join(''));
                });
                paint(0);
                replace(svg, 'visibility', 'visible');
                painters.push(paint);
                return { layers, painters };
            }
        });
    }

    function visit(element, type = 'text') {
        if (element.hidden || getComputedStyle(element).display === 'none') return;
        if (element.matches('.youtube-embed, .soundcloud-embed') && element.closest('[data-blog-single-frame]')) {
            if (element.matches('.youtube-embed') && !element.querySelector('iframe')) {
                units.push({ element, type: 'media', mode: 'stripes', bands: 8 });
            } else {
                units.push({
                    element, type: 'structure', mode: 'structure',
                    prepare(registerCleanup, host, visibleWindow, registerProgress) {
                        const { style } = element;
                        const opacity = Number(getComputedStyle(element).opacity);
                        const saved = ['visibility', 'opacity'].map(property =>
                            [property, style.getPropertyValue(property), style.getPropertyPriority(property)]);
                        registerCleanup(() => saved.forEach(([property, value, priority]) => {
                            if (value) style.setProperty(property, value, priority);
                            else style.removeProperty(property);
                        }));
                        style.setProperty('visibility', 'visible', 'important');
                        registerProgress(progress => style.setProperty('opacity', opacity * progress, 'important'));
                        return [];
                    }
                });
            }
            return;
        }
        if (element.matches('.tab')) return visitTabs(element);
        if (element.matches('.accordion')) return visitAccordion(element);
        if (element.matches('.notice')) return visitNotice(element);
        if (element.matches('blockquote')) {
            const hasDirectText = Array.from(element.childNodes).some(node =>
                node.nodeType === Node.TEXT_NODE ? node.textContent.trim() : inlineTags.has(node.tagName));
            units.push(structureUnit(element, [element], 'Blockquote', !hasDirectText));
            nativeDepth++;
            try {
                if (hasDirectText) visitTextContainer(element, 'Blockquote');
                else Array.from(element.children).forEach(child => visit(child));
            } finally {
                nativeDepth--;
            }
            return;
        }
        if (element.matches('.not-prose')) return atomic(element, 'component');
        if (element.matches('.tooltip')) return addText(element, [element], type);
        if (element.matches(buttonSelector)) return atomic(element, 'button');
        const buttons = Array.from(element.children).filter(child => child.matches(buttonSelector));
        if (buttons.length && Array.from(element.childNodes).every(node => node.nodeType === Node.ELEMENT_NODE
            ? node.matches(`${buttonSelector}, br`) : node.nodeType !== Node.TEXT_NODE || !node.textContent.trim())) {
            buttons.forEach(button => visit(button));
            return;
        }
        if (nativeDepth && element.matches('p') && !element.textContent.trim() && element.querySelector(':scope > img, :scope > a > img, :scope > picture > img')) return visitFigure(element);
        if (nativeDepth && element.matches('img, picture')) {
            const image = element.matches('img') ? element : element.querySelector('img');
            if (!image) return atomic(element, 'media');
            units.push({ element: image, type: 'media', mode: 'stripes', bands: 8,
                prepare: (registerCleanup, host, visibleWindow) => structureUnit(image, [image], 'Figure').prepare(registerCleanup, host, visibleWindow) });
            return;
        }
        if (element.matches('figure')) return visitFigure(element);
        if (element.matches('.mermaid-wrapper, .mermaid')) return visitMermaid(element);
        if (element.matches('picture, img, video, audio, iframe, svg')) return atomic(element, 'media');
        if (element.matches('.highlight, .chroma, pre')) return visitCode(element);
        if (element.matches('hr') && element.closest('.about-chapter-content')) return units.push(structureUnit(element, [element], 'Hr'));
        if (element.matches('[data-prose-table-scroll], table')) return visitTable(element);
        if (element.matches('ol, ul')) return visitList(element);
        if (element.matches(`${blockTags}, ${shortcodeSpan}`)) return addText(element, Array.from(element.childNodes), type);
        atomic(element, 'component');
    }

    Array.from(elements).forEach(element => visit(element));
    return units;
}

// ---- Tooltip ----
let repositionTooltips = null;

function initTooltips() {
    const SPACING = 8;
    const signal = window.__pageAbort?.signal;
    const floating = new Map();
    const paused = new Set();
    let positionFrame = null;

    function positionBox(tooltip) {
        const box = tooltip.querySelector('.tooltip-box');
        if (!box) return;
        const layer = floating.get(tooltip);
        if (layer?.native && !box.matches(':popover-open')) return;

        const trigger = tooltip.querySelector('.tooltip-trigger') || tooltip;

        const triggerRects = trigger.getClientRects();
        const tooltipRects = tooltip.getClientRects();
        if (!triggerRects.length || !tooltipRects.length) return;

        const triggerRect = triggerRects[0];
        const tooltipRect = tooltipRects[0];

        const boxWidth = box.getBoundingClientRect().width || box.offsetWidth;
        const vw = document.documentElement.clientWidth || window.innerWidth;

        let leftTarget = triggerRect.left + triggerRect.width / 2 - boxWidth / 2;
        leftTarget = Math.max(SPACING, Math.min(vw - boxWidth - SPACING, leftTarget));

        const bounds = tooltip.getBoundingClientRect();
        const reader = tooltip.closest('[data-article-scroll]')?.getBoundingClientRect();
        const topEdge = Math.max(SPACING, (reader?.top ?? 0) + SPACING);
        const bottomEdge = Math.min(window.innerHeight - SPACING, (reader?.bottom ?? window.innerHeight) - SPACING);
        const gap = layer?.gap ?? parseFloat(getComputedStyle(tooltip, '::before').height);
        box.style.removeProperty('max-height');
        box.style.removeProperty('overflow-y');
        const height = box.getBoundingClientRect().height;
        const above = Math.max(0, bounds.top - gap - topEdge);
        const below = Math.max(0, bottomEdge - bounds.bottom - gap);
        const up = height > below && above > below;
        const available = up ? above : below;
        const topTarget = up ? bounds.top - gap - Math.min(height, available) : bounds.bottom + gap;
        tooltip.toggleAttribute('data-tooltip-above', up);
        box.style.setProperty('max-height', available + 'px', 'important');
        box.style.setProperty('overflow-y', 'auto', 'important');

        if (layer) {
            box.style.setProperty('left', leftTarget + 'px', 'important');
            box.style.setProperty('top', topTarget + 'px', 'important');
            Object.assign(layer.bridge.style, {
                left: bounds.left + 'px', top: (up ? bounds.top - gap : bounds.bottom) + 'px',
                width: bounds.width + 'px', height: layer.gap + 'px'
            });
        } else {
            box.style.left = (leftTarget - tooltipRect.left) + 'px';
            box.style.setProperty('top', (topTarget - tooltipRect.top) + 'px', 'important');
        }
        box.style.transform = 'none';
    }

    function repositionAll() {
        document.querySelectorAll('.article-content.prose .tooltip').forEach(tooltip => {
            if (tooltip.querySelector('.tooltip-box')) positionBox(tooltip);
        });
    }

    repositionAll();

    const listenerOptions = { signal };
    document.querySelectorAll('.article-content.prose .tooltip').forEach((tooltip, index) => {
        const box = tooltip.querySelector('.tooltip-box');
        const trigger = tooltip.querySelector('.tooltip-trigger');
        if (!box || !trigger) return;
        trigger.id ||= `prose-tooltip-trigger-${index + 1}`;
        box.id ||= `prose-tooltip-box-${index + 1}`;
        trigger.setAttribute('aria-controls', box.id);
        box.setAttribute('role', 'note');
        box.setAttribute('aria-labelledby', trigger.id);
        const tableScroll = tooltip.closest('[data-prose-table-scroll]');
        let layer = null;
        if (tableScroll) {
            const bridge = document.createElement('span');
            bridge.setAttribute('data-tooltip-bridge', '');
            bridge.setAttribute('aria-hidden', 'true');
            box.append(bridge);
            box.setAttribute('popover', 'manual');
            layer = { box, trigger, tableScroll, bridge, open: false, hovered: tooltip.matches(':hover'),
                native: typeof box.showPopover === 'function',
                gap: parseFloat(getComputedStyle(tooltip, '::before').height) };
            floating.set(tooltip, layer);
        }

        function hideLayer(immediate) {
            box.removeAttribute('data-tooltip-open');
            const hide = () => {
                if (layer.native && box.matches(':popover-open')) box.hidePopover();
            };
            if (immediate) hide();
            else Promise.allSettled(box.getAnimations().map(animation => animation.finished)).then(() => {
                if (!layer.open) hide();
            });
        }

        function syncExpanded(immediate = false) {
            const open = !tooltip.hasAttribute('data-tooltip-dismissed')
                && ((layer ? layer.hovered : tooltip.matches(':hover')) || tooltip.hasAttribute('data-tooltip-keyboard-open'))
                && (!layer || (!paused.size && !signal?.aborted
                    && !document.body.matches('.page-loading, .page-leaving, .mobile-menu-open')));
            trigger.setAttribute('aria-expanded', String(open));
            box.inert = !open;
            if (!layer) return;
            layer.open = open;
            if (open) {
                if (layer.native && !box.matches(':popover-open')) {
                    box.inert = true;
                    box.showPopover();
                    positionBox(tooltip);
                    getComputedStyle(box).opacity;
                    box.inert = false;
                }
                box.setAttribute('data-tooltip-open', '');
                positionBox(tooltip);
            } else hideLayer(immediate);
        }

        if (layer) {
            layer.close = () => {
                tooltip.setAttribute('data-tooltip-dismissed', '');
                tooltip.removeAttribute('data-tooltip-keyboard-open');
                syncExpanded(true);
            };
            box.addEventListener('mouseenter', () => {
                layer.hovered = true;
                syncExpanded();
            }, listenerOptions);
            box.addEventListener('mouseleave', event => {
                if (tooltip.contains(event.relatedTarget)) return;
                layer.hovered = false;
                syncExpanded();
            }, listenerOptions);
        }

        function toggleKeyboard() {
            tooltip.setAttribute('data-tooltip-keyboard-open', '');
            tooltip.toggleAttribute('data-tooltip-dismissed', trigger.getAttribute('aria-expanded') === 'true');
            positionBox(tooltip);
            syncExpanded();
        }

        trigger.addEventListener('click', event => {
            if (event.detail === 0) toggleKeyboard();
        }, listenerOptions);
        tooltip.addEventListener('mouseenter', () => {
            if (layer) layer.hovered = true;
            if (!tooltip.hasAttribute('data-tooltip-keyboard-open')) tooltip.removeAttribute('data-tooltip-dismissed');
            positionBox(tooltip);
            syncExpanded();
        }, listenerOptions);
        tooltip.addEventListener('mouseleave', event => {
            if (layer && tooltip.contains(event.relatedTarget)) return;
            if (layer) layer.hovered = false;
            if (!tooltip.hasAttribute('data-tooltip-keyboard-open')) tooltip.removeAttribute('data-tooltip-dismissed');
            syncExpanded();
        }, listenerOptions);
        tooltip.addEventListener('focusin', event => {
            if (!tooltip.contains(event.relatedTarget)) tooltip.removeAttribute('data-tooltip-dismissed');
            if (event.target.matches(':focus-visible') || tooltip.hasAttribute('data-tooltip-keyboard-open')) {
                tooltip.setAttribute('data-tooltip-keyboard-open', '');
            }
            positionBox(tooltip);
            syncExpanded();
        }, listenerOptions);
        tooltip.addEventListener('focusout', event => {
            if (tooltip.contains(event.relatedTarget)) return;
            tooltip.removeAttribute('data-tooltip-keyboard-open');
            if (!tooltip.matches(':hover')) tooltip.removeAttribute('data-tooltip-dismissed');
            syncExpanded();
        }, listenerOptions);
        tooltip.addEventListener('keydown', event => {
            if (event.key === 'Escape' && trigger.getAttribute('aria-expanded') === 'true') {
                event.preventDefault();
                event.stopPropagation();
                tooltip.setAttribute('data-tooltip-dismissed', '');
                trigger.focus({ preventScroll: true });
            } else if (event.target === trigger && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                toggleKeyboard();
                return;
            } else return;
            syncExpanded();
        }, listenerOptions);
        syncExpanded();
    });

    window.addEventListener('resize', repositionAll, { signal: window.__pageAbort?.signal });

    window.addEventListener('scroll', event => {
        if (event.target.closest?.('.tooltip-box')) return;
        if (positionFrame !== null) return;
        positionFrame = requestAnimationFrame(() => {
            positionFrame = null;
            floating.forEach((layer, tooltip) => {
                if (!layer.open && !(layer.native && layer.box.matches(':popover-open'))) return;
                const rect = layer.trigger.getBoundingClientRect();
                const table = layer.tableScroll.getBoundingClientRect();
                const reader = tooltip.closest('[data-article-scroll]')?.getBoundingClientRect();
                if (!layer.trigger.getClientRects().length || rect.right <= table.left || rect.left >= table.right
                    || (reader && (rect.bottom <= reader.top || rect.top >= reader.bottom))) layer.close();
                else positionBox(tooltip);
            });
            document.querySelectorAll('.article-content.prose .tooltip').forEach(tooltip => {
                if (!floating.has(tooltip) && tooltip.querySelector('.tooltip-trigger')?.getAttribute('aria-expanded') === 'true') {
                    positionBox(tooltip);
                }
            });
        });
    }, { capture: true, passive: true, signal });
    document.querySelector('.site-main')?.addEventListener('site:page-interaction', event => {
        if (event.detail.signal !== signal) return;
        if (event.detail.phase === 'pause') {
            paused.add(event.detail.reason);
            floating.forEach(layer => layer.close());
        } else if (event.detail.phase === 'resume') paused.delete(event.detail.reason);
    }, listenerOptions);
    signal?.addEventListener('abort', () => {
        if (positionFrame !== null) cancelAnimationFrame(positionFrame);
        floating.forEach(layer => layer.close());
    }, { once: true });

    repositionTooltips = repositionAll;
}

// ---- Tabs ----
function initTabs() {
    document.querySelectorAll('.tab').forEach(tab => {
        const nav = tab.querySelector(':scope > .tab-nav');
        const content = tab.querySelector(':scope > .tab-content');
        if (!nav || !content) return;

        const panels = Array.from(content.children).filter(panel => panel.matches('.tab-panel'));
        panels.forEach((panel, index) => {
            const title = panel.getAttribute('data-title') || 'Tab ' + (index + 1);
            panel.setAttribute('data-tab', index);

            const btn = document.createElement('button');
            btn.className = 'tab-nav-item' + (index === 0 ? ' active' : '');
            btn.setAttribute('data-tab', index);
            btn.setAttribute('role', 'tab');
            btn.setAttribute('aria-selected', index === 0 ? 'true' : 'false');
            const label = document.createElement('span');
            label.setAttribute('data-prose-wipe-label', '');
            label.style.display = 'block';
            label.textContent = title;
            btn.appendChild(label);
            nav.appendChild(btn);
        });

        panels.forEach((panel, index) => {
            if (index === 0) {
                panel.classList.add('active');
            } else {
                panel.classList.remove('active');
            }
        });
    });

    document.querySelectorAll('.tab-nav').forEach(nav => {
        nav.addEventListener('click', (e) => {
            const btn = e.target.closest('.tab-nav-item');
            if (!btn) return;

            const tab = btn.closest('.tab');
            if (!tab) return;
            if (nav.closest('.tab') !== tab) return;
            window.finishPageWipe?.();

            Array.from(nav.children).filter(button => button.matches('.tab-nav-item')).forEach(button => {
                button.classList.toggle('active', button === btn);
                button.setAttribute('aria-selected', button === btn ? 'true' : 'false');
            });

            const index = btn.getAttribute('data-tab');
            Array.from(tab.querySelector(':scope > .tab-content').children).filter(panel => panel.matches('.tab-panel')).forEach(panel => {
                panel.classList.remove('active');
                if (panel.getAttribute('data-tab') === index) {
                    panel.classList.add('active');
                    syncInlineSpacing(panel);
                }
            });
        }, { signal: window.__pageAbort?.signal });
    });
}

// ---- Accordion ----
function initAccordions() {
    document.querySelectorAll('.accordion-header').forEach(header => {
        header.addEventListener('click', () => {
            const accordion = header.closest('.accordion');
            if (!accordion) return;

            const content = accordion.querySelector('.accordion-content');
            if (!content) return;
            window.finishPageWipe?.();

            const isOpen = header.getAttribute('aria-expanded') === 'true';

            if (isOpen) {
                header.setAttribute('aria-expanded', 'false');
                header.classList.remove('active');
                content.hidden = true;
            } else {
                header.setAttribute('aria-expanded', 'true');
                header.classList.add('active');
                content.hidden = false;
                syncInlineSpacing(content);
            }
        }, { signal: window.__pageAbort?.signal });
    });
}

// ---- lightbox ----
function initImageLightbox() {
    const lightbox = document.getElementById('image-lightbox');
    const lightboxImg = document.getElementById('lightbox-image');
    const closeBtn = document.getElementById('lightbox-close');
    const container = document.getElementById('lightbox-image-container');

    if (!lightbox || !lightboxImg || !closeBtn || !container) return;

    let scale = 1;
    let translateX = 0;
    let translateY = 0;
    let isDragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragOffsetX = 0;
    let dragOffsetY = 0;

    const pageSignal = window.__pageAbort?.signal;
    const pointers = new Map();
    let gesture = null;
    let geometry = null;
    let gestureMoved = false;
    let transformFrame = 0;
    let closeTimer = null;
    let lightboxMedia = lightboxImg;
    let mermaidPreview = null;
    let mermaidPointer = null;
    let mermaidSize = null;
    const shell = document.querySelector('.site-shell');
    let modalState = null;

    function clearPreview() {
        mermaidPreview?.remove();
        mermaidPreview = null;
        mermaidSize = null;
        lightboxMedia = lightboxImg;
        lightboxImg.hidden = false;
    }

    function fitMermaid() {
        if (!mermaidPreview || !mermaidSize) return;
        const fit = Math.min(1, window.innerWidth * 0.9 / mermaidSize.width, window.innerHeight * 0.85 / mermaidSize.height);
        mermaidPreview.style.width = `${mermaidSize.width * fit}px`;
        mermaidPreview.style.height = `${mermaidSize.height * fit}px`;
    }

    function openMermaid(svg, trigger) {
        let viewBox = svg.viewBox.baseVal;
        if (!viewBox.width || !viewBox.height) viewBox = svg.getBBox();
        if (!viewBox.width || !viewBox.height) return;
        const clone = svg.cloneNode(true);
        if (!clone.viewBox.baseVal.width || !clone.viewBox.baseVal.height) {
            clone.setAttribute('viewBox', `${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`);
        }
        const ids = [clone, ...clone.querySelectorAll('[id]')].filter(node => node.id);
        const replacements = new Map(ids.map((node, index) => [node.id, `lightbox-mermaid-${index}`]));
        const replaceRefs = value => {
            for (const [id, replacement] of replacements) {
                const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                value = value.replace(new RegExp(`#${escaped}(?![\\w:-])`, 'g'), `#${replacement}`);
            }
            return value;
        };
        [clone, ...clone.querySelectorAll('*')].forEach(node => {
            for (const attr of [...node.attributes]) {
                if (attr.name === 'id' && replacements.has(attr.value)) {
                    node.setAttribute('id', replacements.get(attr.value));
                } else if (attr.name === 'aria-labelledby' || attr.name === 'aria-describedby') {
                    node.setAttribute(attr.name, attr.value.split(/\s+/).map(id => replacements.get(id) || id).join(' '));
                } else {
                    node.setAttribute(attr.name, replaceRefs(attr.value));
                }
            }
            if (node.tagName.toLowerCase() === 'style') node.textContent = replaceRefs(node.textContent);
        });
        clone.style.setProperty('width', '100%', 'important');
        clone.style.setProperty('height', '100%', 'important');
        clone.style.setProperty('max-width', 'none', 'important');
        clone.style.setProperty('display', 'block', 'important');
        const preview = document.createElement('div');
        preview.className = 'article-content prose hover-short-transform pointer-events-none select-none';
        preview.setAttribute('aria-hidden', 'true');
        clone.querySelectorAll('a, [tabindex]').forEach(node => node.setAttribute('tabindex', '-1'));
        preview.style.backgroundColor = 'var(--my-color-paper)';
        preview.style.flexShrink = '0';
        const diagram = document.createElement('div');
        diagram.className = 'mermaid';
        diagram.style.width = '100%';
        diagram.style.height = '100%';
        diagram.append(clone);
        preview.append(diagram);
        open('', '', trigger, 'Diagram preview');
        lightboxImg.hidden = true;
        container.append(preview);
        mermaidPreview = preview;
        mermaidSize = { width: viewBox.width, height: viewBox.height };
        fitMermaid();
        lightboxMedia = preview;
        applyTransform();
    }

    const scrollLayout = () => `${window.matchMedia('(width < 48rem)').matches}:${!!window.siteShortViewport?.active}`;

    function open(src, alt, trigger, label = 'Image preview') {
        if (modalState) return;
        modalState = {
            trigger,
            inert: shell?.hasAttribute('inert'),
            ariaHidden: shell?.getAttribute('aria-hidden'),
            scrollX: window.scrollX,
            scrollY: window.scrollY,
            scrollLayout: scrollLayout(),
            overflow: [document.documentElement, document.body].map(element => ({
                element,
                value: element.style.getPropertyValue('overflow'),
                priority: element.style.getPropertyPriority('overflow')
            }))
        };
        clearTimeout(closeTimer);
        resetGesture();
        clearPreview();
        gestureMoved = false;
        lightboxImg.src = src;
        lightboxImg.alt = alt || '';
        scale = 1;
        translateX = 0;
        translateY = 0;
        applyTransform();
        updateCursor();
        lightbox.classList.remove('opacity-0', 'invisible', 'pointer-events-none');
        lightbox.classList.add('opacity-100', 'visible', 'pointer-events-auto');
        lightbox.setAttribute('aria-label', label);
        lightbox.removeAttribute('aria-hidden');
        closeBtn.tabIndex = 0;
        document.documentElement.style.overflow = 'hidden';
        document.body.style.overflow = 'hidden';
        closeBtn.focus({ preventScroll: true });
        shell?.setAttribute('inert', '');
        shell?.setAttribute('aria-hidden', 'true');
        document.dispatchEvent(new CustomEvent('astral:article-scroll-stop'));
    }

    function close(restoreFocus = true) {
        if (!modalState) return;
        const { trigger, inert, ariaHidden, overflow, scrollX, scrollY, scrollLayout: savedLayout } = modalState;
        modalState = null;
        resetGesture();
        clearTimeout(closeTimer);
        lightbox.classList.remove('opacity-100', 'visible', 'pointer-events-auto');
        lightbox.classList.add('opacity-0');
        closeBtn.tabIndex = -1;
        if (document.activeElement === closeBtn) closeBtn.blur();
        lightbox.setAttribute('aria-hidden', 'true');
        shell?.toggleAttribute('inert', inert);
        if (ariaHidden === null) shell?.removeAttribute('aria-hidden');
        else if (shell) shell.setAttribute('aria-hidden', ariaHidden);
        overflow.forEach(({ element, value, priority }) => element.style.setProperty('overflow', value, priority));
        document.dispatchEvent(new CustomEvent('astral:article-scroll-start'));
        if (restoreFocus && savedLayout === scrollLayout() && (window.scrollX !== scrollX || window.scrollY !== scrollY)) {
            window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
        }
        if (restoreFocus && trigger?.isConnected && !trigger.closest('[inert], [hidden], [aria-hidden="true"]')) {
            trigger.focus({ preventScroll: true });
        }
        closeTimer = setTimeout(() => {
            lightbox.classList.add('invisible', 'pointer-events-none');
            lightboxImg.src = '';
            clearPreview();
        }, parseFloat(getComputedStyle(lightbox).transitionDuration) * 1000);
    }

    function applyTransform() {
        lightboxMedia.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scale})`;
    }

    function updateCursor() {
        if (scale > 1) {
            container.style.cursor = 'grab';
        } else {
            container.style.cursor = 'default';
        }
    }

    function clampTranslate() {
        if (scale <= 1) {
            translateX = 0;
            translateY = 0;
            return;
        }
        const bounds = geometry || measure();
        const overflowX = (bounds.width * scale - bounds.containerWidth) / 2;
        const overflowY = (bounds.height * scale - bounds.containerHeight) / 2;

        if (overflowX > 0) {
            translateX = Math.max(-overflowX, Math.min(overflowX, translateX));
        }
        if (overflowY > 0) {
            translateY = Math.max(-overflowY, Math.min(overflowY, translateY));
        }
    }

    document.querySelectorAll('.article-content.prose img').forEach(img => {
        if (img.closest('a, button, [role="button"], .youtube-embed')) return;
        img.tabIndex = 0;
        img.setAttribute('role', 'button');
        img.setAttribute('aria-haspopup', 'dialog');
        img.setAttribute('aria-label', img.alt.trim() ? `Preview image: ${img.alt}` : 'Preview image');
        const activate = e => {
            e.stopPropagation();
            window.finishPageEntrance?.();
            open(img.src, img.alt, img);
        };
        img.addEventListener('click', activate, { signal: pageSignal });
        img.addEventListener('keydown', e => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) activate(e);
        }, { signal: pageSignal });
    });

    const article = document.querySelector('[data-blog-single-frame] .article-content.prose');
    const mermaidSvgFrom = target => {
        const diagram = target?.closest?.('.mermaid');
        return diagram ? diagram.querySelector(':scope > svg') : null;
    };
    article?.querySelectorAll('.mermaid-wrapper').forEach(wrapper => {
        const diagram = wrapper.querySelector('.mermaid');
        if (!diagram) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:z-10 focus-visible:bg-color-paper';
        button.textContent = 'Preview diagram';
        button.lang = 'en';
        button.setAttribute('aria-haspopup', 'dialog');
        diagram.before(button);
        const sync = () => { button.hidden = !diagram.querySelector('svg'); };
        sync();
        const observer = new MutationObserver(sync);
        observer.observe(diagram, { childList: true });
        button.addEventListener('click', () => {
            const svg = diagram.querySelector('svg');
            if (!svg) return;
            window.finishPageWipe?.();
            openMermaid(svg, button);
        }, { signal: pageSignal });
        pageSignal?.addEventListener('abort', () => {
            observer.disconnect();
            button.remove();
        }, { once: true });
    });
    article?.addEventListener('pointerdown', e => {
        const svg = e.target.closest?.('a') ? null : mermaidSvgFrom(e.target);
        mermaidPointer = svg ? { svg, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, scroll: svg.closest('.mermaid').scrollLeft } : null;
    }, { signal: pageSignal });
    article?.addEventListener('pointermove', e => {
        if (mermaidPointer?.id === e.pointerId && Math.hypot(e.clientX - mermaidPointer.x, e.clientY - mermaidPointer.y) > 5) {
            mermaidPointer.moved = true;
        }
    }, { signal: pageSignal });
    article?.addEventListener('pointercancel', () => { mermaidPointer = null; }, { signal: pageSignal });
    article?.addEventListener('click', e => {
        const svg = e.target.closest?.('a') ? null : mermaidSvgFrom(e.target);
        if (!svg || !mermaidPointer || mermaidPointer.svg !== svg) return;
        const moved = mermaidPointer.moved || Math.hypot(e.clientX - mermaidPointer.x, e.clientY - mermaidPointer.y) > 5;
        const scrolled = svg.closest('.mermaid').scrollLeft !== mermaidPointer.scroll;
        mermaidPointer = null;
        if (moved || scrolled) return;
        e.stopPropagation();
        window.finishPageWipe?.();
        openMermaid(svg, null);
    }, { signal: pageSignal });

     
    closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        close();
    }, { signal: pageSignal });

     
    lightbox.addEventListener('click', (e) => {
        if (gestureMoved) {
            gestureMoved = false;
            return;
        }
        const imgRect = lightboxMedia.getBoundingClientRect();
        const isOnImage = (
            e.clientX >= imgRect.left &&
            e.clientX <= imgRect.right &&
            e.clientY >= imgRect.top &&
            e.clientY <= imgRect.bottom
        );
        if (!isOnImage) close();
    }, { signal: pageSignal });

     
    document.addEventListener('keydown', (e) => {
        if (!modalState || (e.key !== 'Escape' && e.key !== 'Tab')) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') close();
        else closeBtn.focus({ preventScroll: true });
    }, { capture: true, signal: pageSignal });
    document.addEventListener('focusin', e => {
        if (modalState && e.target !== closeBtn) closeBtn.focus({ preventScroll: true });
    }, { signal: pageSignal });

     
    lightbox.addEventListener('wheel', (e) => {
        if (!lightbox.classList.contains('opacity-100')) return;
        e.preventDefault();
        e.stopPropagation();

        lightboxMedia.style.transition = 'none';
        const delta = e.deltaY > 0 ? -0.1 : 0.1;
        scale = Math.max(0.5, Math.min(5, scale + delta));

        clampTranslate();
        applyTransform();
        updateCursor();
    }, { passive: false, signal: pageSignal });

     
    container.addEventListener('mousedown', (e) => {
        if (scale <= 1) return;
        isDragging = true;
        container.style.cursor = 'grabbing';
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        dragOffsetX = translateX;
        dragOffsetY = translateY;
        lightboxMedia.style.transition = 'none';
    }, { signal: pageSignal });

    document.addEventListener('mousemove', (e) => {
        if (!isDragging) return;
        translateX = dragOffsetX + (e.clientX - dragStartX);
        translateY = dragOffsetY + (e.clientY - dragStartY);
        clampTranslate();
        applyTransform();
    }, { signal: pageSignal });

    document.addEventListener('mouseup', () => {
        if (isDragging) {
            isDragging = false;
            container.style.cursor = 'grab';
            lightboxMedia.style.transition = '';
        }
    }, { signal: pageSignal });

    function measure() {
        const rect = container.getBoundingClientRect();
        return {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
            containerWidth: rect.width,
            containerHeight: rect.height,
            width: lightboxMedia.offsetWidth,
            height: lightboxMedia.offsetHeight
        };
    }

    function pointerGeometry() {
        const [a, b] = [...pointers.values()];
        if (!a) return null;
        return b ? {
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
            distance: Math.hypot(a.x - b.x, a.y - b.y)
        } : { ...a, distance: 0 };
    }

    function resetGesture() {
        const captured = [...pointers.keys()];
        pointers.clear();
        captured.forEach(id => {
            if (container.hasPointerCapture(id)) container.releasePointerCapture(id);
        });
        cancelAnimationFrame(transformFrame);
        transformFrame = 0;
        gesture = null;
        geometry = null;
        isDragging = false;
        lightboxMedia.style.transition = '';
    }

    container.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' || !lightbox.classList.contains('opacity-100')) return;
        e.preventDefault();
        if (!pointers.size) gestureMoved = false;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        container.setPointerCapture(e.pointerId);
        geometry = measure();
        gesture = pointerGeometry();
        lightboxMedia.style.transition = 'none';
    }, { signal: pageSignal });

    container.addEventListener('pointermove', (e) => {
        if (!pointers.has(e.pointerId)) return;
        e.preventDefault();
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const next = pointerGeometry();
        if (next.x !== gesture.x || next.y !== gesture.y || next.distance !== gesture.distance) {
            gestureMoved = true;
        }
        if (pointers.size >= 2 && gesture.distance > 0) {
            const nextScale = Math.max(0.5, Math.min(5, scale * next.distance / gesture.distance));
            const ratio = nextScale / scale;
            translateX = next.x - geometry.x - (gesture.x - geometry.x - translateX) * ratio;
            translateY = next.y - geometry.y - (gesture.y - geometry.y - translateY) * ratio;
            scale = nextScale;
        } else if (scale > 1) {
            translateX += next.x - gesture.x;
            translateY += next.y - gesture.y;
        }
        gesture = next;
        clampTranslate();
        if (!transformFrame) {
            transformFrame = requestAnimationFrame(() => {
                transformFrame = 0;
                applyTransform();
                updateCursor();
            });
        }
    }, { signal: pageSignal });

    function endPointer(e) {
        if (!pointers.delete(e.pointerId)) return;
        gesture = pointerGeometry();
        if (!pointers.size) {
            cancelAnimationFrame(transformFrame);
            transformFrame = 0;
            applyTransform();
            geometry = null;
            lightboxMedia.style.transition = '';
            updateCursor();
        }
    }

    container.addEventListener('pointerup', endPointer, { signal: pageSignal });
    container.addEventListener('pointercancel', endPointer, { signal: pageSignal });
    container.addEventListener('lostpointercapture', endPointer, { signal: pageSignal });
    lightboxImg.addEventListener('load', () => {
        if (pointers.size) geometry = measure();
    }, { signal: pageSignal });
    window.addEventListener('resize', () => {
        resetGesture();
        fitMermaid();
        clampTranslate();
        applyTransform();
    }, { signal: pageSignal });
    pageSignal?.addEventListener('abort', () => {
        close(false);
        resetGesture();
        clearTimeout(closeTimer);
        lightbox.classList.remove('opacity-100', 'visible', 'pointer-events-auto');
        lightbox.classList.add('opacity-0', 'invisible', 'pointer-events-none');
        lightboxImg.src = '';
        clearPreview();
    }, { once: true });
}

window.pageReady(() => {
    document.querySelectorAll('.about-chapter-content > :is(table, blockquote, hr)').forEach(element => {
        element.__collectWipeUnits = () => collectProseWipeUnits([element]);
    });
    const articles = document.querySelectorAll('.article-content.prose');
    if (!articles.length) return;
    initProseLists();
    initProseTables();
    trimInlineSpaces(articles);
    initTooltips();
    initTabs();
    initAccordions();
    initInlineSpacing(articles);
    initImageLightbox();
    articles.forEach(article => {
        article.__collectWipeUnits = () => {
            syncInlineSpacing(article);
            return collectProseWipeUnits(article.children);
        };
    });

     
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(() => {
            if (window.__pageAbort?.signal.aborted) return;
            syncInlineSpacing();
            const tooltips = document.querySelectorAll('.article-content.prose .tooltip');
            if (tooltips.length && repositionTooltips) {
                repositionTooltips();
            }
        });
    }
});

})();
