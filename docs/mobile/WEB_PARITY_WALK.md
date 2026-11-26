# Phone vs web: screen walk, 26 Nov 2026

Both apps signed in as the owner's member test account, both at 390 x 844 (the web in a Playwright tab at `localhost:3000/dashboard`, the
phone app's web build at `localhost:8081`). Screenshots are in `.playwright-mcp/` (`walk-web-<screen>.png`, `walk-phone-<screen>.png`,
`pair-<screen>.png` side by side, web on the left). Looked at only; nothing was saved or changed. This is the web build of the phone app,
not a phone: native-only things (camera, push, gestures, fonts on device) are not covered.

## What is the same
Home ("Your day"), the black header on Book / Coach / Profile, the floating tab bar, Big Dog standards (layout nearly identical), the daily
check-in's content, the chat's data.

## What is different, by screen

### Every screen under a tab (the biggest gap)
- Web: a black header band holds the back arrow, a small line above the title, the title, and whatever the page keeps in it (the page pills,
  the date strip, the credits tile). Phone: a light header with a grey back tile, and the pills and date strip sit in the page below it.
  This applies to Nutrition, Check-in, Training, Progress, Chat, Notifications, FAQs and the rest of the sub-screens.
- Body text on the phone is a different typeface from the web's (the web uses Inter throughout).

### Coach tab
Web: "Week 2 of 3" line, the coach card (name, "Chat, voice notes and photos", a full-width "Message Brad" button) inside the band, one
calorie ring with "2,275 kcal left" and protein / carbs / fat bars, "Log food" and "Scan a barcode" buttons, a Training card with a dark
icon tile, a Daily check-in card, and a 2 x 2 tile grid (Progress and photos, Big Dog standards, Resources, Forms).
Phone: old layout (small "Your coach" card, four small rings, "Log food diary" row, list rows).

### Book
Web: credits tile and the Timetable / My bookings switch inside the band; a dark date strip with round days; "Today" with a Cancellation
policy link; session rows with a time, the class name and a "12 left" chip. Phone: the credits tile and switch are light cards in the
page, a long cancellation paragraph, square day tiles, session rows with a different shape.

### Profile
Web: avatar, name, email and plan pill in the band; the Big Dog banner; My account (Personal details and goals, Credits and membership,
Rewards and clubs, Change password, Change email); Notifications (Reminders, Push); Units; Appearance; Help and legal (Message your
coach, FAQs, Terms, Privacy); Sign out. Phone: centred avatar, a details card, and a different order and grouping.

### Nutrition (Food diary)
Web: pills and the date strip in the band; a "Today" ring card (kcal left, macro bars); a Meals section with Copy yesterday / Another
day and one card per meal (Breakfast, Lunch, Dinner, Snacks) with copy, scan and + buttons. Phone: four small rings, "Set my own targets"
button, a "Copy from the day before" card, meals with a wide "Add food" button.

### Training
Web: "Today's workout" opens the day directly (Week 2, Thursday, a progress line, Lift section, exercise cards with set boxes and a black
"Log set 1" button, "Record a tested max"). Phone: opens a Training screen (showed loading blocks when captured). The two flows differ:
check which one the owner wants. The owner's earlier note was a week snapshot first with the day as a second screen.

### Check-in
Content is close. Web has the strip in the band and "This week" stats as three small cards; phone has the same figures in one card.

### Progress and results
Web pills in the band: Overview, Metrics, Strength, Photos (others behind). Phone has a six-tab strip inside the page: Overview, Charts,
Strength, Photos, Measures, Scans. Tab names and the page shape differ.

### Chat
Web: header band with "Your coach" and the coach's name ("Brad"), black bubbles for the member, white for the coach, a rounded composer
with an image button. Phone: teal bubbles, grey bubbles, and the title says "Your coach" with no name: the coach's name did not show on the
phone (it did on the Coach tab of the web). Possible bug: the phone reads the name from a different place.

### Notifications, FAQs, other small screens
Web: band with a back arrow and the title; an empty state with a dashed card and a bell icon; FAQs as a list of questions with "Still
stuck? Message" and Terms / Privacy links. Phone: light header; the empty state is plain text; FAQs showed blank when captured (may still
have been loading, check).

### Not compared
Learn, Forms, Events, Rewards, Refer, Feedback, Credits, Personal details, Recipes, Meal planner, Activity (screenshots exist for most in
`.playwright-mcp/`, not reviewed).

## Suggested order
1. A shared sub-screen header band (back arrow, eyebrow, title, slot for pills and strips). One change that moves every sub-screen.
2. Coach tab.
3. Nutrition, then Book, then Profile.
4. Chat (and the coach name), Training flow, Progress tabs.
5. The small screens, then the typeface.
