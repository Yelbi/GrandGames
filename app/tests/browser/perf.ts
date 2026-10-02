/* Medidor de fluidez de Buscaminas en un navegador real (Edge/Chrome instalado).
   Juega en solitario y mide, con la CPU ralentizada (CPU=4 por defecto, un
   portátil modesto):
   - latencia de cada interacción hasta el siguiente pintado (Event Timing, como INP),
   - tareas largas (>50 ms) del hilo principal,
   - fotogramas: p95 y cuántos superan 33 ms (tirones visibles),
   - desglose del hilo principal por fase (JS, estilos, layout, pintado…) con la traza de Chrome.
   Uso:  npx tsx tests/browser/perf.ts [dev|prod] [facil|medio|dificil]   (por defecto: prod dificil)
         PROFILE=1 → además, perfil de CPU (build sin minificar) con las funciones más costosas. */

import { build, createServer as createVite, preview } from 'vite';
import { chromium } from 'playwright-core';
import type { CDPSession, Page } from 'playwright-core';

const MODE = (process.argv[2] ?? 'prod') as 'dev' | 'prod';
const DIFF = process.argv[3] ?? 'dificil';
const CPU = Number(process.env.CPU ?? 4);
const PROFILE = !!process.env.PROFILE;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Se inyecta en la página antes de que cargue la app.
const PROBE = `
  // Azar determinista: mismo tablero en cada ejecución (comparaciones justas).
  (() => { let a = 42; Math.random = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  window.__perf = { events: [], longtasks: [], frames: [] };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.events.push({
      name: e.name, dur: e.duration,
      // Desglose: espera antes de procesar · manejadores JS · hasta el pintado.
      input: e.processingStart - e.startTime,
      handlers: e.processingEnd - e.processingStart,
      present: e.startTime + e.duration - e.processingEnd,
    }); })
    .observe({ type: 'event', durationThreshold: 16, buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__perf.longtasks.push(e.duration); })
    .observe({ type: 'longtask', buffered: true });
  let last = performance.now();
  const loop = (t) => { window.__perf.frames.push(t - last); last = t; requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  // Posiciones y estado de las casillas en UNA llamada (sin locators que ensucien la medida).
  window.__cells = () => [...document.querySelectorAll('button[data-cell]')].map((b) => {
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, hidden: b.getAttribute('aria-label') === 'Casilla oculta' };
  });
`;

interface Perf { events: Array<{ name: string; dur: number; input: number; handlers: number; present: number }>; longtasks: number[]; frames: number[] }
interface Cell { x: number; y: number; hidden: boolean }

const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const take = (page: Page) => page.evaluate('(() => { const p = window.__perf; window.__perf = { events: [], longtasks: [], frames: [] }; return p; })()') as Promise<Perf>;
const cells = (page: Page) => page.evaluate('window.__cells()') as Promise<Cell[]>;

/* ---- Traza del hilo principal: tiempo por fase ---- */
const PHASES: Record<string, string> = {
  FunctionCall: 'js', EventDispatch: 'js', TimerFire: 'js', FireAnimationFrame: 'js', 'V8.Execute': 'js',
  UpdateLayoutTree: 'estilos', RecalculateStyles: 'estilos',
  Layout: 'layout', PrePaint: 'pintado', Paint: 'pintado', PaintImage: 'pintado',
  Layerize: 'composición', UpdateLayer: 'composición', CompositeLayers: 'composición', Commit: 'composición',
};

