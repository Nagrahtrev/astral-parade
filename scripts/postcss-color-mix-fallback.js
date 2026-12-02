const postcss = require('postcss');

// ============================================================
// color-mix resolution
// ============================================================

const CUSTOM_PROPERTIES = {
  '--my-color-black': { r: 2, g: 2, b: 2 },
  '--my-color-white': { r: 238, g: 238, b: 238 },
  '--my-color-red': { r: 88, g: 5, b: 5 },
  '--my-color-paper': { r: 59, g: 59, b: 59 },
  '--color-color-black': { r: 2, g: 2, b: 2 },
  '--color-color-white': { r: 238, g: 238, b: 238 },
  '--color-color-red': { r: 88, g: 5, b: 5 },
  '--color-color-paper': { r: 59, g: 59, b: 59 },
};

function parseColorArg(arg) {
  if (/^transparent$/i.test(arg)) {
    return { r: 0, g: 0, b: 0, a: 0, percentage: 0 };
  }

  const match = arg.match(/^var\(\s*(--[\w-]+)\s*\)\s+([\d.]+)%$/);
  if (!match) return null;

  const propName = match[1];
  const percentage = parseFloat(match[2]) / 100;

  let color = CUSTOM_PROPERTIES[propName];
  if (!color) {
    const altName = propName.replace(/^--color-color-/, '--my-color-');
    color = CUSTOM_PROPERTIES[altName];
  }
  if (!color) return null;

  return { r: color.r, g: color.g, b: color.b, a: 1, percentage };
}

function mixColors(c1, c2) {
  if (c1.a === 0 && c1.percentage === 0) {
    const alpha = Math.round(c2.percentage * 1000) / 1000;
    return { r: c2.r, g: c2.g, b: c2.b, a: Math.min(alpha, 1) };
  }
  if (c2.a === 0 && c2.percentage === 0) {
    const alpha = Math.round(c1.percentage * 1000) / 1000;
    return { r: c1.r, g: c1.g, b: c1.b, a: Math.min(alpha, 1) };
  }

  const totalPct = c1.percentage + c2.percentage;
  const w1 = totalPct > 0 ? c1.percentage / totalPct : 0.5;
  const w2 = totalPct > 0 ? c2.percentage / totalPct : 0.5;

  return {
    r: Math.round(c1.r * w1 + c2.r * w2),
    g: Math.round(c1.g * w1 + c2.g * w2),
    b: Math.round(c1.b * w1 + c2.b * w2),
    a: Math.round((c1.a * w1 + c2.a * w2) * 1000) / 1000,
  };
}

function resolveColorMix(value) {
  return value.replace(
    /color-mix\(\s*in\s+(oklab|srgb|lch|lab)\s*,\s*([^,]+?)\s*,\s*([^)]+?)\s*\)/gi,
    (match, _colorSpace, arg1, arg2) => {
      const c1 = parseColorArg(arg1.trim());
      const c2 = parseColorArg(arg2.trim());
      if (!c1 || !c2) return match;

      const mixed = mixColors(c1, c2);
      if (!mixed) return match;

      return `rgba(${mixed.r}, ${mixed.g}, ${mixed.b}, ${mixed.a})`;
    },
  );
}

function resolveStaticFallback(value) {
  const resolved = resolveColorMix(value);
  if (resolved === value || /color-mix\(/i.test(resolved)) return null;
  return resolved;
}

// ============================================================
// @supports condition analysis
// ============================================================

function findMatchingParen(str, openIdx) {
  let depth = 0;
  let quote = null;

  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];

    if (quote) {
      if (ch === '\\') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '/' && str[i + 1] === '*') {
      const endComment = str.indexOf('*/', i + 2);
      if (endComment === -1) return -1;
      i = endComment + 1;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }

  return -1;
}

