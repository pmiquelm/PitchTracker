// Live batting practice rotations: who pitches, catches, hits live and hits in the cage each round.
// Pure functions, no DOM or storage. The exact algorithm is written out for coaches in the
// "How it works" dialog of practice/index.html: when this changes, change that text too.

// zones: { pitch: [id], catch: [id], hit: [id] } in board order.
// settings: { groups: 'auto' | number, cycles: number, face: number (different pitchers each hitter should face) }
// sides: { id: 'if' | 'of' } from the club app's profile positions, to keep infielders and outfielders together.
export function plan(zones, settings, sides = {}) {
  const P = zones.pitch || [], C = zones.catch || [], H = zones.hit || [];
  const all = [...P, ...C, ...H], F = [...P, ...C];
  let G = settings.groups === 'auto' || settings.groups == null ? Math.max(2, P.length || 3) : +settings.groups;
  G = Math.max(1, Math.min(G, 8));
  const face = Math.max(1, Math.min(6, Math.round(+settings.face || (settings.two ? 2 : 1))));
  const cycles = Math.max(1, Math.min(6, Math.round(+settings.cycles || 1)));
  const L = Math.max(face, cycles), N = G * L;

  // Who is on duty, over the whole practice: anyone doing more than one round does them back to back.
  const block = (X, r) => (!X.length ? null : X.length >= N ? X[r] : X[Math.floor((r * X.length) / N)]);
  const duty = Array.from({ length: N }, (_, r) => ({ p: block(P, r), c: block(C, r) }));
  const idx = new Map(all.map((id, i) => [id, i]));
  const want = Math.min(L, new Set(duty.map((d) => d.p)).size);

  // Groups are hitters only: infielders first, then players with no known side, then outfielders
  // (board order within each), cut into G runs whose sizes differ by at most one. So infielders
  // and outfielders share a group only when the numbers force it. Each group hits live L times.
  const rank = (id) => (sides[id] === 'if' ? 0 : sides[id] === 'of' ? 2 : 1);
  const Hs = H.map((id, i) => [id, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([id]) => id);
  const groups = [];
  for (let g = 0, k = 0; g < G; g++) { const n = Math.floor(Hs.length / G) + (g < Hs.length % G ? 1 : 0); groups.push(Hs.slice(k, k += n)); }
  const w = (g) => Math.max(1, groups[g].length);
  // A group's side: the side most of its hitters with a known side play ('' on a tie or none).
  const sideOfGroup = (g) => {
    const n = { if: 0, of: 0 };
    for (const id of g) if (n[sides[id]] != null) n[sides[id]]++;
    return n.if > n.of ? 'if' : n.of > n.if ? 'of' : '';
  };
  const gside = groups.map(sideOfGroup);
  // Pitchers throw to the other side's groups when they can (an infielder pitching to outfielders).
  const sided = P.some((id) => sides[id]) && gside.some(Boolean);
  const mixOf = (rs) => new Set(rs.map((r) => duty[r].p)).size;
  const evalSplit = (gr) => {
    let score = 0;
    gr.forEach((rs, g) => {
      const m = mixOf(rs);
      score += w(g) * (Math.max(0, face - m) * 1e4 + (want - m) * 2e3);
      if (sided) for (const r of rs) if (gside[g] && sides[duty[r].p] === gside[g]) score += 20;
      const o = [...rs].sort((x, y) => x - y);
      for (let i = 1; i < o.length; i++) {
        if (o[i] === o[i - 1] + 1) score += 3 * w(g);
        score += Math.abs(o[i] - o[i - 1] - G) * 0.1;
      }
    });
    return { score, gr };
  };
  const fact = (n) => (n < 2 ? 1 : n * fact(n - 1));
  let best = evalSplit(Array.from({ length: G }, (_, g) => Array.from({ length: L }, (_, k) => k * G + g)));
  if (sided && fact(N) / fact(L) ** G <= 30000) {
    // Small setups with sides: every way of giving each group its L rounds.
    const cnt = new Array(G).fill(0), cur = Array.from({ length: G }, () => []);
    const rec = (r) => {
      if (r === N) { const e = evalSplit(cur.map((g) => g.slice())); if (e.score < best.score) best = e; return; }
      for (let g = 0; g < G; g++) if (cnt[g] < L) { cnt[g]++; cur[g].push(r); rec(r + 1); cur[g].pop(); cnt[g]--; }
    };
    rec(0);
  } else if (!sided && L > 1 && fact(N) / (fact(L) ** G * fact(G)) <= 30000) {
    // Small setups: every way of splitting the rounds between the groups.
    const used = new Array(N).fill(false), cur = [];
    const choose = (start, need, acc, next) => {
      if (!need) return next(acc);
      for (let r = start; r < N; r++) if (!used[r]) {
        used[r] = true; acc.push(r); choose(r + 1, need - 1, acc, next); acc.pop(); used[r] = false;
      }
    };
    const rec = () => {
      const first = used.indexOf(false);
      if (first < 0) { const e = evalSplit(cur.map((g) => g.slice())); if (e.score < best.score) best = e; return; }
      used[first] = true;
      choose(first + 1, L - 1, [first], (acc) => { cur.push(acc.slice()); rec(); cur.pop(); });
      used[first] = false;
    };
    rec();
  } else if (L > 1 || sided) {
    // Bigger ones: a local search with a fixed seed, so the same input always gives the same plan.
    let seed = 12345;
    const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n;
    for (let t = 0; t < 12 && best.score >= 1; t++) {
      let ce = best;
      if (t) {
        const r = [...Array(N).keys()];
        for (let i = N - 1; i > 0; i--) { const j = rnd(i + 1); [r[i], r[j]] = [r[j], r[i]]; }
        ce = evalSplit(Array.from({ length: G }, (_, g) => r.slice(g * L, g * L + L)));
      }
      for (let it = 0; it < 3000; it++) {
        const g1 = rnd(G), g2 = rnd(G);
        if (g1 === g2) continue;
        const nx = ce.gr.map((x) => x.slice()), i1 = rnd(L), i2 = rnd(L);
        [nx[g1][i1], nx[g2][i2]] = [nx[g2][i2], nx[g1][i1]];
        const ne = evalSplit(nx);
        if (ne.score <= ce.score) ce = ne;
      }
      if (ce.score < best.score) best = ce;
    }
  }
  // Group A is the first to hit live.
  const ord = [...Array(G).keys()].sort((x, y) => Math.min(...best.gr[x]) - Math.min(...best.gr[y]));
  const gr = ord.map((g) => [...best.gr[g]].sort((x, y) => x - y)), grp = ord.map((g) => groups[g]);
  const mix = gr.map(mixOf), gsd = ord.map((g) => gside[g]);
  const ofRound = Array(N);
  gr.forEach((rs, g) => rs.forEach((r) => { ofRound[r] = g; }));

  // Pitchers and catchers aren't in a group: each takes L live rounds when free, against as many
  // different pitchers as they can, filling the smallest live groups, not twice in a row, and a
  // pitcher not in the round just before he starts pitching (he warms up then).
  const load = Array.from({ length: N }, (_, r) => grp[ofRound[r]].length);
  const extra = Array.from({ length: N }, () => []);
  const fl = F.map((id) => ({ id, free: duty.map((d, r) => (d.p !== id && d.c !== id ? r : -1)).filter((r) => r >= 0) }));
  fl.sort((x, y) => x.free.length - y.free.length || idx.get(x.id) - idx.get(y.id));
  const floaters = [];
  for (const f of fl) {
    const warm = new Set(duty.map((d, r) => (d.p === f.id && (r === 0 || duty[r - 1].p !== f.id) ? r - 1 : -1)).filter((r) => r >= 0));
    const k = Math.min(L, f.free.length), can = Math.min(k, new Set(f.free.map((r) => duty[r].p)).size);
    let pick = [], bs = Infinity;
    const go = (start, acc) => {
      if (acc.length === k) {
        let sc = (can - mixOf(acc)) * 1e4;
        for (const r of acc) {
          sc += load[r] * 20 + (warm.has(r) ? 3e4 : 0);
          // Hit with your own side's group when you can.
          if (sides[f.id] && gsd[ofRound[r]] && gsd[ofRound[r]] !== sides[f.id]) sc += 25;
        }
        for (let i = 1; i < acc.length; i++) if (acc[i] === acc[i - 1] + 1) sc += 15;
        if (sc < bs) { bs = sc; pick = acc.slice(); }
        return;
      }
      for (let i = start; i < f.free.length; i++) { acc.push(f.free[i]); go(i + 1, acc); acc.pop(); }
    };
    go(0, []);
    pick.forEach((r) => { load[r]++; extra[r].push(f.id); });
    floaters.push({ id: f.id, rounds: pick, mix: mixOf(pick), can });
  }
  floaters.sort((x, y) => idx.get(x.id) - idx.get(y.id));
  const rounds = duty.map((d, n) => {
    const g = ofRound[n], ex = extra[n].sort((a, b) => idx.get(a) - idx.get(b)), live = [...grp[g], ...ex];
    return { n, g, p: d.p, c: d.c, grp: grp[g], ex, live, cage: all.filter((id) => id !== d.p && id !== d.c && !live.includes(id)) };
  });
  const short = floaters.filter((f) => f.rounds.length < L);
  const few = face > 1 && P.length >= face ? grp.map((m, g) => (m.length && mix[g] < face ? g : -1)).filter((g) => g >= 0) : [];
  const rep = grp.map((m, g) => (m.length && mix[g] < want ? g : -1)).filter((g) => g >= 0);
  return { all, G, L, face, duty, gr, mix, groups: grp, gside: gsd, floaters, short, few, rep, want, rounds };
}

// "17:30" plus n rounds of `mins` minutes, as "HH:MM" (wrapping past midnight).
export function clock(start, mins, n) {
  const [h, m] = String(start || '17:30').split(':').map(Number);
  const t = ((((h || 0) * 60 + (m || 0) + n * mins) % 1440) + 1440) % 1440;
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}

// Default number of groups shown in the Auto option.
export const autoGroups = (pitchers) => Math.max(2, pitchers || 3);
