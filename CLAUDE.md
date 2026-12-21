# CLAUDE.md — STC Management app

Read this first. It holds everything decided while building this app, so a new session can continue without re-asking.

## What this is
A free web app for **STC**, a Lebanese TVET vocational training centre. The owner is a senior instructor in the Electrical section and also the app's administrator. It manages:
- the centre's **sections**, **courses** and the **weekly timetable**;
- a **live board** showing what every course and instructor is doing right now, with WhatsApp buttons;
- **trainee attendance** with the codes **P** (present), **S** (authorized absence) and **U** (unauthorized absence);
- **instructor attendance** through check-ins;
- **reports** (monthly and annual trainee attendance, instructor attendance, section summary), exported to Excel;
- **schedules** by instructor, course and room, each exportable to Excel (one or all at once);
- the **daily situation report (DSR)** of each section: Staff DSR and Trainees DSR sheets in one Excel file;
- an **AI assistant** (Gemini free tier through Firebase AI Logic) for statistics, reports and replacement suggestions.

The interface is **English only**. Time is always **Asia/Beirut**.

- Live app: https://nabnmousa.github.io/electrical-dept-manager/
- Repository: `nabnmousa/electrical-dept-manager` (**public**, which free GitHub Pages requires)
- Firebase project: `stc-management-system` on the Spark (free) plan, Firestore location `nam5`

## Hard constraints
- **Everything must stay free.** Spark plan, so there are **no Cloud Functions** and no server code, and no paid services.
- **No build step.** The site is plain ES modules in `public/`. Firebase JS SDK 11.10.0 loads from `https://www.gstatic.com/firebasejs/11.10.0/...` and SheetJS 0.20.3 from `https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs` (SheetJS loads lazily, in `js/xl.js`). ExcelJS 4.4.0 loads lazily from `https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js` (`js/xls.js`) for styled files (DSR, timetables): SheetJS community edition can't write borders or fonts.
- **The repository is public.** Never commit real trainee lists, the timetable workbook (`STC_Timetable_2026-2027.xlsx` holds staff names) or any personal data. Data lives only in Firestore.
- **Free-tier reads:** the daily limit is 50,000 reads and 20,000 writes. Each course document embeds its weekly timetable (`slots` array) so a login costs about 60 reads. Don't split slots into their own collection.
- **Avoid queries that need composite indexes.** Use equality-only queries, or a range on a single field, and filter or sort on the client.

## Deployment
- Every push to `main` triggers `.github/workflows/pages.yml`, which publishes `public/` to GitHub Pages (about 30 seconds). Then hard-refresh the app; the service worker is network-first.
- **`firestore.rules` is NOT deployed automatically.** After changing it, paste the whole file into Firebase console → Firestore Database → Rules → **Publish**. Keep the client code and the rules in sync.
- `nabnmousa.github.io` is already in Firebase Auth → Settings → Authorized domains.
- The GitHub MCP connector can't write `.github/workflows/*`, because it lacks the workflow permission. Edit workflow files through github.com or with a token that has the `workflow` scope.

