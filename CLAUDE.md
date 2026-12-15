# CLAUDE.md — STC Management app

Read this first. It holds everything decided while building this app, so a new session can continue without re-asking.

## What this is
A free web app for **STC**, a Lebanese TVET vocational training centre. The owner is a senior instructor in the Electrical section and also the app's administrator. It manages:
- the centre's **sections**, **courses** and the **weekly timetable**;
- a **live board** showing what every course and instructor is doing right now, with WhatsApp buttons;
- **trainee attendance** with the codes **P** (present), **S** (authorized absence) and **U** (unauthorized absence);
- **instructor attendance** through check-ins;
- **reports** (monthly and annual trainee attendance, instructor attendance, section summary), exported to Excel.

The interface is **English only**. Time is always **Asia/Beirut**.

- Live app: https://nabnmousa.github.io/electrical-dept-manager/
- Repository: `nabnmousa/electrical-dept-manager` (**public**, which free GitHub Pages requires)
- Firebase project: `stc-management-system` on the Spark (free) plan, Firestore location `nam5`

## Hard constraints
- **Everything must stay free.** Spark plan, so there are **no Cloud Functions** and no server code, and no paid services.
- **No build step.** The site is plain ES modules in `public/`. Firebase JS SDK 11.10.0 loads from `https://www.gstatic.com/firebasejs/11.10.0/...` and SheetJS 0.20.3 from `https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs` (SheetJS loads lazily, in `js/xl.js`).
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
| `js/xl.js` | lazy SheetJS loader, read workbook, `download()` an .xlsx |
| `js/app.js` | hash router (`#/board`, `#/today`, `#/courses`, `#/course/CODE`, `#/attendance/CODE/DATE[/PERIOD]`, `#/reports`, `#/people`, `#/admin`, `#/profile`, `#/join/EMAIL` when signed out) |
| `js/views/*.js` | one file per screen: auth (sign in, join, onboarding), board, today (My sessions + `weekGrid`), attendance, courses (course page, timetable editing, trainee import), people (invites, accounts, instructor phones), admin (sections, timetable import), reports, profile |

## Roles and permissions (enforced in `firestore.rules`)
- **admin**: the whole centre. The first account to sign up becomes admin through `meta/bootstrap`, which happens once.
- **senior**: manages one section (`users.sectionId`). Seniors can create and edit that section's courses and timetable, manage its trainees, edit attendance on any day, invite **instructors** only, and see reports.
- **instructor**: linked to a timetable name (`users.instructorId`). Instructors can see the trainees of courses they teach (`courses.instructorIds`), check in, and write attendance **only on the same Beirut day** (the UI also limits them to their own periods, from 10 minutes before the period starts).
- **Joining:** someone with no `users` doc needs an `invites/{lowercased email}` doc **and a verified email**. Their users doc must copy the invite's `role`, `sectionId` and `instructorId` exactly.
- **The app sends no invitation emails**, because Spark can't. After saving an invite, People shows a ready-made message (WhatsApp, email or copy) with a join link `…/#/join/<email>`. Firebase sends only its own verification and password-reset emails, which often land in Spam.
- Inviting an email that already has an account updates that account. An admin can't change their own role.

