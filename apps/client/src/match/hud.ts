// In-match HUD: score and clock, minimap, splat feed, your paint meter, power bar,
// prompts, damage direction, respawn countdown and the Tab scoreboard. DOM writes
// happen only when a shown value changes.

import { type Combatant, type Match, POWERS, POWER_FULL, SHIELD_PAINT, SHOT_COST, type WeaponId } from '@splat/shared';
import type { MapDef } from '@splat/shared';
import { clock, h } from '../ui/dom.ts';
import { combatantHex, sideHex } from './colors.ts';

const MAP_W = 192;
const MAP_H = 128;
const FEED_TIME = 5;
const MAX_FEED = 5;

export function scoreboard(m: Match): HTMLElement {
  const rows = m.ranking().map((c) => {
    const tr = h('tr', c.human ? 'me' : '', h('td', '', h('i', { class: 'dot', attrs: { style: `background:${combatantHex(m, c)}` } }), c.name));
    for (const v of [c.stats.splats, c.stats.assists, c.stats.splatted]) tr.append(h('td', '', String(v)));
    return tr;
  });
  const head = h('tr', '', h('th', '', 'Player'), h('th', '', 'Splats'), h('th', '', 'Assists'), h('th', '', 'Splatted'));
  return h('table', 'board', h('thead', '', head), h('tbody', '', ...rows));
}

export class MatchHud {
  readonly root = h('div', 'match-hud hidden');
  private readonly score = h('div', 'mh-score');
  private readonly scoreText = [h('b'), h('b')];
  private readonly time = h('span', 'mh-time');
  private readonly goal = h('div', 'mh-goal');
  private readonly map = h('canvas', 'mh-map');
  private readonly mapBase = document.createElement('canvas');
  private readonly feed = h('div', 'mh-feed');
  private readonly meter = h('div', 'mh-meter');
  private readonly meterFill = h('div', 'mh-fill');
  private readonly meterText = h('span');
  private readonly power = h('div', 'mh-power');
  private readonly powerFill = h('div', 'mh-fill');
  private readonly powerText = h('span');
  private readonly prompt = h('div', 'mh-prompt');
  private readonly banner = h('div', 'mh-banner');
  private readonly bannerSub = h('small');
  private readonly bannerMain = h('strong');
  private readonly splash = h('div', 'mh-splash');
  private readonly hitDir = h('div', 'mh-hitdir');
  private readonly board = h('div', 'mh-board hidden');
  private readonly feedRows: { el: HTMLElement; left: number }[] = [];
  private readonly shown = new Map<string, string | number>();
  private mapAt = 0;
  private hitLeft = 0;
  private hitAngle = 0;
  private flashFor = 0;

  constructor(parent: HTMLElement, map: MapDef) {
    this.map.width = this.mapBase.width = MAP_W * 2;
    this.map.height = this.mapBase.height = MAP_H * 2;
    this.drawMapBase(map);
    this.meter.append(this.meterFill, this.meterText);
    this.power.append(this.powerFill, this.powerText);
    this.banner.append(this.bannerMain, this.bannerSub);
    this.score.append(this.scoreText[0]!, this.time, this.scoreText[1]!);
    this.root.append(this.splash, this.hitDir, this.map, h('div', 'mh-top', this.score, this.goal), this.feed, this.meter, this.power, this.prompt, this.banner, this.board);
    parent.append(this.root);
  }

  private put(key: string, value: string | number, write: () => void): void {
    if (this.shown.get(key) === value) return;
    this.shown.set(key, value);
    write();
  }

  start(m: Match): void {
    this.shown.clear();
    this.feedRows.length = 0;
    this.feed.replaceChildren();
    this.hitLeft = 0;
    this.hitDir.style.opacity = '0';
    this.scoreText.forEach((b, i) => (b.style.background = m.opts.mode === 'team' ? sideHex(m, i) : i ? '#fff1d6' : sideHex(m, 0)));
    this.goal.textContent = m.opts.mode === 'team' ? `First to ${m.opts.target}` : `You vs. the leader, first to ${m.opts.target}`;
  }

  setVisible(on: boolean): void {
    this.root.classList.toggle('hidden', !on);
  }

  addSplat(m: Match, by: Combatant, victim: Combatant): void {
    const name = (c: Combatant) => {
      const e = h('span', '', c.name);
      e.style.color = combatantHex(m, c);
      return e;
    };
    const el = h('div', by.human || victim.human ? 'me' : '', name(by), ' splatted ', name(victim));
    this.feed.append(el);
    this.feedRows.push({ el, left: FEED_TIME });
    if (this.feedRows.length > MAX_FEED) this.feedRows.shift()!.el.remove();
  }

  /** `angle`: where the ball came from relative to the view, radians clockwise from ahead. */
  hurt(angle: number, color: string): void {
    this.hitAngle = angle;
    this.hitLeft = 0.9;
    this.hitDir.style.setProperty('--c', color);
    this.splash.style.setProperty('--c', color);
  }

  announce(main: string, sub = '', seconds = 1.6): void {
    this.bannerMain.textContent = main;
    this.bannerSub.textContent = sub;
    this.flashFor = seconds;
    this.banner.classList.add('on');
  }

  setBoard(m: Match | null): void {
    this.board.classList.toggle('hidden', !m);
    if (m) this.board.replaceChildren(scoreboard(m));
  }

