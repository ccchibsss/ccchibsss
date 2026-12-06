// Guard: embedded offline assets must not grow back through duplicates.
// The single-file app used to inline every font weight three times (18 font
// declarations for 6 files, 1.95 MB of base64) plus Font Awesome aliases.
// Variable fonts make one declaration per subfamily sufficient.
'use strict';
const fs = require('fs');
const assert = require('assert');

/** Minimal CSS rule scanner: {family declaration text, numeric font-weight}. */
function cssRules(css) {
  const out = [];
  const re = /\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const body = m[1];
    const fam = /font-family\s*:\s*([^;]+)/.exec(body);
    if (!fam) continue;
    const w = /font-weight\s*:\s*(\d+)/.exec(body);
    out.push({ family: fam[1], weight: w ? +w[1] : null });
  }
  return out;
}

const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const faces = [...html.matchAll(/@font-face\s*\{[^}]*?\}/g)].map(m => m[0]);
assert(faces.length > 0, 'no @font-face declarations found');

const blob = face => {
  const m = /base64,([A-Za-z0-9+/=]+)/.exec(face);
  assert(m, 'font without inline payload: ' + face.slice(0, 60));
  return m[1];
};
const family = face => {
  const m = /font-family:\s*['"]?([^'";]+)/.exec(face);
  return m[1].trim();
};
const weight = face => {
  const m = /font-weight:\s*([^;]+)/.exec(face);
  return m ? m[1].trim() : '400';
};

// 1. Every inline font payload appears exactly once.
const payloads = faces.map(blob);
const dupes = payloads.filter((p, i) => payloads.indexOf(p) !== i);
assert.strictEqual(dupes.length, 0,
  'duplicate inline font payloads: ' + dupes.length + ' declarations repeat an identical file');

// 2. Total inline font weight stays within the measured budget (0.63 MB today).
const totalBytes = payloads.reduce((n, p) => n + Math.floor(p.length * 3 / 4), 0);
const budget = 800 * 1024;
assert(totalBytes < budget,
  'inline fonts grew to ' + (totalBytes / 1024 / 1024).toFixed(2) + ' MB (budget ' + (budget / 1024 / 1024).toFixed(2) + ' MB)');

// 3. Text families keep their real design range, so bold text is not synthesised.
const RANGE = { Unbounded: [200, 900], 'IBM Plex Sans': [100, 700], 'JetBrains Mono': [400, 800] };
const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n');
const cssWithoutFaces = css.replace(/@font-face\s*\{[^}]*?\}/g, '');
for (const [fam, [lo, hi]] of Object.entries(RANGE)) {
  const declared = faces.filter(f => family(f) === fam);
  assert(declared.length > 0, fam + ' is used but not embedded');
  for (const face of declared) {
    const w = weight(face);
    const span = /^(\d+)\s+(\d+)$/.exec(w);
    if (span) {
      assert.strictEqual(+span[1], lo, fam + ' range starts at ' + span[1] + ', expected ' + lo);
      assert.strictEqual(+span[2], hi, fam + ' range ends at ' + span[2] + ', expected ' + hi);
    } else {
      assert.strictEqual(+w, lo, fam + ' declares a fixed weight ' + w + '; variable range is required');
    }
  }
  // Every weight the CSS asks for must fall inside the declared range.
  const requested = new Set([400]);
  for (const rule of cssRules(cssWithoutFaces)) {
    if (!rule.family.includes(fam)) continue;
    requested.add(rule.weight == null ? 400 : rule.weight);
  }
  for (const w of requested) {
    assert(w >= lo && w <= hi, fam + ' needs weight ' + w + ' outside its declared range ' + lo + '–' + hi);
  }
}

// 4. No stylesheet may reference an icon family that is not embedded.
//    (FA5 aliases and the legacy "FontAwesome" face were removed as duplicates.)
const embeddedIconFamilies = new Set(faces.map(family).filter(f => /Font Awesome/i.test(f)));
for (const used of new Set([...cssWithoutFaces.matchAll(/font-family\s*:\s*["']?(Font[^"';,}]*(?:Awesome|FA)[^"';,}]*)/g)].map(m => m[1].trim()))) {
  if (!/Font Awesome/.test(used)) continue;
  const known = [...embeddedIconFamilies].some(f => used.includes(f) || f.includes(used));
  assert(known, 'stylesheet references icon family "' + used + '" but it is not embedded');
}

console.log(JSON.stringify({
  faces: faces.length,
  inlineFontMB: +(totalBytes / 1024 / 1024).toFixed(3),
  families: [...new Set(faces.map(family))]
}));
console.log('OK: встроенные шрифты без дубликатов, жирности покрыты, иконки не ссылаются на удалённые семейства');