## Firestore data model
- `meta/bootstrap {adminUid}`; `meta/settings {periods:[{period,start,end}], rooms, trackingFrom, fileName, importedAt}`
- `users/{uid} {email(lowercase), name, role, sectionId, instructorId, phone}`
- `invites/{email} {email, name, role, sectionId, instructorId, phone, createdBy}`
- `sections/{id} {name, order, seniorEmail, seniorName}`. Default ids: electrical, mechanical-1, mechanical-2, civil, academic, paramedical, commercial
- `courses/{CODE} {code, name, level, sectionId, timetableSection, whatsappGroup (https://chat.whatsapp.com/...), slots:[{day 1=Mon, period, subject, instructorId, instructor, room}], instructorIds}`
- `instructors/{slug(name)} {name, timetableSection, sectionId, phone, placeholder}`. Placeholder means a vacant name such as "Mechanical X" or "SVTI MI"
- `trainees/{auto} {courseCode, name, code, phone, status: active|inactive}`
- `attendance/{CODE}_{YYYY-MM-DD} {courseCode, date, dayStart(Timestamp of Beirut midnight), daily:{traineeId:P|S|U}, periods:{"3":{traineeId:P|S|U|''}}, takenBy…, updatedBy…}`. `''` in a period means "same as the day". The subcollection `log/{auto} {courseCode, by, byName, at, detail}` is the edit history.
- `checkins/{YYYY-MM-DD}_{CODE}_{period} {date, dayStart, courseCode, period, instructorId, uid, status:P|S|U, at, markedBy?}`. P comes from the instructor's "Start session". Seniors and admins mark S or U from Reports.

**Rule gotchas.** List queries on `trainees`, `attendance` and `attendance/*/log` **must filter `courseCode ==`**, or the rules reject them. Attendance and check-in docs must have ids matching their fields, and `date` must equal `dateOf(dayStart)` (Beirut midnight plus 3 hours, read in UTC).

## Decisions already made with the owner
- **Attendance is taken once per day** in the **Day** column. It can be changed **per period** for a single period. Everyone defaults to P.
- Sections: Electrical, Mechanical 1, Mechanical 2, Civil, Academic, Paramedical, Commercial.
- **Electrical courses are EE, GE, GEI and Phv.** RAC is listed as "Electronics & Electrical" in the timetable file, but it stays **Unassigned** for the admin to place (`COURSE_SECTION_OVERRIDES`). Other courses take the section suggested by the file, which the admin confirms at import.
- Timetable: 15 courses, 420 weekly sessions, 7 periods (07:40–14:00, with a break after period 4), Monday to Thursday. The parser's session counts match the workbook's Index sheet exactly. Keep that check when you touch the parser.
- Instructor attendance counts only from `meta/settings.trackingFrom` (set at the first import; editable on the Admin page).
- Reports: Present % = P / days recorded. Rows with U ≥ 10 % are highlighted. The academic year runs September to August.

## Current state (December 2026)
- The app is deployed and working. The owner's account is the admin. Two staff invitations are waiting to be accepted. (The repository is public, so personal details belong in Firestore only, never here.)
- Not built yet (**next phase**): subject curriculum and hours; activities and exams with weights; marks out of 20 and the cumulative evaluation summary for each trainee and subject (the senior and the subject instructor both see them).
- Ideas mentioned but not built: broadcast messages to course groups, and email reports.

## Testing
```bash
npm install                     # installs xlsx (dev only)
npx playwright install chromium # once, if no Chrome is available
node tests/parse.test.mjs /path/to/STC_Timetable_2026-2027.xlsx   # parser check (file not in repo)
python3 tests/e2e.py /path/to/STC_Timetable_2026-2027.xlsx        # full click-through
```
`tests/e2e.py` serves the repository, opens `tests/harness.html` (an import map replaces `js/db.js` with the in-memory `tests/db-memory.js`), freezes the clock at Monday 14 Dec 2026 08:45 Beirut, and walks through these flows: admin bootstrap, timetable import, invites, the join link, senior trainee import, instructor check-in and attendance, senior edits and history, every report, and the mobile layout. Run it after any UI change. The in-memory database does **not** enforce `firestore.rules`, so review rule changes by hand.

## Conventions
- Plain JS, no framework. Build DOM with `h(tag, attrs, ...children)`. Wrap async button actions in `busy(btn, fn)`. Re-render the current screen with `window.dispatchEvent(new HashChangeEvent('hashchange'))`.
- Keep user-visible text short and plain, because the users are teachers and work mostly on phones. Make sure everything works at 390 px wide.
- Every Firebase call goes through `js/db.js`.
