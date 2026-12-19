// Builds client/src/dark.css from client/src/styles.css: the dark screen for the dark themes (Z8 My display).
// Every rule of styles.css that sets a colour is copied under `.theme-dark`, with each fixed colour turned
// to its dark-screen partner (same hue, lightness turned over: white boxes become dark, dark text becomes
// light). Colours given as var(--...) are copied as they are, so the order of the rules stays the same.
// Prints (they open outside the screen frame) and the eye drawing (stays white) are left alone.
//
// Run after any colour change in styles.css:   node client/tools/build-dark-css.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '../src/styles.css');
const out = join(here, '../src/dark.css');

const COLOUR_PROPS = /^(color|background|background-color|border|border-(top|right|bottom|left)|border-(top|right|bottom|left)-color|border-color|outline|outline-color|box-shadow|fill|stroke|text-decoration-color|caret-color)$/;
const SKIP_SELECTOR = /(^|[\s,])(:root|html|body)\b|\.paper|\.lh\b|\.lh-|\.ptable|\.psec|\.pline|\.pfoot|\.sign\b|\.ptitle|\.pt-line|\.pby|\.pl\b|\.rx\b|svg\.diagram|\.pdiagrams|\.print-tools|\.palert/;

function hexToHsl(hex) {
  let h = hex.slice(1);
  if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
  const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let s = 0;
  let hue = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    hue = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hue *= 60;
  }
  return { h: hue, s, l, a };
}

/** The dark-screen partner of a colour. */
function darkOf(hex) {
  const { h, s, l, a } = hexToHsl(hex);
  const l2 = 1 - l * 0.86;
  const s2 = l > 0.85 ? s * 0.5 : s * 0.9;
  const f = (n) => Math.round(n * 1000) / 10;
  return a < 1 ? `hsl(${Math.round(h)} ${f(s2)}% ${f(l2)}% / ${Math.round(a * 100) / 100})` : `hsl(${Math.round(h)} ${f(s2)}% ${f(l2)}%)`;
}

const mapValue = (v) => v.replace(/#[0-9a-fA-F]{3,8}\b/g, (m) => ([4, 5, 7, 9].includes(m.length) ? darkOf(m) : m)).replace(/\bwhite\b/g, darkOf('#fff')).replace(/\bblack\b/g, darkOf('#000'));

// ---- a small CSS reader: comments out, then rules and @media blocks (styles.css has nothing else)
const css = readFileSync(src, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function rules(text) {
  const found = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const head = text.slice(i, open).trim();
    if (head.startsWith('@')) {
      let depth = 1;
      let j = open + 1;
      while (j < text.length && depth) {
        if (text[j] === '{') depth++;
        else if (text[j] === '}') depth--;
        j++;
      }
      found.push({ at: head, inner: rules(text.slice(open + 1, j - 1)) });
      i = j;
    } else {
      const close = text.indexOf('}', open);
      found.push({ sel: head, body: text.slice(open + 1, close) });
      i = close + 1;
    }
  }
  return found;
}

function emit(list) {
  const lines = [];
  for (const r of list) {
    if (r.at) {
      if (/print/.test(r.at) || !r.at.startsWith('@media')) continue;
      const inner = emit(r.inner);
      if (inner.length) lines.push(`${r.at} {`, ...inner.map((l) => `  ${l}`), '}');
      continue;
    }
    if (SKIP_SELECTOR.test(r.sel)) continue;
    const decls = r.body
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const k = d.indexOf(':');
        return [d.slice(0, k).trim(), d.slice(k + 1).trim()];
      })
      .filter(([p]) => COLOUR_PROPS.test(p));
    if (!decls.length) continue;
    const sel = r.sel
      .split(',')
      .map((s) => `.theme-dark ${s.trim()}`)
      .join(', ');
    lines.push(`${sel} { ${decls.map(([p, v]) => `${p}: ${mapValue(v)};`).join(' ')} }`);
  }
  return lines;
}

const body = emit(rules(css));
writeFileSync(
  out,
  `/* Made by client/tools/build-dark-css.mjs from styles.css: do not edit by hand, run the script again. */\n${body.join('\n')}\n`,
);
console.log(`dark.css: ${body.length} lines`);
