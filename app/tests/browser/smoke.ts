/* Prueba de humo en un navegador real (Edge/Chrome ya instalados; no descarga nada).
   Levanta: servicios simulados (Upstash) + servidor de juego + Vite dev, y juega:
   1) una partida clasificada de Buscaminas en solitario hasta ganar y comprueba que
      el servidor la acepta (verificada por repetición) y aparece en la clasificación;
   2) Buscaminas cooperativo entre dos pestañas (incl. "Salir");
   3) Reversi: dos jugadores en el mismo dispositivo, y un duelo online entre dos
      pestañas en el que uno recarga la página y vuelve a su asiento;
   4) una ronda online de 4 en línea entre dos pestañas: solo el anfitrión empieza y
      "Siguiente ronda" necesita a los dos jugadores.
   Uso: npm run test:browser   (BROWSER=chrome para usar Chrome en vez de Edge) */

import assert from 'node:assert/strict';
import { createServer as createVite } from 'vite';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { startServer } from '../e2e/harness';
import { startMocks } from '../e2e/mocks';
import { winningMoves } from '../helpers';
import { DIFFICULTIES } from '../../shared/types';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const step = (msg: string) => console.log(`  • ${msg}`);

async function newPlayer(browser: Browser, url: string, name: string, hash = ''): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  await ctx.addInitScript((n) => { localStorage.setItem('grandgames.name', n); }, name);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { throw new Error(`[${name}] error en la página: ${e.message}`); });
  await page.goto(url + hash);
  return page;
}