## Code map (`public/`)
| File | Role |
|---|---|
| `index.html`, `css/app.css`, `manifest.webmanifest`, `sw.js`, `icon.svg` | shell, styles, installable PWA |
| `js/config.js` | Firebase config (not secret), default sections, `COURSE_SECTION_OVERRIDES`, timing constants |
| `js/db.js` | **the only module that talks to Firebase** (auth + Firestore). Tests swap it for `tests/db-memory.js` |
| `js/util.js` | `h()` DOM helper, modal/toast/busy, Beirut time helpers (`beirut()`, `dayStart()`, `weekdayOf()`), WhatsApp links (`waLink`, country code 961) |
| `js/state.js` | cached state `S` (me, sections, courses, instructors, settings), role helpers, `liveStatus()` |
| `js/timetable.js` | parser for the STC timetable workbook (sheets "Courses" and "Index") |
| `js/xl.js` | lazy SheetJS loader, read workbook, `download()` an .xlsx (plain reports) |
| `js/views/assistant.js` | AI assistant: builds a compact text of the data in scope (codes instead of names), calls `db.askAI`, renders Markdown, tables downloadable to Excel |
| `js/xls.js` | lazy ExcelJS loader and helpers (`put`, `border`, `sheetName`, `saveBlob`, `shareFile` = phone share sheet) |
| `js/app.js` | hash router (`#/board`, `#/today`, `#/schedules[/instructors|courses|rooms[/ID]]`, `#/daily[/DATE]`, `#/courses`, `#/course/CODE`, `#/attendance/CODE/DATE[/PERIOD]`, `#/reports`, `#/assistant`, `#/people`, `#/admin`, `#/profile`, `#/join/EMAIL` when signed out) |
| `js/views/*.js` | one file per screen: auth (sign in, join, onboarding), board (courses + instructors with today's periods), today (My sessions + `weekGrid`), schedules (by instructor/course/room + Excel export), daily (DSR), attendance, courses (course page, timetable editing, trainee import), people (invites, accounts, add instructors), admin (sections, timetable import, DSR recipients), reports, profile |

## Roles and permissions (enforced in `firestore.rules`)
- **admin**: the whole centre. The first account to sign up becomes admin through `meta/bootstrap`, which happens once. **At most 4 admins** (`MAX_ADMINS`, checked in the UI only). An admin can play a **double role**: `sectionId` = the section they also lead (it becomes that section's senior if it has none) and/or `staffTitle` (e.g. Principal). The header shows e.g. "Admin · Principal · Senior Civil".
- **senior**: manages one section (`users.sectionId`). Seniors can create and edit that section's courses and timetable, manage its trainees, edit attendance on any day, invite **instructors of their own section** only, and see reports. Seniors **only see their own section** plus its **common courses**, view only (`commonCourses(sec)`: other sections' courses where the section's own instructors teach; `visibleCourses()`, `mayOpen()`), on the Live board (no section chips), Courses, Schedules and course pages; Reports and the Daily report show their section only (`mySectionOnly()`). On People they edit and invite only their own section's instructors; common instructors are listed view only (rules: a senior changes the phone of their own section's names only, and an invite's `sectionId` and timetable name must be of their section).
- **Own vs common instructors.** An instructor belongs to `instructors.sectionId` (else the course's section). Instructors of another section who teach in a section's courses are "common" there. Only the senior of the instructor's **own** section marks that instructor's periods (completed / S / U, replacement) on the Daily report, in any course (`ownsPeriod()`; rule `seniorOfInstructor`); the course's senior sees them read only. The live board's Instructors tab with a section chip on shows the section's own instructors with **all** their periods today, and common instructors with their periods in that section only. Schedules' teaching load counts own instructors' periods everywhere and common ones' periods in the section.
- **staff**: administrative staff (`users.staffTitle`: Principal, Admin officer, Registrar, Student counselor, Secretary, Clerk). Only the admin invites them. They **read** the whole centre (board, schedules, daily reports of every section, reports, trainees and attendance) but change nothing.
- **instructor**: linked to a timetable name (`users.instructorId`). Their menu is only **My sessions** (home page), **Courses** ("My courses": only the courses they teach, their section's first, then common ones) and Profile: no Live board, no Schedules (`isInstructorOnly()`). They can see the trainees of courses they teach (`courses.instructorIds`), check in, and write attendance **only on the same Beirut day** (the UI also limits them to their own periods, from 10 minutes before the period starts).
- **Any account can also teach** through `users.instructorId` ("Teaches as" in People). A senior who teaches gets *My sessions* too. Admin (any section) or a senior (own section) can add a timetable name that isn't in the workbook (People → + Add instructor, or "+ New name" in the invite form), then give it periods from a course page.
- **Joining:** someone with no `users` doc needs an `invites/{lowercased email}` doc **and either a verified email or to be admitted**. Their users doc must copy the invite's `role`, `sectionId` and `instructorId` exactly.
- **Admit without verification** (Firebase verification emails often never arrive): an unverified invitee's onboarding writes `pendingUid` (their uid), `pendingName`, `pendingAt`, `waitAdmit: true` on their own invite (the only invite fields they may change, and only before joining). The admin (any invite) or a senior (instructor invites) taps **Admit** on People, which sets `admittedUid = pendingUid`, `admittedBy`, `admittedAt`, `waitAdmit: false`; the rules then let only that uid create the users doc. Admins and seniors get a toast and a count on the People menu at sign-in (one `invites where waitAdmit == true` query). The waiting screen checks every 20 s.
- **The app sends no invitation emails**, because Spark can't. After saving an invite, People shows a ready-made message (WhatsApp, email or copy) with a join link `…/#/join/<email>`. Firebase sends only its own verification and password-reset emails, which often land in Spam.
- Inviting an email that already has an account updates that account. An admin can't change their own role.

## Firestore data model
- `meta/bootstrap {adminUid}`; `meta/settings {periods:[{period,start,end}], rooms, trackingFrom, fileName, importedAt, dsrTo}` (`dsrTo` = default email(s) for the DSR)
- `users/{uid} {email(lowercase), name, role: admin|senior|instructor|staff, staffTitle, sectionId, instructorId, phone}`
- `invites/{email} {email, name, role, staffTitle, sectionId, instructorId, phone, createdBy, pendingUid?, pendingName?, pendingAt?, waitAdmit?, admittedUid?, admittedBy?, admittedAt?}`
- `sections/{id} {name, order, seniorEmail, seniorName}`. Default ids: electrical, mechanical-1, mechanical-2, civil, academic, paramedical, commercial
- `courses/{CODE} {code, name, level, sectionId, timetableSection, whatsappGroup (https://chat.whatsapp.com/...), slots:[{day 1=Mon, period, subject, instructorId, instructor, room}], instructorIds}`
- `instructors/{slug(name)} {name, timetableSection, sectionId, phone, placeholder}`. Placeholder means a vacant name such as "Mechanical X" or "SVTI MI"
- `trainees/{auto} {courseCode, name, code, phone, status: active|inactive}`
- `attendance/{CODE}_{YYYY-MM-DD} {courseCode, date, dayStart(Timestamp of Beirut midnight), daily:{traineeId:P|S|U}, periods:{"3":{traineeId:P|S|U|''}}, takenBy…, updatedBy…}`. `''` in a period means "same as the day". The subcollection `log/{auto} {courseCode, by, byName, at, detail}` is the edit history.
- `checkins/{YYYY-MM-DD}_{CODE}_{period} {date, dayStart, courseCode, period, instructorId, uid, status:P|S|U, at, markedBy?}`. P comes from the instructor's "Start session". Seniors and admins mark S or U from Reports or the Daily report, which also sets `replacementId`, `remark`, `markedBy`, `markedAt`. P = period completed; S/U = not completed (authorized/unauthorized).
- `dsr/{YYYY-MM-DD}_{sectionId} {date, sectionId, situation: Normal|Riot|OFF, updatedBy…, downloadedAt, sentAt, sentBy, sentByName, sentTo}`: one per section per day. Written by the admin or that section's senior.

**Rule gotchas.** List queries on `trainees`, `attendance` and `attendance/*/log` **must filter `courseCode ==`** (except for admins), or the rules reject them. Only admins and seniors can list `users`; seniors can list `invites` only with `role == 'instructor'`. Seniors may change only `phone` on `instructors`. `meta/settings` needs a joined account (only `meta/bootstrap` is open to anyone signed in). Attendance and check-in docs must have ids matching their fields, and `date` must equal `dateOf(dayStart)` (Beirut midnight plus 3 hours, read in UTC).

## Decisions already made with the owner
- **Attendance is taken once per day** in the **Day** column. It can be changed **per period** for a single period. Everyone defaults to P.
- Sections: Electrical, Mechanical 1, Mechanical 2, Civil, Academic, Paramedical, Commercial.
- **Electrical courses are EE, GE, GEI and Phv.** RAC is listed as "Electronics & Electrical" in the timetable file, but it stays **Unassigned** for the admin to place (`COURSE_SECTION_OVERRIDES`). Other courses take the section suggested by the file, which the admin confirms at import.
- Timetable: 15 courses, 420 weekly sessions, 7 periods (07:40–14:00, with a break after period 4), Monday to Thursday. The parser's session counts match the workbook's Index sheet exactly. Keep that check when you touch the parser.
- Instructor attendance counts only from `meta/settings.trackingFrom` (set at the first import; editable on the Admin page).
- **Daily report (DSR)** follows the centre's DSR form (`DSR.xlsx`, not in the repo). Staff DSR: situation, number of absent instructors, each absent instructor with replacement instructor(s), periods and remarks, then absentees and total trainees per course, attendance percentage, senior's signature. Trainees DSR: today's absent trainees (daily S/U, plus period-only absences as "U (P2)") and the previous school day's absentees with their final S/U state, which the senior can change from the screen.
- **Day situation** (Daily report, per section and date; the admin can set it for all sections): **Normal**; **Riot** = the day counts but every absence (trainee U, instructor U or no check-in) counts as authorized S; **OFF** = the day is not counted at all (left out of every report, no periods written). Stored only in `dsr`; reports apply it when they count (`countedAttendance()`, `situationsOf()`), the attendance records themselves are not changed.
- **Menu order:** Live board, Daily report, Courses, Schedules, then My sessions, Reports, Assistant, People, Admin, Profile. Plain instructors get only My sessions, Courses, Profile.
- **Own vs common scope (21 Dec 2026, owner's request):** a senior sees, edits and adds only their section's courses, instructors and schedules, and sees the common ones view only; an instructor sees only their sessions, attendance and the courses they teach. Timetable names with no section (`instructors.sectionId` empty) count as nobody's own: the admin should set each name's section.
- **Staff DSR on screen is grouped by instructor** (own instructors, then common ones), each with their periods in time order.
- **Timetables are edited only on the Schedules page** (Courses tab: tap a cell; Instructors tab: tap a period or an empty cell). Course pages show the timetable read only, with an "Edit in Schedules" link (`#/schedules/courses/CODE`).
- **Administrators are managed from Profile** (admins only): the list of admins (n of 4), "+ Add administrator", and each admin's second role (senior of a section and/or a title such as Registrar). People → Accounts can still edit them too. **Delete** (admins only, on every account but your own, in People → Accounts and Profile → Administrators; `deleteAccount()` in people.js): an account with two or more roles (admin, senior of a section, a title, teaching as a timetable name) first asks **which role to remove, or the whole account**. Removing the admin role leaves senior if they lead a section, else staff if they have a title, else instructor. Deleting the whole account always shows a warning; it also clears the section's senior slot, and records the person made are kept. Waiting admin invitations can be cancelled.
- **Instructor periods count as completed by default.** On the Daily report the senior marks exceptions S or U, with a replacement and a remark. Saving (or downloading/sending) writes P for started periods with no check-in; periods that haven't started are not written.
- **AI assistant** (tab "Assistant", for admin, seniors and staff): Firebase AI Logic with the **Gemini Developer API free tier** (Spark, no billing). SDK `https://www.gstatic.com/firebasejs/11.10.0/firebase-ai.js` (and `firebase-app-check.js`), loaded only when someone asks; the only Firebase call is `db.askAI()`. Models are listed in `AI_MODELS` (config). The default is `AI_DEFAULT_MODEL` = **gemini-3.8-flash**, the newest Flash that needs no billing. gemini-4-hydrogen is offered too, but its free quota is tiny (about 20 requests a day) and it is often overloaded. The admin picks a model on the Admin page (`meta/settings.aiModel` + `aiModelChosen`; an `aiModel` saved without `aiModelChosen` is ignored). When a model is busy, out of quota or retired, the assistant tries `AI_FALLBACK_MODELS` in order (`aiModels()` in state.js, `canFallBack()` in assistant.js). **App Check**: AI Logic enforces it. The owner registered a **reCAPTCHA Enterprise (Fraud Defense)** key, because reCAPTCHA v3 didn't work for them. `APP_CHECK_DEFAULT` in config holds that public site key, with provider `enterprise`. The key must be created in the **same Google Cloud project as Firebase** (`stc-management-system`): a key from another project makes every token exchange fail with a 400. Admin → AI assistant → **Test App Check** shows Google's own reason when it fails. The Admin page can switch the provider (`meta/settings.appCheckProvider`: enterprise | v3 | off) and the key (`appCheckKey`). The key's allowed domains must include nabnmousa.github.io. App Check starts once per page load, so after changing it, reload the app. App Check has worked with the Enterprise key since 16 Dec 2026. The owner does **not** want the "Unenforced" route (Google re-enforces it permanently on 21 Jan 2027), so keep App Check enforced. An answer can take up to a minute, because Gemini reads all the data first; after 12 seconds the assistant shows a "Still thinking…" hint.
  - **Privacy:** no names are ever sent. Instructors become `I<n>`, trainees `T<n>`; names typed in a question are encoded before sending and codes in the answer decoded on the device. Free-tier prompts may be used by Google, so keep it that way.
  - **Scope:** seniors send only their section's trainee/attendance data (the timetable and instructor list are centre-wide so replacements can come from anywhere); admin and staff send the whole centre. Context = periods, sections, instructors with load and subjects, whole weekly timetable, today's periods with check-ins, free instructors and free rooms per period today, trainee attendance per trainee over the chosen range (this month, last 3 months, academic year; Riot/OFF applied), instructor attendance this month. Built once and cached 10 minutes. There are no marks yet, so "results" means attendance results until grading is built.
- The app can't send email (Spark). "Send report" uses the phone's share sheet with the file attached; on a computer it downloads the file and opens a `mailto:` to attach it.
- Reports: Present % = P / days recorded. Rows with U ≥ 10 % are highlighted. The academic year runs September to August.

## Current state (21 December 2026)
- The app is deployed and working. The owner's account is the admin. (The repository is public, so personal details belong in Firestore only, never here.)
- Built so far, in order (all merged to `main`, PRs #1 to #10):
  - **First version:** sections, courses, timetable import, live board, trainee attendance, instructor check-ins, reports, invitations with a join link.
  - **Second phase (PR #1):** schedules + Excel export, administrative staff role, adding instructors, seniors who teach, today's periods on the live board's Instructors tab, the Daily report (DSR).
  - **Third phase (PR #2, #3):** section-focused views for seniors, own/common instructors, Normal/Riot/OFF days, faster Daily report (draws the periods first, trainee lists cached 5 min in `traineesOf()`), up to 4 admins with double roles, Staff DSR grouped by instructor, timetables edited only in Schedules, admins managed from Profile.
  - **Fourth phase (PR #4, #7 to #10):** AI assistant (Gemini free tier), with reCAPTCHA Enterprise App Check, model choice and automatic fallback, and the Test App Check button. AI Logic is switched on in the Firebase console and App Check works.
  - **Account deletion (PR #5, #6):** delete any other account, or just one of its roles.
- **Own/common scope (PR #14):** seniors limited to their section + common courses view only, instructors to My sessions + their courses. Owner must paste `firestore.rules` after merge.
- **Later, for instructors:** a yearly plan per subject with a calendar (subject progress) on the courses they teach.
- **Next, as the owner asked:** a **Forms** tab for forms submitted to other staff members (planned, not built: see the plan in the PR of the second phase). Then subject progress tracking against syllabi.
- **Postponed by the owner:** grading (subject curriculum and hours; activities and exams with weights; marks out of 20 and the cumulative evaluation summary).
- Ideas mentioned but not built: broadcast messages to course groups.

## Testing
```bash
# Firebase emulators (needs Java 25+, which firebase-tools 16 requires). Project id "demo-stc": nothing real is touched.
npm run test:rules              # firestore.rules tests (tests/rules.test.mjs) on the Firestore emulator
npm run test:emulator           # the real app + real SDK on the Auth + Firestore emulators: reads per page (tests/emulator.e2e.mjs)
npm run emulators               # start them by hand; then open /public/index.html?emulator on localhost

npm install                     # installs xlsx (dev only)
npx playwright install chromium # once, if no Chrome is available
npm install --save-dev exceljs@4.4.0 # once: the tests serve ExcelJS from node_modules
pip install playwright openpyxl     # Python side of the e2e test
node tests/parse.test.mjs /path/to/STC_Timetable_2026-2027.xlsx   # parser check (file not in repo)
python3 tests/e2e.py [/path/to/STC_Timetable_2026-2027.xlsx]      # full click-through; without a file it builds a fake one (tests/make_timetable.py)
```
`tests/e2e.py` serves the repository, opens `tests/harness.html` (an import map replaces `js/db.js` with the in-memory `tests/db-memory.js`), freezes the clock at Monday 14 Dec 2026 08:45 Beirut, and walks through these flows: admin bootstrap, timetable import, invites, adding an instructor, a staff (principal) invite, schedules and their Excel files, the join link, senior trainee import, instructor check-in and attendance, the board's instructor periods, senior edits and history, every report, the Daily report and its Excel file (checked with openpyxl), the AI assistant with a fake Gemini (`askAI` in `db-memory.js`; checks that no name is ever sent and that answers are decoded), the principal's read-only access, and the mobile layout (no wider than 390 px). Run it after any UI change. The in-memory database does **not** enforce `firestore.rules`: after a rule change run `npm run test:rules` and `npm run test:emulator` too.

`?emulator` (localhost only) makes `js/db.js` use the emulators and count document reads in `window.__reads` the way Firestore bills them. `tests/emulator.e2e.mjs` seeds a centre the size of STC (15 courses, 420 weekly periods, 300 trainees, attendance since Sept 2025), signs in as admin, senior, instructor and principal, opens each page and prints its reads; it fails on any page error or denied read. The Firebase SDK is served from `node_modules/firebase` (same version as the CDN).

## Conventions
- Plain JS, no framework. Build DOM with `h(tag, attrs, ...children)`. Wrap async button actions in `busy(btn, fn)`. Re-render the current screen with `window.dispatchEvent(new HashChangeEvent('hashchange'))`.
- Keep user-visible text short and plain, because the users are teachers and work mostly on phones. Make sure everything works at 390 px wide.
- Every Firebase call goes through `js/db.js`.
