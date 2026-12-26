// The notebook: question, choices, feedback, and the power-up pick. Opened with Q in a
// match (answers on keys 1-4, so the mouse stays locked) and shown on its own, with
// clickable answers, in study-only mode.

import { POWERS, type PowerId, WRONG_COOLDOWN, type StudySession } from '@splat/shared';
import { h } from '../ui/dom.ts';

export interface PanelHooks {
  /** called once per answer; returns the line that says what it earned */
  answered(correct: boolean, streak: number): string;
  choosePower(index: number): void;
}

const CORRECT_HOLD = 0.75;

export class StudyPanel {
  readonly root = h('section', { class: 'notebook hidden', attrs: { 'aria-label': 'Question' } });
  open = false;
  /** seconds spent with the panel open */
  timeOpen = 0;
  private session: StudySession | null = null;
  private offer: readonly PowerId[] | null = null;
  private holdLeft = 0;
  private holdFor = 1;
  private showing: 'question' | 'feedback' | 'power' = 'question';
  private buttons: HTMLButtonElement[] = [];
  private readonly note = h('div', 'nb-note');
  private readonly streak = h('div', 'nb-streak');
  private readonly body = h('div', 'nb-body');
  private readonly feedback = h('div', { class: 'nb-feedback', attrs: { 'aria-live': 'polite' } });
  private readonly bar = h('div', 'nb-bar');

  constructor(parent: HTMLElement, private readonly hooks: PanelHooks) {
    this.root.append(h('div', 'nb-head', this.note, this.streak), this.body, this.feedback, this.bar);
    parent.append(this.root);
  }

  start(session: StudySession): void {
    this.session = session;
    this.offer = null;
    this.timeOpen = 0;
    this.holdLeft = 0;
    this.bar.style.transform = 'scaleX(0)';
    this.root.classList.remove('is-wrong');
    this.streak.textContent = '';
    this.question();
  }

  setOpen(on: boolean): void {
    if (on === this.open) return;
    this.open = on;
    this.root.classList.toggle('hidden', !on);
  }

  /** showing feedback */
  get busy(): boolean {
    return this.holdLeft > 0;
  }

  setNote(text: string): void {
    if (this.note.textContent !== text) this.note.textContent = text;
  }

  /** A full Power Bar: show the pick as soon as the current feedback is done. */
  setOffer(offer: readonly PowerId[] | null): void {
    if (offer === this.offer) return;
    this.offer = offer;
    if (this.holdLeft <= 0) this.next();
  }

  /** Returns true when the key was an answer. */
  key(code: string): boolean {
    if (!this.open) return false;
    const m = /^(?:Digit|Numpad)([1-4])$/.exec(code);
    if (!m) return false;
    this.pick(Number(m[1]) - 1);
    return true;
  }

  tick(dt: number): void {
    if (this.open) this.timeOpen += dt;
    if (this.holdLeft <= 0) return;
    this.holdLeft -= dt;
    this.bar.style.transform = `scaleX(${Math.max(0, this.holdLeft / this.holdFor).toFixed(3)})`;
    if (this.holdLeft <= 0) this.next();
  }

  private pick(i: number): void {
    if (this.showing === 'feedback' || i >= this.buttons.length) return;
    if (this.showing === 'power') {
      this.hooks.choosePower(i);
      return;
    }
    const r = this.session!.submit(i);
    const line = this.hooks.answered(r.correct, r.streak);
    this.showing = 'feedback';
    this.buttons.forEach((b, k) => {
      b.disabled = true;
      if (k === r.answer) b.classList.add('right');
      else if (k === i) b.classList.add('missed');
      else b.classList.add('dim');
    });
    this.feedback.replaceChildren(h('strong', '', r.correct ? line : 'Not this time.'), r.correct ? '' : ` ${r.explanation}`);
    this.streak.textContent = r.streak > 1 ? `${r.streak} in a row` : '';
    this.holdFor = this.holdLeft = r.correct ? CORRECT_HOLD : WRONG_COOLDOWN;
    this.root.classList.toggle('is-wrong', !r.correct);
  }

  private next(): void {
    this.bar.style.transform = 'scaleX(0)';
    this.root.classList.remove('is-wrong');
    if (this.offer) this.power();
    else this.question();
  }

  private choices(items: { label: string; blurb?: string }[]): HTMLElement {
    this.buttons = items.map((it, i) =>
      h(
        'button',
        { class: 'nb-choice', attrs: { type: 'button' }, on: { click: () => this.pick(i) } },
        h('kbd', '', String(i + 1)),
        h('span', '', it.label, it.blurb ? h('small', '', it.blurb) : null),
      ),
    );
    return h('div', 'nb-choices', ...this.buttons);
  }

  private question(): void {
    if (!this.session) return;
    this.showing = 'question';
    this.feedback.replaceChildren();
    const q = this.session.current();
    this.body.replaceChildren(h('h2', 'nb-prompt', q.prompt), this.choices(q.options.map((label) => ({ label }))));
    if (q.retry) this.feedback.append('You missed this one earlier. Here it is again.');
  }

  private power(): void {
    this.showing = 'power';
    this.feedback.replaceChildren();
    const box = this.choices(this.offer!.map((id) => ({ label: POWERS[id].name, blurb: POWERS[id].blurb })));
    box.classList.add('three');
    this.body.replaceChildren(h('h2', 'nb-prompt', 'Power Bar full. Pick one:'), box);
  }

  dispose(): void {
    this.root.remove();
  }
}
