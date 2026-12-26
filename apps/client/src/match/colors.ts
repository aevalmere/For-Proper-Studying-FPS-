// Paint colors per side. Teams use an orange and blue pair that stays apart for
// color-blind players; free-for-all gives everyone their own.

import * as THREE from 'three';
import type { Combatant, Match } from '@splat/shared';

export const TEAM_NAMES = ['Orange', 'Blue'] as const;
export const TEAM_HEX = ['#ff9a1f', '#2f9bff'] as const;
export const SOLO_HEX = ['#ff3fa4', '#ff9a1f', '#2f9bff', '#6fdc3c', '#ffd93d', '#9b6bff', '#1fd1bd', '#ff6652', '#c9e265', '#7fb8ff', '#ffb3d9', '#c98a4b'] as const;

export function sideHex(match: Match, side: number): string {
  return match.opts.mode === 'team' ? TEAM_HEX[side as 0 | 1] : SOLO_HEX[side % SOLO_HEX.length]!;
}

const cache = new Map<string, THREE.Color>();
export function threeColor(hex: string): THREE.Color {
  let c = cache.get(hex);
  if (!c) cache.set(hex, (c = new THREE.Color(hex)));
  return c;
}

export function sideColor(match: Match, side: number): THREE.Color {
  return threeColor(sideHex(match, side));
}

export function combatantHex(match: Match, c: Combatant): string {
  return sideHex(match, c.side);
}