async function traced<T>(cdp: CDPSession, fn: () => Promise<T>): Promise<{ result: T; phases: Record<string, number> }> {
  const events: Array<{ name: string; ph: string; ts: number; dur?: number; tid: number; pid: number; args?: { name?: string } }> = [];
  const onData = (d: { value: typeof events }) => { events.push(...d.value); };
  cdp.on('Tracing.dataCollected', onData as never);
  const cats = ['devtools.timeline', 'disabled-by-default-devtools.timeline'];
  if (process.env.INVALIDATIONS) cats.push('disabled-by-default-devtools.timeline.invalidationTracking');
  await cdp.send('Tracing.start', { categories: cats.join(','), transferMode: 'ReportEvents' });
  const result = await fn();
  const done = new Promise<void>((r) => cdp.once('Tracing.tracingComplete', () => r()));
  await cdp.send('Tracing.end');
  await done;
  cdp.off('Tracing.dataCollected', onData as never);
  // Solo el hilo principal del renderer, y solo eventos de primer nivel por fase.
  const main = events.find((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain');
  const phases: Record<string, number> = {};
  const layouts: Array<{ dirty: number; total: number; ms: number }> = [];
  // Only the OUTERMOST event of each phase counts (a FunctionCall inside an
  // EventDispatch is the same time, not extra).
  const mainEvents = events
    .filter((e) => main && e.tid === main.tid && e.pid === main.pid && e.ph === 'X' && e.dur)
    .sort((a, b) => a.ts - b.ts);
  const open: Array<{ end: number; phase: string | undefined }> = [];
  for (const e of mainEvents) {
    while (open.length && open[open.length - 1].end <= e.ts) open.pop();
    const phase = PHASES[e.name];
    if (phase && !open.some((o) => o.phase === phase)) phases[phase] = (phases[phase] ?? 0) + e.dur! / 1000;
    open.push({ end: e.ts + e.dur!, phase });
    if (e.name === 'Layout') {
      const b = (e.args as { beginData?: { dirtyObjects?: number; totalObjects?: number } } | undefined)?.beginData;
      layouts.push({ dirty: b?.dirtyObjects ?? 0, total: b?.totalObjects ?? 0, ms: e.dur! / 1000 });
    }
  }
  // GPU process main thread (raster + compositing on the GPU): top-level tasks only.
  const gpuMain = events.find((e) => e.name === 'thread_name' && e.args?.name === 'CrGpuMain');
  if (gpuMain) {
    phases.gpu = events
      .filter((e) => e.pid === gpuMain.pid && e.tid === gpuMain.tid && e.ph === 'X' && e.name === 'RunTask' && e.dur)
      .reduce((s, e) => s + e.dur! / 1000, 0);
  }
  if (process.env.THREADS) {
    // Busiest work OUTSIDE the renderer main thread (raster workers, compositor, GPU).
    const threadName = new Map<string, string>();
    for (const e of events) if (e.name === 'thread_name') threadName.set(`${e.pid}:${e.tid}`, e.args?.name ?? '?');
    const busy = new Map<string, number>();
    for (const e of events) {
      if (e.ph !== 'X' || !e.dur || (main && e.tid === main.tid && e.pid === main.pid)) continue;
      const t = (threadName.get(`${e.pid}:${e.tid}`) ?? '?').replace(/\d+$/, '');
      const key = `${t} · ${e.name}`;
      busy.set(key, (busy.get(key) ?? 0) + e.dur / 1000);
    }
    console.log([...busy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, ms]) => `      ${ms.toFixed(0).padStart(6)} ms  ${k}`).join('\n'));
  }
  if (process.env.STYLES) {
    // The longest style recalculations and how many elements each touched.
    const recalcs = mainEvents
      .filter((e) => e.name === 'UpdateLayoutTree')
      .sort((a, b) => b.dur! - a.dur!)
      .slice(0, 5)
      .map((e) => `${(e.dur! / 1000).toFixed(0)} ms/${(e.args as { elementCount?: number } | undefined)?.elementCount ?? '?'} elementos`);
    console.log(`      recálculos de estilo más largos: ${recalcs.join(' · ')}`);
  }
  if (process.env.INVALIDATIONS) {
    // Why layout was invalidated, and on which elements (top reasons).
    const why = new Map<string, number>();
    for (const e of events) {
      if (e.name !== 'LayoutInvalidationTracking' && e.name !== 'StyleRecalcInvalidationTracking') continue;
      const d = (e.args as { data?: { reason?: string; nodeName?: string } } | undefined)?.data;
      const key = `${e.name === 'LayoutInvalidationTracking' ? 'layout' : 'estilo'} · ${d?.reason ?? '?'} · ${(d?.nodeName ?? '?').slice(0, 60)}`;
      why.set(key, (why.get(key) ?? 0) + 1);
    }
    console.log([...why.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `      ${String(n).padStart(4)} × ${k}`).join('\n'));
  }
  if (process.env.LAYOUT && layouts.length) {
    const big = layouts.filter((l) => l.ms > 2);
    phases.__layouts = layouts.length;
    phases.__big = big.length;
    phases.__dirty = q(big.map((l) => l.dirty), 0.5);
    phases.__total = q(big.map((l) => l.total), 0.5);
  }
  return { result, phases };
}

