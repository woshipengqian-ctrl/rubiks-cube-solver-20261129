// Rubik's Cube solver — Herbert Kociemba's two-phase algorithm, implemented from scratch.
// One program answers a whole set of 10 scrambled cubes in a single run: it reads
// /input/<id>/cube.txt (a 54-letter facelet string) and writes /output/<id>/solution.txt
// (moves in the half-turn metric, whitespace separated).
//
// Method: phase 1 drives the cube into the subgroup <U, D, R2, F2, L2, B2> (all corners and
// edges oriented, the four middle-slice edges back in the slice); phase 2 finishes inside
// that subgroup. Both phases are depth-first iterative-deepening (IDA*) searches guided by
// pruning tables built once by breadth-first search over combined coordinates. The driver
// enumerates phase-1 depths in increasing order and, for every phase-1 solution, takes the
// shortest phase-2 finish, keeping the best total it finds inside a fixed node budget.
// The budget is counted in search nodes, never in wall-clock time, so two runs on the
// same set write byte-identical answers.
//
// Run: node main.ts  (Node 22; MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override /input /output)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cube model

const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A move number is face * 3 + power: power 0 a quarter turn, 1 a half turn, 2 a
// counter-clockwise quarter turn. Faces in FACES order: U=0, R=1, F=2, D=3, L=4, B=5.

// Corner slots URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edge slots UR, UF, UL, UB,
// DR, DF, DL, DB, FR, FL, BL, BR. Each quarter turn is a permutation of the cubies
// plus an orientation delta for the cubie landing on each slot.
const CP_Q = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO_Q = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP_Q = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EO_Q = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions (0-based, faces U R F D L B, nine facelets each) of each cubie,
// in the order its colours are listed in CORNER_COLOR / EDGE_COLOR.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function solvedCube() {
  return {
    cp: Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Int8Array(8),
    ep: Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Int8Array(12),
  };
}

