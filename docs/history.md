# What was built, in order

- Built so far, in order (all merged to `main`, PRs #1 to #14):
  - **First version:** sections, courses, timetable import, live board, trainee attendance, instructor check-ins, reports, invitations with a join link.
  - **Second phase (PR #1):** schedules + Excel export, administrative staff role, adding instructors, seniors who teach, today's periods on the live board's Instructors tab, the Daily report (DSR).
  - **Third phase (PR #2, #3):** section-focused views for seniors, own/common instructors, Normal/Riot/OFF days, faster Daily report (draws the periods first, trainee lists cached 5 min in `traineesOf()`), up to 4 admins with double roles, Staff DSR grouped by instructor, timetables edited only in Schedules, admins managed from Profile.
  - **Fourth phase (PR #4, #7 to #10):** AI assistant (Gemini free tier), with reCAPTCHA Enterprise App Check, model choice and automatic fallback, and the Test App Check button. AI Logic is switched on in the Firebase console and App Check works.
  - **Account deletion (PR #5, #6):** delete any other account, or just one of its roles.
  - **Docs (PR #11):** CLAUDE.md and README brought up to date.
  - **Emulator tests (PR #12):** Firestore emulator tests, tighter `firestore.rules`, read counts per page.
  - **Admit without verification (PR #13):** see `docs/roles.md`.
  - **Own/common scope (PR #14):** seniors limited to their section + common courses view only, instructors to My sessions + their courses. Owner must paste `firestore.rules` after merge.
