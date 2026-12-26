// Bot behavior. A bot sees what a player could see and acts through the same UserCmd a
// player sends, so it obeys the same movement, spread and paint rules.
//
// See an opponent -> react -> track with a wandering aim error -> fire in bursts
// while strafing. Lose them -> go where they were last seen. Nothing around -> walk
// toward the action. Out of paint -> stop and study for a few seconds, like a player.

import { Buttons, type UserCmd } from '../input.ts';
import { type Vec3, DEG2RAD, copy, vec3 } from '../math.ts';
import { type Rng, nextFloat, nextRange } from '../rng.ts';
import { emptyTrace, traceRay } from '../world/collision.ts';
import type { CollisionWorld } from '../world/types.ts';
import type { WeaponDef, WeaponId } from '../weapons.ts';
import type { NavGrid } from './nav.ts';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface BotSkill {
  /** seconds between seeing an opponent and firing */
  reaction: number;
  /** size of the wandering aim error, degrees */
  aimError: number;
  /** fastest view turn, degrees/s */
  turnRate: number;
  /** seconds of trigger per burst, and the pause after it */
  burst: number;
  pause: number;
  /** chance to stop and shoot accurately rather than strafe */
  plant: number;
  /** paint that bot hits put on a human, as a fraction */
  paint: number;
  /** seconds a refill takes */
  study: number;
}

export const BOT_SKILLS: Record<Difficulty, BotSkill> = {
  easy: { reaction: 0.75, aimError: 5.5, turnRate: 200, burst: 0.3, pause: 0.85, plant: 0.15, paint: 0.5, study: 8 },
  normal: { reaction: 0.45, aimError: 3.4, turnRate: 330, burst: 0.4, pause: 0.55, plant: 0.35, paint: 0.7, study: 6.5 },
  hard: { reaction: 0.25, aimError: 1.8, turnRate: 560, burst: 0.55, pause: 0.32, plant: 0.6, paint: 0.95, study: 5 },
};

/** What a brain needs to know about anyone, including itself. */
export interface BotView {
  id: number;
  alive: boolean;
  hidden: boolean;
  state: { pos: Vec3; vel: Vec3; ducked: boolean };
}

const SIGHT = 2100;
const HALF_FOV = 60 * DEG2RAD;
/** noticed all around at this range: footsteps */
const HEAR = 260;
const MEMORY = 3.5;
/** preferred fighting distance */
const RANGE: Record<WeaponId, number> = { splatter: 520, lobber: 620, spritzer: 190 };