// Applies one clockwise quarter turn of face f to cube c, in place.
function applyQuarter(c, f) {
  const cp = CP_Q[f], co = CO_Q[f], ep = EP_Q[f], eo = EO_Q[f];
  const ncp = new Int8Array(8), nco = new Int8Array(8);
  const nep = new Int8Array(12), neo = new Int8Array(12);
  for (let to = 0; to < 8; to++) {
    const from = cp[to];
    ncp[to] = c.cp[from];
    nco[to] = (c.co[from] + co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = ep[to];
    nep[to] = c.ep[from];
    neo[to] = (c.eo[from] + eo[to]) % 2;
  }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
  return c;
}

// Applies move number m (face * 3 + power) to cube c, in place.
function applyMove(c, m) {
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyQuarter(c, (m / 3) | 0);
  return c;
}

function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// The cube a 54-letter facelet string names, or null when it names no cube.
function fromFacelets(s) {
  if (typeof s !== 'string' || s.length !== 54) return null;
  for (let i = 0; i < 54; i++) if (FACES.indexOf(s[i]) < 0) return null;
  for (let f = 0; f < 6; f++) if (s[f * 9 + 4] !== FACES[f]) return null;
  const c = solvedCube();
  const seenC = new Uint8Array(8), seenE = new Uint8Array(12);
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELET[i];
    let ori = 0;
    while (ori < 3 && s[fl[ori]] !== 'U' && s[fl[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[fl[ori]], b = s[fl[(ori + 1) % 3]], d = s[fl[(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      const cc = CORNER_COLOR[k];
      if (cc[0] === a && cc[1] === b && cc[2] === d) { j = k; break; }
    }
    if (j < 0 || seenC[j]) return null;
    seenC[j] = 1; c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELET[i];
    const a = s[fl[0]], b = s[fl[1]];
    let j = -1, o = 0;
    for (let k = 0; k < 12; k++) {
      const ec = EDGE_COLOR[k];
      if (ec[0] === a && ec[1] === b) { j = k; break; }
      if (ec[0] === b && ec[1] === a) { j = k; o = 1; break; }
    }
    if (j < 0 || seenE[j]) return null;
    seenE[j] = 1; c.ep[i] = j; c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ------------------------------------------------------------------ coordinates

const Cnk = (n, k) => {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};

const N_TWIST = 2187; // 3^7
const N_FLIP = 2048; // 2^11
const N_SLICE = 495; // C(12,4)
const N_CP = 40320; // 8!
const N_EP = 40320; // 8!
const N_SP = 24; // 4!

// Corner twist: base-3 number of co[0..6]; co[7] is fixed by the twist sum.
function twistOf(co) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
}
function setTwist(c, v) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    sum += c.co[i];
    v = (v / 3) | 0;
  }
  c.co[7] = (3 - (sum % 3)) % 3;
}

// Edge flip: base-2 number of eo[0..10]; eo[11] is fixed by the flip sum.
function flipOf(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
}
function setFlip(c, v) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    sum += c.eo[i];
    v = (v / 2) | 0;
  }
  c.eo[11] = (2 - (sum % 2)) % 2;
}

// Slice: which 4 of the 12 edge slots hold the middle-slice edges (FR, FL, BL, BR,
// cubies 8..11), ranked by the combinatorial number system, counted down from the
// solved arrangement so the solved cube — slice edges on slots 8..11 — has index 0,
// the value the subgroup (all slice edges in the slice) is recognised by. With the
// slice edges on slots p0 < p1 < p2 < p3 the index is
// 494 - (C(p0,1) + C(p1,2) + C(p2,3) + C(p3,4)).
function sliceOf(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return (N_SLICE - 1) - (Cnk(p[0], 1) + Cnk(p[1], 2) + Cnk(p[2], 3) + Cnk(p[3], 4));
}
function setSlice(c, idx) {
  idx = (N_SLICE - 1) - idx;
  let p3 = 11;
  while (Cnk(p3, 4) > idx) p3--;
  idx -= Cnk(p3, 4);
  let p2 = p3 - 1;
  while (Cnk(p2, 3) > idx) p2--;
  idx -= Cnk(p2, 3);
  let p1 = p2 - 1;
  while (Cnk(p1, 2) > idx) p1--;
  idx -= Cnk(p1, 2);
  const p0 = idx;
  const slots = [p0, p1, p2, p3];
  let next = 0;
  for (let i = 0; i < 12; i++) {
    if (slots.includes(i)) c.ep[i] = 8 + slots.indexOf(i);
    else c.ep[i] = next++;
  }
}

// Corner permutation: Lehmer code of cp (0..40319).
function cpIdxOf(cp) {
  let v = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (cp[j] < cp[i]) smaller++;
    v = v * (8 - i) + smaller;
  }
  return v;
}
function setCp(c, idx) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  const divs = [5040, 720, 120, 24, 6, 2, 1, 1];
  for (let i = 0; i < 8; i++) {
    const k = (idx / divs[i]) | 0;
    idx -= k * divs[i];
    c.cp[i] = avail.splice(k, 1)[0];
  }
  c.co.fill(0);
}

// Permutation of the eight U/D edges (slots 0..7, cubies 0..7): Lehmer code.
function ep8IdxOf(ep) {
  let v = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (ep[j] < ep[i]) smaller++;
    v = v * (8 - i) + smaller;
  }
  return v;
}
function setEp8(c, idx) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  const divs = [5040, 720, 120, 24, 6, 2, 1, 1];
  for (let i = 0; i < 8; i++) {
    const k = (idx / divs[i]) | 0;
    idx -= k * divs[i];
    c.ep[i] = avail.splice(k, 1)[0];
  }
  for (let i = 8; i < 12; i++) c.ep[i] = i;
  c.eo.fill(0);
}