  update(m: Match, me: Combatant, weapon: WeaponId, studying: boolean, yaw: number, dt: number, now: number): void {
    const team = m.opts.mode === 'team';
    const left = team ? m.score[0]! : me.stats.splats;
    const right = team ? m.score[1]! : Math.max(...m.score.filter((_, i) => i !== me.side));
    this.put('s0', left, () => (this.scoreText[0]!.textContent = String(left)));
    this.put('s1', right, () => (this.scoreText[1]!.textContent = String(right)));
    const t = clock(m.timeLeft);
    this.put('t', t, () => {
      this.time.textContent = t;
      this.time.classList.toggle('low', m.timeLeft <= 30);
    });

    const paint = Math.round(me.meter.paint);
    this.put('m', paint, () => {
      this.meterFill.style.transform = `scaleX(${paint / 100})`;
      this.meterText.textContent = paint ? `Paint on you ${paint}%` : 'Clean';
      this.meter.classList.toggle('hot', paint >= 60);
      this.splash.style.opacity = (paint / 100 * 0.9).toFixed(2);
    });

    const pw = me.active ? me.activeLeft / POWERS[me.active].duration : me.power / POWER_FULL;
    this.put('p', Math.round(pw * 100), () => (this.powerFill.style.transform = `scaleX(${pw.toFixed(2)})`));
    const label = me.offer
      ? studying ? 'Pick a power-up' : 'Power-up ready: press Q'
      : me.active
        ? `${POWERS[me.active].name} ${me.active === 'shield' ? `${Math.ceil((me.shield / SHIELD_PAINT) * 100)}%` : `${Math.ceil(me.activeLeft)}s`}`
        : 'Power Bar';
    this.put('pl', label, () => {
      this.powerText.textContent = label;
      this.power.classList.toggle('ready', !!me.offer);
      this.power.classList.toggle('active', !!me.active);
    });

    const cost = SHOT_COST[weapon];
    let prompt = '';
    if (!me.alive) prompt = studying ? '' : 'Press Q to answer a question while you wait';
    else if (studying) prompt = '';
    else if (me.tank < cost) prompt = 'Out of paint! Press Q and answer to refill';
    else if (me.tank < 15) prompt = 'Paint is low. Q opens your notebook';
    else if (me.inBooth) prompt = 'Study booth: you are safe, and answers pay 1.5x here';
    this.put('pr', prompt, () => {
      this.prompt.textContent = prompt;
      this.prompt.classList.toggle('on', !!prompt);
    });

    if (!me.alive && !m.over) {
      const n = Math.max(1, Math.ceil(me.respawnIn));
      this.put('rs', n, () => (this.bannerSub.textContent = `Back in ${n}`));
    }
    if (this.flashFor > 0 && (me.alive || m.over)) {
      this.flashFor -= dt;
      if (this.flashFor <= 0) this.banner.classList.remove('on');
    }

    if (this.hitLeft > 0) {
      this.hitLeft = Math.max(0, this.hitLeft - dt);
      this.hitDir.style.opacity = Math.min(1, this.hitLeft * 2).toFixed(2);
      this.hitDir.style.transform = `rotate(${(this.hitAngle * 57.3).toFixed(0)}deg)`;
    }
    for (let i = this.feedRows.length - 1; i >= 0; i--) {
      const r = this.feedRows[i]!;
      r.left -= dt;
      if (r.left <= 0) {
        r.el.remove();
        this.feedRows.splice(i, 1);
      }
    }
    if (now - this.mapAt > 80) {
      this.mapAt = now;
      this.drawMap(m, me, yaw);
    }
  }

  // map space: x -1536..1536 -> width, z -1024..1024 -> height
  private drawMapBase(map: MapDef): void {
    const g = this.mapBase.getContext('2d')!;
    const s = (MAP_W * 2) / 3072;
    g.fillStyle = 'rgba(36, 28, 61, 0.72)';
    g.fillRect(0, 0, MAP_W * 2, MAP_H * 2);
    for (const b of map.brushes) {
      const { min, max } = b.shape;
      if (b.tags?.includes('floor') || b.tags?.includes('outer') || min.z >= 1024) continue;
      g.fillStyle = b.tags?.includes('wall') ? '#fff1d6' : b.tags?.includes('booth') ? '#b9a98c' : 'rgba(255, 241, 214, 0.38)';
      g.fillRect((min.x + 1536) * s, (min.z + 1024) * s, Math.max(3, (max.x - min.x) * s), Math.max(3, (max.z - min.z) * s));
    }
  }

  private drawMap(m: Match, me: Combatant, yaw: number): void {
    const g = this.map.getContext('2d')!;
    const s = (MAP_W * 2) / 3072;
    g.clearRect(0, 0, MAP_W * 2, MAP_H * 2);
    g.drawImage(this.mapBase, 0, 0);
    for (const c of m.players) {
      if (!c.alive || c === me) continue;
      if (c.side !== me.side && me.active !== 'radar') continue;
      g.fillStyle = combatantHex(m, c);
      g.beginPath();
      g.arc((c.state.pos.x + 1536) * s, (c.state.pos.z + 1024) * s, 7, 0, Math.PI * 2);
      g.fill();
    }
    if (!me.alive) return;
    g.save();
    g.translate((me.state.pos.x + 1536) * s, (me.state.pos.z + 1024) * s);
    g.rotate(-yaw);
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#241c3d';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(0, -13);
    g.lineTo(9, 10);
    g.lineTo(0, 5);
    g.lineTo(-9, 10);
    g.closePath();
    g.stroke();
    g.fill();
    g.restore();
  }

  dispose(): void {
    this.root.remove();
  }
}
