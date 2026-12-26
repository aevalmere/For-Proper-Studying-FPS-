// Shooting system: runs the shared shooter + projectile sim on the fixed tick and
// draws paintballs, splats, the target range, the marker viewmodel, the HUD, and
// plays the sound cues.
//
// Per tick: dummies move, the shooter fires from the eye along the crosshair ray
// (spawning balls, recycled from a pool), every ball steps and sweeps its segment,
// hits paint the world or a dummy, and ctx.aimSpreadDeg is updated for the HUD.
// Per frame: interpolate balls and dummies, ease the view punch, place the
// viewmodel, refresh the HUD feedback and the debug views.
//
// View punch: by default the camera kick follows the spray state exactly. While a
// follow-up shot would still continue the pattern, the view stays kicked by
// `viewPunchScale` of where that shot goes; once the pattern resets the view eases
// back. So when the view has settled, the next shot is a first shot again.

import * as THREE from 'three';
import {
  Buttons,
  LOADOUT,
  MOVEMENT_SPREAD_KEYS,
  SHOT_COST,
  TICK_DT,
  WEAPON_META,
  aimConeDeg,
  cloneWeaponDefs,
  createRng,
  createShooterState,
  getEyePosition,
  nextSprayIndex,
  patternOffset,
  refillHopper,
  stepProjectiles,
  stepShooter,
  traceRay,
  vec3,
  type AimAngles,
  type Match,
  type MoveSample,
  type Projectile,
  type ProjectileHit,
  type ShooterInput,
  type ShotInfo,
  type UserCmd,
  type Vec3,
  type WeaponId,
} from '@splat/shared';
import type { SystemFactory } from '../game/types.ts';
import { sideColor, sideHex } from '../match/colors.ts';
import { Droplets } from '../render/particles.ts';
import { addTunables } from '../dev/tuning.ts';
import { GameAudio } from '../audio/gameAudio.ts';
import { BallRenderer } from './balls.ts';
import { HitMarkers } from './debugDraw.ts';
import { TargetRange } from './dummies.ts';
import { ShootingHud, type HudState, type OverlayState } from './hud.ts';
import { MAX_DECALS, SHOOTING_DEFAULTS, SHOOTING_META } from './settings.ts';
import { SplatDecals } from './splats.ts';
import { Viewmodel } from './viewmodel.ts';

/** Hitbox/owner id of the local player (dummies use 1000+). */
const LOCAL_PLAYER_ID = 1;
/** Fixed seed offline; the server will hand out per-player seeds in step 4. */
const SPREAD_SEED = 0x5eed5;
/** How fast the camera eases toward a new punch, 1/s. */
const PUNCH_FOLLOW = 35;
/** Spent balls kept for reuse. */
const POOL_CAP = 512;
/**
 * Bump when the code defaults of a marker's movement-spread stats change. Saved
 * tuning for every other stat (ballistics, fire rate, pattern) survives the bump.
 * 1: Valorant-style penalties (0.3 threshold, square curve, harsher run and air).
 */
const SPREAD_TUNING_REVISION = 1;
const keepBallistics = (key: string): boolean => !(MOVEMENT_SPREAD_KEYS as readonly string[]).includes(key);
const TARGET_MARK = new THREE.Color(0xffe14d);
const WORLD_MARK = new THREE.Color(0xffffff);

