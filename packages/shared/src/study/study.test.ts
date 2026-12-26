import { describe, expect, it } from 'vitest';
import { createRng } from '../rng.ts';
import { offerPowers } from '../powerups.ts';
import { answerReward } from './economy.ts';
import { importQuestions, parseCsv, validateQuestionSet } from './questionSet.ts';
import { QUESTION_SETS } from './sets.ts';
import { RETRY_AFTER, StudySession } from './session.ts';

describe('question sets', () => {
  it('ships valid sets with unique ids', () => {
    for (const s of QUESTION_SETS) expect(validateQuestionSet(s)).toMatchObject({ ok: true });
    expect(new Set(QUESTION_SETS.map((s) => s.id)).size).toBe(QUESTION_SETS.length);
  });

  it('parses quoted CSV cells', () => {
    expect(parseCsv('a,"b, ""c""\nd",e\r\nf,g,h\n')).toEqual([['a', 'b, "c"\nd', 'e'], ['f', 'g', 'h']]);
  });

  it('imports CSV with a header and an early explanation column', () => {
    const r = importQuestions('Question,Correct,Wrong,Explanation\n1+1,2,3,add\n2+2,4,5,\n3+3,6,7,\n4+4,8,9,', 'Sums');
    expect(r.ok && r.set.title).toBe('Sums');
    expect(r.ok && r.set.questions[0]).toMatchObject({ prompt: '1+1', options: ['2', '3'], answer: 0, explanation: 'add' });
  });

  it('imports cells pasted from a spreadsheet', () => {
    const r = importQuestions('Capital of France, today?\tParis\tRome\nb\t1\t2\nc\t1\t2\nd\t1\t2');
    expect(r.ok && r.set.questions[0]!.prompt).toBe('Capital of France, today?');
  });

  it('names the question that is broken', () => {
    const r = importQuestions('a,1,2\nb,1\nc,1,1\nd,1,2');
    expect(r).toEqual({ ok: false, errors: ['Question 2: needs 2 to 4 choices, has 1.', 'Question 3: two choices are the same.'] });
    expect(importQuestions('{oops').ok).toBe(false);
  });
});

/** Answer the current question right or wrong, looking the answer up in the set. */
function answer(s: StudySession, right: boolean) {
  const cur = s.current();
  const q = s.set.questions.find((x) => x.prompt === cur.prompt)!;
  const good = cur.options.indexOf(q.options[q.answer]!);
  return { prompt: cur.prompt, result: s.submit(right ? good : (good + 1) % cur.options.length) };
}

describe('StudySession', () => {
  it('brings a missed question back after a few others', () => {
    const s = new StudySession(QUESTION_SETS[0]!, createRng(5));
    const missed = answer(s, false).prompt;
    const next: string[] = [];
    for (let i = 0; i < RETRY_AFTER; i++) next.push(answer(s, true).prompt);
    expect(next).not.toContain(missed);
    expect(s.current()).toMatchObject({ prompt: missed, retry: true });
  });

  it('asks everything once before repeating when nothing is missed', () => {
    const set = QUESTION_SETS[1]!;
    const s = new StudySession(set, createRng(9));
    const seen = new Set<string>();
    for (let i = 0; i < set.questions.length; i++) seen.add(answer(s, true).prompt);
    expect(seen.size).toBe(set.questions.length);
    expect(s).toMatchObject({ accuracy: 1, bestStreak: set.questions.length });
  });

  it('survives missing everything in a tiny set', () => {
    const set = { ...QUESTION_SETS[0]!, questions: QUESTION_SETS[0]!.questions.slice(0, 4) };
    const s = new StudySession(set, createRng(1));
    let last = '';
    for (let i = 0; i < 60; i++) {
      const { prompt, result } = answer(s, false);
      expect(prompt).not.toBe(last);
      expect(result).toMatchObject({ correct: false, streak: 0 });
      last = prompt;
    }
    expect(s.missed().length).toBe(4);
  });
});

describe('economy', () => {
  it('pays more for streaks, up to a cap, and in the booth', () => {
    expect(answerReward(3, false).paint).toBeGreaterThan(answerReward(1, false).paint);
    expect(answerReward(50, false)).toEqual(answerReward(5, false));
    expect(answerReward(1, true).paint).toBe(36);
  });

  it('offers three different power-ups', () => {
    for (let seed = 0; seed < 30; seed++) expect(new Set(offerPowers(createRng(seed))).size).toBe(3);
  });
});
