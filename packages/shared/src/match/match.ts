// A whole match as plain simulation: players and bots, paint tanks, power-ups, study
// rewards, splats, respawns, score and clock. No rendering and no DOM, seeded and
// stepped at the fixed tick, so tests can play a match headless and a game server
// can run the same code.
//
// The local player's movement is stepped by the client loop (it owns prediction);
// everything else, including the local player's marker, is stepped here.

import { Buttons, type UserCmd, emptyCmd } from '../input.ts';
import { type Vec3, copy, set, vec3 } from '../math.ts';
import { type Rng, createRng, nextFloat, nextRange } from '../rng.ts';
import type { MovementConfig } from '../movement/config.ts';
import { type MovementModifiers, type PlayerState, clonePlayerState, createPlayerState, getEyePosition, stepPlayer } from '../movement/pmove.ts';
import type { CollisionWorld, MapDef } from '../world/types.ts';
import { type HitCapsule, type Projectile, type ProjectileHit, createHitCapsule, playerHitCapsule, stepProjectiles } from '../projectile.ts';
import type { MoveSample, ShotInfo } from '../spray.ts';
import { LOADOUT, type Paintable, type ShooterInput, type ShooterState, WEAPONS, type WeaponDef, type WeaponId, applyPaint, cloneWeaponDefs, createShooterState, stepShooter } from '../weapons.ts';
import { BOOTS_SPEED, POWERS, type PowerId, RAPID_COST, SHIELD_PAINT, applyPowerStats, offerPowers } from '../powerups.ts';
import { POWER_FULL, type Reward, SHOT_COST, TANK_MAX, TANK_START, answerReward } from '../study/economy.ts';
import { BOT_SKILLS, BotBrain, type BotSkill, type Difficulty } from '../bots/brain.ts';
import { NavGrid } from '../bots/nav.ts';

export type MatchMode = 'team' | 'ffa';

export interface MatchOptions {
  mode: MatchMode;
  difficulty: Difficulty;
  /** players in the match, counting the local one */
  players: number;
  seconds: number;
  /** splats that win early */
  target: number;
  seed: number;
  /** false = bots only (the menu backdrop) */
  human: boolean;
  humanName?: string;
}

export const RESPAWN_SECONDS = 3;
export const PROTECT_SECONDS = 2;
/** the paint meter starts to dry this long after the last hit */
const DRY_DELAY = 4;
const DRY_RATE = 14;
const STUDY_SPEED = 0.45;
const ASSIST_PAINT = 40;
/** hitbox ids; dummies use 1000+ */
export const LOCAL_ID = 1;
const FIRST_BOT_ID = 2;

const BOT_NAMES = ['Mango', 'Pixel', 'Juniper', 'Comet', 'Waffles', 'Biscuit', 'Nova', 'Pickle', 'Ziggy', 'Maple', 'Turbo', 'Olive'];

export interface PlayerStats {
  splats: number;
  splatted: number;
  assists: number;
  shots: number;
  hits: number;
}

export interface Combatant {
  id: number;
  name: string;
  human: boolean;
  /** same side = teammates; in free-for-all everyone has their own */
  side: number;
  state: PlayerState;
  prev: PlayerState;
  yaw: number;
  pitch: number;
  mods: MovementModifiers;
  hit: HitCapsule;
  alive: boolean;
  respawnIn: number;
  /** seconds of spawn protection left */
  protect: number;
  meter: Paintable;
  sinceHit: number;
  tank: number;
  power: number;
  offer: PowerId[] | null;
  active: PowerId | null;
  activeLeft: number;
  shield: number;
  studying: boolean;
  /** bots: seconds until the refill */
  studyLeft: number;
  /** inside their own study booth */
  inBooth: boolean;
  /** opponents can't target them (booth) */
  hidden: boolean;
  shooter: ShooterState;
  base: Record<WeaponId, WeaponDef>;
  live: Record<WeaponId, WeaponDef>;
  stats: PlayerStats;
  /** paint taken this life, by shooter id */
  taken: Map<number, number>;
  brain: BotBrain | null;
  /** fired this tick (for animation) */
  fired: boolean;
}