// Permutation of the four slice edges within the slice slots: Lehmer code (0..23).
function spIdxOf(ep) {
  let v = 0;
  for (let i = 0; i < 4; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (ep[8 + j] < ep[8 + i]) smaller++;
    v = v * (4 - i) + smaller;
  }
  return v;
}
function setSp(c, idx) {
  const avail = [8, 9, 10, 11];
  const divs = [6, 2, 1, 1];
  for (let i = 0; i < 4; i++) {
    const k = (idx / divs[i]) | 0;
    idx -= k * divs[i];
    c.ep[8 + i] = avail.splice(k, 1)[0];
  }
  for (let i = 0; i < 8; i++) c.ep[i] = i;
  c.eo.fill(0);
}

// Parity of a corner permutation (inversion count mod 2).
function parityOf(cp) {
  let inv = 0;
  for (let i = 0; i < 8; i++)
    for (let j = i + 1; j < 8; j++)
      if (cp[i] > cp[j]) inv++;
  return inv % 2;
}

// ------------------------------------------------------------------ move tables

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// The moves allowed after a move of face `last` (last = 6 means none yet): no face
// twice running, and of an opposite pair (U/D, R/L, F/B) only the first-named face
// may follow the second, so U D and D U are not both searched.
function allowedAfter(last, moves) {
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    if (last === 6 || (f !== last && f !== last - 3)) out.push(m);
  }
  return out;
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => allowedAfter(last, Array.from({ length: 18 }, (_, m) => m)));
const NEXT2 = Array.from({ length: 7 }, (_, last) => allowedAfter(last, MOVES2));

// Move tables per coordinate, built by setting a representative cube and turning it.
let TWIST_T, FLIP_T, SLICE_T; // [coord * 18 + move]
let CP_T2, EP_T2, SP_T2; // phase-2 move tables, [coord * 10 + k] over MOVES2
let PARITY_FLIP2; // [k] over MOVES2: whether the move flips corner parity

function buildMoveTables() {
  const c = solvedCube();
  TWIST_T = new Int16Array(N_TWIST * 18);
  for (let i = 0; i < N_TWIST; i++) {
    setTwist(c, i);
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      TWIST_T[i * 18 + m] = twistOf(d.co);
    }
  }
  FLIP_T = new Int16Array(N_FLIP * 18);
  for (let i = 0; i < N_FLIP; i++) {
    setFlip(c, i);
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      FLIP_T[i * 18 + m] = flipOf(d.eo);
    }
  }
  SLICE_T = new Int16Array(N_SLICE * 18);
  for (let i = 0; i < N_SLICE; i++) {
    setSlice(c, i);
    for (let m = 0; m < 18; m++) {
      const d = cloneCube(c);
      applyMove(d, m);
      SLICE_T[i * 18 + m] = sliceOf(d.ep);
    }
  }
  CP_T2 = new Int32Array(N_CP * 10); // corner indices reach 40319: past Int16
  for (let i = 0; i < N_CP; i++) {
    setCp(c, i);
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMove(d, MOVES2[k]);
      CP_T2[i * 10 + k] = cpIdxOf(d.cp);
    }
  }
  EP_T2 = new Int32Array(N_EP * 10); // edge indices reach 40319: past Int16
  for (let i = 0; i < N_EP; i++) {
    setEp8(c, i);
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMove(d, MOVES2[k]);
      EP_T2[i * 10 + k] = ep8IdxOf(d.ep);
    }
  }
  SP_T2 = new Int16Array(N_SP * 10);
  for (let i = 0; i < N_SP; i++) {
    setSp(c, i);
    for (let k = 0; k < 10; k++) {
      const d = cloneCube(c);
      applyMove(d, MOVES2[k]);
      SP_T2[i * 10 + k] = spIdxOf(d.ep);
    }
  }
  // A phase-2 move flips corner parity exactly when its corner permutation is odd.
  PARITY_FLIP2 = new Uint8Array(10);
  for (let k = 0; k < 10; k++) {
    const d = solvedCube();
    applyMove(d, MOVES2[k]);
    PARITY_FLIP2[k] = parityOf(d.cp);
  }
}

// ------------------------------------------------------------------ pruning tables

