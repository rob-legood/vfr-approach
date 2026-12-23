import '@fontsource/b612/400.css'; import '@fontsource/b612/700.css'; import 'leaflet/dist/leaflet.css'; import './style.css';
import type { Observation, PlanData, Settings, Wind } from '../shared/types.ts';
import { AIM_CITATION } from '../shared/circuit.ts';
import { compass16, formatHeading, bearingTrueDeg } from '../shared/geo.ts';
import { formatVariation } from '../shared/magnetic.ts';
import { buildReport, type Report } from '../shared/report.ts';
import type { Assessment, EndEvaluation } from '../shared/runway.ts';
import { createMaps, draw, type Maps } from './map.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const inp = (id: string) => $<HTMLInputElement>(id);
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const ft = (n: number) => Math.round(n).toLocaleString('en-CA');
let data: PlanData | null = null, manual: Wind | null = null, picked: string | null = null, maps: Maps | null = null, seq = 0, cruiseFt = 4500, drawn = '';

const windText = (w: Wind) => w.speedKt === 0 && !w.gustKt ? 'Calm' : `${w.directionTrueDeg === 'VRB' ? 'Variable' : `${formatHeading(w.directionTrueDeg)}° true`}, ${Math.round(w.speedKt)} kt${w.gustKt ? ` gusting ${Math.round(w.gustKt)}` : ''}`;
const z = (ms: number) => new Date(ms).toISOString().slice(11, 16) + 'Z';
const local = (ms: number) => new Date(ms).toLocaleString('en-CA', { hour: '2-digit', minute: '2-digit', hour12: false, ...(new Date(ms).toDateString() === new Date().toDateString() ? {} : { weekday: 'short', day: 'numeric', month: 'short' }) });
const localInput = (ms: number) => { const d = new Date(ms); return new Date(ms - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); };
const age = (ms: number) => { const m = Math.max(0, Math.round((Date.now() - ms) / 60e3)); return m < 120 ? `${m} minutes old` : `${Math.floor(m / 60)} h ${m % 60} min old`; };

async function api<T>(path: string): Promise<T> {
  const r = await fetch(path), j = await r.json();
  if (!r.ok) throw new Error(j.error ?? `Error ${r.status}`);
  return j;
}
async function plan(quiet = false) {
  const mine = ++seq, eta = quiet && data ? data.etaMs : new Date(inp('eta').value).getTime(), status = $('status');
  if (!Number.isFinite(eta)) return;
  if (!quiet) { cruiseFt = Number(inp('cruise').value); status.className = 'band status'; status.textContent = 'Getting wind and weather…'; $<HTMLButtonElement>('go').disabled = true; }
  try {
    const code = (id: string) => encodeURIComponent(inp(id).value.trim().split(' ')[0]);
    const d = await api<PlanData>(`/api/plan?from=${quiet && data ? data.from.ident : code('from')}&to=${quiet && data ? data.to.ident : code('to')}&eta=${eta}`);
    if (mine !== seq) return;
    if (!quiet) { picked = null; drawn = ''; }
    data = d; $('report').hidden = false; status.className = 'band status'; render();
    try { localStorage.setItem('last', JSON.stringify({ from: d.from.ident, to: d.to.ident, cruise: cruiseFt })); } catch { /* storage unavailable */ }
  } catch (e) {
    if (mine !== seq) return;
    status.className = 'band status bad';
    if (quiet) status.textContent = `Could not refresh: ${(e as Error).message}. Showing data fetched ${data ? z(data.fetchedAtMs) : ''}.`;
    else { status.textContent = (e as Error).message; $('report').hidden = true; data = null; }
  } finally { if (mine === seq || !quiet) $<HTMLButtonElement>('go').disabled = false; }
}
const numBox = (a: Assessment | null, label: string) => `<div class="num ${a?.end ? '' : 'none'}">${esc(a?.end ?? (a ? 'None' : 'No data'))}<small>${label}</small></div>`;

