import { describe, expect, it } from 'vitest';
import { ARENA, matchWorldBrushes } from '../map/arena.ts';
import { vec3 } from '../math.ts';
import { TICK_DT } from '../constants.ts';
import { emptyCmd, Buttons } from '../input.ts';
import { MOVEMENT_PRESETS } from '../movement/config.ts';
import { buildCollisionWorld } from '../world/collision.ts';
import { NavGrid } from '../bots/nav.ts';
import { TANK_START } from '../study/economy.ts';
import { Match, PROTECT_SECONDS, type MatchOptions } from './match.ts';

const world = buildCollisionWorld({ brushes: matchWorldBrushes() });
const cfg = MOVEMENT_PRESETS.valorant;
const make = (o: Partial<MatchOptions> = {}): Match =>
  new Match({ mode: 'team', difficulty: 'normal', players: 8, seconds: 180, target: 999, seed: 7, human: false, ...o }, ARENA, world, cfg);
const run = (m: Match, seconds: number): void => {
  for (let i = 0; i < seconds * 64; i++) m.step(null, TICK_DT);
};

describe('NavGrid', () => {
  const nav = new NavGrid(world, -1536, -1024, 1536, 1024);
  it('connects the bases, the mid platform and the catwalk', () => {
    const a = vec3(-1408, 0, 0);
    for (const b of [vec3(1408, 0, 0), vec3(0, 96, 0), vec3(0, 128, 990), vec3(0, 0, -800)]) {
      const path = nav.findPath(a, b);
      expect(path.length).toBeGreaterThan(10);
      expect(Math.abs(path.at(-1)!.y - b.y)).toBeLessThan(2);
    }
  });
  it('never climbs more than a step between waypoints', () => {
    const path = nav.findPath(vec3(-1408, 0, 0), vec3(0, 128, 990));
    for (let i = 1; i < path.length; i++) expect(path[i]!.y - path[i - 1]!.y).toBeLessThanOrEqual(19);
  });
});

describe('Match', () => {
  it('plays itself: both teams score, nobody leaves the map or gets stuck', () => {
    const m = make();
    const far = new Map<number, number>();
    const last = new Map(m.players.map((c) => [c.id, { ...c.state.pos }]));
    for (let s = 0; s < 120; s++) {
      run(m, 1);
      for (const c of m.players) {
        const p = last.get(c.id)!;
        far.set(c.id, (far.get(c.id) ?? 0) + Math.hypot(c.state.pos.x - p.x, c.state.pos.z - p.z));
        last.set(c.id, { ...c.state.pos });
        expect(Math.abs(c.state.pos.x)).toBeLessThan(1536);
        expect(Math.abs(c.state.pos.z)).toBeLessThan(1024);
      }
    }
    expect(m.score[0]).toBeGreaterThan(2);
    expect(m.score[1]).toBeGreaterThan(2);
    for (const d of far.values()) expect(d).toBeGreaterThan(4000);
  });

  it('is deterministic for a seed', () => {
    const a = make({ mode: 'ffa' });
    const b = make({ mode: 'ffa' });
    run(a, 30);
    run(b, 30);
    expect(a.score).toEqual(b.score);
    expect(a.players.map((c) => c.state.pos)).toEqual(b.players.map((c) => c.state.pos));
  });

  it('ends on the clock and on the target score', () => {
    const m = make({ seconds: 1 });
    run(m, 1.1);
    expect(m.over).toBe(true);
    const t = make({ target: 1 });
    run(t, 90);
    expect(t.over).toBe(true);
    expect(Math.max(...t.score)).toBe(1);
  });

  it('spends the tank per shot, stops when dry, and refills by answering', () => {
    const m = make({ human: true, players: 2 });
    const me = m.local!;
    const cmd = { ...emptyCmd(), buttons: Buttons.FIRE, pitch: 1 };
    const tick = (n: number) => {
      for (let i = 0; i < n; i++) {
        me.protect = PROTECT_SECONDS; // keep the opponent out of this test
        m.step(cmd, TICK_DT);
      }
    };
    tick(64 * 8);
    expect(me.stats.shots).toBe(TANK_START);
    expect(me.tank).toBe(0);
    m.setStudying(me, true);
    m.reward(me, 1);
    expect(me.tank).toBe(24);
    tick(30);
    expect(me.stats.shots).toBe(TANK_START); // no firing while the panel is open
    m.setStudying(me, false);
    tick(64);
    expect(me.stats.shots).toBeGreaterThan(TANK_START);
  });

  it('offers a power-up when the bar fills, and applies the choice', () => {
    const m = make({ human: true, players: 2 });
    const me = m.local!;
    for (let s = 1; s <= 4 && !me.offer; s++) m.reward(me, s);
    expect(me.offer).toHaveLength(3);
    me.offer = ['boots', 'rapid', 'shield'];
    expect(m.choosePower(me, 0)).toBe('boots');
    m.step(emptyCmd(), TICK_DT);
    expect(me.mods.speedScale).toBeGreaterThan(1.3);
    expect(m.choosePower(me, 1)).toBeNull();
  });

  it('protects and pays extra in your own study booth only', () => {
    const m = make({ human: true, players: 2 });
    const me = m.local!;
    me.state.pos.x = -1456;
    me.state.pos.z = -416;
    m.step(emptyCmd(), TICK_DT);
    expect(me.hidden).toBe(true);
    me.tank = 0;
    expect(m.reward(me, 1).paint).toBe(36);
    me.state.pos.x = 1456;
    m.step(emptyCmd(), TICK_DT);
    expect(me.hidden).toBe(false);
  });
});
