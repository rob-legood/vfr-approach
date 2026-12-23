import L from 'leaflet';
import type { PlanData, Runway, Wind, LatLon } from '../shared/types.ts';
import type { EndPlan } from '../shared/report.ts';
import { bearingTrueDeg, destination, distanceNm, FT_PER_NM, interpolate } from '../shared/geo.ts';
import { pathPoints } from '../shared/circuit.ts';
const PATH = '#a80f66';
export interface Maps { circuit: L.Map; route: L.Map; layers: L.LayerGroup[]; wind: HTMLElement }
export function createMaps(circuitEl: HTMLElement, routeEl: HTMLElement): Maps {
  const make = (el: HTMLElement) => {
    const m = L.map(el, { scrollWheelZoom: false, zoomSnap: 0.25 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
    addNmScale(m); return m;
  };
  const circuit = make(circuitEl), route = make(routeEl), wind = document.createElement('div');
  wind.className = 'windbox';
  const box = new L.Control({ position: 'topright' }); box.onAdd = () => wind; box.addTo(circuit);
  return { circuit, route, wind, layers: [L.layerGroup().addTo(circuit), L.layerGroup().addTo(route)] };
}
function addNmScale(m: L.Map) {
  const el = document.createElement('div'); el.className = 'leaflet-control-scale-line';
  const c = new L.Control({ position: 'bottomleft' }); c.onAdd = () => el; c.addTo(m);
  m.on('zoomend moveend', () => {
    const y = m.getSize().y / 2, nm = m.distance(m.containerPointToLatLng([0, y]), m.containerPointToLatLng([100, y])) / 1852;
    const n = [100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1].find(v => v <= nm) ?? 0.1;
    el.style.width = `${(n / nm) * 100}px`; el.textContent = `${n} NM`;
  });
}
const outline = (r: Runway): LatLon[] => {
  const [a, b] = r.ends.map(e => e.threshold), h = bearingTrueDeg(a, b), w = (r.widthFt ?? 75) / FT_PER_NM / 2;
  return [destination(a, h + 90, w), destination(b, h + 90, w), destination(b, h - 90, w), destination(a, h - 90, w)];
};
const icon = (html: string, cls: string, size: [number, number]) => L.divIcon({ html, className: cls, iconSize: size });
function arrow(a: LatLon, b: LatLon, f: number) {
  return L.marker(interpolate(a, b, f), { interactive: false, icon: icon(`<svg width="20" height="20" viewBox="-10 -10 20 20" style="transform:rotate(${bearingTrueDeg(a, b)}deg)"><path d="M0-9L8 7L0 3L-8 7Z" fill="${PATH}" stroke="#fff" stroke-width="1.5"/></svg>`, 'arr', [20, 20]) });
}
export function draw(maps: Maps, d: PlanData, plan: EndPlan, wind: Wind | null, windLabel: string, refit: boolean) {
  const p = plan.circuit.points, dep: LatLon = [d.from.lat, d.from.lon], path = [dep, ...pathPoints(plan.circuit)];
  for (const [i, g] of maps.layers.entries()) {
    g.clearLayers();
    const labels: LatLon[] = [];
    for (const r of d.to.runways) {
      const colour = r.paved ? '#22262c' : '#5d7f3d';
      // True width as a polygon, with a constant-width line so it stays visible when zoomed out.
      L.polyline(r.ends.map(e => e.threshold), { color: colour, weight: i ? 3 : 4, interactive: false }).addTo(g);
      L.polygon(outline(r), { color: colour, weight: 1, fillOpacity: 1, interactive: false }).addTo(g);
      if (!i && r.paved) r.ends.forEach((e, k) => { const o = r.ends[1 - k].threshold; 
        // Of the two spots beside the runway end, use the one further from labels already placed.
        const gap = (q: LatLon) => Math.min(9, ...labels.map(l => distanceNm(l, q)));
        const at = [55, -55].map(a => destination(e.threshold, bearingTrueDeg(o, e.threshold) + a, 0.2)).reduce((a, b) => (gap(b) > gap(a) ? b : a));
        labels.push(at); L.marker(at, { interactive: false, icon: icon(e.ident, 'rw', [30, 22]) }).addTo(g); });
    }
    L.polyline(path, { color: '#fff', weight: 7, interactive: false }).addTo(g);
    L.polyline(path, { color: PATH, weight: 3.5, interactive: false }).addTo(g);
    const show = i ? [2] : [3, 4, 5, 6, 7, 8];
    plan.steps.forEach((s, k) => {
      if (!show.includes(k + 1)) return;
      // Step 3 sits on the way to the descent point; base and final sit on their legs.
      const before = p.around.at(-1) ?? p.inbound;
      const at = k === 2 ? destination(p.descent, bearingTrueDeg(p.descent, before), 0.9) : k === 6 ? interpolate(p.baseStart, p.finalStart, 0.45) : k === 7 ? interpolate(p.finalStart, p.threshold, 0.4) : s.at;
      L.marker(at, { title: `${k + 1}. ${s.title}`, icon: icon(`<span class="pin">${k + 1}</span>`, '', [28, 28]) }).addTo(g);
    });
    if (i) {
      arrow(dep, p.inbound, 0.35).addTo(g);
      for (const a of [d.from, d.to]) L.marker([a.lat, a.lon], { icon: icon(a.ident, 'rw', [60, 22]) , interactive: false, zIndexOffset: 500 }).addTo(g);
      L.circle([d.to.lat, d.to.lon], { radius: d.to.radio.areaRadiusNm * 1852, color: '#0b5cad', weight: 2, dashArray: '6 6', fill: false, interactive: false }).addTo(g);
    } else { arrow(p.descent, p.downwindStart, 0.22).addTo(g); arrow(p.downwindStart, p.baseStart, 0.55).addTo(g); }
  }
  maps.wind.replaceChildren();
  if (wind) {
    if (typeof wind.directionTrueDeg === 'number' && wind.speedKt > 0) maps.wind.innerHTML = `<svg width="56" height="56" viewBox="-28 -28 56 56"><g transform="rotate(${wind.directionTrueDeg + 180})"><path d="M0 25V-10" stroke="#0b5cad" stroke-width="6"/><path d="M0-26L12-7H-12Z" fill="#0b5cad"/></g></svg>`;
    maps.wind.append(windLabel);
  } else maps.wind.append('No wind data');
  if (refit) {
    maps.circuit.invalidateSize(); maps.route.invalidateSize();
    const near = [p.descent, p.downwindStart, p.baseStart, p.finalStart, p.midfield, destination(p.descent, bearingTrueDeg(p.descent, p.around.at(-1) ?? p.inbound), 1.2)];
    maps.circuit.fitBounds(L.latLngBounds(near), { paddingTopLeft: [40, 104], paddingBottomRight: [34, 34], animate: false });
    maps.route.fitBounds(L.latLngBounds(path), { padding: [30, 30], animate: false });
  }
}
