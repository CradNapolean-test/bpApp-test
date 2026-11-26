import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Modal, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { dayCalories, type DayTarget } from '@ballistic/shared/calculations';
import type { FoodDiaryEntryRow, FoodRow, MealPlanEntryRow, MealSectionRow, NutritionFeedbackRow, RecipeWithIngredients } from '@ballistic/shared/data/types';
import { NO_TARGETS_YET, PLAN_BEING_SET_UP } from '@ballistic/shared/onboarding';
import { FOOD_LIMITS } from '@ballistic/shared/utils/foodLimits';
import { parseQuantity, quantityConfig, quantityProblem } from '@ballistic/shared/utils/foodQuantity';
import { groupFoodResults, moreLikeThis, type FoodGroup } from '@ballistic/shared/utils/foodResults';
import { diaryLines, fileUnderLabel, recipeLineDetail, type RecipeLine } from '@ballistic/shared/utils/diaryLines';
import { MAX_UNIT_LABEL, countFromGrams, gramsFromCount, defaultUnit, parseUnitInput, startingAmount, unitForAmount, unitText, unitsFor, type FoodUnit } from '@ballistic/shared/utils/foodUnits';
import { entryMacros, formatQuantity, totalMacros } from '@ballistic/shared/utils/foodTotals';
import { perServing, scaleIngredients, validatePortions } from '@ballistic/shared/utils/mealPlan';
import { EMPTY_OWN_FOOD, OWN_FOOD_NAME_MAX, isOwnFood, readOwnFood, type OwnFoodRow, type OwnFoodText } from '@ballistic/shared/utils/ownFoods';
import { quickAddText, readQuickAdd, type QuickAddText } from '@ballistic/shared/utils/quickAdd';

import { CalorieRing, MacroBar, SectionHead } from '@/components/coachHub';
import { Pressable } from '@/components/press';
import { Icon } from '@/components/icons';
import { ProgressRing } from '@/components/ProgressRing';
import { AppText, Button, Card, Chip, SheetFrame, SmallButton, TextField } from '@/components/ui';
import { SHEET_HANDOFF_MS, type PendingScan } from '@/lib/barcodeFlow';
import { newRecipeLogId, useAddFood, useAddQuickAdd, useAddRecipe, useFavoriteFoods, useFoodSearch, useOwnFoods, useOwnFoodUnits, useRecentFoods, useToggleFavorite, type QuickAddFields } from '@/lib/food';
import { useDebounced } from '@/lib/hooks';
import { radius, spacing, useTheme } from '@/theme';

const kcal = (entry: FoodDiaryEntryRow) => Math.round(entryMacros(entry).calories);
const entryName = (e: FoodDiaryEntryRow) => e.food?.name ?? e.quick_add_name ?? 'Quick add';

// A search result's calories and protein for `amount` (grams, or portions for a food counted by the portion), as the web shows them
// (NU7): protein is what tells a 0% yogurt from a full-fat one. Under 10 g it keeps one decimal so 0.4 g does not read as none.
function kcalAndProtein(food: FoodRow, amount: number): string {
  const kcal = Math.round(dayCalories(food.protein * amount, food.carbs * amount, food.fat * amount));
  const protein = food.protein * amount;
  return `${kcal} kcal · ${protein >= 10 ? Math.round(protein) : Math.round(protein * 10) / 10} g protein`;
}

// ---------- small pieces ----------
// What the coach wrote about this day's food. Nothing when there is none.
export function CoachFeedbackCard({ items }: { items: NutritionFeedbackRow[] }) {
  const t = useTheme();
  if (items.length === 0) return null;
  return (
    <Card style={{ gap: spacing.sm }}>
      <AppText variant="small" color="muted" style={{ fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8 }}>From your coach</AppText>
      {items.map((f) => (
        <View key={f.id} style={{ gap: 2, borderLeftWidth: 3, borderLeftColor: t.accent, paddingLeft: spacing.sm }}>
          {f.photo_id ? <AppText variant="small" color="muted">On a meal photo</AppText> : null}
          <AppText>{f.body}</AppText>
        </View>
      ))}
    </Card>
  );
}

// ---------- date navigation + totals ----------
// `ahead` is how many days past today food can be planned (1 = tomorrow); `back`, how many days before today can be looked at (the
// photo diary passes BROWSE_DAYS, as the web stops at; no limit when left out).
export function DateNav({ date, today, ahead = 0, back, onChange }: { date: string; today: string; ahead?: number; back?: number; onChange: (d: string) => void }) {
  const t = useTheme();
  const shift = (n: number) => {
    const d = new Date(date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    onChange(d.toISOString().slice(0, 10));
  };
  const fromToday = (n: number) => { const d = new Date(today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const yesterday = fromToday(-1);
  const last = fromToday(ahead);
  const canGoBack = back == null || date > fromToday(-back);
  const label = date === today ? 'Today' : date === yesterday ? 'Yesterday' : ahead > 0 && date === last ? 'Tomorrow' : new Date(date + 'T00:00:00Z').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  // As on the web: plain chevrons either side of the day, no tiles.
  const arrow = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Previous day" onPress={() => canGoBack && shift(-1)} style={[arrow, { opacity: canGoBack ? 1 : 0.3 }]} disabled={!canGoBack}><Icon name="chevronLeft" size={20} color={t.muted} /></Pressable>
      <Pressable onPress={() => date !== today && onChange(today)} style={{ alignItems: 'center' }}>
        <AppText variant="heading">{label}</AppText>
        {date !== today ? <AppText variant="small" color="accent">Back to today</AppText> : null}
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Next day" onPress={() => date < last && shift(1)} style={[arrow, { opacity: date < last ? 1 : 0.3 }]} disabled={date >= last}><Icon name="chevronRight" size={20} color={t.muted} /></Pressable>
    </View>
  );
}

// Ring colours, from the owner's "My coaching" mockup (the web uses the same four): teal, purple, amber, green.
export const RING_COLORS = { protein: '#a07aff', carbs: '#e8a020', fat: '#2ecc71' } as const;

type Macros = { calories: number; protein: number; carbs: number; fat: number };

function MacroRing({ label, unit, value, target, color }: { label: string; unit: string; value: number; target: number | null; color: string }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 4 }}>
      <ProgressRing value={value} target={target ?? 0} size={64} strokeWidth={6} color={color} trackColor={t.border}>
        <AppText maxFontSizeMultiplier={1.2} style={{ fontSize: 12, fontWeight: '900' }}>{Math.round(value).toLocaleString('en-GB')}{unit}</AppText>
      </ProgressRing>
      <AppText maxFontSizeMultiplier={1.2} style={{ fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, color: t.muted }}>{label}</AppText>
      <AppText maxFontSizeMultiplier={1.2} style={{ fontSize: 11, color: t.muted }}>{target != null ? `of ${Math.round(target).toLocaleString('en-GB')}${unit}` : '—'}</AppText>
    </View>
  );
}

