// Copyright (c) 2026 Abdulelah Maslamani. All rights reserved. Proprietary, part of Kish.
// No permission to copy, rebuild, port or re-implement this code, by hand or with AI tools. See LICENSE and AI_NOTICE.md.
// Kish motifs: names the tactic in a winning line (fork, pin, deflection, ...).
// Pure logic, no DOM, so it runs in the browser and in Node (tests check it against Lichess's own puzzle tags).
// It works like Lichess's puzzle tagger: simple patterns over the moves, not perfect, good enough to spot trends.
import { Chess } from './chess.js';

const V = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const F = 'abcdefgh';
const fx = s => F.indexOf(s[0]), ry = s => +s[1] - 1, sq = (x, y) => F[x] + (y + 1);
const other = c => (c === 'w' ? 'b' : 'w');
const SLIDE = { b: [[1, 1], [1, -1], [-1, 1], [-1, -1]], r: [[1, 0], [-1, 0], [0, 1], [0, -1]] };
SLIDE.q = SLIDE.b.concat(SLIDE.r);

// Squares strictly between a and b on a line (null if not on a line).
function between(a, b) {
  const dx = fx(b) - fx(a), dy = ry(b) - ry(a);
  if (!(dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy)) || (!dx && !dy)) return null;
  const sx = Math.sign(dx), sy = Math.sign(dy), out = [];
  for (let x = fx(a) + sx, y = ry(a) + sy; x !== fx(b) || y !== ry(b); x += sx, y += sy) out.push(sq(x, y));
  return out;
}
// Pieces along each ray of a slider: [[first, second], ...] (second = the piece right behind the first).
function rays(c, from, type) {
  const out = [];
  for (const [dx, dy] of SLIDE[type] || []) {
    const hit = [];
    for (let x = fx(from) + dx, y = ry(from) + dy; x >= 0 && x < 8 && y >= 0 && y < 8; x += dx, y += dy) {
      const p = c.get(sq(x, y)); if (p) { hit.push({ ...p, square: sq(x, y) }); if (hit.length === 2) break; }
    }
    if (hit.length) out.push(hit);
  }
  return out;
}
const pieces = (c, col) => { const o = []; for (const row of c.board()) for (const p of row) if (p && (!col || p.color === col)) o.push(p); return o; };
const attackers = (c, s, col) => { try { return c.attackers(s, col); } catch { return []; } };
const kingSq = (c, col) => pieces(c, col).find(p => p.type === 'k')?.square;
function material(c, col) { let s = 0; for (const p of pieces(c)) if (p.type !== 'k') s += p.color === col ? V[p.type] : -V[p.type]; return s; }
function play(c, u) { try { return c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined }); } catch { return null; } }
const cheapest = (c, s, col) => Math.min(...attackers(c, s, col).map(a => V[c.get(a).type]), Infinity);

// Is the piece on s hanging or worth taking for `by`?
function takeable(c, s, by) {
  const p = c.get(s); if (!p) return false;
  const att = cheapest(c, s, by); if (att === Infinity) return false;
  return attackers(c, s, p.color).length === 0 || att < V[p.type];
}


// Does the piece on `from` attack square `to`? (chess.js attackers asks the other way round)
const attacksSq = (c, from, to) => { const p = c.get(from); return !!p && attackers(c, to, p.color).includes(from); };
// Is `who` (a square) one of the pieces defending z for its colour?
const attackersOf = (c, z, who) => { const p = c.get(who); return !!p && attackers(c, z, p.color).includes(who); };
// Attacked, and either loose or hit by something cheaper.
function badSpot(c, s) {
  const p = c.get(s); if (!p) return false;
  const by = other(p.color), att = attackers(c, s, by); if (!att.length) return false;
  return attackers(c, s, p.color).length === 0 || att.some(x => V[c.get(x).type] < V[p.type]);
}
// Pieces of `col` pinned to their own king: [{ square, type, line }] (line = squares from king to pinner, pinner included).
function pinsOn(c, col) {
  const k = kingSq(c, col), out = []; if (!k) return out;
  for (const [dx, dy] of SLIDE.q) {
    const diag = dx && dy, seen = [];
    for (let x = fx(k) + dx, y = ry(k) + dy; x >= 0 && x < 8 && y >= 0 && y < 8; x += dx, y += dy) {
      const s = sq(x, y), p = c.get(s); seen.push(s); if (!p) continue;
      if (!out._first) { if (p.color !== col) break; out._first = { square: s, type: p.type }; continue; }
      if (p.color !== col && (p.type === 'q' || p.type === (diag ? 'b' : 'r'))) out.push({ ...out._first, line: seen.slice() });
      break;
    }
    delete out._first;
  }
  return out;
}
// Lichess's trapped test, in the position where the piece's side is to move.
function trapped(c, s) {
  const p = c.get(s);
  if (!p || p.type === 'p' || p.type === 'k' || p.color !== c.turn() || c.isCheck()) return false;
  if (pinsOn(c, p.color).some(x => x.square === s)) return false;
  if (!badSpot(c, s)) return false;
  for (const e of c.moves({ square: s, verbose: true })) {
    if (e.captured && V[e.captured] >= V[p.type]) return false;
    const c2 = new Chess(c.fen()); c2.move(e);
    if (!badSpot(c2, e.to)) return false;
  }
  return true;
}