function tokenizeSupports(input) {
  const tokens = [];
  let i = 0;

  while (i < input.length) {
    if (/\s/.test(input[i])) {
      i++;
      continue;
    }

    if (input[i] === '/' && input[i + 1] === '*') {
      const endComment = input.indexOf('*/', i + 2);
      if (endComment === -1) return null;
      i = endComment + 2;
      continue;
    }

    if (input[i] === '(') {
      const closeIdx = findMatchingParen(input, i);
      if (closeIdx === -1) return null;
      tokens.push({ type: 'group', raw: input.slice(i, closeIdx + 1) });
      i = closeIdx + 1;
      continue;
    }

    if (input[i] === ')') return null;

    const start = i;
    while (i < input.length && !/[\s()]/.test(input[i])) {
      if (input[i] === '/' && input[i + 1] === '*') break;
      i++;
    }

    if (i < input.length && input[i] === '(') {
      const closeIdx = findMatchingParen(input, i);
      if (closeIdx === -1) return null;
      tokens.push({ type: 'fn', raw: input.slice(start, closeIdx + 1) });
      i = closeIdx + 1;
      continue;
    }

    const raw = input.slice(start, i);
    tokens.push({ type: 'word', raw, lower: raw.toLowerCase() });
  }

  return tokens;
}