async function printProfile(cdp: CDPSession): Promise<void> {
  const { profile } = await cdp.send('Profiler.stop') as { profile: { nodes: Array<{ id: number; parent?: number; children?: number[]; callFrame: { functionName: string; url: string; lineNumber: number } }>; samples?: number[]; timeDeltas?: number[] } };
  const self = new Map<string, number>();
  const byId = new Map(profile.nodes.map((nd) => [nd.id, nd]));
  const deltas = profile.timeDeltas ?? [];
  (profile.samples ?? []).forEach((id, i) => {
    const f = byId.get(id)!.callFrame;
    const key = `${f.functionName || '(anónima)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + (deltas[i] ?? 0) / 1000);
  });
  console.log('\n   Funciones con más tiempo propio (ms):');
  [...self.entries()].filter(([k]) => !k.startsWith('(idle)') && !k.startsWith('(program)'))
    .sort((a, b) => b[1] - a[1]).slice(0, 16)
    .forEach(([k, ms]) => console.log(`   ${ms.toFixed(0).padStart(6)}  ${k}`));
}

function report(label: string, p: Perf, phases: Record<string, number>): void {
  const inter = p.events.filter((e) => ['pointerdown', 'pointerup', 'click', 'contextmenu', 'mousedown', 'mouseup'].includes(e.name));
  const durs = inter.map((e) => e.dur);
  const frames = p.frames.filter((f) => f < 1000);
  const ph = ['js', 'estilos', 'layout', 'pintado', 'composición'].map((k) => `${k} ${Math.round(phases[k] ?? 0)}`).join(' · ')
    + ` | GPU ${Math.round(phases.gpu ?? 0)}`;
  console.log(
    `${label.padEnd(30)} clic p50 ${q(durs, 0.5).toFixed(0).padStart(4)} · máx ${Math.max(0, ...durs).toFixed(0).padStart(4)} ms`
    + ` | largas ${String(p.longtasks.length).padStart(2)} (máx ${Math.max(0, ...p.longtasks).toFixed(0).padStart(3)})`
    + ` | fotog. p95 ${q(frames, 0.95).toFixed(0).padStart(3)} · >33ms ${frames.filter((f) => f > 33).length}/${frames.length}`
    + `\n${''.padEnd(30)} hilo principal (ms): ${ph}`,
  );
  const worst = inter.sort((a, b) => b.dur - a.dur)[0];
  if (worst && worst.dur > 50) {
    console.log(`${''.padEnd(30)} peor clic (${worst.name}) ${worst.dur.toFixed(0)} ms = espera ${worst.input.toFixed(0)} + JS ${worst.handlers.toFixed(0)} + hasta pintar ${worst.present.toFixed(0)}`);
  }
  if (phases.__layouts) {
    console.log(`${''.padEnd(30)} layouts ${phases.__layouts} · >2 ms: ${phases.__big} · objetos recalculados (mediana) ${phases.__dirty} de ${phases.__total}`);
  }
}

/** Modo Infinito: apertura, arrastrar el mapa y banderas. */
async function infiniteScenario(page: Page, cdp: CDPSession): Promise<void> {
  await page.getByRole('button', { name: /Infinito/ }).click();
  await page.locator('button[data-cell]').first().waitFor();
  await sleep(800);
  const box = (await page.locator('.inf-viewport').boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  console.log(`\nBuscaminas infinito (${(await cells(page)).length} casillas visibles) · CPU ×${CPU}\n`);
  await take(page);

  const step = async (label: string, fn: () => Promise<void>) => {
    const { phases } = await traced(cdp, fn);
    report(label, await take(page), phases);
  };
  await step('1. primer clic (apertura)', async () => { await page.mouse.click(cx, cy); await sleep(1200); });
  await step('2. arrastrar el mapa', async () => {
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 60; i++) { await page.mouse.move(cx - i * 6, cy - i * 3); await sleep(16); }
    await page.mouse.up();
    await sleep(300);
  });
  await step('3. 20 banderas seguidas', async () => {
    const hidden = (await cells(page)).filter((c) => c.hidden);
    for (let i = 0; i < 20 && i * 7 < hidden.length; i++) {
      await page.mouse.click(hidden[i * 7].x, hidden[i * 7].y, { button: 'right' });
      await sleep(90);
    }
    await sleep(600);
  });
}

async function main(): Promise<void> {
  let url: string;
  let close: () => Promise<void>;
  if (MODE === 'dev') {
    const vite = await createVite({ configFile: 'vite.config.ts', logLevel: 'error', server: { port: 0 } });
    await vite.listen();
    url = vite.resolvedUrls!.local[0];
    close = () => vite.close();
  } else {
    const outDir = 'node_modules/.perf-dist';
    await build({ configFile: 'vite.config.ts', logLevel: 'error', build: { outDir, emptyOutDir: true, minify: !PROFILE } });
    const srv = await preview({ configFile: 'vite.config.ts', logLevel: 'error', build: { outDir }, preview: { port: 0 } });
    url = srv.resolvedUrls!.local[0];
    close = () => new Promise((r) => srv.httpServer.close(() => r()));
  }

  const browser = await chromium.launch({ channel: process.env.BROWSER === 'chrome' ? 'chrome' : 'msedge', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.addInitScript(`localStorage.setItem('buscaminas.difficulty', '${DIFF}'); localStorage.setItem('buscaminas.audio.music', '0');`);
  await ctx.addInitScript(PROBE);
  // EXTRA_CSS='…' prueba una variante de estilos sin tocar la app.
  if (process.env.EXTRA_CSS) {
    await ctx.addInitScript(`document.addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style'); s.textContent = ${JSON.stringify(process.env.EXTRA_CSS)}; document.head.appendChild(s);
    });`);
  }
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });

  await page.goto(`${url}#/buscaminas`);
  if (DIFF === 'infinito') {
    await infiniteScenario(page, cdp);
    await browser.close();
    await close();
    return;
  }
  await page.getByRole('button', { name: /Solitario/ }).click();
  await page.locator('button[data-cell]').first().waitFor();
  const all = await cells(page);
  const side = Math.round(Math.sqrt(all.length));
  console.log(`\nBuscaminas ${DIFF} (${all.length} casillas) · build ${MODE} · CPU ×${CPU}\n`);
  await sleep(800);
  await take(page);

  // PROFILE=1 perfila todo; PROFILE=2 (por ejemplo) solo la fase 2.
  const profileStep = Number(process.env.PROFILE) > 1 ? Number(process.env.PROFILE) : 0;
  if (PROFILE) await cdp.send('Profiler.enable');
  if (PROFILE && !profileStep) await cdp.send('Profiler.start');
  let stepNo = 0;

  const step = async (label: string, fn: () => Promise<void>) => {
    stepNo++;
    if (profileStep === stepNo) await cdp.send('Profiler.start');
    const { phases } = await traced(cdp, fn);
    if (profileStep === stepNo) { await printProfile(cdp); }
    report(label, await take(page), phases);
  };

  // 1) Primer clic en el centro: abre una zona grande (flood + animación en cascada).
  await step('1. primer clic (apertura)', async () => {
    const c = all[Math.floor(side / 2) * side + Math.floor(side / 2)];
    await page.mouse.click(c.x, c.y);
    await sleep(1500);
  });

  // 2) Banderas rápidas: 20 clics derechos seguidos sobre casillas ocultas.
  await step('2. 20 banderas seguidas', async () => {
    const hidden = (await cells(page)).filter((c) => c.hidden);
    for (let i = 0; i < 20 && i * 5 < hidden.length; i++) {
      await page.mouse.click(hidden[i * 5].x, hidden[i * 5].y, { button: 'right' });
      await sleep(90);
    }
    await sleep(800);
  });

  // 3) Pasar el ratón por encima del tablero (hover).
  await step('3. ratón sobre el tablero', async () => {
    const a = all[0];
    const b = all[all.length - 1];
    for (let i = 0; i <= 40; i++) {
      await page.mouse.move(a.x + ((b.x - a.x) * i) / 40, a.y + ((b.y - a.y) * i) / 40);
      await sleep(16);
    }
    await sleep(300);
  });

  // 4) Reposo con el reloj corriendo.
  await step('4. reposo 2 s (reloj)', async () => { await sleep(2000); });

  // 5) Revelar casillas hasta pisar una mina → cascada de explosiones.
  await step('5. clics hasta perder', async () => {
    for (let i = 0; i < 60; i++) {
      const hidden = (await cells(page)).filter((c) => c.hidden);
      if (!hidden.length) break;
      const c = hidden[(i * 13) % hidden.length];
      await page.mouse.click(c.x, c.y);
      await sleep(120);
      if (await page.evaluate('!!document.querySelector(".board-shake, .board-win")')) break;
    }
    await sleep(2600);
  });

  if (PROFILE && !profileStep) await printProfile(cdp);

  await browser.close();
  await close();
}

void main().catch((e) => { console.error(e); process.exit(1); });