// The four rings from the web's "My coaching" overview: calories, protein, carbs and fats, each with what has been eaten and its daily target.
export function TargetRings({ totals, target }: { totals: Macros; target: DayTarget | null }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <MacroRing label="Calories" unit="" value={totals.calories} target={target?.calories ?? null} color={t.accent} />
      <MacroRing label="Protein" unit="g" value={totals.protein} target={target?.protein ?? null} color={RING_COLORS.protein} />
      <MacroRing label="Carbs" unit="g" value={totals.carbs} target={target?.carbs ?? null} color={RING_COLORS.carbs} />
      <MacroRing label="Fats" unit="g" value={totals.fat} target={target?.fat ?? null} color={RING_COLORS.fat} />
    </View>
  );
}

// The day's calories and macros against the target, as the web's "Today's targets" card. Give it the entries to add up, or the
// totals themselves (manual macro entry). `note` is the small grey text at the right of the title (the date).
export function TotalsCard({ entries, totals: given, target, held = false, title = "Today's targets", note }: { entries?: (FoodDiaryEntryRow | MealPlanEntryRow)[]; totals?: Macros; target: DayTarget | null; held?: boolean; title?: string; note?: string }) {
  const t = useTheme();
  const totals = given ?? totalMacros(entries ?? []);
  const left = target ? Math.round(target.calories - totals.calories) : 0;
  const over = left < 0;
  return (
    <View style={{ gap: 10 }}>
      <SectionHead title={title} right={note ? <AppText style={{ fontSize: 13, fontWeight: '600', color: t.muted }}>{note}</AppText> : undefined} />
      <Card style={{ gap: 14 }}>
        {target ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <CalorieRing pct={totals.calories / target.calories} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <AppText style={{ fontSize: 15, fontWeight: '700', color: over ? t.warning : t.foreground }}>
                  <AppText style={{ fontSize: 28, fontWeight: '900', color: over ? t.warning : t.foreground }}>{Math.abs(left).toLocaleString('en-GB')}</AppText> kcal {over ? 'over' : 'left'}
                </AppText>
                <AppText style={{ fontSize: 13, color: t.muted }}>{Math.round(totals.calories).toLocaleString('en-GB')} of {Math.round(target.calories).toLocaleString('en-GB')} eaten</AppText>
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <MacroBar label="Protein" value={totals.protein} target={target.protein} />
              <MacroBar label="Carbs" value={totals.carbs} target={target.carbs} />
              <MacroBar label="Fat" value={totals.fat} target={target.fat} />
            </View>
          </>
        ) : held ? (
          <AppText variant="small" color="muted">{PLAN_BEING_SET_UP}. Your targets appear once they have been checked.</AppText>
        ) : (
          <AppText variant="small" color="muted">{NO_TARGETS_YET}</AppText>
        )}
      </Card>
    </View>
  );
}

// "Wed, 14 Oct": the date at the right of the targets card.
export const shortDate = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

// ---------- diary sections ----------
// The web's "Add food" pair: a tinted pill with a search icon, and a round outlined barcode button beside it.
export function AddFoodButtons({ onAdd, onScan, scanLabel }: { onAdd: () => void; onScan: () => void; scanLabel: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="Add food" style={{ flex: 1, height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 999, backgroundColor: t.accentSoft }}>
        <Icon name="search" size={16} color={t.accentText} />
        <AppText style={{ color: t.accentText, fontWeight: '700' }}>Add food</AppText>
      </Pressable>
      <Pressable onPress={onScan} accessibilityRole="button" accessibilityLabel={scanLabel} style={{ width: 52, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 999, borderWidth: 1, borderColor: t.border }}>
        <Icon name="barcode" size={18} color={t.chromeIcon} />
      </Pressable>
    </View>
  );
}

// With no `onEdit` (a day that can no longer be changed) the line is only read, not a button.
function EntryLine({ entry, onEdit, nested = false }: { entry: FoodDiaryEntryRow; onEdit?: (e: FoodDiaryEntryRow) => void; nested?: boolean }) {
  const t = useTheme();
  const style = { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingVertical: 10, paddingLeft: nested ? spacing.md : 0, borderTopWidth: 1, borderTopColor: t.border } as const;
  const body = (
    <>
      <View style={{ flexShrink: 1 }}>
        <AppText style={{ fontWeight: '600' }} numberOfLines={1}>{entryName(entry)}</AppText>
        <AppText variant="small" color="muted">{entry.food ? formatQuantity(entry) : 'Quick add'}</AppText>
      </View>
      <AppText style={{ fontWeight: '600' }}>{kcal(entry)} <AppText variant="small" color="muted">kcal</AppText></AppText>
    </>
  );
  return onEdit ? (
    <Pressable onPress={() => onEdit(entry)} accessibilityRole="button" style={style}>{body}</Pressable>
  ) : (
    <View accessible style={style}>{body}</View>
  );
}