function wrap(a: number): number {
  a %= Math.PI * 2;
  return a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const from = vec3();
const to = vec3();
const tr = emptyTrace();

export class BotBrain {
  yaw = 0;
  pitch = 0;
  target = -1;
  private seenFor = 0;
  private lostFor = Infinity;
  private readonly lastSeen = vec3();
  private readonly goal = vec3();
  private path: Vec3[] = [];
  private repathIn = 0;
  private scanIn: number;
  private strafe = 1;
  private strafeFor = 0;
  private planted = false;
  private firing = false;
  private triggerFor = 0;
  private tap = false;
  private errYaw = 0;
  private errPitch = 0;
  private wantYaw = 0;
  private wantPitch = 0;
  private stuckFor = 0;
  private detourFor = 0;
  private detourYaw = 0;

  constructor(
    readonly weapon: WeaponId,
    readonly slot: number,
    private readonly skill: BotSkill,
    private readonly rng: Rng,
  ) {
    this.scanIn = nextRange(rng, 0, 0.15);
    this.repathIn = nextRange(rng, 0, 0.5);
  }

  spawn(yaw: number): void {
    this.yaw = yaw;
    this.pitch = 0;
    this.target = -1;
    this.seenFor = 0;
    this.lostFor = Infinity;
    this.path.length = 0;
    this.repathIn = 0;
    this.stuckFor = 0;
    this.detourFor = 0;
  }

  /** Hit from `pos`: turn around and look there. */
  alert(pos: Vec3): void {
    if (this.target >= 0) return;
    copy(this.lastSeen, pos);
    this.lostFor = 0;
    this.repathIn = 0;
  }

  think(out: UserCmd, me: BotView, foes: readonly BotView[], world: CollisionWorld, nav: NavGrid, def: WeaponDef, studying: boolean, dt: number): void {
    const p = me.state.pos;
    out.forward = out.side = 0;
    out.buttons = 0;
    out.weapon = this.slot;

    if (studying) {
      // sitting down with a book: crouched, looking down, easy to splat
      this.target = -1;
      this.seenFor = 0;
      this.turn(this.yaw, -30 * DEG2RAD, dt, 0.25);
      out.buttons = Buttons.CROUCH;
      out.yaw = this.yaw;
      out.pitch = this.pitch;
      return;
    }

    this.scanIn -= dt;
    if (this.scanIn <= 0) {
      this.scanIn = 0.12;
      this.scan(me, foes, world);
    }
    let foe: BotView | undefined;
    if (this.target >= 0) foe = foes.find((f) => f.id === this.target);
    if (foe && (!foe.alive || foe.hidden)) {
      this.target = -1;
      foe = undefined;
      this.lostFor = Infinity;
    }

    let moveX = 0;
    let moveZ = 0;
    if (foe) {
      this.seenFor += dt;
      copy(this.lastSeen, foe.state.pos);
      this.lostFor = 0;
      const dist = this.aimAt(me, foe, def, dt);
      this.pullTrigger(out, dist, def, dt);
      const m = this.fight(p, foe, dist, dt);
      moveX = m.x;
      moveZ = m.z;
    } else {
      this.seenFor = 0;
      this.firing = false;
      this.lostFor += dt;
      this.repathIn -= dt;
      if (this.repathIn <= 0 || !this.path.length) this.chooseGoal(p, foes, nav);
      const w = this.follow(p, nav);
      moveX = w.x;
      moveZ = w.z;
      if (moveX || moveZ) this.turn(Math.atan2(-moveX, -moveZ), 0, dt, 0.7);
    }

    // walking into something: hop, then sidestep and plan again
    const wants = Math.hypot(moveX, moveZ) > 0.1;
    const speed = Math.hypot(me.state.vel.x, me.state.vel.z);
    this.stuckFor = wants && speed < 30 ? this.stuckFor + dt : 0;
    if (this.stuckFor > 0.35) {
      this.stuckFor = 0;
      out.buttons |= Buttons.JUMP;
      this.detourFor = 0.4;
      this.detourYaw = nextFloat(this.rng) * Math.PI * 2;
      this.repathIn = 0;
    }
    if (this.detourFor > 0) {
      this.detourFor -= dt;
      moveX = -Math.sin(this.detourYaw);
      moveZ = -Math.cos(this.detourYaw);
    }

    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    out.forward = clamp(-moveX * s - moveZ * c, -1, 1);
    out.side = clamp(moveX * c - moveZ * s, -1, 1);
    out.yaw = this.yaw;
    out.pitch = this.pitch;
  }

  private scan(me: BotView, foes: readonly BotView[], world: CollisionWorld): void {
    const p = me.state.pos;
    let best = -1;
    let bestScore = Infinity;
    for (const f of foes) {
      if (!f.alive || f.hidden) continue;
      const dx = f.state.pos.x - p.x;
      const dz = f.state.pos.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > SIGHT) continue;
      const off = Math.abs(wrap(Math.atan2(-dx, -dz) - this.yaw));
      if (f.id !== this.target && d > HEAR && off > HALF_FOV) continue;
      // chest height, so a low wall hides a crouched player
      from.x = p.x;
      from.y = p.y + (me.state.ducked ? 30 : 62);
      from.z = p.z;
      to.x = f.state.pos.x;
      to.y = f.state.pos.y + (f.state.ducked ? 26 : 54);
      to.z = f.state.pos.z;
      if (traceRay(world, from, to, tr).fraction < 1) continue;
      const score = d * (f.id === this.target ? 0.6 : 1);
      if (score < bestScore) {
        bestScore = score;
        best = f.id;
      }
    }
    if (best !== this.target) this.seenFor = 0;
    this.target = best;
  }

  /** Track the target with lead, drop and a wandering error. Returns the distance. */
  private aimAt(me: BotView, foe: BotView, def: WeaponDef, dt: number): number {
    const p = me.state.pos;
    const f = foe.state;
    const st = def.stats;
    const dist = Math.max(1, Math.hypot(f.pos.x - p.x, f.pos.z - p.z));
    // time of flight with drag, close enough for aiming
    const t = Math.min(1.5, dist / (st.ballSpeed * Math.exp((-st.ballDrag * dist) / st.ballSpeed / 2)));
    const x = f.pos.x + f.vel.x * t - p.x;
    const z = f.pos.z + f.vel.z * t - p.z;
    const y = f.pos.y + (f.ducked ? 20 : 40) - (p.y + (me.state.ducked ? 30 : 64)) + 0.5 * st.ballGravity * t * t;

    // error settles the longer the target stays in view, and never fully goes away
    const size = this.skill.aimError * (0.55 + 0.9 * Math.exp(-this.seenFor * 1.1)) * DEG2RAD;
    const k = 1 - Math.exp(-dt * 3.5);
    if (nextFloat(this.rng) < dt * 3) {
      this.wantYaw = nextRange(this.rng, -1, 1);
      this.wantPitch = nextRange(this.rng, -0.6, 0.6);
    }
    this.errYaw += (this.wantYaw * size - this.errYaw) * k;
    this.errPitch += (this.wantPitch * size - this.errPitch) * k;
    this.turn(Math.atan2(-x, -z) + this.errYaw, Math.atan2(y, Math.hypot(x, z)) + this.errPitch, dt, 1);
    this.offTarget = Math.abs(wrap(Math.atan2(-x, -z) - this.yaw));
    return dist;
  }

  private offTarget = 0;

  private turn(yaw: number, pitch: number, dt: number, rate: number): void {
    const max = this.skill.turnRate * rate * DEG2RAD * dt;
    const ease = 1 - Math.exp(-dt * 14 * rate);
    this.yaw = wrap(this.yaw + clamp(wrap(yaw - this.yaw) * ease, -max, max));
    this.pitch += clamp((pitch - this.pitch) * ease, -max, max);
  }

  private pullTrigger(out: UserCmd, dist: number, def: WeaponDef, dt: number): void {
    if (this.seenFor < this.skill.reaction) return;
    this.triggerFor -= dt;
    if (this.triggerFor <= 0) {
      this.firing = !this.firing;
      this.triggerFor = (this.firing ? this.skill.burst : this.skill.pause) * nextRange(this.rng, 0.7, 1.4);
    }
    const inRange = dist < (def.id === 'spritzer' ? 520 : def.id === 'lobber' ? 1300 : 1900);
    if (!this.firing || !inRange || this.offTarget > Math.atan2(40, dist) + 0.05) return;
    // semi-automatic markers need the trigger let go between shots
    this.tap = !this.tap;
    if (def.stats.automatic || this.tap) out.buttons |= Buttons.FIRE;
  }

  private readonly dir = { x: 0, z: 0 };

  private fight(p: Vec3, foe: BotView, dist: number, dt: number): { x: number; z: number } {
    this.strafeFor -= dt;
    if (this.strafeFor <= 0) {
      this.strafeFor = nextRange(this.rng, 0.35, 1);
      if (nextFloat(this.rng) < 0.65) this.strafe = -this.strafe;
      this.planted = nextFloat(this.rng) < this.skill.plant;
    }
    const nx = (foe.state.pos.x - p.x) / dist;
    const nz = (foe.state.pos.z - p.z) / dist;
    const want = RANGE[this.weapon];
    const push = clamp((dist - want) / 160, -0.7, 1);
    const side = this.planted ? 0 : this.strafe * 0.9;
    this.dir.x = nx * push - nz * side;
    this.dir.z = nz * push + nx * side;
    if (this.planted && this.firing && Math.abs(push) < 0.9) this.dir.x = this.dir.z = 0;
    return this.dir;
  }

  private chooseGoal(p: Vec3, foes: readonly BotView[], nav: NavGrid): void {
    this.repathIn = nextRange(this.rng, 1.2, 2.4);
    if (this.lostFor < MEMORY) copy(this.goal, this.lastSeen);
    else {
      // drift toward a random opponent, off by enough that it is a hunch and not a wallhack
      const alive = foes.filter((f) => f.alive && !f.hidden);
      const f = alive[Math.floor(nextFloat(this.rng) * alive.length)];
      if (f) {
        this.goal.x = clamp(f.state.pos.x + nextRange(this.rng, -400, 400), nav.minX + 48, -nav.minX - 48);
        this.goal.z = clamp(f.state.pos.z + nextRange(this.rng, -400, 400), nav.minZ + 48, -nav.minZ - 48);
      } else {
        this.goal.x = nextRange(this.rng, -900, 900);
        this.goal.z = nextRange(this.rng, -900, 900);
      }
      this.repathIn += 4;
    }
    nav.findPath(p, this.goal, this.path);
    if (!this.path.length) {
      this.repathIn = 0.3;
      this.lostFor = Infinity;
    }
  }

  private follow(p: Vec3, nav: NavGrid): { x: number; z: number } {
    const path = this.path;
    while (path.length && Math.hypot(path[0]!.x - p.x, path[0]!.z - p.z) < 22) path.shift();
    // cut the corner when the next few waypoints are in a straight walk
    while (path.length > 1 && nav.lineClear(p.x, p.z, path[1]!.x, path[1]!.z)) path.shift();
    const w = path[0];
    const len = w ? Math.hypot(w.x - p.x, w.z - p.z) : 0;
    this.dir.x = w && len > 0 ? (w.x - p.x) / len : 0;
    this.dir.z = w && len > 0 ? (w.z - p.z) / len : 0;
    return this.dir;
  }
}