/* Walk the line once, keeping every position, then test each pattern.
   fen: the position with the solver to move. line: uci moves, solver first.
   took: the square where the opponent's last move captured one of our pieces (or null), for intermezzo. Returns a Set of Kish theme keys. */
export function motifs(fen, line, took = null) {
  const out = new Set();
  const c0 = new Chess(fen), S = c0.turn(), O = other(S);
  const pos = [new Chess(fen)], mv = [];
  { const c = new Chess(fen); for (const u of line) { const m = play(c, u); if (!m) break; mv.push(m); pos.push(new Chess(c.fen())); } }
  if (!mv.length) return out;
  const end = pos[pos.length - 1], mated = end.isCheckmate() && end.turn() === O;
  const gain = material(end, S) - material(c0, S);
  const solver = i => i % 2 === 0;

  // Mates and king attacks
  if (mated) {
    out.add('mating');
    const k = kingSq(end, O), last = mv[mv.length - 1], back = O === 'w' ? '1' : '8';
    if (k && k[1] === back && last.to[1] === back && (last.piece === 'r' || last.piece === 'q')) {
      const fwd = O === 'w' ? 1 : -1, x = fx(k), y = ry(k) + fwd;
      const front = [x - 1, x, x + 1].filter(a => a >= 0 && a < 8).map(a => end.get(sq(a, y)));
      const fs = [x - 1, x, x + 1].filter(a => a >= 0 && a < 8).map(a => sq(a, y));
      if (front.every(p => p && p.color === O) && fs.every(t => !attackers(end, t, S).length)) out.add('backrank');
    }
  }
  // King attack (Lichess's side-attack, exposed-king and f2/f7 rules, merged).
  {
    const k0 = kingSq(c0, O), back = O === 'w' ? 0 : 7, checksAt = i => pos[i + 1].isCheck();
    const anyCheck = mv.some((m, i) => solver(i) && checksAt(i));
    const side = (cornerFile, files, nb) => {
      if (!k0 || ry(k0) !== back || !files.includes(fx(k0)) || pieces(c0).length < nb || !anyCheck) return false;
      let sc = 0;
      mv.forEach((m, i) => { if (!solver(i)) return; const d = Math.max(Math.abs(fx(m.to) - cornerFile), Math.abs(ry(m.to) - back)); if (checksAt(i)) sc++; if (m.captured && d <= 3) sc++; else if (d >= 5) sc--; });
      return sc >= 2;
    };
    if (side(7, [6], 20) || side(0, [0, 1, 2], 18)) out.add('king');
    if (k0 && anyCheck) {   // exposed king: far up the board with no pawn cover, and we check it
      const up = O === 'w' ? ry(k0) : 7 - ry(k0), fwd = O === 'w' ? 1 : -1;
      const shield = [-1, 0, 1].map(d => fx(k0) + d).filter(x => x >= 0 && x < 8).some(x => { for (let y = ry(k0) + fwd; y >= 0 && y < 8; y += fwd) { const p = c0.get(sq(x, y)); if (p && p.type === 'p' && p.color === O) return true; } return false; });
      if (up >= 3 && !shield) out.add('king');
    }
    mv.forEach((m, i) => { if (solver(i) && m.captured && (m.to === 'f7' || m.to === 'f2')) { const kp = pos[i + 1].get(m.to === 'f7' ? 'e8' : 'e1'); if (kp && kp.type === 'k' && kp.color === O) out.add('king'); } });
  }

  // Sacrifice (Lichess's rule): after one of our later moves we are still 2+ points down on where we started.
  for (let i = 3; i <= mv.length; i += 2) if (material(pos[i], S) <= material(c0, S) - 2 && !mv.slice(2).some((m, j) => solver(j + 2) && m.promotion)) { out.add('sacrifice'); break; }

  let discStop = false;
  for (let i = 0; i < mv.length; i += 2) {
    const m = mv[i], b = pos[i], a = pos[i + 1], next = mv[i + 1], m2 = mv[i + 2];
    const later = mv.filter((x, j) => j > i && solver(j));
    const laterTakes = s => later.some(x => x.to === s && x.captured);

    // Hanging piece: the first move just takes a loose piece.
    if (i === 0 && m.captured && m.captured !== 'p' && attackers(b, m.to, O).length === 0 && !(b.isCheck()) && took !== m.to &&
        (mv.length < 3 || material(pos[3], S) >= material(pos[1], S))) out.add('hanging');

    // Fork: the moved piece, standing safe, hits two targets.
    if (m.piece !== 'k' && i < mv.length - 1 && !badSpot(a, m.to)) {
      let nb = 0;
      for (const p of pieces(a, O)) {
        if (p.type === 'p' || !attackers(a, p.square, S).includes(m.to)) continue;
        if (p.type === 'k' || V[p.type] > V[m.piece] || attackers(a, p.square, O).length === 0) nb++;
      }
      if (nb >= 2) out.add('fork');
    }

    // Discovered check / double check: the check comes from a piece that did not move.
    { const k = kingSq(a, O), chk = k ? attackers(a, k, S) : []; if (chk.some(x => x !== m.to)) out.add('discovered'); }
    // Discovered attack (Lichess's rule): we take along a line our previous move just opened.
    if (i >= 2 && m.captured && !discStop) {
      const op = mv[i - 1], pm = mv[i - 2];
      if (op.to === m.to) discStop = true;
      else if ((between(m.from, m.to) || []).includes(pm.from) && m.to !== pm.to && m.from !== pm.to && !pm.flags.includes('k') && !pm.flags.includes('q')) out.add('discovered');
    }

    // Pin (Lichess's rule): a piece pinned to its king can't take what it attacks, or can't run from an attack.
    for (const pin of pinsOn(a, O)) {
      const { square: ps, type: pt, line: pl } = pin;
      for (const t of pieces(a, S)) if (!pl.includes(t.square) && attacksSq(a, ps, t.square) && (V[t.type] > V[pt] || attackers(a, t.square, S).length === 0) && t.type !== 'k') { out.add('pin'); break; }
      for (const at of attackers(a, ps, S)) if (pl.includes(at) && V[pt] > V[a.get(at).type]) { out.add('pin'); break; }
    }

    // Skewer (Lichess's rule): our slider takes on a line that the bigger piece in front of it just stepped off.
    if (i >= 2 && m.captured && SLIDE[m.piece] && !a.isCheckmate()) {
      const op = mv[i - 1];
      if (op.to !== m.to && (between(m.from, m.to) || []).includes(op.from) && V[op.piece] > V[m.captured]) out.add('skewer');
    }

    // X-ray: we take, they take back, and a slider behind takes again through the square they came from.
    if (m.captured && next && next.to === m.to && next.captured && m2 && m2.to === m.to && SLIDE[m2.piece]) {
      const path = between(m2.from, m.to); if (path && path.includes(next.from)) out.add('xray');
    }

    if (i >= 2) {
      const pm = mv[i - 2], op = mv[i - 1], gp = pos[i - 1], ggp = pos[i - 2];   // our previous move, their reply
      const z = m.to;
      // Deflection (Lichess's rule): our forcing move (a check, or a piece they took) pulled a defender away from z, and now we take on z.
      if ((m.captured || m.promotion) && (!pm.captured || V[pm.captured] < V[pm.piece]) && z !== op.to && z !== pm.to &&
          (op.to === pm.to || gp.isCheck()) && attacksSq(gp, op.from, z) && !attacksSq(b, op.to, z)) out.add('deflection');
      // Clearance (Lichess's rule): our previous move got a piece out of the way, and a slider now uses that square or line.
      if (!m.captured && SLIDE[m.piece] && !pm.promotion && pm.to !== m.from && pm.to !== m.to && !b.isCheck() && (!a.isCheck() || op.piece !== 'k') &&
          (pm.from === m.to || (between(m.from, m.to) || []).includes(pm.from)) && (!pm.captured || badSpot(gp, pm.to))) out.add('clearance');
      // Interference: our previous move landed between their slider and the loose piece we now take.
      if (m.captured && attackers(b, z, O).length === 0) {
        for (const d of attackers(ggp, z, O)) if (SLIDE[ggp.get(d).type] && (between(z, d) || []).includes(pm.to)) { out.add('clearance'); break; }
      }
      // Capturing the defender (Lichess's rule): we took the piece that guarded z, and now z is loose and falls.
      if ((m.captured && m.piece !== 'k' && V[m.captured] <= V[m.piece] && attackers(b, z, O).length === 0 && op.to !== z) || a.isCheckmate()) {
        if (!gp.isCheck() && pm.to !== m.from && pm.captured && attackersOf(ggp, z, pm.to) && !ggp.isCheck()) out.add('defender');
      }
      // Trapped piece (Lichess's rule): what we take now had nowhere safe to go on their last move.
      if (m.captured && m.captured !== 'p') {
        const from = op.to === z ? op.from : z;
        if (trapped(gp, from)) out.add('trapped');
      }
    }

    // Attraction (Lichess's rule): they take on the square we moved to with king, queen or rook, and we hit it there.
    if (next && m2 && next.to === m.to && ['k', 'q', 'r'].includes(next.piece)) {
      const c3 = pos[i + 3];
      if (c3 && attackers(c3, m.to, S).includes(m2.to)) {
        if (next.piece === 'k') out.add('attraction');
        else if (mv[i + 4] && mv[i + 4].to === m.to) out.add('attraction');
      }
    }
  }

  // Quiet move (Lichess's rule): one of our moves, not the last, gives no check, takes nothing, attacks nothing and is not a big pawn push.
  for (let i = 0; i < mv.length - 1; i += 2) {
    const m = mv[i], a = pos[i + 1], b = pos[i];
    const adv = m.piece === 'p' && (S === 'w' ? +m.to[1] >= 6 : +m.to[1] <= 3);
    if (m.captured || m.promotion || a.isCheck() || b.isCheck() || m.piece === 'k' || adv) continue;
    if (pieces(a, O).some(p => attacksSq(a, m.to, p.square))) continue;
    out.add('quiet'); break;
  }

  // Intermezzo (Lichess's rule): they took on t, we could take back at once but played something else first, then took on t.
  for (let i = 2; i < mv.length; i += 2) {
    const m = mv[i]; if (!m.captured) continue;
    const t = m.to, op = mv[i - 1], pm = mv[i - 2];
    if (attackers(pos[i - 1], t, O).includes(op.from) || pm.to === t) continue;
    const prevTook = i === 2 ? took === t : (mv[i - 3].to === t && !!mv[i - 3].captured);
    if (!prevTook) continue;
    const before = pos[i - 2];
    if (before.moves({ square: m.from, verbose: true }).some(x => x.to === t)) { out.add('intermezzo'); break; }
  }
  return out;
}

