[![Rubik's Cube solver bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/woshipengqian-ctrl/rubiks-cube-solver-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/woshipengqian-ctrl/rubiks-cube-solver-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# Rubik's Cube solver

A Rubik's Cube solver for make.fun's
[Build the best Rubik's Cube solver, 29 November 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
bounty. One program, `main.ts`, answers a whole set of 10 scrambled cubes in a
single run: it reads `/input/<id>/cube.txt` (a 54-letter facelet string) and
writes `/output/<id>/solution.txt` (moves in the half-turn metric).

## Method

Herbert Kociemba's two-phase algorithm, implemented from scratch in a single
self-contained file (Node 22, no dependencies, no network):

- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>` — all
  corners and edges oriented, the four middle-slice edges back in the slice.
- **Phase 2** finishes the cube inside that subgroup.
- Both phases are iterative-deepening depth-first searches (IDA\*) guided by
  pruning tables built once by breadth-first search over combined coordinates
  (twist × slice, flip × slice; corner/edge permutation × slice permutation ×
  parity). All tables are built at run time from the cube's own move
  definitions, so the repository ships no lookup data.
- The driver enumerates phase-1 depths in increasing order and, for every
  phase-1 solution, takes the shortest phase-2 finish, keeping the best total
  it finds inside a fixed search-node budget. The budget is counted in nodes,
  never in wall-clock time, so two runs on the same set write byte-identical
  answers.

On the kit's practice set this scores **658,015** (solutions of 16–21 moves),
against the house baseline's 564,967 (21–22 moves). Every instance is answered.

## Run it locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` also honours the grader's defaults, `/input` and `/output`.
The whole run takes about 10 seconds for a set of 10 cubes on one CPU.

## Licence

MIT — see [LICENSE](LICENSE).
