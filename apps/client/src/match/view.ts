// Presents the running match: characters, match HUD, and the sounds and messages that
// go with what happened this tick. Runs after the shooting system, which steps the
// match; everything here only reads it.

import * as THREE from 'three';
import { LOADOUT, type Match, RESPAWN_SECONDS } from '@splat/shared';
import type { ClientSystem, GameContext } from '../game/types.ts';
import { Avatar } from './avatar.ts';
import { combatantHex, sideColor, sideHex } from './colors.ts';
import { MatchHud } from './hud.ts';

export interface MatchView extends ClientSystem {
  readonly hud: MatchHud;
  matchChanged(): void;
}

export function createMatchView(ctx: GameContext): MatchView {
  const hud = new MatchHud(ctx.hud, ctx.map);
  const group = new THREE.Group();
  ctx.scene.add(group);
  const avatars = new Map<number, Avatar>();
  const cam = new THREE.Vector3();
  let time = 0;
  let lastTick = -1;

  const onLocalHurt = (m: Match, from: { x: number; z: number }, side: number) => {
    // angle of the shooter relative to where the player looks
    const at = Math.atan2(-from.x, -from.z);
    hud.hurt(ctx.view.yaw - at, sideHex(m, side));
    ctx.audio?.engine.play('hurt');
    ctx.trauma = Math.min(1, ctx.trauma + 0.28);
  };

  return {
    hud,

    matchChanged() {
      for (const a of avatars.values()) a.dispose();
      avatars.clear();
      const m = ctx.match;
      hud.setVisible(!!m?.local);
      lastTick = -1;
      if (!m) return;
      for (const c of m.players) {
        if (c.human) continue;
        const a = new Avatar(c, combatantHex(m, c), sideColor(m, c.side));
        avatars.set(c.id, a);
        group.add(a.root);
      }
      hud.start(m);
    },

    fixedUpdate() {
      const m = ctx.match;
      if (!m) return;
      const me = m.local;
      for (const s of m.botShots) avatars.get(s.by.id)?.onShot();
      for (const t of m.hits) {
        if (!t.victim || !t.by) continue;
        if (t.outcome === 'hit' || t.outcome === 'splatted' || t.outcome === 'shield') {
          avatars.get(t.victim.id)?.onHit(sideColor(m, t.by.side));
          if (t.victim === me) onLocalHurt(m, t.from, t.by.side);
        }
      }
      if (!me) return;
      for (const e of m.events) {
        if (e.type === 'splat') {
          hud.addSplat(m, e.by, e.victim);
          if (e.victim === me) {
            hud.announce(`Splatted by ${e.by.name}`, '', RESPAWN_SECONDS);
            ctx.audio?.engine.play('out');
          }
        } else if (e.type === 'respawn' && e.who === me) hud.announce('Go!', '', 0.7);
        else if (e.type === 'powerEnd' && e.who === me) ctx.audio?.engine.play('powerEnd');
      }
      const s = Math.ceil(m.timeLeft);
      if (s !== lastTick) {
        if (s <= 5 && s > 0 && !m.over) ctx.audio?.engine.play('tick');
        if (s === 30 && lastTick > 30) hud.announce('30 seconds left');
        lastTick = s;
      }
    },

    render(alpha, dt) {
      const m = ctx.match;
      if (!m) return;
      time += dt;
      ctx.camera.getWorldPosition(cam);
      const me = m.local;
      for (const c of m.players) {
        const a = avatars.get(c.id);
        if (!a) continue;
        const foe = !me || c.side !== me.side;
        const near = Math.hypot(c.state.pos.x - cam.x, c.state.pos.z - cam.z) < 900;
        a.render(alpha, dt, time, cam, me ? !foe || near : false, !!me && me.active === 'radar' && foe && !m.over);
      }
      if (me) hud.update(m, me, LOADOUT[me.shooter.active]!, me.studying, ctx.view.yaw, dt, performance.now());
    },

    dispose() {
      for (const a of avatars.values()) a.dispose();
      group.removeFromParent();
      hud.dispose();
    },
  };
}
