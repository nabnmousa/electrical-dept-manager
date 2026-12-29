# CLAUDE.md — STC Management app

Read this first. It holds the essentials; the details and every decision made so far are in `docs/`, so a new session can continue without re-asking.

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

## Where the details are
Read the matching file before working on its area. Record new decisions there, and keep this file short.

| File | Read it when you touch |
|---|---|
| `docs/roles.md` | roles, own vs common instructors, invitations, Admit, accounts |
| `docs/data-model.md` | `js/db.js`, `firestore.rules`, any Firestore document or query |
| `docs/decisions.md` | attendance, Daily report (DSR), Riot/OFF days, schedules, administrators, reports, AI assistant and App Check |
| `docs/testing.md` | the tests themselves, or to see what they cover |
| `docs/history.md` | background: what was built in which PR |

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

## Rules that are easy to break
- **Roles** are admin, senior, staff and instructor, enforced in `firestore.rules`. A senior changes only their own section and sees common courses view only. An instructor sees only their sessions and courses, and writes attendance only on the same Beirut day. Staff only read.
- **List queries** on `trainees`, `attendance` and `attendance/*/log` must filter `courseCode ==` (except for admins), or the rules reject them.
- **Attendance is taken once per day**, and can be changed per period. Everyone defaults to P. Riot and OFF days are applied when reports count; the attendance records are not changed.
- **Timetables are edited only on the Schedules page.** Course pages show them read only.
- **AI assistant: never send a name to Gemini.** Instructors go as `I<n>`, trainees as `T<n>`. Keep App Check **enforced**: the owner does not want the "Unenforced" route.
- The app can't send email (Spark). Reports go through the phone's share sheet or `mailto:`, and invitations through a message the inviter sends.

## Current state (29 December 2026)
- The app is deployed and working, with PRs #1 to #14 merged. The owner's account is the admin.
- PRs #12 to #14 changed `firestore.rules`. If a permission error looks wrong, first ask the owner whether the latest rules were pasted into the Firebase console.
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
Run `tests/e2e.py` after any UI change. Its in-memory database does **not** enforce `firestore.rules`, so after a rule change also run `npm run test:rules` and `npm run test:emulator`.

## Conventions
- Plain JS, no framework. Build DOM with `h(tag, attrs, ...children)`. Wrap async button actions in `busy(btn, fn)`. Re-render the current screen with `window.dispatchEvent(new HashChangeEvent('hashchange'))`.
- Keep user-visible text short and plain, because the users are teachers and work mostly on phones. Make sure everything works at 390 px wide.
- Every Firebase call goes through `js/db.js`.
