// ---- Firebase project (safe to publish: access is controlled by firestore.rules) ----
export const firebaseConfig = {
  apiKey: 'AIzaSyDBKoy5Uza1mHJ363euI27yyw0MgtPHaLo',
  authDomain: 'stc-management-system.firebaseapp.com',
  projectId: 'stc-management-system',
  storageBucket: 'stc-management-system.firebasestorage.app',
  messagingSenderId: '230456442474',
  appId: '1:230456442474:web:af33e0871422558adb1413',
};

export const APP_NAME = 'STC Management';
export const CENTRE_NAME = 'SIBLIN TRAINING CENTER'; // printed on the daily situation report
export const TIME_ZONE = 'Asia/Beirut';
export const COUNTRY_CODE = '961'; // used to build WhatsApp links from local numbers

// Sections the admin can create in one click.
export const DEFAULT_SECTIONS = [
  { id: 'electrical', name: 'Electrical' },
  { id: 'mechanical-1', name: 'Mechanical 1' },
  { id: 'mechanical-2', name: 'Mechanical 2' },
  { id: 'civil', name: 'Civil' },
  { id: 'academic', name: 'Academic' },
  { id: 'paramedical', name: 'Paramedical' },
  { id: 'commercial', name: 'Commercial' },
];

// Section suggestions that differ from the timetable file (admin can still change them).
// RAC is listed under "Electronics & Electrical" in the file but is left for the admin to place.
export const COURSE_SECTION_OVERRIDES = { RAC: '' };

// An instructor may open a session this many minutes before it starts.
export const EARLY_MINUTES = 10;
// A session with no check-in this many minutes after its start shows as late.
export const LATE_MINUTES = 10;

export const CODES = {
  P: { label: 'Present', short: 'P' },
  S: { label: 'Authorized absence', short: 'S' },
  U: { label: 'Unauthorized absence', short: 'U' },
};

// Administrative staff (accounts with role "staff"). They can see the whole centre but not change it.
export const STAFF_TITLES = ['Principal', 'Admin officer', 'Registrar', 'Student counselor', 'Secretary', 'Clerk'];

// ExcelJS writes styled workbooks (borders, merged cells) for the daily report and timetables.
// Loaded only when someone downloads one.
export const EXCELJS_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';

// At most this many administrator accounts. An admin can also lead a section and/or hold a staff title.
export const MAX_ADMINS = 4;

// AI assistant: Gemini models offered on the Admin page (Gemini Developer API, no billing needed;
// see https://firebase.google.com/docs/ai-logic/models). If the chosen model is busy, out of quota or
// retired, the assistant tries the next ones in AI_FALLBACK_MODELS.
export const AI_MODELS = [
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (recommended)' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (newest; very small free quota)' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (fastest, largest free quota)' },
];
export const AI_DEFAULT_MODEL = 'gemini-3.8-flash';
export const AI_FALLBACK_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];

// Firebase App Check for AI Logic. The site key is public (it is sent to every browser anyway).
// 'enterprise' = reCAPTCHA Enterprise (Google Cloud "Fraud Defense"), 'v3' = reCAPTCHA v3, 'off' = none.
export const APP_CHECK_DEFAULT = { provider: 'enterprise', key: '6LclUEkuAAAAAJbhSI6tKWlp0NlFI90dfdop613Z' };