// A logged recipe is one line (D23c): its name, servings and calories, which opens to show its ingredients (each still editable) and a
// way to remove the whole recipe.
function RecipeLineView({ line, onEdit, onRemove }: { line: RecipeLine<FoodDiaryEntryRow>; onEdit?: (e: FoodDiaryEntryRow) => void; onRemove?: (line: RecipeLine<FoodDiaryEntryRow>) => void }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const total = totalMacros(line.entries);
  return (
    <View>
      <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingVertical: 10, borderTopWidth: 1, borderTopColor: t.border }}>
        <View style={{ flexShrink: 1 }}>
          <AppText style={{ fontWeight: '600' }} numberOfLines={1}>{line.name}</AppText>
          <AppText variant="small" color="muted">{recipeLineDetail(line.servings, line.entries.length)}</AppText>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <AppText style={{ fontWeight: '600' }}>{Math.round(total.calories)} <AppText variant="small" color="muted">kcal</AppText></AppText>
          <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} color={t.muted} />
        </View>
      </Pressable>
      {open ? (
        <View>
          {line.entries.map((e) => <EntryLine key={e.id} entry={e} onEdit={onEdit} nested />)}
          {onRemove ? (
            <Pressable onPress={() => onRemove(line)} accessibilityRole="button" style={{ paddingVertical: 10, paddingLeft: spacing.md, borderTopWidth: 1, borderTopColor: t.border }}>
              <AppText color="danger" style={{ fontWeight: '700' }}>Remove {line.name}</AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function DiarySection({
  label, entries, onAdd, onScan, onEdit, onRemoveRecipe, locked = false,
}: {
  label: string;
  entries: FoodDiaryEntryRow[];
  onAdd: () => void;
  onScan: () => void;
  onEdit: (e: FoodDiaryEntryRow) => void;
  onRemoveRecipe?: (line: RecipeLine<FoodDiaryEntryRow>) => void;
  // A day more than two weeks old (canEditFoodDay): its food is shown, but nothing can be added, changed or removed, as on the web.
  locked?: boolean;
}) {
  const t = useTheme();
  const sectionKcal = Math.round(entries.reduce((s, e) => s + entryMacros(e).calories, 0));
  const edit = locked ? undefined : onEdit;
  return (
    <Card style={{ gap: spacing.sm, padding: 0, paddingBottom: spacing.sm }}>
      {/* The meal's calories sit right beside its name, with scan and add at the right, as on the web. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: spacing.md, paddingTop: 12, paddingBottom: 4 }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: 8, minWidth: 0 }}>
          <AppText style={{ fontSize: 16, fontWeight: '800', flexShrink: 1 }} numberOfLines={1}>{label}</AppText>
          <AppText variant="small" color="muted">{sectionKcal} kcal</AppText>
        </View>
        {locked ? null : (
          <>
            <Pressable onPress={onScan} accessibilityRole="button" accessibilityLabel={`Scan a barcode into ${label}`} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="barcode" size={18} color={t.chromeIcon} />
            </Pressable>
            <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel={`Add food to ${label}`} style={{ width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: t.accentSoft }}>
              <Icon name="plus" size={20} color={t.accentStrong} />
            </Pressable>
          </>
        )}
      </View>
      <View style={{ paddingHorizontal: spacing.md, gap: spacing.sm }}>
      {entries.length === 0 ? <AppText variant="small" color="muted">Nothing logged yet.</AppText> : null}
      {diaryLines(entries).map((line) =>
        line.kind === 'entry' ? <EntryLine key={line.entry.id} entry={line.entry} onEdit={edit} /> : <RecipeLineView key={line.id} line={line} onEdit={edit} onRemove={locked ? undefined : onRemoveRecipe} />,
      )}
      </View>
    </Card>
  );
}

// ---------- sheets ----------
// Change how much of a food there is, or remove it.
// How much of a food, for the sheets that change an amount already chosen (an entry in the diary, the amount asked after a scan, a planned
// meal, a recipe ingredient). The same way as the Add food list: the food's own servings (and the member's) to pick from, and a number of
// them. `value` stays grams (or portions, for a food that is not per gram); the box only shows it in the unit chosen.
function ServingAmount({ food, value, onChange, autoFocus = false }: { food: FoodRow; value: number; onChange: (n: number) => void; autoFocus?: boolean }) {
  const cfg = quantityConfig(food);
  const own = useOwnFoodUnits();
  const units = cfg.perGram ? unitsFor(food, own.units) : [];
  // Opens on the serving the amount is a neat count of; the member's own choice takes over once they pick.
  const [opening] = useState(value);
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const unit = (chosen === undefined ? unitForAmount(units, opening) : units.find((u) => u.key === chosen)) ?? null;
  const [text, setText] = useState<string | null>(null);
  const shown = unit ? countFromGrams(value, unit) : value;
  return (
    <View style={{ gap: spacing.sm }}>
      {units.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label="grams" active={unit == null} onPress={() => { setText(null); setChosen(null); }} />
          {units.map((u) => <Chip key={u.key} label={unitText(u)} active={unit?.key === u.key} onPress={() => { setText(null); setChosen(u.key); }} />)}
        </View>
      ) : null}
      <TextField
        label={unit ? `How many (${unit.label})` : `Quantity (${cfg.perGram ? 'grams' : food.portion ?? 'units'})`}
        value={text ?? String(shown)}
        onChangeText={(v) => {
          setText(v);
          const n = parseQuantity(v);
          onChange(unit ? gramsFromCount(n, unit) : n);
        }}
        onBlur={() => setText(null)}
        keyboardType="decimal-pad"
        autoFocus={autoFocus}
      />
      {unit ? <AppText variant="small" color="muted">= {Math.round(value * 10) / 10} g</AppText> : null}
    </View>
  );
}

export function EditEntrySheet({ entry, sections = [], onSave, onSaveQuick, onRemove, onRefile, onClose }: { entry: FoodDiaryEntryRow; sections?: MealSectionRow[]; onSave: (portions: number) => void; onSaveQuick?: (fields: QuickAddFields) => void; onRemove: () => void; onRefile?: (sectionId: string) => void; onClose: () => void }) {
  const cfg = entry.food ? quantityConfig(entry.food) : null;
  const [value, setValue] = useState(entry.portions);
  const problem = cfg ? quantityProblem(cfg.perGram, value) : null;
  return (
    <SheetFrame title={entryName(entry)} onClose={onClose}>
      {cfg ? (
        <View style={{ gap: spacing.md }}>
          <ServingAmount food={entry.food!} value={value} onChange={setValue} autoFocus />
          <AppText variant="small" color={problem ? 'danger' : 'muted'}>
            {problem ?? `${Math.round(dayCalories(entry.food!.protein * value, entry.food!.carbs * value, entry.food!.fat * value))} kcal · ${Math.round(entry.food!.protein * value)}P / ${Math.round(entry.food!.carbs * value)}C / ${Math.round(entry.food!.fat * value)}F`}
          </AppText>
          <Button title="Save" disabled={!!problem} onPress={() => onSave(value)} />
        </View>
      ) : onSaveQuick ? (
        <QuickAddForm initial={quickAddText(entry)} submitLabel="Save" onAdd={onSaveQuick} />
      ) : (
        <AppText color="muted">Quick add entries can only be removed. Add a new one to change it.</AppText>
      )}
      {/* An entry sitting in "Other" can be filed under one of the member's own sections. */}
      {onRefile && entry.meal_section_id === null && sections.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <AppText variant="small" color="muted">{fileUnderLabel(entry)}</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {sections.map((s) => <Chip key={s.id} label={s.label} onPress={() => onRefile(s.id)} />)}
          </View>
        </View>
      ) : null}
      <Button title="Remove" variant="secondary" onPress={onRemove} />
    </SheetFrame>
  );
}

// ml-sized units (under 5 g each) preset and step in bigger counts than a rasher or a slice.
const isSmallUnit = (u: FoodUnit) => u.grams < 5;

// "per 100 g · 165 kcal · 31 g protein": what a food is per its own serving (the pack's) when it has one, else per 100 g, else per its unit.
function perLine(food: FoodRow): string {
  const stated = defaultUnit(unitsFor(food, []));
  if (stated && !isSmallUnit(stated)) return `per ${unitText(stated)} · ${kcalAndProtein(food, stated.grams)}`;
  return quantityConfig(food).perGram ? `per 100 g · ${kcalAndProtein(food, 100)}` : `per ${food.portion} · ${kcalAndProtein(food, 1)}`;
}

// One result in a list: the name with its calories and protein, nothing else, so 5 or 6 fit on a screen (D23b, NU8). Tapping it opens
// the amount step. `more` is the other rows for the same product (D23a), shown under it on request.
function FoodResultItem({ food, onPress, more, nested = false }: { food: FoodRow; onPress: () => void; more?: { count: number; open: boolean; onToggle: () => void }; nested?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: t.border, paddingLeft: nested ? spacing.md : 0 }}>
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityHint="Choose how much" style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 8, minHeight: 48 }}>
        <View style={{ flex: 1 }}>
          <AppText numberOfLines={2} style={{ fontWeight: '600' }}>{food.name}</AppText>
          <AppText variant="small" color="muted">
            {isOwnFood(food) ? <AppText variant="small" color="accent" style={{ fontWeight: '700' }}>My food · </AppText> : null}
            {perLine(food)}
          </AppText>
        </View>
        <Icon name="chevronRight" size={18} color={t.muted} />
      </Pressable>
      {more ? (
        <Pressable onPress={more.onToggle} accessibilityRole="button" accessibilityState={{ expanded: more.open }} hitSlop={6} style={{ paddingBottom: 8 }}>
          <AppText variant="small" color="accent" style={{ fontWeight: '700' }}>{more.open ? 'Hide the others' : moreLikeThis(more.count)}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

// The second step after tapping a food: how much (servings, own serving, quick amounts, the number), then Add. Back returns to the list.
function FoodAmountStep({ food, initialQty, onAdd, onBack, isFavorite, onToggleFavorite, units, onSaveUnit, onDeleteUnit, onRemoveOwn }: {
  food: FoodRow; initialQty: number; onAdd: (qty: number) => void; onBack: () => void; isFavorite: boolean; onToggleFavorite: () => void;
  // Units for this food (built-in and the member's own) next to grams. What is added is always grams.
  units: FoodUnit[]; onSaveUnit: (foodId: string, label: string, grams: number) => Promise<string | null>; onDeleteUnit: (key: string) => void;
  // For the member's own food (NU18): takes it off their list; resolves to a message when it could not.
  onRemoveOwn?: () => Promise<string | null>;
}) {
  const t = useTheme();
  const cfg = quantityConfig(food);
  const [qty, setQty] = useState(initialQty);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const onQty = (n: number) => setQty(Math.max(0, n));
  const [text, setText] = useState<string | null>(null);
  // Starts on the food's own serving when the amount is exactly one of it.
  const [unitKey, setUnitKey] = useState<string | null>(() => {
    const stated = defaultUnit(units);
    return stated && initialQty === stated.grams ? stated.key : null;
  });
  const [adding, setAdding] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newGrams, setNewGrams] = useState('');
  const [unitError, setUnitError] = useState<string | null>(null);
  const unit = units.find((u) => u.key === unitKey) ?? null;
  const small = unit ? isSmallUnit(unit) : false;
  // With a unit chosen the box counts that unit (2 rasher); qty stays grams for the caller.
  const shown = unit ? countFromGrams(qty, unit) : qty;
  const step = unit ? (small ? 10 : 0.5) : cfg.step;
  const presets = unit ? (small ? [100, 200, 250, 330] : [0.5, 1, 2, 3]) : cfg.perGram ? [] : cfg.presets;
  const setShown = (n: number) => onQty(unit ? gramsFromCount(Math.max(0, n), unit) : n);
  const cal = dayCalories(food.protein * qty, food.carbs * qty, food.fat * qty);
  const problem = quantityProblem(cfg.perGram, qty);

  const chooseUnit = (next: FoodUnit | null) => {
    setUnitKey(next?.key ?? null);
    setText(null);
    // Choosing a unit starts at one of it (250 ml for a millilitre unit); going back to grams keeps the weight as it is.
    if (next) onQty(gramsFromCount(isSmallUnit(next) ? 250 : 1, next));
  };
  const saveNewUnit = async () => {
    const parsed = parseUnitInput(newLabel, newGrams);
    if (!parsed.ok) return setUnitError(parsed.error);
    const failure = await onSaveUnit(food.id, parsed.label, parsed.grams);
    if (failure) return setUnitError(failure);
    setUnitError(null);
    setAdding(false);
    setNewLabel('');
    setNewGrams('');
  };

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: spacing.sm }}>
      <Pressable onPress={onBack} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6 }}>
        <Icon name="chevronLeft" size={18} color={t.accent} />
        <AppText color="accent" style={{ fontWeight: '700' }}>Back to results</AppText>
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <AppText variant="heading">{food.name}</AppText>
          <AppText variant="small" color="muted">{unit && !small ? `per ${unitText(unit)} · ${kcalAndProtein(food, unit.grams)}` : perLine(food)}</AppText>
        </View>
        <Pressable onPress={onToggleFavorite} accessibilityRole="button" accessibilityLabel={isFavorite ? 'Remove favorite' : 'Add favorite'} accessibilityState={{ selected: isFavorite }} hitSlop={10} style={{ padding: 6 }}>
          <Icon name="star" size={24} color={isFavorite ? t.warning : t.muted} fill={isFavorite ? t.warning : 'none'} />
        </Pressable>
      </View>
      {cfg.perGram ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip label="grams" active={unit == null} onPress={() => chooseUnit(null)} />
          {units.map((u) => <Chip key={u.key} label={unitText(u)} active={unitKey === u.key} onPress={() => chooseUnit(u)} />)}
          <Chip label={adding ? 'Cancel' : '+ Own serving'} active={false} onPress={() => setAdding((v) => !v)} />
        </View>
      ) : null}
      {adding ? (
        <View style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 2 }}><TextField label="1 … (e.g. rasher)" value={newLabel} maxLength={MAX_UNIT_LABEL} onChangeText={(v) => { setNewLabel(v); setUnitError(null); }} /></View>
            <View style={{ flex: 1 }}><TextField label="= grams" value={newGrams} keyboardType="decimal-pad" onChangeText={(v) => { setNewGrams(v); setUnitError(null); }} /></View>
          </View>
          {unitError ? <AppText color="danger" style={{ fontWeight: '600' }}>{unitError}</AppText> : null}
          <SmallButton title="Save unit" onPress={saveNewUnit} />
        </View>
      ) : null}
      {unit?.own ? <SmallButton title={`Remove "${unit.label}"`} tone="muted" onPress={() => { onDeleteUnit(unit.key); setUnitKey(null); }} /> : null}
      {presets.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {presets.map((p) => <Chip key={p} label={unit ? `${p} ${unit.label}` : cfg.perGram ? `${p}g` : `${p}×`} active={shown === p} onPress={() => { setText(null); setShown(p); }} />)}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <SmallButton title="−" tone="muted" onPress={() => { setText(null); setShown(Math.max(0, shown - step)); }} />
        <View style={{ width: 100 }}><TextField label={unit ? unit.label : cfg.perGram ? 'Grams' : 'Quantity'} value={text ?? String(shown)} keyboardType="decimal-pad" onChangeText={(v) => { setText(v); setShown(parseQuantity(v)); }} onBlur={() => setText(null)} /></View>
        <SmallButton title="+" tone="muted" onPress={() => { setText(null); setShown(shown + step); }} />
      </View>
      <AppText variant="small" color={problem && qty > 0 ? 'danger' : 'muted'}>{problem && qty > 0 ? problem : `${unit ? `${Math.round(qty)} g · ` : ''}${Math.round(cal)} kcal · ${Math.round(food.protein * qty)}P / ${Math.round(food.carbs * qty)}C / ${Math.round(food.fat * qty)}F`}</AppText>
      <Button title="Add" disabled={!!problem} onPress={() => onAdd(qty)} />
      {onRemoveOwn ? (
        <View style={{ alignItems: 'center', gap: 4, paddingTop: spacing.sm }}>
          <SmallButton title="Remove from my foods" tone="muted" onPress={async () => setRemoveError(await onRemoveOwn())} />
          <AppText variant="small" color="muted">Anything already logged with it stays as it is.</AppText>
          {removeError ? <AppText color="danger" style={{ fontWeight: '600' }}>{removeError}</AppText> : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

// "A food of your own" (NU18): name, what one serving is (and its weight, if known), and the protein, carbs and fat in it. Saved private to
// the member and their gym's coaches, then straight on to how much to add. Same fields and checks as the web (packages/shared/src/utils/ownFoods.ts).
function OwnFoodForm({ initialName, onSave, onCancel }: { initialName: string; onSave: (row: OwnFoodRow) => Promise<string | null>; onCancel: () => void }) {
  const t = useTheme();
  const [text, setText] = useState<OwnFoodText>({ ...EMPTY_OWN_FOOD, name: initialName });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof OwnFoodText) => (value: string) => {
    setText((prev) => ({ ...prev, [key]: value }));
    setError(null);
  };
  const preview = readOwnFood(text);
  const serving = text.serving.trim() || 'serving';
  const submit = async () => {
    const read = readOwnFood(text);
    if (!read.ok) return setError(read.error);
    setSaving(true);
    const failure = await onSave(read.row);
    setSaving(false);
    if (failure) setError(failure);
  };
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: spacing.sm }}>
      <Pressable onPress={onCancel} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6 }}>
        <Icon name="chevronLeft" size={18} color={t.accent} />
        <AppText color="accent" style={{ fontWeight: '700' }}>Back</AppText>
      </Pressable>
      <AppText variant="heading">A food of your own</AppText>
      <AppText variant="small" color="muted">
        For something you have often that is not in the list, like a café wrap. Save it once with the figures for one serving. Only you and the coaches at your gym can see it.
      </AppText>
      <TextField label="Name" value={text.name} onChangeText={set('name')} maxLength={OWN_FOOD_NAME_MAX} placeholder="Café chicken wrap" />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><TextField label="One serving is 1…" value={text.serving} onChangeText={set('serving')} maxLength={MAX_UNIT_LABEL} placeholder="wrap" /></View>
        <View style={{ flex: 1 }}><TextField label="It weighs (g, if known)" value={text.grams} onChangeText={set('grams')} keyboardType="decimal-pad" placeholder="optional" /></View>
      </View>
      <AppText variant="small" color="muted">In one {serving}</AppText>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><TextField label="Protein g" value={text.protein} onChangeText={set('protein')} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><TextField label="Carbs g" value={text.carbs} onChangeText={set('carbs')} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><TextField label="Fat g" value={text.fat} onChangeText={set('fat')} keyboardType="decimal-pad" /></View>
      </View>
      {preview.ok ? (
        <AppText color="muted">
          <AppText style={{ fontWeight: '800' }}>{Math.round(preview.perServing.calories)} kcal</AppText> per {serving}
        </AppText>
      ) : null}
      {error ? <AppText color="danger" style={{ fontWeight: '600' }}>{error}</AppText> : null}
      <Button title="Save to my foods" disabled={saving} onPress={submit} />
    </ScrollView>
  );
}

