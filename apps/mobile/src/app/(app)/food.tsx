import { BandSlot } from '@/components/band';
import { SectionHead } from '@/components/coachHub';
import { useState } from 'react';
import { ActivityIndicator } from 'react-native';

import type { ClientProfileRow, FoodDiaryEntryRow } from '@ballistic/shared/data/types';
import { targetsHeldBack } from '@ballistic/shared/onboarding';
import { addDays, isoDateInTz, toIsoDate } from '@ballistic/shared/utils/dates';
import { BROWSE_DAYS, canEditFoodDay, FOOD_AHEAD_DAYS, LOCKED_DAY_MESSAGE } from '@ballistic/shared/utils/dayPatch';
import { foodStripDays } from '@ballistic/shared/utils/dayStrip';
import { recipeRowCount, type RecipeLine } from '@ballistic/shared/utils/diaryLines';
import { totalMacros } from '@ballistic/shared/utils/foodTotals';

import { MyTargetsRow } from '@/components/customTargets';
import { HighDayRow } from '@/components/highDay';
import { AddProductSheet } from '@/components/barcodeFood';
import { FoodDayStrip } from '@/components/dayStrip';
import { stripSwipe } from '@/components/daySwipe';
import { AddFoodSheet, CoachFeedbackCard, CompleteScanSheet, DiarySection, EditEntrySheet, ScanAmountSheet, ScannerSheet, shortDate, TotalsCard } from '@/components/food';
import { ManualDiaryScreen } from '@/components/manualMacros';
import { NutritionTabs } from '@/components/pagetabs';
import { PhotoDiaryScreen } from '@/components/photoDiary';
import { AppText, Button, ConfirmSheet, Screen, ScrollScreen } from '@/components/ui';
import { useBarcodeFlow } from '@/lib/barcodeFlow';
import { useFoodTarget } from '@/lib/foodTarget';
import { useRecipes } from '@/lib/recipes';
import { useAddFood, useCopyFromDate, useDiary, useMealSections, useNutritionFeedback, useRefileEntry, useRemoveEntry, useRemoveRecipe, useUpdatePortions, useUpdateQuickAdd } from '@/lib/food';
import { useScreenAccess } from '@/lib/screens';
import { timezoneOf, useClientProfile, useNow } from '@/lib/today';
import { spacing, useTheme } from '@/theme';

// The Food screen has three forms, chosen by the coach for each member: the full food diary (search and scan foods), typed
// protein / carbs / fat totals, or a photo diary.
export default function Food() {
  const t = useTheme();
  const now = useNow(60_000);
  const profileQ = useClientProfile();
  const profile = profileQ.data ?? null;

  if (profileQ.isPending) {
    return (
      <Screen style={{ justifyContent: 'center' }}>
        <ActivityIndicator color={t.accent} />
      </Screen>
    );
  }
  if (profileQ.isError) {
    return (
      <Screen style={{ justifyContent: 'center', gap: spacing.md }}>
        <AppText color="danger">Could not load your food diary.</AppText>
        <Button title="Try again" onPress={() => profileQ.refetch()} />
      </Screen>
    );
  }

  // "Today" depends on the member's timezone, so nothing date-specific is fetched until the profile is known.
  const today = isoDateInTz(now, timezoneOf(profile));
  if (profile?.nutrition_tracking_mode === 'photo_diary') return <PhotoDiaryScreen today={today} />;
  if (profile?.nutrition_tracking_mode === 'manual_import') return <ManualDiaryScreen profile={profile} today={today} />;
  return <FullDiary profile={profile} today={today} />;
}