// Breadth-first distances over a coordinate product. `size` states, `next(state, k)`
// the successor under move k of `moves`. 255 means unreached.
function bfsPruning(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  table[0] = 0;
  queue[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = table[s] + 1;
    for (let k = 0; k < moves.length; k++) {
      const ns = next(s, moves[k], k);
      if (table[ns] === 255) {
        table[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return table;
}

let P_SLICE_TWIST, P_SLICE_FLIP; // phase 1: [twist * 495 + slice], [flip * 495 + slice]
let P_CP, P_EP; // phase 2: [(cp * 24 + sp) * 2 + parity], [(ep * 24 + sp) * 2 + parity]

function buildPruningTables() {
  const all18 = Array.from({ length: 18 }, (_, m) => m);
  P_SLICE_TWIST = bfsPruning(N_TWIST * N_SLICE, all18, (s, m) =>
    TWIST_T[((s / N_SLICE) | 0) * 18 + m] * N_SLICE + SLICE_T[(s % N_SLICE) * 18 + m]);
  P_SLICE_FLIP = bfsPruning(N_FLIP * N_SLICE, all18, (s, m) =>
    FLIP_T[((s / N_SLICE) | 0) * 18 + m] * N_SLICE + SLICE_T[(s % N_SLICE) * 18 + m]);
  const moves2k = Array.from({ length: 10 }, (_, k) => k);
  P_CP = bfsPruning(N_CP * N_SP * 2, moves2k, (s, _m, k) => {
    const par = s % 2;
    const sp = ((s / 2) | 0) % N_SP;
    const cp = ((s / 2 / N_SP) | 0);
    return (CP_T2[cp * 10 + k] * N_SP + SP_T2[sp * 10 + k]) * 2 + (par ^ PARITY_FLIP2[k]);
  });
  P_EP = bfsPruning(N_EP * N_SP * 2, moves2k, (s, _m, k) => {
    const par = s % 2;
    const sp = ((s / 2) | 0) % N_SP;
    const ep = ((s / 2 / N_SP) | 0);
    return (EP_T2[ep * 10 + k] * N_SP + SP_T2[sp * 10 + k]) * 2 + (par ^ PARITY_FLIP2[k]);
  });
}

// Lower bounds on the moves still needed: phase 1 to the subgroup, phase 2 to solved.
const h1 = (tw, fl, sl) => Math.max(P_SLICE_TWIST[tw * N_SLICE + sl], P_SLICE_FLIP[fl * N_SLICE + sl]);
const h2 = (cp, ep, sp, par) => Math.max(P_CP[(cp * N_SP + sp) * 2 + par], P_EP[(ep * N_SP + sp) * 2 + par]);

// ------------------------------------------------------------------ the search

// Search nodes spent on one cube. The driver stops improving a cube once this is
// spent, so the run's work — and its wall time — is bounded by counting, not by a
// clock, and two runs on the same set agree byte for byte.
const NODES_PER_CUBE = 20000000;

// Phase 2's move numbers, in the order their tables are indexed, and the reverse map.
const MOVES2_BY_K = MOVES2;
const K_OF_MOVE = new Int8Array(18).fill(-1);
for (let k = 0; k < 10; k++) K_OF_MOVE[MOVES2[k]] = k;

// One cube's search state, shared by the two recursive phases.
function newSearch(budget) {
  return {
    spent: 0,
    budget,
    stop: false,
    best: null, // move numbers of the best solution found
    bestLen: 23, // only a solution strictly shorter than this replaces `best`
    path: new Int8Array(32),
  };
}

// Phase 2: from a cube already in the subgroup, depth-first to `togo` moves.
// Returns true as soon as the cube is solved within `togo` moves.
function phase2(st, depth, togo, cp, ep, sp, par, last) {
  if (++st.spent > st.budget) {
    st.stop = true;
    return false;
  }
  if (togo === 0) return h2(cp, ep, sp, par) === 0;
  if (h2(cp, ep, sp, par) > togo) return false;
  const next = NEXT2[last];
  for (let i = 0; i < next.length; i++) {
    const m = next[i];
    const k = K_OF_MOVE[m];
    st.path[depth] = m;
    if (
      phase2(
        st, depth + 1, togo - 1,
        CP_T2[cp * 10 + k], EP_T2[ep * 10 + k], SP_T2[sp * 10 + k],
        par ^ PARITY_FLIP2[k], (m / 3) | 0,
      )
    ) return true;
    if (st.stop) return false;
  }
  return false;
}

// Runs phase 2 from the subgroup state reached by the first `d1` moves of `path`,
// taking the shortest finish that still beats the incumbent. `cube` is the scrambled
// cube; the path is replayed on a copy to reach the subgroup state.
function tryPhase2(st, d1, cube) {
  const c = cloneCube(cube);
  for (let i = 0; i < d1; i++) applyMove(c, st.path[i]);
  const cp = cpIdxOf(c.cp);
  const ep = ep8IdxOf(c.ep);
  const sp = spIdxOf(c.ep);
  const par = parityOf(c.cp);
  const last = d1 === 0 ? 6 : (st.path[d1 - 1] / 3) | 0;
  const d2min = h2(cp, ep, sp, par);
  for (let d2 = d2min; d1 + d2 < st.bestLen; d2++) {
    if (phase2(st, d1, d2, cp, ep, sp, par, last)) {
      st.best = Array.from(st.path.subarray(0, d1 + d2));
      st.bestLen = d1 + d2;
      return;
    }
    if (st.stop) return;
  }
}

// Phase 1: depth-first to `togo` moves, enumerating every route into the subgroup.
function phase1(st, depth, togo, tw, fl, sl, last, cube) {
  if (++st.spent > st.budget) {
    st.stop = true;
    return;
  }
  if (togo === 0) {
    // In the subgroup, and the last move is not itself a subgroup move, so the
    // phase boundary is not counted twice.
    if (h1(tw, fl, sl) === 0 && (depth === 0 || !IN_MOVES2[st.path[depth - 1]])) {
      tryPhase2(st, depth, cube);
    }
    return;
  }
  if (h1(tw, fl, sl) > togo) return;
  const next = NEXT1[last];
  for (let i = 0; i < next.length; i++) {
    const m = next[i];
    st.path[depth] = m;
    phase1(
      st, depth + 1, togo - 1,
      TWIST_T[tw * 18 + m], FLIP_T[fl * 18 + m], SLICE_T[sl * 18 + m],
      (m / 3) | 0, cube,
    );
    if (st.stop) return;
  }
}

// The shortest solution of `cube` found inside `budget` search nodes, as move
// numbers, or null when the budget ran out before any solution turned up.
//
// The driver enumerates phase-1 depths in increasing order and, for every phase-1
// solution, takes the shortest phase-2 finish, keeping the best total it finds
// until the node budget is spent. Phase 2 runs inline on every subgroup state
// whose promised finish could still beat the incumbent: the phase-2 heuristic
// underestimates the true finish by several moves on some states, so ranking
// states by it and solving only the best few misses the short solutions —
// grinding through the states in order finds them.
function solveCube(cube, budget) {
  const st = newSearch(budget);
  const tw0 = twistOf(cube.co);
  const fl0 = flipOf(cube.eo);
  const sl0 = sliceOf(cube.ep);
  for (let d1 = 0; d1 < st.bestLen && !st.stop; d1++) {
    phase1(st, 0, d1, tw0, fl0, sl0, 6, cube);
  }
  return st.best;
}

// ------------------------------------------------------------------ driver

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruningTables();

for (const id of readdirSync(INPUT_DIR).sort()) {
  let moves = [];
  try {
    const cube = fromFacelets(readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) {
      const found = solveCube(cube, NODES_PER_CUBE);
      if (found !== null) moves = found;
      // A cube with no solution inside the budget still gets an empty answer file:
      // valid in format (0 points) and keeps every instance answered.
    }
  } catch {
    // An unreadable instance still gets its (empty) answer file.
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
