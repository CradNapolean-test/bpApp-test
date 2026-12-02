import { describe, expect, it } from 'vitest';

import type { FormQuestionRow } from '../data/types';
import { answerProblems } from './formAnswers';
import { answerText, answeredCount, buildSubmission, parseDraft, toPayload } from './forms';

// The phone's side of yes / no and 1-10 scale questions (LB22). What it sends must be exactly what the web's FormsTab sends and what
// submit_form_response (migration 0179) stores: true / false, and a whole number from 1 to 10. Anything else is left out, never sent.

const q = (id: string, type: FormQuestionRow['question_type'], required = false, options: string[] | null = null): FormQuestionRow => ({
  id,
  template_id: 't',
  order_index: 0,
  question_text: id,
  question_type: type,
  options,
  required,
  archived_at: null,
});

const name = q('name', 'short_text', true);
const pain = q('pain', 'yes_no');
const energy = q('energy', 'scale', false, ['Flat', 'Flying']);
const form = [name, pain, energy];

describe('sending yes / no and scale answers', () => {
  it('sends yes / no as true or false and a scale as its whole number', () => {
    const { missing, invalid, payload } = buildSubmission(form, { name: 'Sam', pain: 'yes', energy: '7' });
    expect(missing).toEqual([]);
    expect(invalid).toEqual({});
    expect(payload).toEqual([
      { question_id: 'name', answer: 'Sam' },
      { question_id: 'pain', answer: true },
      { question_id: 'energy', answer: 7 },
    ]);
    // The JSON the database gets: a boolean and a number, never the text "true" or "7".
    expect(JSON.stringify(payload.map((p) => p.answer))).toBe('["Sam",true,7]');
  });

  it('sends "no" as false, and reads a draft in any case or with spaces', () => {
    expect(toPayload(pain, 'no')).toBe(false);
    expect(toPayload(pain, ' No ')).toBe(false);
    // A draft from before the coach turned a "Yes / No" choice into a yes / no question.
    expect(toPayload(pain, 'Yes')).toBe(true);
    expect(toPayload(energy, ' 10 ')).toBe(10);
    expect(toPayload(energy, '1')).toBe(1);
  });

  it('leaves out an answer that is neither, so an odd draft never blocks or breaks the form', () => {
    for (const odd of ['maybe', 'true', '1', '', undefined, ['yes']]) expect(toPayload(pain, odd as never)).toBeNull();
    for (const odd of ['0', '11', '7.5', 'seven', '-3', '', undefined, ['7']]) expect(toPayload(energy, odd as never)).toBeNull();
    const { missing, invalid, payload } = buildSubmission(form, { name: 'Sam', pain: 'maybe', energy: '11' });
    expect(missing).toEqual([]);
    expect(invalid).toEqual({});
    expect(payload).toEqual([{ question_id: 'name', answer: 'Sam' }]);
  });

  it('leaves the two out when they are not answered (they are optional for now)', () => {
    expect(buildSubmission(form, { name: 'Sam' }).payload).toEqual([{ question_id: 'name', answer: 'Sam' }]);
    expect(answerProblems(form, { name: 'Sam' })).toEqual({ missing: [], invalid: {} });
  });

  it('would ask for them once they can be required again, as for any required question', () => {
    const required = [q('pain', 'yes_no', true), q('energy', 'scale', true)];
    expect(answerProblems(required, {}).missing).toEqual(['pain', 'energy']);
    expect(answerProblems(required, { pain: 'maybe', energy: '0' }).missing).toEqual(['pain', 'energy']);
    expect(answerProblems(required, { pain: 'no', energy: '1' })).toEqual({ missing: [], invalid: {} });
  });
});

describe('counting and keeping answers', () => {
  it('counts a yes / no or scale answer only when it is one', () => {
    expect(answeredCount(form, { name: 'Sam', pain: 'no', energy: '10' })).toBe(3);
    expect(answeredCount(form, { name: 'Sam', pain: 'maybe', energy: '12' })).toBe(1);
  });

  it('keeps yes / no and scale answers in a draft on the phone', () => {
    expect(parseDraft(JSON.stringify({ pain: 'yes', energy: '7', other: 'x' }), form)).toEqual({ pain: 'yes', energy: '7' });
  });
});

describe('a finished form', () => {
  it('reads Yes / No and "7 out of 10", never "true" or a bare "7"', () => {
    expect(answerText(true, 'yes_no')).toBe('Yes');
    expect(answerText(false, 'yes_no')).toBe('No');
    expect(answerText(7, 'scale')).toBe('7 out of 10');
  });

  it('reads every other answer as before', () => {
    expect(answerText(['a', 'b'], 'multi_choice')).toBe('a, b');
    expect(answerText(12.5, 'number')).toBe('12.5');
    expect(answerText('Sam', 'short_text')).toBe('Sam');
    expect(answerText(undefined, 'yes_no')).toBe('—');
    expect(answerText(null)).toBe('—');
    expect(answerText(['a'])).toBe('a');
  });
});
