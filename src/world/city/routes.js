/** Finding the way through a city's streets, for satnav, police and racers. */

/** The street nearest to a spot and the point on it. */
export function nearestStreet(plan, x, z) {
  let best = null;
  let near = Infinity;
  for (const s of plan.streets) {
    const along = s.alongX ? x : z;
    const across = s.alongX ? z : x;
    const p = Math.min(s.to, Math.max(s.from, along));
    const d = Math.hypot(along - p, across - s.at);
    if (d < near) { near = d; best = { street: s, x: s.alongX ? p : s.at, z: s.alongX ? s.at : p, d }; }
  }
  return best;
}

/**
 * Shortest way along the streets.
 * @returns {Array<{ x: number, z: number }>} from the start to the goal, both included
 */
export function findRoute(plan, from, to) {
  const a = nearestStreet(plan, from.x, from.z);
  const b = nearestStreet(plan, to.x, to.z);
  const out = [{ x: from.x, z: from.z }];
  const end = { x: to.x, z: to.z };
  if (!a || !b || a.street === b.street) return [...out, end];
  const cost = new Map();
  const back = new Map();
  const open = [];
  const add = (c, d, via) => {
    if (d >= (cost.get(c) ?? Infinity)) return;
    cost.set(c, d);
    back.set(c, via);
    open.push(c);
  };
  const gap = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
  for (const c of [a.street.a, a.street.b]) if (c) add(c, gap(a, c), null);
  const done = new Set();
  while (open.length) {
    let k = 0;
    for (let i = 1; i < open.length; i++) if (cost.get(open[i]) < cost.get(open[k])) k = i;
    const c = open.splice(k, 1)[0];
    if (done.has(c)) continue;
    done.add(c);
    for (const s of c.arms) { const o = s.a === c ? s.b : s.a; if (o && !done.has(o)) add(o, cost.get(c) + gap(c, o), c); }
  }
  let last = null;
  let best = Infinity;
  for (const c of [b.street.a, b.street.b]) {
    if (!c || !cost.has(c)) continue;
    const d = cost.get(c) + gap(c, b);
    if (d < best) { best = d; last = c; }
  }
  const mid = [];
  for (let c = last; c; c = back.get(c)) mid.unshift({ x: c.x, z: c.z });
  return [...out, ...mid, { x: b.x, z: b.z }, end];
}

export const routeLength = (r) => r.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - r[i].x, p.z - r[i].z), 0);