function headline(d: PlanData, r: Report): [string, string, string] {
  const at = esc(d.to.name), one = (a: Assessment | null) => numBox(a, '');
  const a = r.referenceAssessment;
  if (r.basis === 'no-wind') return [`<div class="num none">?</div>`, `No wind data for ${at}`, 'No recommendation can be made. Enter a wind below to run a what-if.'];
  if (r.basis === 'disagree') return [`<div class="nums pair">${numBox(r.observed, 'now')}${numBox(r.forecast, 'at ETA')}</div>`, 'Current wind and forecast disagree', `Now: ${r.observed!.end ? `runway ${esc(r.observed!.end)}` : 'no runway within your limits'}. At your ETA: ${r.forecast!.end ? `runway ${esc(r.forecast!.end)}` : 'no runway within your limits'}. Plan for both.`];
  const kind = { 'both-agree': 'Observed wind and the forecast at your ETA agree.', 'forecast-only': 'Forecast only: there is no usable current observation.', 'observation-only': 'Observation only: there is no forecast for your ETA.', manual: 'What-if wind, not live data.' }[r.basis];
  if (!a!.end) return [one(a), `No runway at ${at} meets your limits`, `${kind} No runway is recommended.`];
  const verb = r.basis === 'manual' ? 'What if: runway' : a!.light ? 'Wind does not decide. Longest runway:' : 'Expect runway';
  return [one(a), `${verb} ${esc(a!.end)} at ${at}`, kind];
}
function result(e: EndEvaluation) { return e.reasons.length ? `Rejected: ${esc(e.reasons.join('; '))}` : e.rank === 1 ? 'Recommended' : `Within limits, ranked ${e.rank}`; }