function isPositiveColorMixDecl(inner) {
  const propMatch = inner.match(/^color\s*:\s*/i);
  if (!propMatch) return false;

  const val = inner.slice(propMatch[0].length).trim();
  const fnMatch = val.match(/^color-mix\(/i);
  if (!fnMatch) return false;

  const openIdx = fnMatch[0].length - 1;
  const closeIdx = findMatchingParen(val, openIdx);
  return closeIdx === val.length - 1;
}

function parseSupportsOperand(token) {
  if (token.type === 'fn') {
    return { type: 'atom', raw: token.raw };
  }
  if (token.type !== 'group') return null;

  const inner = token.raw.slice(1, -1).trim();
  if (!inner) return null;

  if (isPositiveColorMixDecl(inner)) {
    return { type: 'color-mix-guard', raw: token.raw };
  }

  const innerAst = parseSupportsCondition(inner);
  if (innerAst && innerAst.type !== 'atom') {
    return { type: 'parens', raw: token.raw, child: innerAst };
  }

  return { type: 'atom', raw: token.raw };
}

function parseSupportsCondition(input) {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const tokens = tokenizeSupports(trimmed);
  if (!tokens || tokens.length === 0) return null;

  if (tokens[0].type === 'word' && tokens[0].lower === 'not') {
    if (tokens.length !== 2) return null;
    const child = parseSupportsOperand(tokens[1]);
    if (!child) return null;
    return { type: 'not', raw: trimmed, child };
  }

  if (tokens.length === 1) {
    return parseSupportsOperand(tokens[0]);
  }

  if (tokens.length % 2 === 0) return null;

  let op = null;
  const children = [];

  for (let i = 0; i < tokens.length; i++) {
    if (i % 2 === 0) {
      const child = parseSupportsOperand(tokens[i]);
      if (!child) return null;
      children.push(child);
    } else {
      if (tokens[i].type !== 'word') return null;
      const word = tokens[i].lower;
      if (word !== 'and' && word !== 'or') return null;
      if (op === null) {
        op = word;
      } else if (op !== word) {
        return null;
      }
    }
  }

  return { type: op, raw: trimmed, children };
}

function stripPositiveColorMix(node) {
  if (!node) return { stripped: false, unsafe: true, remaining: null, isCompound: false };

  if (node.type === 'color-mix-guard') {
    return { stripped: true, unsafe: false, remaining: null, isCompound: false };
  }

  if (node.type === 'parens') {
    const inner = stripPositiveColorMix(node.child);
    if (inner.unsafe) return { stripped: false, unsafe: true, remaining: null, isCompound: false };
    if (!inner.stripped) {
      return { stripped: false, unsafe: false, remaining: node.raw, isCompound: false };
    }
    if (inner.remaining === null) {
      return { stripped: true, unsafe: false, remaining: null, isCompound: false };
    }
    const wrapped = inner.isCompound ? `(${inner.remaining})` : inner.remaining;
    return { stripped: true, unsafe: false, remaining: wrapped, isCompound: false };
  }

  if (node.type === 'and') {
    const kept = [];
    let anyStripped = false;

    for (const child of node.children) {
      if (!/color-mix/i.test(child.raw)) {
        kept.push(child.raw);
        continue;
      }
      const res = stripPositiveColorMix(child);
      if (res.unsafe || !res.stripped) {
        return { stripped: false, unsafe: true, remaining: null, isCompound: false };
      }
      anyStripped = true;
      if (res.remaining !== null) {
        kept.push(res.remaining);
      }
    }

    if (!anyStripped) {
      return { stripped: false, unsafe: true, remaining: null, isCompound: false };
    }
    if (kept.length === 0) {
      return { stripped: true, unsafe: false, remaining: null, isCompound: false };
    }
    if (kept.length === 1) {
      return { stripped: true, unsafe: false, remaining: kept[0], isCompound: false };
    }
    return { stripped: true, unsafe: false, remaining: kept.join(' and '), isCompound: true };
  }

  if (/color-mix/i.test(node.raw)) {
    return { stripped: false, unsafe: true, remaining: null, isCompound: false };
  }

  return { stripped: false, unsafe: false, remaining: node.raw, isCompound: false };
}

function analyzeSupportsCondition(params) {
  if (!/color-mix/i.test(params)) {
    return { kind: 'unrelated', remainingParams: null };
  }

  const ast = parseSupportsCondition(params);
  if (!ast) {
    return { kind: 'unsafe', remainingParams: null };
  }

  const result = stripPositiveColorMix(ast);
  if (result.unsafe || !result.stripped) {
    return { kind: 'unsafe', remainingParams: null };
  }

  return { kind: 'stripped', remainingParams: result.remaining };
}

// ============================================================
// scoped fallback helpers
// ============================================================

function normalizeSpace(str) {
  return str.replace(/\s+/g, ' ').trim();
}

function hasThemeColorVar(value) {
  return /var\(\s*--(?:my-)?color-[\w-]+\s*\)/.test(value);
}

function hasRgbaValue(value) {
  return /rgba\(/i.test(value);
}

function rgbaSkeleton(value) {
  return normalizeSpace(value.replace(/rgba\(\s*[^)]+\s*\)/gi, '__RGBA__'));
}

function isAlreadyCoveredByRgba(existingValue, expectedValue) {
  if (normalizeSpace(existingValue) === normalizeSpace(expectedValue)) return true;
  return (
    hasRgbaValue(existingValue) &&
    rgbaSkeleton(existingValue) === rgbaSkeleton(expectedValue)
  );
}

function propsConflict(a, b) {
  if (a === b || a === 'all' || b === 'all') return true;
  return a.startsWith(`${b}-`) || b.startsWith(`${a}-`);
}

function prevMeaningful(node) {
  let cur = node ? node.prev() : null;
  while (cur && cur.type === 'comment') {
    cur = cur.prev();
  }
  return cur;
}

function lastMeaningfulChildren(container, count) {
  const items = [];
  let cur = container ? container.last : null;
  while (cur && items.length < count) {
    if (cur.type !== 'comment') {
      items.unshift(cur);
    }
    cur = cur.prev();
  }
  return items.length === count ? items : null;
}

function prevMeaningfulSiblings(node, count) {
  const items = [];
  let cur = node ? node.prev() : null;
  while (cur && items.length < count) {
    if (cur.type !== 'comment') {
      items.unshift(cur);
    }
    cur = cur.prev();
  }
  return items.length === count ? items : null;
}

function findEffectivePrevDecl(rule, prop, important, beforeNode = null) {
  const target = prop.toLowerCase();
  let cur = beforeNode ? beforeNode.prev() : rule.last;

  while (cur) {
    if (cur.type === 'decl') {
      const p = cur.prop.toLowerCase();
      if (p === target) {
        return cur.important === important ? cur : null;
      }
      if (propsConflict(p, target)) {
        return null;
      }
    }
    cur = cur.prev();
  }

  return null;
}

function getColorMixSupportsAncestorKind(node) {
  let parent = node.parent;
  let found = null;

  while (parent && parent.type !== 'root') {
    if (parent.type === 'atrule' && parent.name.toLowerCase() === 'supports') {
      const analysis = analyzeSupportsCondition(parent.params);
      if (analysis.kind === 'unsafe') return 'unsafe';
      if (analysis.kind === 'stripped') found = 'stripped';
    }
    parent = parent.parent;
  }

  return found;
}

// ---- fallback subtree construction ----

function buildFallbackNodes(container) {
  const out = [];

  for (const child of container.nodes || []) {
    if (child.type === 'rule') {
      const cloned = postcss.rule({ selector: child.selector });

      for (const item of child.nodes || []) {
        if (item.type === 'decl') {
          if (!item.value.includes('color-mix(')) continue;
          const resolved = resolveStaticFallback(item.value);
          if (!resolved) continue;
          cloned.append(
            postcss.decl({
              prop: item.prop,
              value: resolved,
              important: item.important,
            }),
          );
        } else if (item.type === 'rule' || item.type === 'atrule') {
          const nested = buildFallbackNodes({ nodes: [item] });
          for (const n of nested) cloned.append(n);
        }
      }

      if (cloned.nodes.length > 0) {
        out.push(cloned);
      }
    } else if (child.type === 'atrule') {
      if (child.name.toLowerCase() === 'supports') {
        const analysis = analyzeSupportsCondition(child.params);
        if (analysis.kind === 'unsafe') continue;

        const inner = buildFallbackNodes(child);
        if (inner.length === 0) continue;

        if (analysis.kind === 'stripped') {
          if (analysis.remainingParams === null) {
            out.push(...inner);
          } else {
            const wrapped = postcss.atRule({
              name: 'supports',
              params: analysis.remainingParams,
            });
            for (const n of inner) wrapped.append(n);
            out.push(wrapped);
          }
        } else {
          const wrapped = postcss.atRule({
            name: child.name,
            params: child.params,
          });
          for (const n of inner) wrapped.append(n);
          out.push(wrapped);
        }
      } else {
        if (isAnonymousLayer(child)) continue;

        const inner = buildFallbackNodes(child);
        if (inner.length === 0) continue;

        const wrapped = postcss.atRule({
          name: child.name,
          params: child.params,
        });
        for (const n of inner) wrapped.append(n);
        out.push(wrapped);
      }
    }
  }

  return out;
}

// ---- scoped sibling reconciliation ----

function isAnonymousLayer(node) {
  return (
    node.type === 'atrule' &&
    node.name.toLowerCase() === 'layer' &&
    node.params.trim() === ''
  );
}

function planRuleReconcile(existing, fallback, readOnly) {
  if (existing.type !== 'rule' || fallback.type !== 'rule') return null;
  if (existing.selector !== fallback.selector) return null;

  const hasNested = fallback.nodes.some((n) => n.type !== 'decl');
  if (hasNested) {
    const children = lastMeaningfulChildren(existing, fallback.nodes.length);
    if (!children) return null;
    return planListReconcile(children, fallback.nodes, true);
  }

  const seenProps = new Set();
  for (const fd of fallback.nodes) {
    const key = `${fd.prop.toLowerCase()}:${fd.important ? 1 : 0}`;
    if (seenProps.has(key)) return null;
    seenProps.add(key);
  }

  const updates = [];
  const uncovered = [];

  for (const fd of fallback.nodes) {
    const prevDecl = findEffectivePrevDecl(existing, fd.prop, fd.important);
    if (prevDecl && isAlreadyCoveredByRgba(prevDecl.value, fd.value)) {
      continue;
    }
    if (!readOnly && prevDecl && hasThemeColorVar(prevDecl.value)) {
      updates.push({ decl: prevDecl, value: fd.value });
      continue;
    }
    uncovered.push(fd);
  }

  return { updates, uncovered };
}

function planNodeReconcile(existing, fallback, readOnly) {
  if (existing.type === 'decl' && fallback.type === 'decl') {
    if (existing.prop.toLowerCase() !== fallback.prop.toLowerCase()) return null;
    if (existing.important !== fallback.important) return null;
    if (isAlreadyCoveredByRgba(existing.value, fallback.value)) {
      return { updates: [] };
    }
    if (!readOnly && hasThemeColorVar(existing.value)) {
      return { updates: [{ decl: existing, value: fallback.value }] };
    }
    return null;
  }

  if (existing.type === 'rule' && fallback.type === 'rule') {
    const res = planRuleReconcile(existing, fallback, readOnly);
    if (!res) return null;
    if (res.uncovered.length > 0) return null;
    return { updates: res.updates };
  }

  if (existing.type === 'atrule' && fallback.type === 'atrule') {
    if (existing.name.toLowerCase() !== fallback.name.toLowerCase()) return null;
    if (normalizeSpace(existing.params) !== normalizeSpace(fallback.params)) return null;

    const childReadOnly = readOnly || isAnonymousLayer(existing);
    const children = lastMeaningfulChildren(existing, fallback.nodes.length);
    if (!children) return null;
    return planListReconcile(children, fallback.nodes, childReadOnly);
  }

  return null;
}

function planListReconcile(existingList, fallbackList, readOnly) {
  if (existingList.length !== fallbackList.length) return null;

  const updates = [];
  for (let i = 0; i < fallbackList.length; i++) {
    const res = planNodeReconcile(existingList[i], fallbackList[i], readOnly);
    if (!res) return null;
    updates.push(...res.updates);
  }
  return { updates };
}

function reconcileOrInsert(atRule, fallbackNodes) {
  const parent = atRule.parent;

  if (fallbackNodes.length === 1 && fallbackNodes[0].type === 'rule') {
    const prev = prevMeaningful(atRule);
    if (prev && prev.type === 'rule' && prev.selector === fallbackNodes[0].selector) {
      const res = planRuleReconcile(prev, fallbackNodes[0], false);
      if (res) {
        for (const item of res.updates) {
          item.decl.value = item.value;
        }
        if (res.uncovered && res.uncovered.length > 0) {
          const remainder = postcss.rule({ selector: fallbackNodes[0].selector });
          for (const fd of res.uncovered) remainder.append(fd.clone());
          parent.insertBefore(atRule, remainder);
        }
        return;
      }
    }
  }

  const prevSiblings = prevMeaningfulSiblings(atRule, fallbackNodes.length);
  if (prevSiblings) {
    const plan = planListReconcile(prevSiblings, fallbackNodes, false);
    if (plan) {
      for (const item of plan.updates) {
        item.decl.value = item.value;
      }
      return;
    }
  }

  for (const node of fallbackNodes) {
    parent.insertBefore(atRule, node);
  }
}

// ============================================================
// PostCSS plugin
// ============================================================

module.exports = () => {
  return {
    postcssPlugin: 'postcss-color-mix-fallback',
    OnceExit(_root, { result }) {
      const root = result.root;

      // ---- scoped @supports color-mix fallbacks ----
      const targets = [];
      root.walkAtRules(/^supports$/i, (atRule) => {
        const analysis = analyzeSupportsCondition(atRule.params);
        if (analysis.kind !== 'stripped') return;
        if (getColorMixSupportsAncestorKind(atRule) !== null) return;
        targets.push({ atRule, remainingParams: analysis.remainingParams });
      });

      for (const { atRule, remainingParams } of targets) {
        const inner = buildFallbackNodes(atRule);
        if (inner.length === 0) continue;

        let fallbackNodes = inner;
        if (remainingParams !== null) {
          const wrapped = postcss.atRule({
            name: 'supports',
            params: remainingParams,
          });
          for (const n of inner) wrapped.append(n);
          fallbackNodes = [wrapped];
        }

        reconcileOrInsert(atRule, fallbackNodes);
      }

      // ---- inline color-mix fallbacks ----
      const inlineDecls = [];
      root.walkDecls((decl) => {
        if (!decl.value.includes('color-mix(')) return;
        if (getColorMixSupportsAncestorKind(decl) !== null) return;
        inlineDecls.push(decl);
      });

      for (const decl of inlineDecls) {
        const resolved = resolveStaticFallback(decl.value);
        if (!resolved) continue;

        const prevDecl = findEffectivePrevDecl(
          decl.parent,
          decl.prop,
          decl.important,
          decl,
        );

        if (prevDecl && isAlreadyCoveredByRgba(prevDecl.value, resolved)) {
          continue;
        }
        if (prevDecl && hasThemeColorVar(prevDecl.value)) {
          prevDecl.value = resolved;
          continue;
        }

        decl.cloneBefore({ value: resolved });
      }
    },
  };
};

module.exports.postcss = true;