async function soloRanked(browser: Browser, url: string, api: string): Promise<void> {
  const page = await newPlayer(browser, url, 'Navegadora');
  const ticketResp = page.waitForResponse((r) => r.url().includes('/api/solo/ticket'));
  await page.getByRole('button', { name: 'Jugar ahora' }).first().click();
  await page.getByRole('button', { name: /Solitario/ }).click();
  const { seed } = (await (await ticketResp).json()) as { seed: number };
  step(`ticket recibido (semilla ${seed})`);

  const plan = winningMoves(DIFFICULTIES.facil, seed, 0);
  for (let i = 0; i < plan.length; i++) {
    const [, r, c] = plan[i];
    // El servidor rechaza tiempos por debajo de 1 s en Fácil: espera antes del último clic.
    if (i === plan.length - 1) await sleep(1_200);
    await page.locator(`button[data-cell="${r}-${c}"]`).click();
  }
  step(`${plan.length} clics jugados`);

  await page.getByText(/Puesto #1 en la clasificación global/).waitFor({ timeout: 10_000 });
  step('el diálogo muestra "¡Puesto #1 en la clasificación global!"');

  const top = await (await fetch(`${api}/api/leaderboard?difficulty=facil`)).json() as { entries: Array<{ name: string; timeMs: number }> };
  const mine = top.entries.find((e) => e.name === 'Navegadora');
  assert.ok(mine, 'la partida debería estar en la clasificación');
  assert.ok(mine.timeMs >= 1_000, `tiempo registrado: ${mine.timeMs}`);
  step(`clasificación global: Navegadora · ${mine.timeMs} ms`);

  await page.goBack();
  await page.getByRole('heading', { name: /Elige tu/ }).waitFor();
  step('el botón "atrás" del navegador vuelve al menú de juegos');
  await page.context().close();
}

async function cuatroOnline(browser: Browser, url: string): Promise<void> {
  const ana = await newPlayer(browser, url, 'Ana');
  await ana.getByRole('button', { name: 'Jugar ahora' }).nth(2).click();
  await ana.getByRole('button', { name: 'Buscar duelo' }).click();
  await ana.getByText('Código de la sala').waitFor();
  const code = (await ana.locator('span', { hasText: /^[A-Z0-9]{5}$/ }).first().textContent())!.trim();
  step(`sala de Ana: ${code}`);

  // Beto entra con el ENLACE DE INVITACIÓN: aterriza directamente en la sala.
  const beto = await newPlayer(browser, url, 'Beto', `#/cuatro?sala=${code}`);
  await beto.getByText('Ana').first().waitFor();
  assert.equal(new URL(beto.url()).hash, '#/cuatro', 'la invitación usada se quita de la URL');
  step('Beto abre el enlace de invitación y entra directo en la sala de Ana');

  await ana.getByRole('button', { name: 'Marcar listo' }).click();
  await beto.getByRole('button', { name: 'Marcar listo' }).click();
  const betoStart = beto.getByRole('button', { name: 'El anfitrión empieza la partida' });
  await betoStart.waitFor();
  assert.equal(await betoStart.isDisabled(), true, 'el invitado no debe poder empezar');
  step('Beto (invitado) ve "El anfitrión empieza la partida" deshabilitado');

  await ana.getByRole('button', { name: 'Empezar partida' }).click();
  // Espera a que ESTA pestaña ya haya recibido la jugada anterior (n fichas en
  // el tablero) y sea su turno. Esperar solo "¡Tu turno!" podía coincidir con
  // el texto viejo de antes de que llegase la actualización del servidor.
  const myTurnWith = (p: Page, n: number) => p.waitForFunction(
    `document.querySelectorAll('div[style*="c4-drop"]').length === ${n} && document.body.innerText.includes('¡Tu turno!')`,
  );
  // Ana (rojas) gana la ronda en la columna 1; Beto juega en la 2.
  for (let i = 0; i < 4; i++) {
    await myTurnWith(ana, 2 * i);
    await ana.keyboard.press('1');
    if (i < 3) {
      await myTurnWith(beto, 2 * i + 1);
      await beto.keyboard.press('2');
    }
  }
  await ana.getByText('Ronda ganada').waitFor();
  await beto.getByText('Ronda perdida').waitFor();
  step('ronda 1: Ana gana');

  await ana.getByRole('button', { name: /^Siguiente ronda/ }).click();
  await ana.getByRole('button', { name: /Esperando a Beto/ }).waitFor();
  await beto.getByText('Ana ya está listo.', { exact: false }).waitFor();
  assert.equal(await ana.getByText('Ronda ganada').isVisible(), true, 'un solo voto no debe avanzar la ronda');
  step('Ana vota → espera a Beto; la ronda NO avanza sola');

  await beto.getByRole('button', { name: /^Siguiente ronda/ }).click();
  await ana.getByText('Ronda ganada').waitFor({ state: 'hidden' });
  await beto.getByText('¡Tu turno!').waitFor(); // en la ronda 2 empiezan las amarillas
  step('con los dos votos empieza la ronda 2 (y empieza Beto)');

  await ana.context().close();
  await beto.context().close();
}

async function buscaminasCoop(browser: Browser, url: string): Promise<void> {
  const ana = await newPlayer(browser, url, 'Ana');
  const beto = await newPlayer(browser, url, 'Beto');
  for (const p of [ana, beto]) await p.getByRole('button', { name: 'Jugar ahora' }).first().click();

  await ana.getByRole('button', { name: /Cooperativo/ }).click();
  const codeBtn = ana.getByTitle('Copiar enlace de invitación');
  await codeBtn.waitFor();
  const code = (await codeBtn.textContent())!.trim();
  step(`sala cooperativa: ${code}`);

  await codeBtn.click();
  await ana.getByText('¡Enlace copiado!').waitFor();
  const link = await ana.evaluate('navigator.clipboard.readText()');
  assert.equal(link, `${url}#/buscaminas?sala=${code}`);
  step(`"copiar" deja en el portapapeles el enlace de invitación (${link})`);

  // Beto se une tecleando el código (el enlace se prueba en 4 en línea).
  await beto.getByPlaceholder('XXXXX').fill(code);
  await beto.getByRole('button', { name: 'Unirse' }).click();
  for (const p of [ana, beto]) await p.getByRole('button', { name: /Marcar listo/ }).click();
  await ana.getByRole('button', { name: 'Empezar partida' }).click();

  await ana.locator('button[data-cell="4-4"]').click();
  // El tablero es compartido: Beto ve lo que abrió Ana.
  await beto.locator('button[data-cell="4-4"]:not([aria-label="Casilla oculta"])').waitFor();
  step('Ana revela y Beto ve la misma casilla abierta');

  await beto.getByRole('button', { name: 'Salir de la sala' }).click();
  await ana.getByText('El otro jugador salió de la sala.').waitFor({ timeout: 3_000 });
  step('Beto sale: Ana recibe el aviso al instante (sin esperar los 45 s de gracia)');

  await ana.context().close();
  await beto.context().close();
}

async function reversiOnline(browser: Browser, url: string): Promise<void> {
  const ana = await newPlayer(browser, url, 'Ana');
  const beto = await newPlayer(browser, url, 'Beto');
  for (const p of [ana, beto]) {
    await p.getByRole('button', { name: 'Jugar ahora' }).nth(1).click();
    await p.getByRole('button', { name: /Competitivo/ }).click();
  }
  await ana.getByRole('button', { name: 'Crear sala' }).click();
  const codeEl = ana.locator('span', { hasText: /^[A-Z0-9]{5}$/ }).first();
  await codeEl.waitFor();
  const code = (await codeEl.textContent())!.trim();
  step(`sala de reversi: ${code}`);

  await beto.getByPlaceholder('CÓDIGO').fill(code);
  await beto.getByRole('button', { name: 'Unirse' }).click();
  for (const p of [ana, beto]) await p.getByRole('button', { name: /Estoy listo/ }).click();
  await ana.getByRole('button', { name: 'Comenzar duelo' }).click();

  const myMove = (p: Page) => p.locator('.rv-cell--valid[aria-disabled="false"]').first();
  await myMove(ana).click();
  await myMove(beto).waitFor();
  step('Ana (negras) juega y le toca a Beto');

  // Recargar la página a mitad del duelo no es abandonarlo: Beto vuelve a su asiento.
  await beto.reload();
  await myMove(beto).waitFor({ timeout: 10_000 });
  assert.equal(await beto.getByText('Elige tu desafío').count(), 0, 'tras recargar no debe caer en el menú');
  await myMove(beto).click();
  await myMove(ana).waitFor();
  step('Beto recarga la página, vuelve directo al duelo y juega; le toca a Ana');

  await ana.getByRole('button', { name: /Menú/ }).click();
  await ana.getByRole('button', { name: 'Abandonar duelo' }).click();
  await ana.getByText('Abandonaste el duelo.').waitFor();
  await beto.getByText('Tu rival abandonó el duelo.').waitFor();
  step('Ana abandona: cada uno lee el resultado desde su lado');

  await ana.context().close();
  await beto.context().close();
}

async function reversiLocal(browser: Browser, url: string): Promise<void> {
  const page = await newPlayer(browser, url, 'Ana');
  await page.getByRole('button', { name: 'Jugar ahora' }).nth(1).click();
  await page.getByRole('button', { name: /Local/ }).click();
  await page.getByRole('button', { name: 'Comenzar partida' }).click();
  await page.getByText('2 JUGADORES · LOCAL').waitFor();
  assert.equal(await page.title(), 'GrandGames · Reversi');

  await page.locator('.rv-cell--valid').first().click();
  await page.getByText('Turno de las blancas').waitFor();
  await sleep(2_500); // un bot ya habría contestado
  assert.equal(await page.getByText('Jugada 1', { exact: true }).isVisible(), true, 'en local no juega ningún bot');
  step('las negras juegan y nadie mueve por las blancas');

  await page.locator('.rv-cell--valid').first().click();
  await page.getByText('Jugada 2', { exact: true }).waitFor();
  await page.getByText('Turno de las negras').waitFor();
  step('las blancas juegan en el mismo dispositivo y el turno vuelve a las negras');

  await page.getByRole('button', { name: /Pausa/ }).click();
  await page.getByRole('button', { name: 'Abandonar' }).click();
  await page.getByRole('dialog', { name: 'Ganan las blancas' }).waitFor();
  step('abandonan las negras: el resultado nombra al color ganador');
  await page.context().close();
}

async function main(): Promise<void> {
  const mocks = await startMocks();
  const game = await startServer({
    UPSTASH_REDIS_REST_URL: mocks.upstashUrl,
    UPSTASH_REDIS_REST_TOKEN: 'test-token',
    SERVER_SECRET: 'secreto-de-la-prueba-de-navegador-0123',
    RATE_LIMIT_PER_MIN: '1000',
  });
  const vite = await createVite({
    configFile: 'vite.config.ts',
    logLevel: 'error',
    server: {
      port: 0,
      strictPort: false,
      proxy: {
        '/ws': { target: `ws://127.0.0.1:${game.port}`, ws: true, rewriteWsOrigin: true },
        '/api': { target: game.http, changeOrigin: true },
      },
    },
  });
  await vite.listen();
  const url = vite.resolvedUrls!.local[0];
  const browser = await chromium.launch({ channel: process.env.BROWSER === 'chrome' ? 'chrome' : 'msedge', headless: true });

  let failed = false;
  try {
    console.log('Buscaminas · solitario clasificado');
    await soloRanked(browser, url, game.http);
    console.log('Buscaminas · cooperativo');
    await buscaminasCoop(browser, url);
    console.log('Reversi · dos jugadores en el mismo dispositivo');
    await reversiLocal(browser, url);
    console.log('Reversi · online');
    await reversiOnline(browser, url);
    console.log('4 en línea · online');
    await cuatroOnline(browser, url);
    console.log('\nOK: prueba de navegador superada');
  } catch (e) {
    failed = true;
    console.error('\nFALLO:', e);
  } finally {
    await browser.close();
    await vite.close();
    await game.stop();
    await mocks.stop();
  }
  process.exit(failed ? 1 : 0);
}

void main();
