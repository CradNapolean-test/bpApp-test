import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import type { FormAssignmentWithDetails, FormQuestionRow } from '@ballistic/shared/data/types';
import { SCALE_MAX, SCALE_MIN, SCALE_POINTS, scaleValue, yesNoValue } from '@ballistic/shared/utils/formAnswers';
import { answerText, cleanNumberInput, estimatedMinutes, MAX_LONG_ANSWER, MAX_SHORT_ANSWER, type FormAnswer } from '@ballistic/shared/utils/forms';
import { reviewedByLine, type ReviewMark } from '@ballistic/shared/utils/checkinReviews';

import { Pressable } from '@/components/press';
import { ChoiceRow, Input } from '@/components/fields';
import { Icon, type IconName } from '@/components/icons';
import { AppText, Button, Card } from '@/components/ui';
import { radius, spacing, useTheme } from '@/theme';

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// A form waiting to be filled in: name, how long it takes, and a Fill out button.
export function FormToFillCard({ assignment }: { assignment: FormAssignmentWithDetails }) {
  const t = useTheme();
  const router = useRouter();
  const n = assignment.template.questions.length;
  return (
    <View style={{ borderWidth: 1, borderColor: t.accentBorder, backgroundColor: t.accentSoft, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="clipboardList" size={20} color={t.accentForeground} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText style={{ fontWeight: '800', fontSize: 17 }}>{assignment.template.name}</AppText>
          <AppText variant="small" color="muted">{n} question{n === 1 ? '' : 's'} · about {estimatedMinutes(n)} min</AppText>
          {assignment.template.description ? <AppText variant="small" color="muted" numberOfLines={2} style={{ marginTop: 4 }}>{assignment.template.description}</AppText> : null}
        </View>
      </View>
      <Button title="Fill out" onPress={() => router.navigate({ pathname: '/form/[assignmentId]', params: { assignmentId: assignment.id } })} />
    </View>
  );
}

// A finished form: one line until it is tapped, then the answers given. Once the coach has reviewed it, "Reviewed by Brad ✓" (D7).
export function CompletedFormCard({ assignment, review = null }: { assignment: FormAssignmentWithDetails; review?: ReviewMark | null }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: open }} aria-expanded={open} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(16,185,129,0.12)', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="circleCheck" size={18} color={t.success} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText style={{ fontWeight: '700' }} numberOfLines={1}>{assignment.template.name}</AppText>
          <AppText variant="small" color="muted">Completed {assignment.completed_at ? fmtDate(assignment.completed_at) : ''}</AppText>
          {review ? <AppText variant="small" color="success" style={{ fontWeight: '700' }}>{reviewedByLine(review)}</AppText> : null}
        </View>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={18} color={t.muted} />
      </Pressable>
      {open ? (
        <View style={{ borderTopWidth: 1, borderTopColor: t.border, padding: spacing.md, gap: 12 }}>
          {assignment.template.questions.map((q) => (
            <View key={q.id} style={{ gap: 2 }}>
              <AppText variant="small" color="muted">{q.question_text}</AppText>
              <AppText style={{ fontWeight: '600' }}>{answerText(assignment.responses.find((r) => r.question_id === q.id)?.answer, q.question_type)}</AppText>
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

// One question of a form being filled in: its number, the wording, Required / Optional and the right input for its type.
export function QuestionCard({
  index,
  question,
  value,
  showError,
  error,
  onText,
  onToggle,
  onLayoutY,
}: {
  index: number;
  question: FormQuestionRow;
  value: FormAnswer | undefined;
  showError: boolean;
  // Set when a number question holds text that is not a real number (FM2).
  error?: string | null;
  onText: (v: string) => void;
  onToggle: (option: string) => void;
  onLayoutY?: (y: number) => void;
}) {
  const t = useTheme();
  const options = question.options ?? [];
  return (
    <View
      onLayout={(e) => onLayoutY?.(e.nativeEvent.layout.y)}
      style={{ backgroundColor: t.card, borderWidth: 1, borderColor: showError || error ? t.danger : t.border, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>
          <AppText style={{ color: t.accentText, fontSize: 12, fontWeight: '800' }}>{index + 1}</AppText>
        </View>
        <View style={{ flex: 1 }}>
          <AppText style={{ fontWeight: '700', fontSize: 16 }}>{question.question_text}</AppText>
          <AppText style={{ fontSize: 11, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' }} color="muted">{question.required ? 'Required' : 'Optional'}</AppText>
        </View>
      </View>

      {question.question_type === 'short_text' ? <Input value={typeof value === 'string' ? value : ''} onChangeText={onText} maxLength={MAX_SHORT_ANSWER} accessibilityLabel={question.question_text} /> : null}
      {question.question_type === 'long_text' ? <Input multiline value={typeof value === 'string' ? value : ''} onChangeText={onText} maxLength={MAX_LONG_ANSWER} accessibilityLabel={question.question_text} /> : null}
      {question.question_type === 'number' ? (
        <Input value={typeof value === 'string' ? value : ''} onChangeText={(v) => onText(cleanNumberInput(v))} keyboardType="numbers-and-punctuation" inputMode="decimal" maxLength={20} accessibilityLabel={question.question_text} />
      ) : null}
      {question.question_type === 'single_choice' ? (
        <View style={{ gap: 8 }}>
          {options.map((opt) => <ChoiceRow key={opt} title={opt} selected={value === opt} onPress={() => onText(opt)} />)}
        </View>
      ) : null}
      {question.question_type === 'multi_choice' ? (
        <View style={{ gap: 8 }}>
          {options.map((opt) => <ChoiceRow key={opt} title={opt} selected={Array.isArray(value) && value.includes(opt)} onPress={() => onToggle(opt)} />)}
          <AppText variant="small" color="muted">Pick as many as apply.</AppText>
        </View>
      ) : null}

      {/* Yes / no and a 1-10 scale (LB22, as the web): held as text like every other answer ('yes' / 'no', '1' to '10') so a draft reads
          back, and sent as true / false or the whole number (shared forms.ts). Tapping the one picked again clears it. */}
      {question.question_type === 'yes_no' ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['yes', 'no'] as const).map((v) => {
            const on = yesNoValue(value) === (v === 'yes');
            return (
              <View key={v} style={{ flex: 1 }}>
                <ChoiceRow title={v === 'yes' ? 'Yes' : 'No'} selected={on} onPress={() => onText(on ? '' : v)} />
              </View>
            );
          })}
        </View>
      ) : null}
      {question.question_type === 'scale' ? (
        <View style={{ gap: 8 }}>
          {[SCALE_POINTS.slice(0, 5), SCALE_POINTS.slice(5)].map((row, r) => (
            <View key={r} style={{ flexDirection: 'row', gap: 8 }}>
              {row.map((n) => {
                const on = scaleValue(value) === n;
                return (
                  <Pressable
                    key={n}
                    onPress={() => onText(on ? '' : String(n))}
                    accessibilityRole="button"
                    accessibilityLabel={`${n} out of ${SCALE_MAX}`}
                    accessibilityState={{ selected: on }}
                    aria-pressed={on}
                    style={{ flex: 1, height: 44, borderRadius: 12, borderWidth: 1, borderColor: on ? t.action : t.border, backgroundColor: on ? t.action : t.card, alignItems: 'center', justifyContent: 'center' }}>
                    <AppText style={{ fontWeight: '800', color: on ? t.actionForeground : t.foreground }}>{n}</AppText>
                  </Pressable>
                );
              })}
            </View>
          ))}
          {options[0] || options[1] ? (
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingHorizontal: 4 }}>
              <AppText variant="small" color="muted" style={{ flexShrink: 1 }}>{options[0] ? `${SCALE_MIN} = ${options[0]}` : ''}</AppText>
              <AppText variant="small" color="muted" style={{ flexShrink: 1, textAlign: 'right' }}>{options[1] ? `${SCALE_MAX} = ${options[1]}` : ''}</AppText>
            </View>
          ) : null}
        </View>
      ) : null}

      {error ? <AppText variant="small" color="danger" style={{ fontWeight: '700' }}>{error}</AppText> : null}
      {showError && !error ? <AppText variant="small" color="danger" style={{ fontWeight: '700' }}>Please answer this one.</AppText> : null}
    </View>
  );
}

// The "nothing here yet" block (also used by Events, Rewards, Resources and the recipe list).
export function FormsEmpty({ text, icon = 'fileText', title = 'No forms yet' }: { text: string; icon?: IconName; title?: string }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: 6, paddingVertical: spacing.xl, paddingHorizontal: spacing.md, borderRadius: radius.card, borderWidth: 1, borderStyle: 'dashed', borderColor: t.border }}>
      <Icon name={icon} size={30} color={t.muted} />
      <AppText style={{ fontSize: 14, fontWeight: '600', marginTop: 4 }}>{title}</AppText>
      <AppText variant="small" color="muted" style={{ textAlign: 'center' }}>{text}</AppText>
    </View>
  );
}
