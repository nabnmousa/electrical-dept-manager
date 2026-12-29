# Firestore data model

Read this before changing `js/db.js`, `firestore.rules`, or what a document holds.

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