function render() {
  if (!data) return;
  const d = data, r = buildReport(d, cruiseFt, manual, Date.now()), f = r.flight;
  const [nums, title, sub] = headline(d, r), a = r.referenceAssessment, best = a?.evaluations.find(e => e.end.ident === r.primaryEnd);
  const figs: [string, string][] = [];
  if (best) figs.push([`${Math.round(best.steady.headwindKt)} kt`, `headwind, ${r.referenceLabel}`], [`${Math.round(best.steady.crosswindKt)} kt${best.gust.crosswindKt - best.steady.crosswindKt >= 0.5 ? `, ${Math.round(best.gust.crosswindKt)} in gusts` : ''}`, best.steady.crosswindFrom === 'none' || best.steady.crosswindFrom === 'either' ? 'crosswind' : `crosswind from the ${best.steady.crosswindFrom}`]);
  figs.push([d.observation ? `${Math.round(r.observationAgeMin!)} min` : 'None', 'observation age'], [r.confidence, `confidence${r.confidenceReasons.length ? `: ${r.confidenceReasons.join(', ').toLowerCase()}` : ''}`], [local(f.departureMs), `leave ${d.from.ident} by, ${z(f.departureMs)}`]);
  $('top').innerHTML = `${nums}<div><h1>${title}</h1><p>${sub}${(a?.messages ?? []).map(m => ` ${esc(m)}`).join('')}</p><div class="figs">${figs.map(x => `<div><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join('')}</div></div>`;
  $('status').textContent = `Weather fetched ${z(d.fetchedAtMs)}. ETA ${local(d.etaMs)} local, ${z(d.etaMs)}. Refreshes every 5 minutes.`;

  // Runway being viewed. Ends you can use come first; unsuitable surfaces stay in the table only.
  const usable = r.ends.filter(e => !d.settings.limits.pavedOnly || e.runway.paved), ends = usable.length ? usable : r.ends;
  const show = ends.find(e => e.end.ident === (picked ?? r.primaryEnd)) ?? ends.find(e => e.end.ident === r.primaryEnd) ?? ends[0];
  const c = show.end.circuit, bad = !c.verified || !d.to.circuitHeightFt.verified;
  $('warnings').innerHTML = (bad ? `<div class="band note"><b>Circuit ${[!c.verified && 'direction', !d.to.circuitHeightFt.verified && 'height'].filter(Boolean).join(' and ')} unverified.</b> ${c.direction === 'left' ? 'Left-hand' : 'Right-hand'} at ${ft(d.to.circuitHeightFt.aboveAerodrome)} ft above the field is ${c.verified ? 'used' : 'assumed'} for runway ${esc(show.end.ident)}. Confirm in the Canada Flight Supplement.</div>` : '')
    + (r.warnings.length ? `<div class="band note"><ul>${r.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : '');
  $('pick').innerHTML = `<span>Windsock disagrees? Show runway</span>${ends.map(e => `<button type="button" data-end="${esc(e.end.ident)}" aria-pressed="${e === show}">${esc(e.end.ident)}</button>`).join('')}`;
  $('direction').innerHTML = `<span>Runway ${esc(show.end.ident)} circuit</span>${(['left', 'right'] as const).map(x => `<button type="button" data-dir="${x}" data-for="${esc(show.end.ident)}" aria-pressed="${x === c.direction}">${x === 'left' ? 'Left-hand' : 'Right-hand'}</button>`).join('')}<label class="tick"><input type="checkbox" id="dir-ok" data-for="${esc(show.end.ident)}" ${c.verified ? 'checked' : ''}>Direction confirmed in the CFS</label>`;
  const ev = a?.evaluations.find(e => e.end.ident === show.end.ident);
  $('shown').innerHTML = (ev?.reasons.length ? `<p class="inline"><b>Runway ${esc(show.end.ident)} is outside your limits</b> with the ${esc(r.referenceLabel)}: ${esc(ev.reasons.join('; '))}. Shown for reference.</p>` : !a ? '<p class="inline">No wind data. This circuit is shown for reference only.</p>' : '')
    + (show.circuit.nearCentreline ? '<p class="inline">You arrive close to the runway centreline, so which side you are on is uncertain. Confirm it visually.</p>' : '');
  $('steps').innerHTML = show.steps.map((s, i) => `<li><i>${i + 1}</i><div><b>${esc(s.title)}</b><em>${esc(s.detail)}</em></div></li>`).join('') + (show.alternative ? `<li><i>↳</i><div><b>Alternative: join on downwind</b><em>${esc(show.alternative)}</em></div></li>` : '');
  $('map-note').textContent = `North up, runways to scale. Join per ${AIM_CITATION}. Runway positions: ${d.to.geometrySource}${show.runway.approximatePosition ? '; this runway is drawn at an approximate position' : ''}.`;
  $('route-note').textContent = `${Math.round(f.distanceNm)} NM at ${d.settings.aircraft.cruiseTasKt} kt true airspeed, ${Math.round(f.minutes)} minutes. ${f.windUsed && f.midWind ? `Wind at ${ft(cruiseFt)} ft halfway: ${formatHeading(f.midWind.directionTrueDeg)}° true, ${Math.round(f.midWind.speedKt)} kt, average groundspeed ${Math.round(f.groundspeedKt)} kt (${d.aloftDetail}).` : 'Still air assumed.'} Climb and circuit time are not included. Dashed ring: ${d.to.radio.areaRadiusNm} NM radio area${d.to.radio.verified ? '' : ', unverified'}.`;

  $('table-title').textContent = `Every runway end, with the ${r.referenceLabel}`;
  const second = r.basis === 'disagree' ? (r.primaryFrom === 'observed' ? r.forecast : r.observed) : r.basis === 'both-agree' ? r.forecast : null;
  const label = r.basis === 'disagree' && r.primaryFrom === 'forecast' ? 'Now' : 'At ETA';
  $('rows').innerHTML = r.ends.map(e => {
    const v = a?.evaluations.find(x => x.end.ident === e.end.ident), o = second?.evaluations.find(x => x.end.ident === e.end.ident), h = v?.steady.headwindKt ?? 0;
    const worst = v?.steady.crosswindFrom === 'either' ? ' worst case' : '';
    return `<tr class="${v?.rank === 1 ? 'on' : ''}"><td data-l="Runway">${esc(e.end.ident)}, ${formatHeading(e.end.headingMagDeg)}° M</td><td data-l="Headwind">${v ? (Math.round(h) < 0 ? `Tailwind ${Math.round(-h)}` : Math.round(Math.abs(h))) + ' kt' + worst : 'No wind data'}</td><td data-l="Crosswind">${v ? `${Math.round(v.steady.crosswindKt)} kt (${Math.round(v.gust.crosswindKt)})` : 'No wind data'}</td><td data-l="Surface">${e.runway.lengthFt ? ft(e.runway.lengthFt) + ' ft' : 'Length not listed'}, ${esc(e.runway.surface)}${e.runway.note ? `. ${esc(e.runway.note)}` : ''}</td><td data-l="Result">${v ? result(v) : 'Not assessed'}${o ? `<br><span class="raw">${label}: ${result(o)}</span>` : ''}</td></tr>`;
  }).join('');

  const rd = d.to.radio;
  $('radio-title').textContent = rd.frequencyMhz ? `Suggested radio calls on ${rd.frequencyMhz}` : 'Suggested radio calls';
  $('radio').innerHTML = show.radio.map(x => `<dt>${esc(x.when)}</dt><dd>“${esc(x.text)}”</dd>`).join('');
  $('radio-note').textContent = `${rd.frequencyMhz ? '' : 'No frequency is listed: look it up in the CFS. '}Call sign comes from config/settings.json.${rd.verified ? '' : ` The frequency and ${rd.areaRadiusNm} NM area are unverified.`}`;

  const met = (o: Observation, extra: string) => `<dt>${esc(o.station)}${o.stationDistanceNm === null ? '' : `, ${o.stationDistanceNm < 2 ? 'at the field' : `${Math.round(o.stationDistanceNm)} NM away`}`}${extra}</dt><dd>${o.wind ? windText(o.wind) : 'Wind not reported'}. ${z(o.obsTimeMs)}, ${age(o.obsTimeMs)}. Visibility ${esc(o.visibility ?? 'not reported')}, cloud ${esc(o.cloud ?? 'not reported')}, altimeter ${esc(o.altimeter ?? 'not reported')}.</dd><dd class="raw">${esc(o.source)}: ${esc(o.raw)}</dd>`;
  $('sources').innerHTML = (d.observation ? met(d.observation, ', observed') : `<dt>Observed wind</dt><dd>None on the field.</dd>`)
    + (d.latestStationWind ? `<dt>Newest Environment Canada wind</dt><dd>${windText(d.latestStationWind.wind!)}. ${z(d.latestStationWind.obsTimeMs)}, ${age(d.latestStationWind.obsTimeMs)}. ${r.latest ? (r.latest.end ? `Picks runway ${esc(r.latest.end)}.` : 'No runway within limits.') : 'Too old to use.'}</dd>` : '')
    + `<dt>Forecast at your ETA</dt><dd>${d.forecast ? `${windText(d.forecast.wind)}. ${esc(d.forecast.model)}, valid ${z(d.forecast.validTimeMs)}, gust for the hour ending ${z(d.forecast.gustHourMs)}. ${r.forecast!.end ? `Picks runway ${esc(r.forecast!.end)}.` : 'No runway within limits.'}` : 'Not available.'} ${esc(d.forecastDetail)}</dd>`
    + d.context.map(o => met(o, ', context only')).join('') + (d.contextDetail ? `<dt>Nearby stations</dt><dd>Not available: ${esc(d.contextDetail)}</dd>` : '')
    + (d.tafs.length ? d.tafs.map(t => `<dt>TAF for ${esc(t.station)}, ${Math.round(t.distanceNm)} NM away, context only</dt><dd class="raw">${esc(t.raw)}</dd>`).join('') : `<dt>Nearby TAF</dt><dd>Not available${d.tafDetail ? `: ${esc(d.tafDetail)}` : ''}</dd>`)
    + `<dt>Observation sources tried</dt><dd class="raw">${d.observationAttempts.map(x => `${esc(x.source)}: ${esc(x.detail)}`).join('<br>')}</dd>`;
  $('checks').innerHTML = `<h2>Airport data</h2><p>${esc(d.to.ident)}, elevation ${ft(d.to.elevationFt)} ft. Magnetic variation ${formatVariation(d.to.variationEastDeg)} (WMM2025). You arrive from the ${compass16(bearingTrueDeg([d.to.lat, d.to.lon], [d.from.lat, d.from.lon]))}.</p>${d.to.dataChecks.length ? `<p style="margin-top:10px"><b>Sources disagree:</b></p><ul>${d.to.dataChecks.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;

  maps ??= createMaps($('circuit-map'), $('route-map'));
  const key = `${d.to.ident}${d.from.ident}${show.end.ident}${c.direction}`;
  draw(maps, d, show, r.reference, r.reference ? `${windText(r.reference)}` : '', key !== drawn);
  drawn = key;
}

