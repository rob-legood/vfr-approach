import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createServer as createVite } from 'vite';
import { getAirport, loadAirports, saveCircuit, searchAirports, UserError } from './airports.ts';
import { readSettings } from './settings.ts';
import { buildPlanData, createFetcher } from './weather.ts';

const get = createFetcher(), port = Number(process.env.PORT) || readSettings().server.port;
async function api(u: URL): Promise<unknown> {
  if (u.pathname === '/api/settings') return readSettings();
  if (u.pathname === '/api/airports') return searchAirports(u.searchParams.get('q') ?? '', u.searchParams.get('canada') === '1');
  if (u.pathname === '/api/plan') {
    const settings = readSettings(), eta = Number(u.searchParams.get('eta')), now = Date.now();
    if (!Number.isFinite(eta) || eta < now - 5 * 60e3) throw new UserError('The ETA is in the past.');
    if (eta > now + 7 * 86400e3) throw new UserError('The ETA is more than 7 days away.');
    const when = new Date(eta), from = getAirport(u.searchParams.get('from') ?? '', when), to = getAirport(u.searchParams.get('to') ?? '', when);
    if (from.ident === to.ident) throw new UserError('Departure and destination are the same airport.');
    if (to.country !== 'CA') throw new UserError(`${to.ident} is not in Canada. The joining procedure used here is Canadian, so destinations must be Canadian.`);
    if (!to.runways.length) throw new UserError(`${to.ident} has no runway details in OurAirports. Add them to data/airports.json.`);
    return buildPlanData(get, from, to, eta, settings, now);
  }
  throw Object.assign(new Error('Not found'), { status: 404 });
}
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url ?? '/', 'http://localhost');
  if (!u.pathname.startsWith('/api/')) return vite.middlewares(req, res);
  const send = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  try {
    if (req.method === 'POST' && u.pathname === '/api/circuit') {
      // Only this app's own page may change the data file.
      if (req.headers.origin !== `http://${req.headers.host}` || !/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? '')) return send(403, { error: 'Not allowed' });
      let text = '';
      for await (const chunk of req) if ((text += chunk).length > 1000) return send(413, { error: 'Too large' });
      let body; try { body = JSON.parse(text); } catch { throw new UserError('Invalid request.'); }
      return send(200, saveCircuit(body));
    }
    send(200, await api(u));
  }
  catch (e: any) { if (!(e instanceof UserError) && !e.status) console.error(e); send(e instanceof UserError ? 400 : e.status ?? 500, { error: e.message }); }
});
const vite = await createVite({ configFile: false, root: fileURLToPath(new URL('../web', import.meta.url)), appType: 'spa',
  server: { middlewareMode: { server }, hmr: { server }, fs: { allow: [fileURLToPath(new URL('../', import.meta.url))] } }, optimizeDeps: { include: ['leaflet', 'magvar'] } });
console.log(`Loaded ${loadAirports().toLocaleString('en-CA')} airports`);
server.on('error', (e: NodeJS.ErrnoException) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Change server.port in config/settings.json.` : e); process.exit(1); });
server.listen(port, '127.0.0.1', () => console.log(`VFR arrival planner: http://127.0.0.1:${port}`));
