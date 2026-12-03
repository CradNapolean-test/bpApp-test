import { describe, expect, it } from 'vitest';
import { nutritionFeedbackMessage, nutritionFeedbackPush } from './nutritionFeedbackPush';

describe('nutrition feedback notification', () => {
  it('says who it is from and what it is about', () => {
    expect(nutritionFeedbackMessage(false)).toBe('Your coach left feedback on your food diary');
    expect(nutritionFeedbackMessage(true)).toBe('Your coach commented on a meal photo');
  });

  it('the push points to the app and carries nothing the coach wrote, on a browser or a phone', () => {
    const p = nutritionFeedbackPush(false);
    expect(p).toEqual({ title: 'Your coach left feedback on your food diary', body: 'Open the app to read it.', url: '/dashboard?open=nutrition' });
    // One wording for both: the phone shows the body too.
    expect(p.phoneBody).toBeUndefined();
    expect(nutritionFeedbackPush(true).title).toBe('Your coach commented on a meal photo');
  });
});
