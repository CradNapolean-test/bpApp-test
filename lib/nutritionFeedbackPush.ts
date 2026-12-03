import type { PushPayload } from './push';

// What a member is told when their coach leaves feedback on their food diary or on a meal photo. The in-app notification and the push say
// who it is from and what it is about. The push never carries what the coach wrote, on a browser or a phone: a notification can be read on
// a locked screen or a shared computer, and a phone's goes through Expo, Apple and Google unencrypted. The member reads it in the app.
// Pure, so the wording is tested.

export function nutritionFeedbackMessage(onPhoto: boolean): string {
  return onPhoto ? 'Your coach commented on a meal photo' : 'Your coach left feedback on your food diary';
}

export function nutritionFeedbackPush(onPhoto: boolean): PushPayload {
  return { title: nutritionFeedbackMessage(onPhoto), body: 'Open the app to read it.', url: '/dashboard?open=nutrition' };
}
