// One student's run through a question set: picks the next question, shuffles its
// choices, checks answers and keeps the stats. Missed questions come back after a
// few others, and keep coming back until answered correctly (spaced repetition).
//
// `current()` never says which choice is right: only `submit` does, after the
// answer is in. A game server can run this same class and send `current()` as is.

import { type Rng, nextFloat } from '../rng.ts';
import type { QuestionSet } from './questionSet.ts';

/** A missed question returns after this many others. */
export const RETRY_AFTER = 3;
/** Once recovered it gets one more review, this much later. */
export const REVIEW_AFTER = 8;

export interface AskedQuestion {
  prompt: string;
  /** shuffled */
  options: string[];
  /** this one was missed before */
  retry: boolean;
}

export interface AnswerResult {
  correct: boolean;
  /** index into the shuffled options */
  answer: number;
  explanation: string;
  streak: number;
}

export interface QuestionStat {
  index: number;
  asked: number;
  correct: number;
}

function shuffle<T>(a: T[], rng: Rng): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(nextFloat(rng) * (i + 1));
    const t = a[i]!;
    a[i] = a[j]!;
    a[j] = t;
  }
  return a;
}

export class StudySession {
  answered = 0;
  correct = 0;
  streak = 0;
  bestStreak = 0;
  private readonly stats: QuestionStat[];
  private deck: number[] = [];
  /** question index -> answered-count at which it comes back */
  private readonly due = new Map<number, number>();
  private index = -1;
  private order: number[] = [];
  private asked: AskedQuestion | null = null;

  constructor(
    readonly set: QuestionSet,
    private readonly rng: Rng,
  ) {
    this.stats = set.questions.map((_, index) => ({ index, asked: 0, correct: 0 }));
    this.advance();
  }

  current(): AskedQuestion {
    return this.asked!;
  }

  submit(choice: number): AnswerResult {
    const q = this.set.questions[this.index]!;
    const answer = this.order.indexOf(q.answer);
    const ok = choice === answer;
    const st = this.stats[this.index]!;
    const recovering = st.asked > 0 && st.correct === 0;
    st.asked++;
    this.answered++;
    this.due.delete(this.index);
    if (ok) {
      st.correct++;
      this.correct++;
      this.streak++;
      this.bestStreak = Math.max(this.bestStreak, this.streak);
      if (recovering) this.due.set(this.index, this.answered + REVIEW_AFTER);
    } else {
      this.streak = 0;
      this.due.set(this.index, this.answered + RETRY_AFTER);
    }
    const result: AnswerResult = { correct: ok, answer, explanation: q.explanation ?? '', streak: this.streak };
    this.advance();
    return result;
  }

  get accuracy(): number {
    return this.answered ? this.correct / this.answered : 0;
  }

  /** Questions missed at least once, worst first. */
  missed(): QuestionStat[] {
    return this.stats.filter((s) => s.asked > s.correct).sort((a, b) => b.asked - b.correct - (a.asked - a.correct));
  }

  allStats(): readonly QuestionStat[] {
    return this.stats;
  }

  private pick(): number {
    const last = this.index;
    for (const [i, at] of this.due) if (at <= this.answered && i !== last) return i;
    // questions waiting for their retry are skipped, unless nearly all of them are waiting
    const skipWaiting = this.due.size < this.set.questions.length - 1;
    for (;;) {
      if (!this.deck.length) this.deck = shuffle(this.set.questions.map((_, i) => i), this.rng);
      const c = this.deck.pop()!;
      if (c !== last && !(skipWaiting && this.due.has(c))) return c;
    }
  }

  private advance(): void {
    this.index = this.pick();
    const q = this.set.questions[this.index]!;
    this.order = shuffle(q.options.map((_, i) => i), this.rng);
    const st = this.stats[this.index]!;
    this.asked = { prompt: q.prompt, options: this.order.map((i) => q.options[i]!), retry: st.asked > st.correct };
  }
}
