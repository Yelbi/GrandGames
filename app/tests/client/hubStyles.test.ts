/* La portada (GrandGames) solo descarga sus propias hojas de estilo; la de cada juego llega
   con el juego (carga diferida). Una tarjeta de la portada que use una clase o una animación
   definida en el CSS de un juego se ve SIN estilo hasta que ese juego se abre por primera
   vez: así estaban los botones «Jugar ahora» de Reversi y de 4 en línea. */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../src', import.meta.url));

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full) : [full];
  });
}

/** Lo que se ejecuta al abrir la portada: el arranque, el armazón y todo `menu/`. */
const HUB_FILES = [
  path.join(SRC, 'main.tsx'),
  path.join(SRC, 'App.tsx'),
  ...walk(path.join(SRC, 'menu')).filter((f) => f.endsWith('.tsx')),
];

/** Una hoja de estilo con sus `@import` locales ya resueltos. */
function readCss(file: string): string {
  const css = fs.readFileSync(file, 'utf8');
  const nested = [...css.matchAll(/@import\s+['"](\.[^'"]+\.css)['"]/g)]
    .map((m) => readCss(path.join(path.dirname(file), m[1])));
  return [css, ...nested].join('\n');
}

/** Todo el CSS que importan los archivos de la portada. */
const HUB_CSS = HUB_FILES.flatMap((file) => {
  const code = fs.readFileSync(file, 'utf8');
  return [...code.matchAll(/import\s+['"](\.[^'"]+\.css)['"]/g)]
    .map((m) => readCss(path.join(path.dirname(file), m[1])));
}).join('\n');

const rel = (file: string) => path.relative(SRC, file).replace(/\\/g, '/');

/** Las clases de un archivo: las de `className="a b"` y los resultados posibles de
    `className={cond ? 'a' : 'b'}` (las cadenas que siguen a `?`, `:`, `&&` u `||`). */
function classesIn(code: string): string[] {
  const fixed = [...code.matchAll(/className="([^"]+)"/g)].map((m) => m[1]);
  const computed = [...code.matchAll(/className=\{([^}]*)\}/g)]
    .flatMap((m) => [...m[1].matchAll(/(?:^|[?:]|&&|\|\|)\s*['"`]([^'"`]+)['"`]/g)].map((q) => q[1]));
  return [...fixed, ...computed].flatMap((s) => s.split(/\s+/)).filter((c) => /^[a-zA-Z][\w-]*$/.test(c));
}

describe('portada: no depende del CSS de los juegos', () => {
  it('cada clase que usa la portada está definida en una hoja de estilo de la portada', () => {
    const missing: string[] = [];
    let seen = 0;
    for (const file of HUB_FILES) {
      for (const cls of classesIn(fs.readFileSync(file, 'utf8'))) {
        seen++;
        if (!new RegExp(`\\.${cls}(?![\\w-])`).test(HUB_CSS)) missing.push(`${rel(file)}: .${cls}`);
      }
    }
    expect(seen).toBeGreaterThan(30); // la búsqueda encuentra de verdad las clases
    expect(missing).toEqual([]);
  });

  it('cada animación que usa la portada tiene sus @keyframes en una hoja de estilo de la portada', () => {
    const missing: string[] = [];
    for (const file of HUB_FILES) {
      const code = fs.readFileSync(file, 'utf8');
      for (const line of code.split('\n').filter((l) => /animation\s*:/.test(l))) {
        for (const m of line.matchAll(/['"`]([a-zA-Z][\w-]*) [\d.]+m?s\b/g)) {
          const name = m[1];
          if (!new RegExp(`@keyframes\\s+${name}(?![\\w-])`).test(HUB_CSS)) missing.push(`${rel(file)}: ${name}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
