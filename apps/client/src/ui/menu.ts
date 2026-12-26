// Every screen outside play: title and match setup, question import, settings, how to
// play, pause, and results. Sits over the live arena.

import {
  type Combatant,
  type Difficulty,
  type Match,
  type MatchMode,
  QUESTION_SETS,
  type QuestionSet,
  type StudySession,
  importQuestions,
  validateQuestionSet,
} from '@splat/shared';
import type { AudioSettings } from '../audio/settings.ts';
import type { ClientSettings } from '../settings.ts';
import { TEAM_NAMES, combatantHex, sideHex } from '../match/colors.ts';
import { scoreboard } from '../match/hud.ts';
import { button, clock, h } from './dom.ts';

export type PlayMode = MatchMode | 'study' | 'practice';

export interface PlayConfig {
  setId: string;
  mode: PlayMode;
  difficulty: Difficulty;
  minutes: number;
}

export interface MenuHooks {
  play(cfg: PlayConfig, set: QuestionSet): void;
  resume(): void;
  quit(): void;
  fullscreen(): void;
  settingChanged(key: keyof ClientSettings): void;
  volume(): AudioSettings;
  volumeChanged(): void;
}

export interface ResultData {
  match: Match | null;
  session: StudySession;
  /** seconds with the notebook open, and in total */
  studyTime: number;
  totalTime: number;
}

const CONFIG_KEY = 'splat.menu';
const SETS_KEY = 'splat.sets';
const BEST_KEY = 'splat.best';

const MODES: [PlayMode, string, string][] = [
  ['team', 'Team Splat', 'You and three bots against four. First team to the target wins.'],
  ['ffa', 'Free-for-All', 'Eight players, everyone for themselves.'],
  ['study', 'Study only', 'Just the questions. No arena.'],
  ['practice', 'Practice', 'Endless paint, target dummies and a jump course.'],
];
const LEVELS: [Difficulty, string][] = [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']];
const LENGTHS = [3, 5, 8];
const CROSSHAIRS = ['#00ffff', '#ffffff', '#ffd93d', '#6fdc3c', '#ff3fa4'];

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // storage blocked: works for this visit only
  }
}