function FullDiary({ profile, today }: { profile: ClientProfileRow | null; today: string }) {
  const t = useTheme();
  const { areas } = useScreenAccess();
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? today;
  // As on the web (FoodTrackingTab): tomorrow, today and the last two weeks can be changed. An older day on the strip (it goes back
  // 30 days) is only looked at.
  const locked = !canEditFoodDay(date, today);

  const diaryQ = useDiary(date);
  const feedbackQ = useNutritionFeedback(date);
  const sectionsQ = useMealSections();
  const target = useFoodTarget(profile, today, date);
  const addFood = useAddFood(date);
  const removeEntry = useRemoveEntry(date);
  const removeRecipe = useRemoveRecipe(date);
  const updatePortions = useUpdatePortions(date);
  const updateQuick = useUpdateQuickAdd(date);
  const refile = useRefileEntry(date);
  const copy = useCopyFromDate(date);
  const recipesQ = useRecipes();
  const scan = useBarcodeFlow((food, grams, target) => addFood.mutate({ food, portions: grams, sectionId: target?.id ?? null }));

  const [addTarget, setAddTarget] = useState<{ id: string | null; label: string } | null>(null);
  const [editing, setEditing] = useState<FoodDiaryEntryRow | null>(null);
  const [removingRecipe, setRemovingRecipe] = useState<RecipeLine<FoodDiaryEntryRow> | null>(null);
  const [note, setNote] = useState<string | null>(null);

  if (sectionsQ.isPending) {
    return (
      <Screen style={{ justifyContent: 'center' }}>
        <ActivityIndicator color={t.accent} />
      </Screen>
    );
  }
  if (sectionsQ.isError) {
    return (
      <Screen style={{ justifyContent: 'center', gap: spacing.md }}>
        <AppText color="danger">Could not load your food diary.</AppText>
        <Button title="Try again" onPress={() => sectionsQ.refetch()} />
      </Screen>
    );
  }

  const sections = sectionsQ.data ?? [];
  const entries = diaryQ.data?.entries ?? [];
  const byCreated = (a: FoodDiaryEntryRow, b: FoodDiaryEntryRow) => a.created_at.localeCompare(b.created_at);
  const known = new Set(sections.map((s) => s.id));
  const other = entries.filter((e) => !e.meal_section_id || !known.has(e.meal_section_id)).sort(byCreated);
  const dayEmpty = diaryQ.isSuccess && entries.length === 0;

  // A tap on the strip and a swipe across the diary both go here. Another day: nothing opened for this one carries over (a scan still
  // looking up its food is dropped, not added there). A tap on the day already shown only clears the messages, so a scan on its way
  // still gets to "how much".
  function pickDay(d: string) {
    setNote(null);
    if (d === date) return scan.clearStatus();
    scan.reset();
    setAddTarget(null);
    setEditing(null);
    setRemovingRecipe(null);
    setPicked(d === today ? null : d);
  }

  async function copyYesterday() {
    if (locked) return;
    const yesterday = toIsoDate(addDays(new Date(date + 'T00:00:00Z'), -1));
    setNote(null);
    try {
      const n = await copy.mutateAsync(yesterday);
      setNote(n === 0 ? 'Nothing logged the day before to copy.' : `Copied ${n} item${n === 1 ? '' : 's'}.`);
    } catch (e) {
      setNote(e instanceof Error ? e.message : 'Could not copy.');
    }
  }

  return (
    <>
      <ScrollScreen refreshing={diaryQ.isRefetching} onRefresh={() => diaryQ.refetch()} swipe={stripSwipe(foodStripDays(today, BROWSE_DAYS, FOOD_AHEAD_DAYS), date, pickDay)}>
        <BandSlot route="food">
        <NutritionTabs current="food" />
        <FoodDayStrip
          profile={profile}
          today={today}
          date={date}
          live={diaryQ.isSuccess ? { calories: totalMacros(entries).calories, hasFood: entries.length > 0 } : null}
          liveTarget={target?.calories ?? null}
          onSelect={pickDay}
        />
        </BandSlot>
        <TotalsCard entries={entries} target={target} held={targetsHeldBack(profile, false)} title={date === today ? 'Today' : shortDate(date)} />
        <HighDayRow profile={profile} today={today} date={date} />
        <MyTargetsRow profile={profile} today={today} />
        <CoachFeedbackCard items={feedbackQ.data ?? []} />
        {date > today ? <AppText variant="small" color="muted">{"Planning tomorrow. This food counts towards tomorrow, and stays out of this week's averages until then."}</AppText> : null}
        {locked ? <AppText variant="small" color="warning" style={{ fontWeight: '600' }}>{LOCKED_DAY_MESSAGE}</AppText> : null}
        {scan.status ? <AppText variant="small" color="muted">{scan.status}</AppText> : null}
        {note ? <AppText variant="small" color="muted">{note}</AppText> : null}
        {diaryQ.isError ? <AppText color="danger">Could not load this day: {diaryQ.error.message}</AppText> : null}
        <SectionHead
          title="Meals"
          right={locked || !dayEmpty ? undefined : (
            <AppText onPress={copyYesterday} accessibilityRole="button" accessibilityState={{ disabled: copy.isPending }} style={{ fontSize: 13, fontWeight: '700', color: t.accentStrong, minHeight: 36, textAlignVertical: 'center' }}>
              {copy.isPending ? 'Copying…' : 'Copy yesterday'}
            </AppText>
          )}
        />
        {sections.map((s) => (
          <DiarySection
            key={s.id}
            label={s.label}
            entries={entries.filter((e) => e.meal_section_id === s.id).sort(byCreated)}
            onAdd={() => setAddTarget({ id: s.id, label: s.label })}
            onScan={() => scan.start({ id: s.id, label: s.label })}
            onEdit={setEditing}
            onRemoveRecipe={setRemovingRecipe}
            locked={locked}
          />
        ))}
        {other.length ? <DiarySection label="Other" entries={other} onAdd={() => setAddTarget({ id: null, label: 'Other' })} onScan={() => scan.start({ id: null, label: 'Other' })} onEdit={setEditing} onRemoveRecipe={setRemovingRecipe} locked={locked} /> : null}
      </ScrollScreen>

      {/* Not on a locked day: a sheet left open as the day turned more than two weeks old (past midnight) closes. */}
      {addTarget && !locked ? (
        <AddFoodSheet
          section={addTarget}
          date={date}
          recipes={areas.recipes ? recipesQ.data ?? [] : []}
          onScanBarcode={(name) => scan.start(addTarget, name)}
          onClose={() => setAddTarget(null)}
        />
      ) : null}
      {editing && !locked ? (
        <EditEntrySheet
          entry={editing}
          sections={sections}
          onClose={() => setEditing(null)}
          onSave={(portions) => { updatePortions.mutate({ id: editing.id, portions }); setEditing(null); }}
          onSaveQuick={(fields) => { updateQuick.mutate({ id: editing.id, fields }); setEditing(null); }}
          onRemove={() => { removeEntry.mutate({ id: editing.id }); setEditing(null); }}
          onRefile={(sectionId) => { refile.mutate({ id: editing.id, sectionId, recipeLogId: editing.recipe_log_id ?? null }); setEditing(null); }}
        />
      ) : null}
      {removingRecipe && !locked ? (
        <ConfirmSheet
          title={`Remove ${removingRecipe.name}?`}
          body={`This takes all ${recipeRowCount(entries, removingRecipe.id) || removingRecipe.entries.length} of its ingredients off this day.`}
          onCancel={() => setRemovingRecipe(null)}
          onConfirm={() => { removeRecipe.mutate({ recipeLogId: removingRecipe.id }); setRemovingRecipe(null); }}
        />
      ) : null}
      {/* The barcode flow too, as the web hides its scan panel on a locked day. */}
      {scan.scanTarget && !locked ? <ScannerSheet onClose={scan.cancelScan} onDetected={scan.handleDetected} /> : null}
      {scan.pending && !locked ? <CompleteScanSheet pending={scan.pending} onCancel={scan.cancelPending} onSave={scan.handleComplete} /> : null}
      {scan.adding && !locked ? <AddProductSheet key={scan.adding.barcode} product={scan.adding} onSave={scan.handleAddProduct} onCancel={scan.cancelAdding} /> : null}
      {locked ? null : <ScanAmountSheet scan={scan} />}
    </>
  );
}
