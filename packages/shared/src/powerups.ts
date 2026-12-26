// Power-ups: a full Power Bar offers three of these, the player keeps one.

import { type Rng, nextFloat } from './rng.ts';
import type { WeaponDef, WeaponId } from './weapons.ts';

export type PowerId = 'rapid' | 'bigSplat' | 'shield' | 'boots' | 'radar';

export interface PowerDef {
  id: PowerId;
  name: string;
  blurb: string;
  /** seconds */
  duration: number;
}

export const POWERS: Record<PowerId, PowerDef> = {
  rapid: { id: 'rapid', name: 'Rapid Hopper', blurb: 'Fire 60% faster at half the paint per shot', duration: 12 },
  bigSplat: { id: 'bigSplat', name: 'Big Splat', blurb: 'Bigger paintballs that cover 50% more', duration: 15 },
  shield: { id: 'shield', name: 'Paint Shield', blurb: 'Soaks up a full meter of paint', duration: 25 },
  boots: { id: 'boots', name: 'Speed Boots', blurb: 'Run 35% faster', duration: 15 },
  radar: { id: 'radar', name: 'Radar Ping', blurb: 'See opponents through walls', duration: 15 },
};
export const POWER_IDS = Object.keys(POWERS) as PowerId[];

export const SHIELD_PAINT = 100;
export const BOOTS_SPEED = 1.35;
export const RAPID_COST = 0.5;

/** Three different power-ups. */
export function offerPowers(rng: Rng): PowerId[] {
  const pool = [...POWER_IDS];
  const out: PowerId[] = [];
  while (out.length < 3) out.push(pool.splice(Math.floor(nextFloat(rng) * pool.length), 1)[0]!);
  return out;
}

/** Write `base` stats into `live` with the active power-up applied. Called every tick, allocates nothing. */
export function applyPowerStats(live: Record<WeaponId, WeaponDef>, base: Record<WeaponId, WeaponDef>, power: PowerId | null): void {
  for (const id in base) {
    const b = base[id as WeaponId].stats;
    const l = Object.assign(live[id as WeaponId].stats, b);
    if (power === 'rapid') l.rpm = b.rpm * 1.6;
    else if (power === 'bigSplat') {
      l.ballRadius = b.ballRadius * 1.6;
      l.splatRadius = b.splatRadius * 1.7;
      l.paintPerHit = b.paintPerHit * 1.5;
    }
  }
}
