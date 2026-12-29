# STC Management

A free web app for the STC vocational training centre. It covers sections, the weekly timetable, a live board of every course and instructor (with WhatsApp buttons), trainee attendance (P / S / U), instructor check-ins, and monthly and annual reports exported to Excel.

**App:** https://nabnmousa.github.io/electrical-dept-manager/

It runs on free services only:
- **Firebase** (Spark plan, project `stc-management-system`): sign-in and the database.
- **GitHub Pages**: the website, published automatically from the `public/` folder on every push to `main`.

There's no server and nothing to build. Firebase, SheetJS and ExcelJS (Excel files) load from public CDNs.

## Security
- Every read and write is checked by `firestore.rules`. If you change that file, paste it into Firebase console → Firestore Database → Rules and click **Publish**.
- The Firebase settings in `public/js/config.js` are not secret: they only identify the project. The rules decide who can see what.
- The first account to sign up becomes administrator. Everyone else needs an invitation and a verified email.

## Daily use

| Who | What they do |
|---|---|
| **Admin** | **Admin page:** create the 7 sections, import the STC timetable (.xlsx), assign a senior instructor to each section, set the date instructor attendance counts from, the daily report's email, and the AI assistant's model and App Check.<br>**Profile:** up to 4 administrators. An administrator can also lead a section and hold a title (e.g. Principal).<br>**People:** invite anyone, and delete an account (or only one of its roles) after a warning. |
| **Senior instructor** | **People page:** invite instructors and add their WhatsApp numbers.<br>**Course page:** import trainees from Excel and paste the course's WhatsApp group link.<br>**Schedules:** edit the weekly timetable (tap a cell).<br>A senior sees only their own section's courses, schedules, reports and daily report.<br>Edit any attendance at any time; every edit is kept in *Edit history*.<br>**Reports:** monthly and annual trainee attendance, instructor attendance, section summary, all downloadable as Excel. |
| **Senior instructor (daily)** | **Daily report:** every period counts as completed; mark the ones an instructor missed as S or U, with the replacement and a remark. Check today's absent trainees and set yesterday's absences to S or U. Set the day's situation: **Normal**, **Riot** (every absence counts as authorized) or **OFF** (the day is not counted). Then **Download Excel** or **Send report** (one file with the Staff DSR and Trainees DSR sheets). A senior who also teaches is linked to their timetable name and uses *My sessions* like any instructor. |
| **Assistant (AI)** | Admin, seniors and staff can ask questions in plain words: attendance statistics, who has the most absences, who is free to replace an absent instructor, which rooms are free, a short report for the principal. Tables can be downloaded to Excel. It uses Google Gemini's free tier; names are replaced by codes before anything is sent. The admin switches it on once in the Firebase console (Admin page → AI assistant explains how). |
| **Administrative staff** | Principal, admin officer, registrar, student counselor, secretary or clerk, invited by the admin. They see the live board, schedules, every section's daily report and the reports, without changing anything. |
| **Instructor** | **My sessions:** press **Start session** at the start of each period. This records the instructor's own attendance and shows "In session" on the live board.<br>**Attendance:** every trainee starts as P; tap the ones who are S or U and save. The *Day* column is the daily attendance. A period column changes the status for that period only. Instructors can edit from 10 minutes before their period until the end of the day. |
| **Everyone** | **Live board:** what every course is doing right now (subject, room, instructor, and whether the session started).<br>The **Instructors** tab shows each instructor's status and all their periods today.<br>**Schedules:** the weekly timetable of any instructor, course or room, with **Download Excel** for one or all of them, and **Print**.<br>Green buttons open WhatsApp to the instructor or to the course group. |

**Inviting people.** An invited person opens the app and chooses *First time? Create account* with **the same email**. Then they click the verification link they receive by email (check the spam folder).

**Phone install.** Open the app in Chrome or Safari, then choose *Add to Home screen* from the browser menu.

### Attendance codes
- **P**: present
- **S**: authorized absence
- **U**: unauthorized absence

## Free-plan limits
The Firebase Spark plan allows 50,000 reads and 20,000 writes per day. Opening the app costs about 60 reads, and one day of attendance for a course is 1 write, so a whole centre stays far below the limits.

## Files
```
public/                 the website
  index.html, css/, js/ app code (plain JavaScript modules, no build step)
  js/config.js          Firebase project settings, sections, timing rules
  js/timetable.js       reads the STC timetable workbook
  js/views/             one file per screen
tests/                  automated tests (see docs/testing.md)
docs/                   roles, data model, decisions, testing, history
firestore.rules         database security rules
.github/workflows/      automatic deploy to GitHub Pages
```

## Next phase
- A **Forms** tab, for forms submitted to other staff members.
- Then subject progress tracking against the syllabi.
- Later (postponed): grading, with subject hours, activities and exams with weights, and marks out of 20.

CLAUDE.md is the short technical guide. The details and every decision made so far are in `docs/`.