export function QuickAddForm({ onAdd, initial, submitLabel = 'Add' }: { onAdd: (f: QuickAddFields) => void; initial?: QuickAddText; submitLabel?: string }) {
  const [vals, setVals] = useState<QuickAddText>(initial ?? { name: '', calories: '', protein: '', carbs: '', fat: '' });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof QuickAddText) => (v: string) => {
    setVals((p) => ({ ...p, [k]: v }));
    setError(null);
  };
  function submit() {
    const result = readQuickAdd(vals);
    if ('error' in result) return setError(result.error);
    onAdd(result.fields);
  }
  return (
    <View style={{ gap: spacing.md }}>
      <AppText variant="small" color="muted">For something not in the food database: a restaurant meal, an estimate. Calories or macros, whatever you know.</AppText>
      <TextField label="What is it?" value={vals.name} onChangeText={set('name')} maxLength={100} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><TextField label="kcal" value={vals.calories} onChangeText={set('calories')} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><TextField label="Protein g" value={vals.protein} onChangeText={set('protein')} keyboardType="decimal-pad" /></View>
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><TextField label="Carbs g" value={vals.carbs} onChangeText={set('carbs')} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><TextField label="Fat g" value={vals.fat} onChangeText={set('fat')} keyboardType="decimal-pad" /></View>
      </View>
      {error ? <AppText color="danger" style={{ fontWeight: '600' }}>{error}</AppText> : null}
      <Button title={submitLabel} onPress={submit} />
    </View>
  );
}