// What a line wins for the side to move: material points by its end (mate counts as 50).
export function lineGain(fen, line) {
  const c = new Chess(fen), S = c.turn(), m0 = material(c, S);
  for (const u of line) if (!play(c, u)) break;
  if (c.isCheckmate()) return c.turn() === S ? -50 : 50;
  return material(c, S) - m0;
}

// Cut an engine line down to a puzzle: stop at our first move after which the win is safe (mate, or 2+ points up
// once they have replied). Engine lines run on past the point, and the extra moves would read as other motifs.
export function trimLine(fen, line) {
  const c = new Chess(fen), S = c.turn(), m0 = material(c, S), ms = [];
  for (const u of line) { if (!play(c, u)) break; ms.push(u); }
  const c2 = new Chess(fen);
  for (let i = 0; i < ms.length; i++) {
    play(c2, ms[i]);
    if (i % 2 === 0) {
      if (c2.isCheckmate()) return ms.slice(0, i + 1);
      if (i + 1 < ms.length) { const c3 = new Chess(c2.fen()); play(c3, ms[i + 1]); if (material(c3, S) >= m0 + 2) return ms.slice(0, i + 1); }
      else if (material(c2, S) >= m0 + 2) return ms.slice(0, i + 1);
    }
  }
  return ms;
}

// Was the side to move facing a threat? If the other side could move now, would it mate or win material at once?
export function threatened(fen) {
  const f = fen.split(' '); f[1] = f[1] === 'w' ? 'b' : 'w'; f[3] = '-';
  let c; try { c = new Chess(f.join(' ')); } catch { return false; }
  if (c.isCheck()) return false;   // can't flip when the side to move is in check
  for (const m of c.moves({ verbose: true })) {
    const c2 = new Chess(c.fen()); c2.move(m);
    if (c2.isCheckmate()) return true;
    if (m.captured && m.captured !== 'p' && (attackers(c2, m.to, c2.turn()).length === 0 || V[m.captured] > V[m.piece])) return true;
  }
  return false;
}