function csvCell(v: string | number): string {
  let s = String(v);
  // a spreadsheet would run a cell that starts with one of these as a formula
  if (/^[=+@\t]/.test(s) || /^-[^\d.]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function reportCsv(session: StudySession): string {
  const rows: (string | number)[][] = [['Question', 'Correct answer', 'Times asked', 'Times correct']];
  for (const st of session.allStats()) {
    const q = session.set.questions[st.index]!;
    rows.push([q.prompt, q.options[q.answer]!, st.asked, st.correct]);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}

export class Menu {
  readonly root = h('div', { class: 'menu', attrs: { id: 'overlay' } });
  private readonly cfg: PlayConfig;
  private custom: QuestionSet[];
  private readonly best: Record<string, number>;
  private readonly message = h('p', { class: 'menu-message', attrs: { role: 'status' } });
  private back: () => void = () => this.showTitle();

  constructor(
    parent: HTMLElement,
    private readonly settings: ClientSettings,
    private readonly hooks: MenuHooks,
  ) {
    const d: PlayConfig = { setId: QUESTION_SETS[0]!.id, mode: 'team', difficulty: 'easy', minutes: 5 };
    const saved = load<Partial<PlayConfig>>(CONFIG_KEY, {});
    this.cfg = {
      setId: typeof saved.setId === 'string' ? saved.setId : d.setId,
      mode: MODES.some((m) => m[0] === saved.mode) ? saved.mode! : d.mode,
      difficulty: LEVELS.some((l) => l[0] === saved.difficulty) ? saved.difficulty! : d.difficulty,
      minutes: LENGTHS.includes(saved.minutes!) ? saved.minutes! : d.minutes,
    };
    const sets = load<unknown>(SETS_KEY, []);
    this.custom = (Array.isArray(sets) ? sets : []).flatMap((s) => {
      const r = validateQuestionSet(s);
      return r.ok ? [r.set] : [];
    });
    this.best = load<Record<string, number>>(BEST_KEY, {});
    parent.append(this.root);
    this.showTitle();
  }

  private sets(): QuestionSet[] {
    return [...QUESTION_SETS, ...this.custom];
  }

  private currentSet(): QuestionSet {
    return this.sets().find((s) => s.id === this.cfg.setId) ?? QUESTION_SETS[0]!;
  }

  setMessage(text: string): void {
    this.message.textContent = text;
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  private show(kind: string, ...content: (Node | null)[]): void {
    this.message.textContent = '';
    // picking an option redraws the same screen: keep the keyboard focus and scroll
    const same = this.root.classList.contains(kind);
    const focused = same ? [...this.root.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement) : -1;
    const scroll = same ? (this.root.firstElementChild?.scrollTop ?? 0) : 0;
    this.root.className = `menu ${kind}`;
    const panel = h('div', 'menu-panel', ...content, this.message);
    this.root.replaceChildren(panel);
    panel.scrollTop = scroll;
    if (focused >= 0) this.root.querySelectorAll('button')[focused]?.focus({ preventScroll: true });
  }

  // --- title ------------------------------------------------------------------------

  showTitle(): void {
    this.back = () => this.showTitle();
    const set = this.currentSet();
    const group = <T,>(label: string, items: [T, string][], value: T, pick: (v: T) => void) =>
      h(
        'div',
        { class: 'seg', attrs: { role: 'group', 'aria-label': label } },
        ...items.map(([v, text]) => {
          const b = button(v === value ? 'on' : '', text, () => {
            pick(v);
            store(CONFIG_KEY, this.cfg);
            this.showTitle();
          });
          b.setAttribute('aria-pressed', String(v === value));
          return b;
        }),
      );
    const mode = MODES.find((m) => m[0] === this.cfg.mode)!;
    const arena = this.cfg.mode === 'team' || this.cfg.mode === 'ffa';
    this.show(
      'title',
      h('h1', 'logo', 'Splatcademy'),
      h('p', 'tagline', 'Answer questions to earn paint. Spend it in the arena.'),
      h('h2', '', 'Mode'),
      group('Mode', MODES.map(([v, t]): [PlayMode, string] => [v, t]), this.cfg.mode, (v) => (this.cfg.mode = v)),
      h('p', 'hint', mode[2]),
      this.cfg.mode === 'practice'
        ? null
        : h(
            'div',
            'sets-wrap',
            h('h2', '', 'Questions'),
            h(
              'div',
              'sets',
              ...this.sets().map((s) => {
                const best = this.best[s.id];
                const row = button(
                  `set ${s.id === set.id ? 'on' : ''}`,
                  '',
                  () => {
                    this.cfg.setId = s.id;
                    store(CONFIG_KEY, this.cfg);
                    this.showTitle();
                  },
                  h('strong', '', s.subject === 'Custom' ? s.title : s.subject),
                  h('span', '', `${s.subject === 'Custom' ? 'Your set' : s.title} · ${s.questions.length} questions`),
                  best !== undefined ? h('em', '', `Best ${best}%`) : null,
                );
                row.setAttribute('aria-pressed', String(s.id === set.id));
                return row;
              }),
            ),
            button('link', 'Add your own questions', () => this.showImport()),
          ),
      arena
        ? h(
            'div',
            'pair',
            h('div', '', h('h2', '', 'Bots'), group('Bots', LEVELS, this.cfg.difficulty, (v) => (this.cfg.difficulty = v))),
            h('div', '', h('h2', '', 'Minutes'), group('Minutes', LENGTHS.map((n): [number, string] => [n, String(n)]), this.cfg.minutes, (v) => (this.cfg.minutes = v))),
          )
        : null,
      button('play', this.cfg.mode === 'study' ? 'Start studying' : this.cfg.mode === 'practice' ? 'Start practice' : 'Play', () => this.hooks.play({ ...this.cfg }, this.currentSet())),
      h('div', 'row', button('ghost', 'How to play', () => this.showHelp()), button('ghost', 'Settings', () => this.showSettings())),
    );
  }

  // --- import -----------------------------------------------------------------------

  private showImport(): void {
    const title = h('input', { attrs: { type: 'text', placeholder: 'Chapter 4 review', maxlength: '60', id: 'set-title' } });
    const area = h('textarea', {
      attrs: { id: 'set-text', rows: '9', spellcheck: 'false', placeholder: 'What is 7 x 8?, 56, 54, 49, 63\nWhat is 9 x 6?, 54, 56, 45, 63' },
    });
    const file = h('input', { attrs: { type: 'file', accept: '.csv,.tsv,.txt,.json', id: 'set-file' } });
    file.addEventListener('change', () => {
      const f = file.files?.[0];
      if (!f) return;
      if (!title.value) title.value = f.name.replace(/\.[^.]+$/, '').slice(0, 60);
      void f.text().then((t) => (area.value = t));
    });
    const problems = h('ul', 'problems');
    const save = () => {
      const r = importQuestions(area.value, title.value.trim() || undefined);
      if (!r.ok) {
        problems.replaceChildren(...r.errors.map((e) => h('li', '', e)));
        return;
      }
      r.set.id = `custom-${Date.now().toString(36)}`;
      r.set.subject = 'Custom';
      this.custom.push(r.set);
      this.cfg.setId = r.set.id;
      const kept = store(SETS_KEY, this.custom);
      store(CONFIG_KEY, this.cfg);
      this.showTitle();
      this.setMessage(`Added ${r.set.questions.length} questions.${kept ? '' : ' This browser blocks storage, so they last until you close the tab.'}`);
    };
    this.show(
      'sub',
      h('h1', '', 'Add your own questions'),
      h('p', 'hint', 'One question per line: question, right answer, then one to three wrong answers. A sixth column can explain the answer. Pasting straight from a spreadsheet works, and so does a CSV or JSON file.'),
      h('label', { attrs: { for: 'set-title' } }, 'Name'),
      title,
      h('label', { attrs: { for: 'set-text' } }, 'Questions'),
      area,
      file,
      problems,
      button('play', 'Add questions', save),
      this.custom.length
        ? h(
            'div',
            'mine',
            h('h2', '', 'Your sets'),
            ...this.custom.map((s) =>
              h(
                'div',
                'mine-row',
                h('span', '', `${s.title} (${s.questions.length})`),
                button('link', 'Remove', () => {
                  this.custom = this.custom.filter((x) => x !== s);
                  store(SETS_KEY, this.custom);
                  this.showImport();
                }),
              ),
            ),
          )
        : null,
      button('ghost', 'Back', () => this.showTitle()),
    );
  }

  // --- help and settings --------------------------------------------------------------

  private showHelp(): void {
    const keys: [string, string][] = [
      ['W A S D', 'Move'],
      ['Mouse', 'Aim and fire'],
      ['Q', 'Open or close your notebook'],
      ['1 2 3 4', 'Answer. In the arena, 1 2 3 switch markers'],
      ['Space', 'Jump'],
      ['C', 'Crouch, for steadier aim'],
      ['Shift', 'Walk quietly and accurately'],
      ['Tab', 'Scoreboard'],
      ['Esc', 'Pause'],
    ];
    this.show(
      'sub',
      h('h1', '', 'How to play'),
      h('ol', 'steps',
        h('li', '', 'Your marker needs paint, and paint comes from right answers. Press Q any time and answer with the number keys.'),
        h('li', '', 'Answer several in a row for bonus paint. Missed questions come back a little later.'),
        h('li', '', 'You walk slowly and cannot fire while the notebook is open, so find cover first. Your team\'s study booth is a safe room, and answers there pay 1.5x.'),
        h('li', '', 'Right answers also fill the Power Bar. When it is full, pick one of three power-ups.'),
        h('li', '', 'Stand still or walk when you fire. Running and jumping scatter your shots.')),
      h('dl', 'keys', ...keys.flatMap(([k, v]) => [h('dt', '', k), h('dd', '', v)])),
      button('ghost', 'Back', () => this.back()),
    );
  }

  private showSettings(): void {
    const s = this.settings;
    const vol = this.hooks.volume();
    const slider = (label: string, min: number, max: number, step: number, value: number, set: (v: number) => void, fmt: (v: number) => string) => {
      const out = h('output', '', fmt(value));
      const input = h('input', { attrs: { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label } });
      input.value = String(value);
      input.addEventListener('input', () => {
        set(Number(input.value));
        out.textContent = fmt(Number(input.value));
      });
      return h('label', 'opt', h('span', '', label), input, out);
    };
    const put = <K extends keyof ClientSettings>(k: K, v: ClientSettings[K]) => {
      s[k] = v;
      this.hooks.settingChanged(k);
    };
    const check = (label: string, key: 'invertY' | 'showFps' | 'dynamicCrosshair') => {
      const input = h('input', { attrs: { type: 'checkbox' } });
      input.checked = s[key];
      input.addEventListener('change', () => put(key, input.checked));
      return h('label', 'opt check', h('span', '', label), input);
    };
    const choice = <K extends 'quality' | 'wheel'>(label: string, key: K, items: [ClientSettings[K], string][]) =>
      h(
        'div',
        'opt',
        h('span', '', label),
        h('div', 'seg', ...items.map(([v, t]) => button(s[key] === v ? 'on' : '', t, () => {
          put(key, v);
          this.showSettings();
        }))),
      );
    this.show(
      'sub',
      h('h1', '', 'Settings'),
      slider('Mouse sensitivity', 0.1, 6, 0.05, s.sensitivity, (v) => put('sensitivity', v), (v) => v.toFixed(2)),
      slider('Field of view', 70, 120, 1, s.fov, (v) => put('fov', v), (v) => `${v}°`),
      slider('Volume', 0, 1, 0.05, vol.masterVolume, (v) => {
        vol.masterVolume = v;
        this.hooks.volumeChanged();
      }, (v) => `${Math.round(v * 100)}%`),
      choice('Graphics', 'quality', [['low', 'Fast'], ['high', 'Detailed']]),
      choice('Mouse wheel', 'wheel', [['jump', 'Jump'], ['weapon', 'Switch marker']]),
      h(
        'div',
        'opt',
        h('span', '', 'Crosshair'),
        h('div', 'swatches', ...CROSSHAIRS.map((c) => {
          const b = button(s.crosshairColor === c ? 'on' : '', '', () => {
            put('crosshairColor', c);
            this.showSettings();
          });
          b.style.background = c;
          b.setAttribute('aria-label', `Crosshair color ${c}`);
          return b;
        })),
      ),
      check('Crosshair shows spread', 'dynamicCrosshair'),
      check('Invert vertical look', 'invertY'),
      check('Show frame rate', 'showFps'),
      button('ghost', 'Fullscreen', () => this.hooks.fullscreen()),
      button('ghost', 'Back', () => this.back()),
    );
  }

  // --- pause --------------------------------------------------------------------------

  showPause(practice: boolean): void {
    this.back = () => this.showPause(practice);
    this.show(
      'pause',
      h('h1', '', practice ? 'Practice' : 'Paused'),
      button('play', practice ? 'Click to play' : 'Resume', () => this.hooks.resume()),
      button('ghost', 'How to play', () => this.showHelp()),
      button('ghost', 'Settings', () => this.showSettings()),
      button('ghost', practice ? 'Back to menu' : 'Leave match', () => this.hooks.quit()),
    );
  }

  // --- results ------------------------------------------------------------------------

  showResults(r: ResultData, again: () => void): void {
    this.back = () => this.showResults(r, again);
    const { match: m, session } = r;
    const pct = Math.round(session.accuracy * 100);
    if (session.answered >= 5 && pct > (this.best[session.set.id] ?? -1)) {
      this.best[session.set.id] = pct;
      store(BEST_KEY, this.best);
    }
    const stat = (value: string, label: string) => h('div', 'stat', h('b', '', value), h('span', '', label));
    const missed = session.missed().slice(0, 8);
    let head = session.answered ? `${session.correct} of ${session.answered} correct` : 'Session over';
    let color = '';
    if (m) {
      const w = m.winner();
      const me = m.local as Combatant;
      const place = m.ranking().indexOf(me) + 1;
      if (m.opts.mode === 'team') head = w < 0 ? `Tied at ${m.score[0]}` : `${TEAM_NAMES[w as 0 | 1]} wins ${Math.max(...m.score)} to ${Math.min(...m.score)}`;
      else head = place === 1 ? 'You came first' : `You came ${place}${place === 2 ? 'nd' : place === 3 ? 'rd' : 'th'}`;
      color = m.opts.mode === 'team' ? (w < 0 ? '' : sideHex(m, w)) : combatantHex(m, me);
    }
    const title = h('h1', 'result-head', head);
    if (color) title.style.color = color;
    const download = () => {
      const url = URL.createObjectURL(new Blob([reportCsv(session)], { type: 'text/csv' }));
      const a = h('a', { attrs: { href: url, download: 'splatcademy-report.csv' } });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const me = m?.local;
    this.show(
      'results',
      title,
      h(
        'div',
        'stats',
        stat(session.answered ? `${pct}%` : '0', session.answered ? `right (${session.correct} of ${session.answered})` : 'answers'),
        stat(String(session.bestStreak), 'best streak'),
        me ? stat(String(me.stats.splats), 'splats') : null,
        me ? stat(me.stats.shots ? `${Math.round((100 * Math.min(me.stats.hits, me.stats.shots)) / me.stats.shots)}%` : '0%', 'aim') : null,
        stat(clock(r.studyTime), m ? `studying of ${clock(r.totalTime)}` : 'studying'),
      ),
      m ? scoreboard(m) : null,
      missed.length
        ? h(
            'div',
            'missed',
            h('h2', '', 'Worth another look'),
            ...missed.map((x) => {
              const q = session.set.questions[x.index]!;
              return h('div', 'missed-row', h('p', '', q.prompt), h('p', '', h('strong', '', q.options[q.answer]!), q.explanation ? ` ${q.explanation}` : ''));
            }),
          )
        : session.answered
          ? h('p', 'hint', 'No misses. Try a harder set next.')
          : h('p', 'hint', 'You did not answer any questions this time. Press Q in the arena to open your notebook.'),
      button('play', 'Play again', again),
      h('div', 'row', button('ghost', 'Menu', () => this.hooks.quit()), session.answered ? button('ghost', 'Download report (CSV)', download) : null),
    );
  }

  dispose(): void {
    this.root.remove();
  }
}