// Search, favourites and recently logged. Tap a food, then choose how much (D23b). `onAdd` gets the food and the amount.
// Shared by the diary's Add food sheet, the recipe ingredient picker and the Meal Planner.
// `onScanBarcode`: when a search finds nothing, "Has a barcode? Scan it to add it for everyone" (owner's list item 6), with what was
// searched for to start the product's name. Left out where there is no scanner.
export function FoodSearchList({ onAdd, onScanBarcode }: { onAdd: (food: FoodRow, portions: number) => void; onScanBarcode?: (name: string) => void }) {
  const [text, setText] = useState('');
  const q = useDebounced(text, 200);
  const search = useFoodSearch(q);
  const favorites = useFavoriteFoods();
  const recents = useRecentFoods();
  const toggleFavorite = useToggleFavorite();
  const own = useOwnFoodUnits();
  // The member's own foods (NU18): listed before anything is typed, found in search, saved here and removed from the amount step.
  const mine = useOwnFoods();
  // The "A food of your own" form, with the name to start from (what was searched for, when nothing was found).
  const [creating, setCreating] = useState<{ name: string } | null>(null);
  // The food tapped, and the amount its step starts at. The search text and results stay as they were for "Back".
  const [picked, setPicked] = useState<{ food: FoodRow; qty: number } | null>(null);
  const pick = (food: FoodRow) => setPicked({ food, qty: startingAmount(food) });
  // ...and where the list was scrolled to: the list is not on screen while a food (or the own-food form) is open, so the offset it
  // reported last is kept when it goes, and put back once it has laid out again ("Back" lands on the result that was tapped, not the top
  // of 40 or more results).
  const listRef = useRef<FlatList<{ title?: string; groups: FoodGroup<FoodRow>[] }>>(null);
  const scrollY = useRef(0);
  const restoreY = useRef(0);
  useEffect(() => {
    if (picked || creating) restoreY.current = scrollY.current;
  }, [picked, creating]);

  // Near-duplicate products shown as one result per brand and product, the rest behind "N more like this" (D23a).
  const groups = useMemo(() => groupFoodResults(search.data ?? []), [search.data]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const toggleGroup = (id: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const favoriteIds = new Set((favorites.data ?? []).map((f) => f.id));
  const searching = text.trim().length >= 2;
  const plain = (foods: FoodRow[]) => foods.map((food) => ({ food, others: [] as FoodRow[] }));
  const list: { title?: string; groups: FoodGroup<FoodRow>[] }[] = searching
    ? [{ groups }]
    : [
        ...(mine.foods.length ? [{ title: 'My foods', groups: plain(mine.foods) }] : []),
        ...(favorites.data?.length ? [{ title: 'Favorites', groups: plain(favorites.data) }] : []),
        ...(recents.data?.length ? [{ title: 'Recently logged', groups: plain(recents.data) }] : []),
      ];

  if (picked) {
    const { food } = picked;
    return (
      <FoodAmountStep
        key={food.id}
        food={food}
        initialQty={picked.qty}
        onAdd={(qty) => onAdd(food, qty)}
        onBack={() => setPicked(null)}
        isFavorite={favoriteIds.has(food.id)}
        onToggleFavorite={() => toggleFavorite.mutate({ food, isFavorite: !favoriteIds.has(food.id) })}
        units={unitsFor(food, own.units)}
        onSaveUnit={own.save}
        onDeleteUnit={own.remove}
        onRemoveOwn={mine.foods.some((f) => f.id === food.id) ? async () => {
          const failure = await mine.remove(food);
          if (!failure) setPicked(null);
          return failure;
        } : undefined}
      />
    );
  }

  if (creating) {
    return (
      <OwnFoodForm
        initialName={creating.name}
        onCancel={() => setCreating(null)}
        onSave={async (row) => {
          const saved = await mine.save(row);
          if ('error' in saved) return saved.error;
          setCreating(null);
          // Straight on to how much, so it can be added now.
          setPicked({ food: saved.food, qty: startingAmount(saved.food) });
          return null;
        }}
      />
    );
  }

  const ownFoodLink = (label: string, name: string) => (
    <Pressable onPress={() => setCreating({ name })} accessibilityRole="button" hitSlop={6} style={{ paddingVertical: 8 }}>
      <AppText color="accent" style={{ fontWeight: '700' }}>{label}</AppText>
    </Pressable>
  );

  const groupRows = ({ food, others }: FoodGroup<FoodRow>) => {
    const open = expanded.has(food.id);
    return (
      <View key={food.id}>
        <FoodResultItem
          food={food}
          onPress={() => pick(food)}
          more={others.length > 0 ? { count: others.length, open, onToggle: () => toggleGroup(food.id) } : undefined}
        />
        {open ? others.map((o) => <FoodResultItem key={o.id} food={o} nested onPress={() => pick(o)} />) : null}
      </View>
    );
  };

  return (
    <>
      <TextField label="Search foods" value={text} onChangeText={setText} placeholder="e.g. chicken breast" autoCorrect={false} autoCapitalize="none" returnKeyType="search" />
      {text === '' ? ownFoodLink('+ A food of your own', '') : null}
      <FlatList
        ref={listRef}
        data={list}
        keyExtractor={(g, i) => g.title ?? 'results' + i}
        keyboardShouldPersistTaps="handled"
        onScroll={(e) => { scrollY.current = e.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={100}
        onContentSizeChange={() => {
          if (restoreY.current <= 0) return;
          listRef.current?.scrollToOffset({ offset: restoreY.current, animated: false });
          scrollY.current = restoreY.current;
          restoreY.current = 0;
        }}
        renderItem={({ item: group }) => (
          <View style={{ marginBottom: spacing.sm }}>
            {group.title ? <AppText variant="small" color="muted" style={{ fontWeight: '700', marginBottom: 2 }}>{group.title}</AppText> : null}
            {group.groups.map(groupRows)}
          </View>
        )}
        ListEmptyComponent={
          <View>
            <AppText color="muted">
              {search.isFetching ? 'Searching…' : searching ? `No results for "${text.trim()}"` : text ? 'Keep typing…' : 'Start typing to search foods'}
            </AppText>
            {searching && !search.isFetching ? ownFoodLink(`Save “${text.trim()}” as a food of your own`, text.trim()) : null}
            {searching && !search.isFetching && onScanBarcode ? (
              <Pressable onPress={() => onScanBarcode(text.trim())} accessibilityRole="button" hitSlop={6} style={{ paddingVertical: 8 }}>
                <AppText color="accent" style={{ fontWeight: '700' }}>Has a barcode? Scan it to add it for everyone</AppText>
              </Pressable>
            ) : null}
          </View>
        }
      />
    </>
  );
}

// The saved recipes, each with a servings picker: logging or planning a recipe copies its ingredients, scaled. Servings go up to 50, as on
// the web (FOOD_LIMITS.portions; the diary allows at most 100 on a logged recipe, migration 0169), so a slip like 150 for 1.5 is caught
// here instead of being refused after it shows in the diary.
export function RecipePickList({ recipes, onAdd }: { recipes: RecipeWithIngredients[]; onAdd: (recipe: RecipeWithIngredients, servings: number) => void }) {
  const t = useTheme();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [servings, setServings] = useState<Record<string, string>>({});
  if (recipes.length === 0) return <AppText color="muted">No recipes yet. Build one under Coach &gt; Recipes.</AppText>;
  return (
    <ScrollView keyboardShouldPersistTaps="handled">
      {recipes.map((r) => {
        const per = perServing(r);
        const text = servings[r.id] ?? '1';
        const n = parseQuantity(text);
        const tooMany = n > FOOD_LIMITS.portions;
        return (
          <View key={r.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.border, gap: spacing.sm }}>
            <Pressable onPress={() => setSelectedId((cur) => (cur === r.id ? null : r.id))} accessibilityRole="button">
              <AppText style={{ fontWeight: '600' }}>{r.name}</AppText>
              <AppText variant="small" color="muted">{r.recipe_ingredients.length ? `${Math.round(per.calories)} kcal per serving · makes ${r.servings}` : 'No ingredients yet'}</AppText>
            </Pressable>
            {selectedId === r.id ? (
              <View style={{ gap: spacing.sm }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {[0.5, 1, 2].map((p) => <Chip key={p} label={`${p}×`} active={n === p} onPress={() => setServings((s) => ({ ...s, [r.id]: String(p) }))} />)}
                </View>
                <View style={{ width: 120 }}><TextField label="Servings" value={text} keyboardType="decimal-pad" onChangeText={(v) => setServings((s) => ({ ...s, [r.id]: v }))} /></View>
                {tooMany ? <AppText color="danger" style={{ fontWeight: '600' }}>{`Servings can be at most ${FOOD_LIMITS.portions}.`}</AppText> : null}
                <Button title="Add" disabled={!(n > 0) || tooMany || !r.recipe_ingredients.length} onPress={() => onAdd(r, n)} />
              </View>
            ) : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

function SheetTabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', backgroundColor: t.cardMuted, borderRadius: radius.md, padding: 4 }}>
      {options.map((o) => (
        <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="button" accessibilityState={{ selected: value === o.value }} style={{ flex: 1, paddingVertical: 8, borderRadius: radius.md - 4, backgroundColor: value === o.value ? t.card : 'transparent', alignItems: 'center' }}>
          <AppText variant="small" style={{ fontWeight: '700', color: value === o.value ? t.foreground : t.muted }}>{o.label}</AppText>
        </Pressable>
      ))}
    </View>
  );
}

// The "Add food" sheet: search, favourites, recently logged, saved recipes and Quick Add. Adding closes the sheet.
// `onScanBarcode`: search found nothing and the member chose to scan the product to add it; the sheet closes and the scanner opens.
export function AddFoodSheet({
  section,
  date,
  onClose,
  recipes = [],
  onScanBarcode,
}: {
  section: { id: string | null; label: string };
  date: string;
  onClose: () => void;
  recipes?: RecipeWithIngredients[];
  onScanBarcode?: (name: string) => void;
}) {
  const [tab, setTab] = useState<'search' | 'recipes' | 'quick'>('search');
  const addFood = useAddFood(date);
  const addRecipe = useAddRecipe(date);
  const addQuick = useAddQuickAdd(date);
  const tabs = [
    { value: 'search' as const, label: 'Search' },
    ...(recipes.length ? [{ value: 'recipes' as const, label: 'Recipes' }] : []),
    { value: 'quick' as const, label: 'Quick add' },
  ];
  return (
    <SheetFrame title={`Add food · ${section.label}`} onClose={onClose}>
      <SheetTabs value={tab} onChange={setTab} options={tabs} />
      {tab === 'quick' ? (
        <ScrollView keyboardShouldPersistTaps="handled">
          <QuickAddForm onAdd={(fields) => { addQuick.mutate({ fields, sectionId: section.id }); onClose(); }} />
        </ScrollView>
      ) : tab === 'recipes' ? (
        <RecipePickList
          recipes={recipes}
          onAdd={(recipe, servings) => {
            const items = scaleIngredients(recipe.recipe_ingredients, servings, recipe.servings)
              .map((i) => ({ food: recipe.recipe_ingredients.find((r) => r.food_id === i.food_id)?.food, portions: i.portions, sectionId: section.id }))
              .filter((i): i is { food: FoodRow; portions: number; sectionId: string | null } => !!i.food);
            // One line in the diary that opens to its ingredients (D23c).
            if (items.length) addRecipe.mutate({ items, recipeLogId: newRecipeLogId(), name: recipe.name, servings });
            onClose();
          }}
        />
      ) : (
        <FoodSearchList
          onAdd={(food, portions) => { addFood.mutate({ food, portions, sectionId: section.id }); onClose(); }}
          onScanBarcode={onScanBarcode ? (name) => { onClose(); setTimeout(() => onScanBarcode(name), SHEET_HANDOFF_MS); } : undefined}
        />
      )}
    </SheetFrame>
  );
}

// Pick a food (or a saved recipe) and an amount for somewhere other than the diary: a recipe's ingredients or a planned meal.
export function FoodPickerSheet({
  title,
  onClose,
  onAddFood,
  recipes,
  onAddRecipe,
  onScanBarcode,
}: {
  title: string;
  onClose: () => void;
  onAddFood: (food: FoodRow, portions: number) => void;
  recipes?: RecipeWithIngredients[];
  onAddRecipe?: (recipe: RecipeWithIngredients, servings: number) => void;
  onScanBarcode?: (name: string) => void;
}) {
  const [tab, setTab] = useState<'search' | 'recipes'>('search');
  return (
    <SheetFrame title={title} onClose={onClose}>
      {onAddRecipe ? <SheetTabs value={tab} onChange={setTab} options={[{ value: 'search', label: 'Search' }, { value: 'recipes', label: 'Recipes' }]} /> : null}
      {tab === 'recipes' && onAddRecipe ? (
        <RecipePickList recipes={recipes ?? []} onAdd={(r, n) => { onAddRecipe(r, n); onClose(); }} />
      ) : (
        <FoodSearchList
          onAdd={(food, portions) => { onAddFood(food, portions); onClose(); }}
          onScanBarcode={onScanBarcode ? (name) => { onClose(); setTimeout(() => onScanBarcode(name), SHEET_HANDOFF_MS); } : undefined}
        />
      )}
    </SheetFrame>
  );
}

// Change how much of a food there is (a recipe ingredient or a planned meal), or remove it.
export function QuantitySheet({ title, food, initial, saveLabel = 'Save', onSave, onRemove, onClose }: { title: string; food: FoodRow | null; initial: number; saveLabel?: string; onSave: (portions: number) => void; onRemove?: () => void; onClose: () => void }) {
  const cfg = food ? quantityConfig(food) : null;
  const [value, setValue] = useState(initial);
  const problem = cfg ? quantityProblem(cfg.perGram, value) : validatePortions(value);
  return (
    <SheetFrame title={title} onClose={onClose}>
      {cfg && food ? (
        <View style={{ gap: spacing.md }}>
          <ServingAmount food={food} value={value} onChange={setValue} autoFocus />
          <AppText variant="small" color={problem ? 'danger' : 'muted'}>
            {problem ?? `${Math.round(dayCalories(food.protein * value, food.carbs * value, food.fat * value))} kcal · ${Math.round(food.protein * value)}P / ${Math.round(food.carbs * value)}C / ${Math.round(food.fat * value)}F`}
          </AppText>
          <Button title={saveLabel} disabled={!!problem} onPress={() => onSave(value)} />
        </View>
      ) : null}
      {onRemove ? <Button title="Remove" variant="secondary" onPress={onRemove} /> : null}
    </SheetFrame>
  );
}

// After a barcode scan: ask how much before the food is added (FT7). Opens with the pack's serving size when it has one, else 100 g.
export function ScanAmountSheet({ scan }: { scan: { confirming: { food: FoodRow; amount: number } | null; confirmAmount: (amount: number) => void; cancelConfirm: () => void } }) {
  const c = scan.confirming;
  if (!c) return null;
  return <QuantitySheet title={c.food.name} food={c.food} initial={c.amount} saveLabel="Add" onSave={scan.confirmAmount} onClose={scan.cancelConfirm} />;
}

// ---------- barcode ----------
export function ScannerSheet({ onDetected, onClose }: { onDetected: (barcode: string) => void; onClose: () => void }) {
  const t = useTheme();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [done, setDone] = useState(false);
  const [manual, setManual] = useState('');
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: '#000' }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.md }}>
          <AppText variant="heading" style={{ color: '#fff' }}>Scan a barcode</AppText>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <SmallButton title={torch ? 'Torch off' : 'Torch'} tone="muted" onPress={() => setTorch((v) => !v)} />
            <SmallButton title="Close" tone="muted" onPress={onClose} />
          </View>
        </View>
        <View style={{ flex: 1, justifyContent: 'center' }}>
          {!permission ? null : !permission.granted ? (
            <View style={{ padding: spacing.md, gap: spacing.md }}>
              <AppText style={{ color: '#fff' }}>Allow camera access to scan barcodes, or enter the number below.</AppText>
              <Button title="Allow camera" onPress={requestPermission} />
            </View>
          ) : (
            <CameraView
              style={{ flex: 1 }}
              facing="back"
              enableTorch={torch}
              barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e'] }}
              onBarcodeScanned={(r) => {
                if (done) return;
                setDone(true);
                onDetected(r.data);
              }}
            />
          )}
        </View>
        <View style={{ padding: spacing.md, gap: spacing.sm, backgroundColor: t.background }}>
          <TextField label="Can't scan it? Enter the barcode number" value={manual} onChangeText={setManual} keyboardType="number-pad" />
          <Button title="Look up" disabled={!manual.trim()} onPress={() => onDetected(manual.trim())} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

// Open Food Facts had the product but not every nutrient: ask for what is missing (per 100 g, as printed on the pack).
export function CompleteScanSheet({ pending, onCancel, onSave }: { pending: PendingScan; onCancel: () => void; onSave: (per100: { protein: number; carbs: number; fat: number }) => void }) {
  const toText = (v: number | null) => (v != null ? String(Math.round(v * 100 * 10) / 10) : '');
  const [protein, setProtein] = useState(toText(pending.protein));
  const [carbs, setCarbs] = useState(toText(pending.carbs));
  const [fat, setFat] = useState(toText(pending.fat));
  const ready = protein !== '' && carbs !== '' && fat !== '';
  return (
    <SheetFrame title={pending.name} onClose={onCancel}>
      <AppText color="muted">Found on Open Food Facts, but missing some nutrition info. Fill in the rest (per 100 g) to save it.</AppText>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}><TextField label="Protein g" value={protein} onChangeText={setProtein} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><TextField label="Carbs g" value={carbs} onChangeText={setCarbs} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><TextField label="Fat g" value={fat} onChangeText={setFat} keyboardType="decimal-pad" /></View>
      </View>
      <Button title="Save & add" disabled={!ready} onPress={() => onSave({ protein: parseQuantity(protein), carbs: parseQuantity(carbs), fat: parseQuantity(fat) })} />
    </SheetFrame>
  );
}

export type { MealSectionRow };
