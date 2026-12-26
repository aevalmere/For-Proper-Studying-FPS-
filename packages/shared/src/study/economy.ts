// The learning economy: what an answer is worth and what a shot costs. One paint tank
// feeds every marker, so switching markers never dodges the need to answer.

import type { WeaponId } from '../weapons.ts';

export const TANK_MAX = 150;
/** enough for a first fight, so a new player shoots before they study */
export const TANK_START = 45;
export const PAINT_PER_ANSWER = 24;
export const PAINT_PER_STREAK = 4;
export const STREAK_BONUS_CAP = 4;
/** answering inside your study booth pays more: the walk there is the price */
export const BOOTH_MULTIPLIER = 1.5;
/** seconds the panel holds on the right answer after a miss */
export const WRONG_COOLDOWN = 3;

export const POWER_FULL = 100;
export const POWER_PER_ANSWER = 25;
export const POWER_PER_STREAK = 5;

/** tank units per trigger pull */
export const SHOT_COST: Record<WeaponId, number> = { splatter: 1, lobber: 4, spritzer: 5 };

export interface Reward {
  paint: number;
  power: number;
}

/** `streak` counts this answer, so the first correct one is 1. */
export function answerReward(streak: number, inBooth: boolean): Reward {
  const bonus = Math.min(STREAK_BONUS_CAP, Math.max(0, streak - 1));
  const paint = PAINT_PER_ANSWER + PAINT_PER_STREAK * bonus;
  return { paint: Math.round(inBooth ? paint * BOOTH_MULTIPLIER : paint), power: POWER_PER_ANSWER + POWER_PER_STREAK * bonus };
}
