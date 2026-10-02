/* Red de seguridad visual de las casillas: juega una partida determinista de
   Buscaminas y guarda el estilo CALCULADO (getComputedStyle) de cada casilla y
   de su contenido en todos los estados (oculta, bandera, número, mina,
   explotada, bandera incorrecta, cursor de teclado). Sirve para comprobar que
   un cambio de implementación (p. ej. estilos en línea → clases) se ve igual.
   Uso: npx tsx tests/browser/tileStyles.ts save  <archivo.json>
        npx tsx tests/browser/tileStyles.ts check <archivo.json>   (sale 1 si difiere) */

import { readFileSync, writeFileSync } from 'node:fs';
import { build, preview } from 'vite';
import { chromium } from 'playwright-core';
import type { Page } from 'playwright-core';

const [mode, file] = process.argv.slice(2);
if (!['save', 'check'].includes(mode) || !file) { console.error('uso: tileStyles.ts save|check <archivo.json>'); process.exit(2); }

const SEEDED = `(() => { let a = 7; Math.random = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();`;

const PROPS = ['width', 'height', 'display', 'align-items', 'justify-content', 'padding-top', 'border-top-left-radius',
  'cursor', 'font-family', 'font-weight', 'font-size', 'line-height', 'position', 'z-index', 'outline-style',
  'outline-width', 'outline-color', 'outline-offset', 'background-image', 'background-color', 'border-top-style',
  'border-top-width', 'border-top-color', 'box-shadow', 'transition-property', 'transition-duration', 'color',
  'text-shadow', 'opacity', 'top', 'left', 'right', 'bottom', 'transform', 'filter'];

async function snapshot(page: Page, label: string): Promise<Record<string, unknown>> {
  await page.waitForTimeout(1200); // que terminen las animaciones
  return page.evaluate(`(() => {
    const props = ${JSON.stringify(PROPS)};
    const read = (el) => { const cs = getComputedStyle(el); const o = {}; for (const p of props) o[p] = cs.getPropertyValue(p); return o; };
    const out = {};
    for (const b of document.querySelectorAll('button[data-cell]')) {
      out['${label}:' + b.dataset.cell] = {
        label: b.getAttribute('aria-label'),
        tile: read(b),
        children: [...b.children].map((c) => ({ text: c.textContent, ...read(c) })),
      };
    }
    return out;
  })()`) as Promise<Record<string, unknown>>;
}

const outDir = 'node_modules/.perf-dist';
await build({ configFile: 'vite.config.ts', logLevel: 'error', build: { outDir, emptyOutDir: true } });
const srv = await preview({ configFile: 'vite.config.ts', logLevel: 'error', build: { outDir }, preview: { port: 0 } });
const url = srv.resolvedUrls!.local[0];
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
await page.addInitScript(`localStorage.setItem('buscaminas.difficulty','facil'); localStorage.setItem('buscaminas.audio.music','0'); ${SEEDED}`);
await page.goto(`${url}#/buscaminas`);
await page.getByRole('button', { name: /Solitario/ }).click();
await page.locator('button[data-cell]').first().waitFor();

const all: Record<string, unknown> = {};
Object.assign(all, await snapshot(page, 'inicio'));
await page.locator('button[data-cell="4-4"]').click();
// Dos banderas y el cursor de teclado visible.
const hidden = page.locator('button[aria-label="Casilla oculta"]');
await hidden.nth(0).click({ button: 'right' });
await hidden.nth(3).click({ button: 'right' });
await page.locator('.game-board__grid').focus();
await page.keyboard.press('ArrowRight');
Object.assign(all, await snapshot(page, 'jugando'));
// Perder: revelar ocultas hasta pisar una mina (bandera incorrecta incluida).
for (let i = 0; i < 81; i++) {
  if (await page.locator('.board-shake').count()) break;
  const h = page.locator('button[aria-label="Casilla oculta"]');
  if (!(await h.count())) break;
  await h.nth(0).click();
}
await page.waitForTimeout(3500); // cascada de explosiones
await page.getByRole('button', { name: 'Analizar tablero' }).click().catch(() => {});
Object.assign(all, await snapshot(page, 'perdida'));

await browser.close();
await new Promise<void>((r) => srv.httpServer.close(() => r()));

const states = new Set(Object.values(all).map((v) => (v as { label: string }).label));
if (mode === 'save') {
  writeFileSync(file, JSON.stringify(all, null, 1));
  console.log(`guardadas ${Object.keys(all).length} casillas · estados: ${[...states].join(' | ')}`);
} else {
  const before = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  const diffs: string[] = [];
  for (const k of new Set([...Object.keys(before), ...Object.keys(all)])) {
    const a = JSON.stringify(before[k]);
    const b = JSON.stringify(all[k]);
    if (a !== b) diffs.push(`${k}\n  antes:   ${a}\n  después: ${b}`);
  }
  console.log(`${Object.keys(all).length} casillas comparadas · estados: ${[...states].join(' | ')}`);
  if (diffs.length) { console.log(`\n${diffs.length} DIFERENCIAS (primeras 5):\n${diffs.slice(0, 5).join('\n')}`); process.exit(1); }
  console.log('IDÉNTICO: todas las casillas tienen el mismo estilo calculado');
}