export type HitOutcome = 'world' | 'friendly' | 'safe' | 'hit' | 'shield' | 'splatted';

export interface TickHit {
  hit: ProjectileHit;
  outcome: HitOutcome;
  by: Combatant | null;
  victim: Combatant | null;
  /** direction the ball came from, for the damage indicator */
  from: Vec3;
}

export type MatchEvent =
  | { type: 'splat'; by: Combatant; victim: Combatant; weapon: WeaponId }
  | { type: 'respawn'; who: Combatant }
  | { type: 'powerEnd'; who: Combatant; power: PowerId }
  | { type: 'end' };

export class Match {
  readonly players: Combatant[] = [];
  readonly local: Combatant | null;
  timeLeft: number;
  over = false;
  /** splats per side */
  readonly score: number[];

  // what happened this tick; reused, read them right after step()
  readonly balls: Projectile[] = [];
  readonly spawned: Projectile[] = [];
  readonly expired: Projectile[] = [];
  readonly localShots: ShotInfo[] = [];
  readonly botShots: { by: Combatant; weapon: WeaponId }[] = [];
  readonly hits: TickHit[] = [];
  readonly events: MatchEvent[] = [];

  private readonly rawHits: ProjectileHit[] = [];
  private readonly pool: Projectile[] = [];
  private readonly targets: HitCapsule[] = [];
  private readonly foes = new Map<number, Combatant[]>();
  private readonly byId = new Map<number, Combatant>();
  private readonly skill: BotSkill;
  private readonly nav: NavGrid;
  private readonly rng: Rng;
  private readonly cmd = emptyCmd();
  private readonly eye = vec3();
  private readonly shotBuf: ShotInfo[] = [];
  private readonly move: MoveSample;
  private readonly input: ShooterInput;

  constructor(
    readonly opts: MatchOptions,
    private readonly map: MapDef,
    private readonly world: CollisionWorld,
    private readonly cfg: MovementConfig,
    localState?: PlayerState,
    localDefs: Record<WeaponId, WeaponDef> = cloneWeaponDefs(),
    localMods: MovementModifiers = { speedScale: 1 },
  ) {
    this.rng = createRng(opts.seed);
    this.timeLeft = opts.seconds;
    this.skill = BOT_SKILLS[opts.difficulty];
    this.nav = new NavGrid(world, -1536, -1024, 1536, 1024);
    const sides = opts.mode === 'team' ? 2 : opts.players;
    this.score = new Array<number>(sides).fill(0);
    const names = [...BOT_NAMES];
    for (let i = 0; i < opts.players; i++) {
      const human = opts.human && i === 0;
      const state = human && localState ? localState : createPlayerState(vec3());
      const slot = i % 5 === 2 ? 1 : i % 5 === 4 ? 2 : 0; // mostly Splatters, some of each
      const base = human ? localDefs : cloneWeaponDefs(WEAPONS);
      const c: Combatant = {
        id: human ? LOCAL_ID : FIRST_BOT_ID + i,
        name: human ? (opts.humanName ?? 'You') : names.splice(Math.floor(nextFloat(this.rng) * names.length), 1)[0]!,
        human,
        side: i % sides,
        state,
        prev: clonePlayerState(state),
        yaw: 0,
        pitch: 0,
        mods: human ? localMods : { speedScale: 1 },
        hit: createHitCapsule(human ? LOCAL_ID : FIRST_BOT_ID + i, vec3(), 16, 72),
        alive: true,
        respawnIn: 0,
        protect: PROTECT_SECONDS,
        meter: { paint: 0, splatted: false },
        sinceHit: 0,
        tank: TANK_START,
        power: 0,
        offer: null,
        active: null,
        activeLeft: 0,
        shield: 0,
        studying: false,
        studyLeft: 0,
        inBooth: false,
        hidden: false,
        shooter: createShooterState(base),
        base,
        live: cloneWeaponDefs(base),
        stats: { splats: 0, splatted: 0, assists: 0, shots: 0, hits: 0 },
        taken: new Map(),
        brain: human ? null : new BotBrain(LOADOUT[slot]!, slot, this.skill, createRng(opts.seed * 31 + i * 7919)),
        fired: false,
      };
      this.players.push(c);
      this.byId.set(c.id, c);
    }
    for (const c of this.players) this.foes.set(c.id, this.players.filter((o) => o.side !== c.side));
    this.local = opts.human ? this.players[0]! : null;
    this.move = { vel: vec3(), onGround: true, ducked: false, maxSpeed: cfg.maxSpeed };
    this.input = { fire: false, weapon: 0, yaw: 0, pitch: 0, eye: this.eye, move: this.move };
    for (const c of this.players) c.alive = false;
    for (const c of this.players) this.spawn(c);
  }