$('form').addEventListener('submit', e => { e.preventDefault(); manual = null; void plan(); });
$('cruise').addEventListener('change', () => { if (data && inp('cruise').checkValidity()) { cruiseFt = Number(inp('cruise').value); render(); } });
$('pick').addEventListener('click', e => { const b = (e.target as HTMLElement).closest('button'); if (b) { picked = b.dataset.end!; render(); $('pick').querySelector<HTMLElement>('[aria-pressed=true]')?.focus(); } });
/** Saved to data/airports.json. Changing direction always clears the CFS confirmation. */
async function setCircuit(end: string, direction: 'left' | 'right', verified: boolean, focus: string) {
  if (!data || $<HTMLButtonElement>('go').disabled) return;
  const airport = data.to.ident; $('dir-err').textContent = '';
  try {
    const r = await fetch('/api/circuit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ airport, end, direction, verified }) }), j = await r.json();
    if (!r.ok) throw new Error(j.error ?? `Error ${r.status}`);
    if (data?.to.ident === airport) {
      if (!$<HTMLButtonElement>('go').disabled) seq++; // drop any background refresh that started with the old direction
      for (const e of data.to.runways.flatMap(x => x.ends)) if (e.ident === end) e.circuit = j;
      picked = end;
    }
  } catch (e) { $('dir-err').textContent = `Circuit not saved: ${(e as Error).message}`; }
  render(); $('direction').querySelector<HTMLElement>(focus)?.focus();
}
$('direction').addEventListener('click', e => { const b = (e.target as HTMLElement).closest('button'); if (b && b.getAttribute('aria-pressed') !== 'true') void setCircuit(b.dataset.for!, b.dataset.dir as 'left' | 'right', false, `[data-dir=${b.dataset.dir}]`); });
$('direction').addEventListener('change', e => { const t = e.target as HTMLInputElement, dir = $('direction').querySelector<HTMLElement>('[aria-pressed=true]')!.dataset.dir as 'left' | 'right'; void setCircuit(t.dataset.for!, dir, t.checked, '#dir-ok'); });
$('wind').addEventListener('submit', e => {
  e.preventDefault();
  const dir = inp('w-dir').value.trim().toUpperCase(), s = inp('w-spd').value, g = inp('w-gst').value;
  const err = !(dir === 'VRB' || (/^\d{1,3}$/.test(dir) && Number(dir) <= 360)) && !(s !== '' && Number(s) === 0) ? 'Enter a direction from 0 to 360, or VRB.' : s === '' ? 'Enter a speed.' : g !== '' && Number(g) < Number(s) ? 'The gust must be at least the steady speed.' : '';
  $('w-err').textContent = err;
  if (err) return;
  manual = { directionTrueDeg: dir === 'VRB' ? 'VRB' : Number(dir), speedKt: Number(s), gustKt: g === '' || Number(g) === Number(s) ? null : Number(g) };
  picked = null; render(); scrollTo({ top: 0 });
});
$('w-clear').addEventListener('click', () => { manual = null; picked = null; $('w-err').textContent = ''; render(); });
for (const [id, canada] of [['from', 0], ['to', 1]] as const) {
  let t = 0;
  inp(id).addEventListener('input', () => { clearTimeout(t); t = window.setTimeout(async () => {
    try { const l = await api<{ ident: string; name: string; place: string }[]>(`/api/airports?canada=${canada}&q=${encodeURIComponent(inp(id).value)}`); $(`${id}-list`).innerHTML = l.map(a => `<option value="${esc(a.ident)}">${esc(a.name)}, ${esc(a.place)}</option>`).join(''); } catch { /* suggestions are optional */ }
  }, 200); });
}
setInterval(() => { if (data) render(); }, 60e3);
setInterval(() => { if (data && data.etaMs > Date.now() && !document.hidden) void plan(true); }, 300e3);
try {
  const s = await api<Settings>('/api/settings'); let last: { from?: string; to?: string; cruise?: number } = {};
  try { last = JSON.parse(localStorage.getItem('last') ?? '{}'); } catch { /* ignore */ }
  const q = new URLSearchParams(location.search);
  inp('from').value = q.get('from') ?? last.from ?? s.defaults.from; inp('to').value = q.get('to') ?? last.to ?? s.defaults.to;
  inp('cruise').value = String(last.cruise ?? s.defaults.cruiseAltitudeFt);
  $('eta-label').textContent = `ETA, your local time (${new Date().toLocaleTimeString('en-CA', { timeZoneName: 'short' }).split(' ').pop()})`;
  inp('eta').value = localInput(Math.ceil((Date.now() + 60 * 60e3) / 300e3) * 300e3);
  await plan();
} catch (e) { $('status').className = 'band status bad'; $('status').textContent = (e as Error).message; }