export const createShootingSystem: SystemFactory = (ctx) => {
  const settings = { ...SHOOTING_DEFAULTS };
  const defs = cloneWeaponDefs();
  const shooter = createShooterState(defs);
  const rng = createRng(SPREAD_SEED);

  const balls: Projectile[] = [];
  const pool: Projectile[] = [];
  const spawned: Projectile[] = [];
  const expired: Projectile[] = [];
  const shots: ShotInfo[] = [];
  const hits: ProjectileHit[] = [];
  const eye = vec3();
  const spawnOffset = vec3();
  const move: MoveSample = { vel: ctx.player.vel, onGround: ctx.player.onGround, ducked: ctx.player.ducked, maxSpeed: ctx.movement.maxSpeed };
  const input: ShooterInput = { fire: false, weapon: 0, yaw: 0, pitch: 0, eye, move };
  const colors = {} as Record<WeaponId, THREE.Color>;
  for (const id of LOADOUT) colors[id] = new THREE.Color(defs[id].paintColor);

  // --- scene objects
  const decalCap = () => (ctx.settings.quality === 'low' ? settings.decalCapLow : settings.decalCap);
  const splats = new SplatDecals(MAX_DECALS, decalCap(), 0.12);
  const ballRenderer = new BallRenderer();
  const hitMarkers = new HitMarkers();
  const range = new TargetRange(ctx.map, ctx.world, ctx.movement, settings, ctx.player.pos);
  const viewmodel = new Viewmodel(ctx.renderer);
  const droplets = new Droplets();
  ctx.scene.add(splats.group, ballRenderer.mesh, ballRenderer.hitMesh, hitMarkers.mesh, range.group, viewmodel.root, droplets.mesh);
  const hud = new ShootingHud(ctx.hud, ctx.renderer.domElement);
  const audio = new GameAudio(ctx.gui);
  ctx.audio = audio;
  ctx.markerDefs = defs;

  // in a match the marker in hand belongs to the match's simulation, not the sandbox's
  const held = () => ctx.match?.local?.shooter ?? shooter;
  const heldDefs = () => ctx.match?.local?.live ?? defs;
  const colorOf = (p: Projectile): THREE.Color => {
    const by = ctx.match?.get(p.owner);
    return by ? sideColor(ctx.match!, by.side) : colors[p.weapon];
  };

  // --- dev panel
  const folders = [addTunables(ctx.gui, 'Shooting', settings, SHOOTING_META, { storageKey: 'splat.shooting' })];
  const actions = {
    refill: () => LOADOUT.forEach((id, i) => refillHopper(shooter.weapons[i]!, defs[id].stats)),
    clearSplats: () => {
      splats.clear();
      hud.clearImpacts();
      hitMarkers.clear();
    },
    resetDummies: () => range.reset(),
  };
  folders[0]!.add(actions, 'refill').name('refill hoppers');
  folders[0]!.add(actions, 'clearSplats').name('clear splats');
  folders[0]!.add(actions, 'resetDummies').name('reset dummies');
  for (const id of LOADOUT) {
    folders.push(
      addTunables(ctx.gui, defs[id].name, defs[id].stats, WEAPON_META, {
        storageKey: `splat.weapon.${id}`,
        revision: SPREAD_TUNING_REVISION,
        keep: keepBallistics,
      }),
    );
  }
  splats.setCap(decalCap()); // saved settings load after construction

  // --- view punch
  const punchTarget: AimAngles = { yaw: 0, pitch: 0 };
  const punch: AimAngles = { yaw: 0, pitch: 0 };
  const nextOffset: AimAngles = { yaw: 0, pitch: 0 };
  let sinceShot = Infinity;
  let shotThisTick = false;
  let viewmodelPlaced = false;
  let fireWasDown = false;

  // reused per-frame HUD inputs
  const hudState: HudState = { def: defs.splatter, active: 'splatter', ammo: 0, infiniteAmmo: true, tank: -1, sprayIndex: 0, spreadDeg: 0 };
  const overlay: OverlayState = { showPattern: false, showImpacts: false, def: defs.splatter, sprayIndex: 0, spreadDeg: 0, punchPitch: 0, punchYaw: 0 };

  function activeId(): WeaponId {
    return LOADOUT[held().active]!;
  }

  function onShot(shot: ShotInfo): void {
    if (!settings.punchHoldsUntilReset) {
      // legacy: kick toward where the next shot goes, ease back soon after you stop
      const def = heldDefs()[shot.weapon];
      patternOffset(def, shot.sprayIndex + 1, nextOffset);
      punchTarget.pitch = nextOffset.pitch * def.stats.viewPunchScale;
      punchTarget.yaw = nextOffset.yaw * def.stats.viewPunchScale;
    }
    viewmodel.onShot();
    audio.fire(shot.weapon);
    shotThisTick = true;
  }

  /** Apply one hit; returns the local player's result against a target, if any. */
  function onHit(hit: ProjectileHit): 'hit' | 'splatted' | null {
    const weapon = hit.projectile.weapon;
    const color = colors[weapon];
    hud.addImpact(hit.point, defs[weapon].paintColor, settings.impactCount);
    if (settings.showHitboxes) hitMarkers.add(hit.point, hit.kind === 'target' ? TARGET_MARK : WORLD_MARK, hit.kind === 'target' ? 1.6 : 1.1);
    if (hit.kind === 'world') {
      splats.add(hit.point, hit.normal, hit.projectile.splatRadius, color, hit.projectile.id);
      droplets.burst(hit.point, hit.normal, color, 2, 110, 1.1);
      audio.worldSplat(hit.point);
      return null;
    }
    droplets.burst(hit.point, hit.normal, color, 5, 150, 1.3);
    const result = range.onHit(hit, color);
    return hit.projectile.owner === LOCAL_PLAYER_ID ? result : null;
  }

  function recycle(p: Projectile): void {
    if (pool.length < POOL_CAP) pool.push(p);
  }

  function updateAimSpread(): void {
    const ws = held().weapons[held().active]!;
    ctx.aimSpreadDeg = aimConeDeg(ws, heldDefs()[activeId()].stats, move, TICK_DT);
  }
  updateAimSpread();

  function spawnVisual(b: Projectile, local: boolean): void {
    if (local && viewmodelPlaced) {
      // draw it leaving the muzzle as last rendered; the sim ball starts at the eye
      spawnOffset.x = viewmodel.muzzleWorld.x - b.pos.x;
      spawnOffset.y = viewmodel.muzzleWorld.y - b.pos.y;
      spawnOffset.z = viewmodel.muzzleWorld.z - b.pos.z;
    } else if (!local) {
      // a character's marker: ahead of the body, right hand, below the eye
      const len = Math.hypot(b.vel.x, b.vel.z) || 1;
      const fx = b.vel.x / len;
      const fz = b.vel.z / len;
      spawnOffset.x = fx * 34 - fz * 11;
      spawnOffset.y = -30;
      spawnOffset.z = fz * 34 + fx * 11;
    } else {
      spawnOffset.x = spawnOffset.y = spawnOffset.z = 0;
    }
    ballRenderer.onSpawn(b, spawnOffset);
  }

  const down = vec3();
  const splatEnd = vec3();
  /** Someone was splatted: a big burst, a puddle, and streaks on whatever is close by. */
  function bigSplash(at: Vec3, color: THREE.Color, seed: number): void {
    down.x = at.x;
    down.y = at.y + 40;
    down.z = at.z;
    droplets.burst(down, { x: 0, y: 1, z: 0 }, color, 46, 330, 2.6);
    for (let i = 0; i < 9; i++) {
      const a = (i / 8) * Math.PI * 2;
      const reach = i === 8 ? 0 : 130;
      splatEnd.x = at.x + Math.cos(a) * reach;
      splatEnd.y = i === 8 ? at.y - 200 : at.y - 8 + (i % 3) * 22;
      splatEnd.z = at.z + Math.sin(a) * reach;
      const tr = traceRay(ctx.world, down, splatEnd);
      if (tr.fraction < 1 && !tr.startSolid) splats.add(tr.endPos, tr.normal, i === 8 ? 44 : 20 + (i % 3) * 5, color, seed * 16 + i);
    }
  }

  /** One tick of the running match: step it, then show what happened. */
  function matchTick(m: Match, cmd: UserCmd, dt: number): void {
    const me = m.local;
    m.step(me && ctx.playing ? cmd : null, dt);
    for (const b of m.spawned) spawnVisual(b, b.owner === LOCAL_PLAYER_ID);
    for (const s of m.localShots) onShot(s);
    for (const s of m.botShots) audio.fireAt(s.weapon, s.by.state.pos);
    if (me) {
      const press = input.fire && !fireWasDown;
      fireWasDown = input.fire;
      if (press && !m.localShots.length && !me.studying && me.alive && me.shooter.weapons[me.shooter.active]!.ammo <= 0) audio.dryFire();
      viewmodel.setActive(activeId());
    }
    let hitTarget = false;
    for (const t of m.hits) {
      const { hit, by, victim, outcome } = t;
      const color = by ? sideColor(m, by.side) : WORLD_MARK;
      if (outcome === 'world') {
        splats.add(hit.point, hit.normal, hit.projectile.splatRadius, color, hit.projectile.id);
        droplets.burst(hit.point, hit.normal, color, 2, 110, 1.1);
        audio.worldSplat(hit.point);
        if (by === me && me) hud.addImpact(hit.point, sideHex(m, me.side), settings.impactCount);
        continue;
      }
      if (victim !== me) droplets.burst(hit.point, hit.normal, color, 5, 150, 1.3);
      if (by === me && me && (outcome === 'hit' || outcome === 'splatted' || outcome === 'shield')) hitTarget = true;
      if (outcome === 'splatted' && victim) {
        bigSplash(victim.state.pos, color, hit.projectile.id);
        if (by === me && me) {
          hud.onSplatted(sideHex(m, me.side), victim.name);
          audio.splatted();
          ctx.trauma = Math.min(1, ctx.trauma + 0.2);
        }
      }
    }
    if (hitTarget) {
      hud.onTargetHit();
      audio.targetHit();
    }
    for (const p of m.expired) ballRenderer.onExpire(p, colorOf(p));
  }

  return {
    matchChanged() {
      splats.clear();
      hud.clearImpacts();
      hitMarkers.clear();
      balls.length = 0;
      const m = ctx.match;
      range.group.visible = !m;
      hud.setMatch(!!m, m?.local ? sideHex(m, m.local.side) : null);
      viewmodel.setPaint(m?.local ? sideColor(m, m.local.side) : null);
      updateAimSpread();
    },

    fixedUpdate(cmd, dt) {
      const player = ctx.player;
      audio.tick(dt);
      const m = ctx.match;
      if (!m) range.fixedUpdate(dt, player.pos);

      getEyePosition(player, ctx.movement, eye);
      move.vel = player.vel;
      move.onGround = player.onGround;
      move.ducked = player.ducked;
      move.maxSpeed = ctx.movement.maxSpeed;
      input.fire = (cmd.buttons & Buttons.FIRE) !== 0;
      input.weapon = cmd.weapon;
      input.yaw = cmd.yaw;
      input.pitch = cmd.pitch;
      if (m) {
        matchTick(m, cmd, dt);
        if (ctx.playing) audio.movement(player, ctx.movement.maxSpeed, dt);
        updateAimSpread();
        return;
      }
      const press = input.fire && !fireWasDown;
      fireWasDown = input.fire;

      spawned.length = 0;
      shots.length = 0;
      stepShooter(shooter, defs, input, rng, dt, { infiniteAmmo: settings.infiniteAmmo, owner: LOCAL_PLAYER_ID }, spawned, shots, pool);
      viewmodel.setActive(activeId());
      for (let i = 0; i < spawned.length; i++) {
        const b = spawned[i]!;
        spawnVisual(b, true);
        balls.push(b);
      }
      for (let i = 0; i < shots.length; i++) onShot(shots[i]!);
      const ws = shooter.weapons[shooter.active]!;
      if (press && shots.length === 0 && !settings.infiniteAmmo && ws.ammo <= 0) audio.dryFire();

      expired.length = 0;
      const n = stepProjectiles(balls, ctx.world, range.hitboxes, dt, hits, expired);
      let hitTarget = false;
      let splatHit: ProjectileHit | null = null;
      for (let i = 0; i < n; i++) {
        const hit = hits[i]!;
        const result = onHit(hit);
        if (result) hitTarget = true;
        if (result === 'splatted') splatHit = hit;
      }
      // one cue per tick, however many pellets landed
      if (hitTarget) {
        hud.onTargetHit();
        audio.targetHit();
      }
      if (splatHit) {
        hud.onSplatted(defs[splatHit.projectile.weapon].paintColor, range.nameOf(splatHit.target));
        audio.splatted();
      }
      for (let i = 0; i < n; i++) recycle(hits[i]!.projectile);
      for (let i = 0; i < expired.length; i++) {
        ballRenderer.onExpire(expired[i]!, colorOf(expired[i]!));
        recycle(expired[i]!);
      }

      audio.movement(player, ctx.movement.maxSpeed, dt);
      updateAimSpread();
    },

    render(alpha, frameDt) {
      if (decalCap() !== splats.cap) splats.setCap(decalCap());

      const id = activeId();
      const def = heldDefs()[id];
      const ws = held().weapons[held().active]!;
      const m = ctx.match;

      // view punch
      if (shotThisTick) {
        sinceShot = 0;
        shotThisTick = false;
      } else {
        sinceShot += frameDt;
      }
      let recovering: boolean;
      if (settings.punchHoldsUntilReset) {
        const next = nextSprayIndex(ws, def.stats, TICK_DT);
        if (next > 0) {
          patternOffset(def, next, nextOffset);
          punchTarget.pitch = nextOffset.pitch * def.stats.viewPunchScale;
          punchTarget.yaw = nextOffset.yaw * def.stats.viewPunchScale;
        } else {
          punchTarget.pitch = 0;
          punchTarget.yaw = 0;
        }
        const t2 = punchTarget.pitch * punchTarget.pitch + punchTarget.yaw * punchTarget.yaw;
        const p2 = punch.pitch * punch.pitch + punch.yaw * punch.yaw;
        recovering = t2 < p2;
      } else {
        const interval = 60 / Math.max(1, def.stats.rpm);
        if (sinceShot > interval + TICK_DT) {
          const decay = Math.exp(-settings.punchRecovery * frameDt);
          punchTarget.pitch *= decay;
          punchTarget.yaw *= decay;
        }
        recovering = false;
      }
      const follow = 1 - Math.exp(-(recovering ? settings.punchRecovery : PUNCH_FOLLOW) * frameDt);
      punch.pitch += (punchTarget.pitch - punch.pitch) * follow;
      punch.yaw += (punchTarget.yaw - punch.yaw) * follow;
      ctx.viewPunch.pitch = punch.pitch;
      ctx.viewPunch.yaw = punch.yaw;

      if (!m) range.render(alpha, frameDt, ctx.camera, settings.showHitboxes);
      ballRenderer.update(m ? m.balls : balls, alpha, TICK_DT, frameDt, colorOf, settings.showHitboxes);
      droplets.update(frameDt);
      hitMarkers.mesh.visible = settings.showHitboxes;
      viewmodel.root.visible = ctx.playing || !m;
      viewmodel.update(ctx.camera, frameDt, settings.viewmodelKick, ctx.player.onGround ? Math.hypot(ctx.player.vel.x, ctx.player.vel.z) : 0);
      viewmodelPlaced = true;
      audio.updateListener(ctx.camera);

      hudState.def = def;
      hudState.active = id;
      hudState.ammo = m?.local ? Math.floor(m.local.tank / SHOT_COST[id] + 1e-6) : ws.ammo;
      hudState.infiniteAmmo = !m && settings.infiniteAmmo;
      hudState.tank = m?.local ? m.local.tank : -1;
      hudState.sprayIndex = ws.sprayIndex;
      hudState.spreadDeg = ctx.aimSpreadDeg;
      hud.updatePanel(hudState, heldDefs());
      hud.updateFeedback(frameDt);

      overlay.showPattern = settings.showPattern;
      overlay.showImpacts = settings.showImpacts;
      overlay.def = def;
      overlay.sprayIndex = ws.sprayIndex;
      overlay.spreadDeg = ctx.aimSpreadDeg;
      overlay.punchPitch = punch.pitch;
      overlay.punchYaw = punch.yaw;
      hud.drawOverlay(overlay, ctx.camera);
    },

    dispose() {
      ctx.viewPunch.pitch = 0;
      ctx.viewPunch.yaw = 0;
      splats.dispose();
      ballRenderer.dispose();
      hitMarkers.dispose();
      range.dispose();
      viewmodel.dispose();
      droplets.dispose();
      hud.dispose();
      audio.dispose();
      for (const f of folders) f.destroy();
    },
  };
};