  get(id: number): Combatant | undefined {
    return this.byId.get(id);
  }

  sameSide(a: Combatant, b: Combatant): boolean {
    return a.side === b.side;
  }

  // --- the local player's study actions ---------------------------------------------

  setStudying(c: Combatant, on: boolean): void {
    c.studying = on;
  }

  /** A correct answer: paint into the tank, power into the bar. */
  reward(c: Combatant, streak: number): Reward {
    const r = answerReward(streak, c.inBooth);
    const before = c.tank;
    c.tank = Math.min(TANK_MAX, c.tank + r.paint);
    if (!c.offer) {
      c.power = Math.min(POWER_FULL, c.power + r.power);
      if (c.power >= POWER_FULL) c.offer = offerPowers(this.rng);
    }
    return { paint: c.tank - before, power: r.power };
  }

  /** Take one of the offered power-ups. */
  choosePower(c: Combatant, index: number): PowerId | null {
    const id = c.offer?.[index];
    if (!id) return null;
    c.offer = null;
    c.power = 0;
    c.active = id;
    c.activeLeft = POWERS[id].duration;
    c.shield = id === 'shield' ? SHIELD_PAINT : 0;
    return id;
  }

  // --- the tick -----------------------------------------------------------------------

  /** `localCmd` is this tick's input; the local player's state must already be stepped. */
  step(localCmd: UserCmd | null, dt: number): void {
    this.spawned.length = this.expired.length = this.localShots.length = 0;
    this.botShots.length = this.hits.length = this.events.length = 0;

    for (const c of this.players) {
      c.fired = false;
      if (!c.alive) {
        c.respawnIn -= dt;
        if (c.respawnIn <= 0 && !this.over) {
          this.spawn(c);
          this.events.push({ type: 'respawn', who: c });
        }
        continue;
      }
      this.upkeep(c, dt);
      if (c.brain) {
        this.runBot(c, dt);
        this.shoot(c, this.cmd, dt);
      } else if (localCmd) {
        c.yaw = localCmd.yaw;
        c.pitch = localCmd.pitch;
        this.shoot(c, localCmd, dt);
      }
      playerHitCapsule(c.hit, c.state, this.cfg);
    }

    this.targets.length = 0;
    for (const c of this.players) if (c.alive) this.targets.push(c.hit);
    const n = stepProjectiles(this.balls, this.world, this.targets, dt, this.rawHits, this.expired);
    for (let i = 0; i < n; i++) this.resolve(this.rawHits[i]!);
    // the hit objects are reused next tick, so balls can go back to the pool now
    for (let i = 0; i < n; i++) this.recycle(this.rawHits[i]!.projectile);
    for (const p of this.expired) this.recycle(p);

    if (!this.over) {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.timeLeft <= 0 || this.score.some((s) => s >= this.opts.target)) {
        this.over = true;
        this.events.push({ type: 'end' });
      }
    }
  }

  private recycle(p: Projectile): void {
    if (this.pool.length < 512) this.pool.push(p);
  }

  private upkeep(c: Combatant, dt: number): void {
    c.protect = Math.max(0, c.protect - dt);
    c.sinceHit += dt;
    if (c.sinceHit > DRY_DELAY) c.meter.paint = Math.max(0, c.meter.paint - DRY_RATE * dt);
    if (c.meter.paint === 0) c.taken.clear();
    if (c.active) {
      c.activeLeft -= dt;
      if (c.activeLeft <= 0 || (c.active === 'shield' && c.shield <= 0)) {
        this.events.push({ type: 'powerEnd', who: c, power: c.active });
        c.active = null;
        c.shield = 0;
      }
    }
    applyPowerStats(c.live, c.base, c.active);
    c.mods.speedScale = (c.studying ? STUDY_SPEED : 1) * (c.active === 'boots' ? BOOTS_SPEED : 1);
    c.inBooth = this.boothOf(c);
    c.hidden = c.inBooth;
  }

  private boothOf(c: Combatant): boolean {
    const p = c.state.pos;
    for (const z of this.map.zones) {
      if (this.opts.mode === 'team' && z.team !== null && z.team !== c.side) continue;
      if (p.x > z.min.x && p.x < z.max.x && p.z > z.min.z && p.z < z.max.z && p.y < z.max.y) return true;
    }
    return false;
  }

  private runBot(c: Combatant, dt: number): void {
    const brain = c.brain!;
    const id = LOADOUT[brain.slot]!;
    if (!c.studying && c.tank < SHOT_COST[id]) {
      c.studying = true;
      c.studyLeft = this.skill.study * nextRange(this.rng, 0.8, 1.25);
    }
    if (c.studying) {
      c.studyLeft -= dt;
      if (c.studyLeft <= 0) {
        c.studying = false;
        c.tank = Math.round(nextRange(this.rng, 35, 70));
      }
    }
    brain.think(this.cmd, c, this.foes.get(c.id)!, this.world, this.nav, c.live[id], c.studying, dt);
    this.separate(c);
    c.yaw = brain.yaw;
    c.pitch = brain.pitch;
    assign(c.prev, c.state);
    stepPlayer(c.state, this.cmd, this.cfg, this.world, dt, c.mods);
  }

  /** Nudge bots apart so teammates don't walk inside each other. */
  private separate(c: Combatant): void {
    for (const o of this.players) {
      if (o === c || !o.alive) continue;
      const dx = c.state.pos.x - o.state.pos.x;
      const dz = c.state.pos.z - o.state.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 40 || Math.abs(c.state.pos.y - o.state.pos.y) > 60) continue;
      // two bodies in one spot still need a direction
      const nx = d > 1 ? dx / d : c.id % 2 ? 1 : -1;
      const nz = d > 1 ? dz / d : 0;
      const s = Math.sin(this.cmd.yaw);
      const k = Math.cos(this.cmd.yaw);
      this.cmd.forward = Math.max(-1, Math.min(1, this.cmd.forward - (nx * s + nz * k) * 0.8));
      this.cmd.side = Math.max(-1, Math.min(1, this.cmd.side + (nx * k - nz * s) * 0.8));
    }
  }

  private shoot(c: Combatant, cmd: UserCmd, dt: number): void {
    const id = LOADOUT[Math.max(0, Math.min(LOADOUT.length - 1, cmd.weapon))]!;
    const cost = SHOT_COST[id] * (c.active === 'rapid' ? RAPID_COST : 1);
    getEyePosition(c.state, this.cfg, this.eye);
    this.move.vel = c.state.vel;
    this.move.onGround = c.state.onGround;
    this.move.ducked = c.state.ducked;
    this.input.fire = (cmd.buttons & Buttons.FIRE) !== 0 && !c.studying && !this.over;
    this.input.weapon = cmd.weapon;
    this.input.yaw = cmd.yaw;
    this.input.pitch = cmd.pitch;
    // every marker draws from the one tank
    for (const w of c.shooter.weapons) w.ammo = Math.floor(c.tank / cost + 1e-6);

    this.shotBuf.length = 0;
    const first = this.spawned.length;
    stepShooter(c.shooter, c.live, this.input, this.rng, dt, { infiniteAmmo: false, owner: c.id }, this.spawned, this.shotBuf, this.pool);
    for (let i = first; i < this.spawned.length; i++) this.balls.push(this.spawned[i]!);
    if (!this.shotBuf.length) return;
    c.fired = true;
    c.protect = 0;
    c.stats.shots += this.shotBuf.length;
    c.tank = Math.max(0, c.tank - cost * this.shotBuf.length);
    for (const s of this.shotBuf) {
      if (c.human) this.localShots.push(s);
      else this.botShots.push({ by: c, weapon: s.weapon });
    }
  }

  private resolve(hit: ProjectileHit): void {
    const by = this.byId.get(hit.projectile.owner) ?? null;
    const victim = hit.kind === 'target' ? (this.byId.get(hit.target) ?? null) : null;
    const v = hit.projectile.vel;
    const len = Math.hypot(v.x, v.y, v.z) || 1;
    const out: TickHit = { hit, by, victim, outcome: 'world', from: vec3(-v.x / len, -v.y / len, -v.z / len) };
    this.hits.push(out);
    if (!victim) return;
    if (!by || by.side === victim.side) out.outcome = 'friendly';
    else if (!victim.alive || victim.protect > 0 || victim.hidden || this.over) out.outcome = 'safe';
    else out.outcome = this.paint(by, victim, hit);
  }

  private paint(by: Combatant, victim: Combatant, hit: ProjectileHit): HitOutcome {
    const amount = hit.projectile.paint * (victim.human && !by.human ? this.skill.paint : 1);
    by.stats.hits++;
    victim.sinceHit = 0;
    victim.brain?.alert(by.state.pos);
    if (victim.shield > 0) {
      victim.shield -= amount;
      return 'shield';
    }
    victim.taken.set(by.id, (victim.taken.get(by.id) ?? 0) + amount);
    if (!applyPaint(victim.meter, amount)) return 'hit';

    victim.alive = false;
    victim.studying = false;
    victim.respawnIn = RESPAWN_SECONDS;
    victim.active = null;
    victim.shield = 0;
    victim.stats.splatted++;
    by.stats.splats++;
    this.score[by.side]!++;
    for (const [id, paint] of victim.taken) {
      if (id !== by.id && paint >= ASSIST_PAINT) this.byId.get(id)!.stats.assists++;
    }
    this.events.push({ type: 'splat', by, victim, weapon: hit.projectile.weapon });
    return 'splatted';
  }

  /** The free spawn farthest from opponents, with a little luck so it can't be camped. */
  private spawn(c: Combatant): void {
    const foes = this.foes.get(c.id)!;
    let best = this.map.spawns[0]!;
    let bestScore = -Infinity;
    for (const s of this.map.spawns) {
      if (this.opts.mode === 'team' && s.team !== null && s.team !== c.side) continue;
      let score = nextRange(this.rng, 0, 250);
      let near = 3000;
      for (const f of foes) if (f.alive) near = Math.min(near, Math.hypot(f.state.pos.x - s.pos.x, f.state.pos.z - s.pos.z));
      score += near;
      for (const o of this.players) if (o !== c && o.alive && Math.hypot(o.state.pos.x - s.pos.x, o.state.pos.z - s.pos.z) < 48) score -= 5000;
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    assign(c.state, createPlayerState(best.pos));
    assign(c.prev, c.state);
    c.yaw = best.yaw;
    c.pitch = 0;
    c.brain?.spawn(best.yaw);
    copy(c.hit.pos, best.pos);
    copy(c.hit.prevPos, best.pos);
    c.alive = true;
    c.meter.paint = 0;
    c.meter.splatted = false;
    c.taken.clear();
    c.sinceHit = 0;
    c.protect = PROTECT_SECONDS;
    c.studying = false;
    // never come back to an empty tank you can't fight with
    c.tank = Math.max(c.tank, 20);
  }

  /** Players by splats, then fewest times splatted. */
  ranking(): Combatant[] {
    return [...this.players].sort((a, b) => b.stats.splats - a.stats.splats || a.stats.splatted - b.stats.splatted);
  }

  /** Winning side, or -1 for a tie. */
  winner(): number {
    const top = Math.max(...this.score);
    const first = this.score.indexOf(top);
    return this.score.indexOf(top, first + 1) >= 0 ? -1 : first;
  }
}

/** Copy player state in place, so references to it stay valid. */
function assign(dst: PlayerState, src: PlayerState): void {
  const { pos, vel, groundNormal } = dst;
  Object.assign(dst, src);
  dst.pos = set(pos, src.pos.x, src.pos.y, src.pos.z);
  dst.vel = set(vel, src.vel.x, src.vel.y, src.vel.z);
  dst.groundNormal = set(groundNormal, src.groundNormal.x, src.groundNormal.y, src.groundNormal.z);
}
