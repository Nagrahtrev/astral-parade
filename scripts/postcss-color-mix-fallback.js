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

function isInSupports(node) {
  let parent = node.parent;
  while (parent) {
    if (parent.type === 'atrule' && parent.name === 'supports') return true;
    parent = parent.parent;
  }
  return false;
}

// ============================================================
// PostCSS plugin
// ============================================================

module.exports = () => {
  return {
    postcssPlugin: 'postcss-color-mix-fallback',
    OnceExit(_root, { result }) {
      const root = result.root;
      const colorMixMap = new Map();

      // ---- collect @supports color-mix ----
      root.walkAtRules('supports', (atRule) => {
        if (!/color-mix/i.test(atRule.params)) return;

        atRule.walkRules((rule) => {
          const selector = rule.selector;
          rule.walkDecls((decl) => {
            if (!decl.value.includes('color-mix(')) return;

            const resolved = resolveColorMix(decl.value);
            if (resolved === decl.value) return;

            if (!colorMixMap.has(selector)) {
              colorMixMap.set(selector, new Map());
            }
            const propMap = colorMixMap.get(selector);
            if (!propMap.has(decl.prop)) {
              propMap.set(decl.prop, {
                value: resolved,
                important: decl.important,
              });
            }
          });
        });
      });

      // ---- replace root var() fallbacks ----
      root.walkDecls((decl) => {
        if (isInSupports(decl)) return;
        if (!/var\(\s*--(?:my-)?color-[\w-]+\s*\)/.test(decl.value)) return;

        const selectorMap = colorMixMap.get(decl.parent.selector);
        if (!selectorMap) return;

        const entry = selectorMap.get(decl.prop);
        if (!entry) return;

        decl.value = entry.value;
        if (entry.important) {
          decl.important = true;
        }
      });

      // ---- insert uncovered rgba() rules ----
      if (colorMixMap.size > 0) {
        let firstSupports = null;
        root.walkAtRules('supports', (atRule) => {
          if (/color-mix/i.test(atRule.params) && !firstSupports) {
            firstSupports = atRule;
          }
        });

        if (firstSupports) {
          let target = firstSupports;
          let targetParent = firstSupports.parent;
          while (targetParent.type !== 'root') {
            target = targetParent;
            targetParent = targetParent.parent;
          }

          for (const [selector, propMap] of colorMixMap) {
            const alreadyFixed = new Set();
            root.walkRules((rule) => {
              if (rule.selector === selector && !isInSupports(rule)) {
                rule.walkDecls((decl) => {
                  if (decl.value.startsWith('rgba(')) {
                    alreadyFixed.add(decl.prop);
                  }
                });
              }
            });

            const newDecls = [];
            for (const [prop, entry] of propMap) {
              if (!alreadyFixed.has(prop)) {
                newDecls.push({ prop, value: entry.value, important: entry.important });
              }
            }

            if (newDecls.length > 0) {
              const newRule = postcss.rule({ selector });
              for (const decl of newDecls) {
                newRule.append(postcss.decl({
                  prop: decl.prop,
                  value: decl.value,
                  important: decl.important,
                }));
              }
              targetParent.insertBefore(target, newRule);
            }
          }
        }
      }

      // ---- replace inline color-mix ----
      root.walkDecls((decl) => {
        if (!isInSupports(decl) && decl.value.includes('color-mix(')) {
          const resolved = resolveColorMix(decl.value);
          if (resolved !== decl.value) {
            decl.value = resolved;
          }
        }
      });
    },
  };
};

module.exports.postcss = true;
