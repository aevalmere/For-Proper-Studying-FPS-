// Question sets: the format, a validator that explains what is wrong, and importers
// for JSON and CSV (what a spreadsheet exports). Pure data and functions, no DOM, so
// the same code can check answers in a future game server.

export interface Question {
  id: string;
  prompt: string;
  /** 2 to 4 choices */
  options: string[];
  /** index into `options` */
  answer: number;
  explanation?: string;
}

export interface QuestionSet {
  id: string;
  title: string;
  subject: string;
  questions: Question[];
}

export const MIN_QUESTIONS = 4;
export const MAX_QUESTIONS = 500;
export const MAX_OPTIONS = 4;

export type ImportResult = { ok: true; set: QuestionSet } | { ok: false; errors: string[] };

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
}

/** Check untrusted data. Lists every problem by question number, capped at 8. */
export function validateQuestionSet(data: unknown): ImportResult {
  if (!data || typeof data !== 'object') return { ok: false, errors: ['This is not a question set.'] };
  const src = data as Record<string, unknown>;
  const list = Array.isArray(src.questions) ? src.questions : null;
  if (!list) return { ok: false, errors: ['The set has no "questions" list.'] };
  const errors: string[] = [];
  const questions: Question[] = [];
  list.slice(0, MAX_QUESTIONS).forEach((raw, i) => {
    const n = `Question ${i + 1}`;
    const q = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const prompt = text(q.prompt);
    const options = (Array.isArray(q.options) ? q.options : []).map(text);
    const answer = typeof q.answer === 'number' ? q.answer : options.findIndex((o) => o.toLowerCase() === text(q.answer).toLowerCase());
    if (!prompt) return void errors.push(`${n}: the question text is missing.`);
    if (options.length < 2 || options.length > MAX_OPTIONS) return void errors.push(`${n}: needs 2 to ${MAX_OPTIONS} choices, has ${options.length}.`);
    if (options.some((o) => !o)) return void errors.push(`${n}: one of the choices is empty.`);
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) return void errors.push(`${n}: two choices are the same.`);
    if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) return void errors.push(`${n}: the answer does not match any choice.`);
    const out: Question = { id: `q${i + 1}`, prompt, options, answer };
    const why = text(q.explanation);
    if (why) out.explanation = why;
    questions.push(out);
  });
  if (!errors.length && questions.length < MIN_QUESTIONS) errors.push(`A set needs at least ${MIN_QUESTIONS} questions, this one has ${questions.length}.`);
  if (errors.length) return { ok: false, errors: errors.slice(0, 8) };
  const title = text(src.title) || 'My questions';
  return { ok: true, set: { id: text(src.id) || 'custom', title, subject: text(src.subject) || 'Custom', questions } };
}

/** RFC 4180 style rows: quoted fields may hold the delimiter, quotes ("") and line breaks. */
export function parseCsv(src: string): string[][] {
  const s = src.charCodeAt(0) === 0xfeff ? src.slice(1) : src; // spreadsheet exports start with a byte order mark
  // pasting from a spreadsheet gives tabs
  const firstLine = s.split('\n', 1)[0]!;
  const delim = firstLine.includes('\t') ? '\t' : firstLine.includes(',') ? ',' : ';';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (c === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (c === '\n') {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else if (c !== '\r') cell += c;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some((x) => x !== ''));
}

const HEADER = /^(question|prompt)$/i;

/**
 * CSV columns: question, correct answer, wrong 1, wrong 2, wrong 3, explanation.
 * A header row is optional. With a header, a column named "explanation" may sit
 * anywhere after the choices; without one, only a sixth column is the explanation.
 */
export function questionSetFromCsv(src: string, title = 'My questions'): ImportResult {
  const rows = parseCsv(src);
  let whyCol = 5;
  if (rows[0] && HEADER.test(rows[0][0] ?? '')) {
    const h = rows.shift()!;
    const found = h.findIndex((x) => /^(explanation|why)$/i.test(x));
    if (found >= 0) whyCol = found;
  }
  const questions = rows.map((r) => ({
    prompt: r[0] ?? '',
    options: r.slice(1, Math.min(5, whyCol)).filter((x) => x !== ''),
    answer: 0,
    explanation: r[whyCol] ?? '',
  }));
  return validateQuestionSet({ title, questions });
}

/** Accepts either format, by looking at the first character. */
export function importQuestions(src: string, title?: string): ImportResult {
  const s = src.trim();
  if (!s) return { ok: false, errors: ['Nothing to import yet.'] };
  if (s[0] === '{' || s[0] === '[') {
    let data: unknown;
    try {
      data = JSON.parse(s);
    } catch {
      return { ok: false, errors: ['This looks like JSON but could not be read. Check for a missing comma or bracket.'] };
    }
    return validateQuestionSet(Array.isArray(data) ? { title, questions: data } : { ...(data as object), ...(title ? { title } : {}) });
  }
  return questionSetFromCsv(s, title);
}
