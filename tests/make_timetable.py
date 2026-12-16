"""Builds a FAKE timetable workbook in the same layout as the STC timetable (sheets "Courses" and "Index").
The real workbook holds staff names, so it is never committed; tests use this one when no file is given.
Run: python3 tests/make_timetable.py /tmp/fake-timetable.xlsx"""
import sys
import openpyxl

PERIODS = [('1', '07:40 - 08:30'), ('2', '08:30 - 09:20'), ('3', '09:20 - 10:10'), ('4', '10:10 - 11:00'),
           ('Break', '11:00 - 11:20'), ('5', '11:20 - 12:10'), ('6', '12:10 - 13:05'), ('7', '13:05 - 14:00')]
DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday']
# code, name, level, section in file
COURSES = [
    ('EE', 'Electronics', 'TS', 'Electronics & Electrical'),
    ('GE', 'General Electricity', 'BT', 'Electronics & Electrical'),
    ('GEI', 'Industrial Electricity', 'BT', 'Electronics & Electrical'),
    ('Phv', 'Photovoltaic Systems', 'CBT', 'Electronics & Electrical'),
    ('RAC', 'Refrigeration & Air Conditioning', 'BT', 'Electronics & Electrical'),
    ('AM', 'Auto Mechanics', 'BT', 'Mechanics I'),
    ('WD', 'Welding', 'BT', 'Mechanics I'),
    ('MT', 'Machine Tools', 'TS', 'Mechanics II'),
    ('HV', 'Heavy Vehicles', 'BT', 'Mechanics II'),
    ('CD', 'Civil Drafting', 'TS', 'Civil'),
    ('SV', 'Surveying', 'BT', 'Civil'),
    ('NA', 'Nursing Assistant', 'TS', 'Paramedical'),
    ('LT', 'Lab Technician', 'TS', 'Paramedical'),
    ('ACC', 'Accounting', 'TS', 'Commercial'),
    ('OM', 'Office Management', 'BT', 'Commercial'),
]
SUBJECTS = ['Workshop', 'Theory', 'Mathematics', 'English', 'Drawing', 'Safety', 'Computer']
# instructor pool per course (first two are special for the tests)
TEACHERS = {'EE': ['Issa', 'Nabil'], 'GE': ['Nabil', 'Electric X', 'Teacher AM A'], 'GEI': ['Karim', 'Issa'], 'Phv': ['Karim', 'Nabil']}

# Section of each instructor in the Index sheet ("Teacher AM A" belongs to Mechanics I but also teaches GE)
HOME = {'Teacher AM A': 'Mechanics I'}

def teacher_for(code, i):
    pool = TEACHERS.get(code) or [f'Teacher {code} A', f'Teacher {code} B']
    return pool[i % len(pool)]

def build(path):
    wb = openpyxl.Workbook()
    ws = wb.active; ws.title = 'Courses'
    seen = {}
    n_slots = 0
    for ci, (code, name, level, sec) in enumerate(COURSES):
        ws.append(['Course :', f'{name}  ({code})  -  {level}', None, None, None, None, None, None, 'Section :', sec])
        header = [None, 'Period']; times = [None, None]
        for p, t in PERIODS:
            header += [p, None]; times += [t, None]
        ws.append(header); ws.append(times)
        for di, day in enumerate(DAYS):
            subj = [day, None]; det = [None, None]
            for pi, (p, _) in enumerate(PERIODS):
                if p == 'Break':
                    subj += [None, None]; det += [None, None]; continue
                k = di * 7 + pi
                t = teacher_for(code, k)
                if code == 'EE' and day == 'Monday':  # the tests run on Monday: P1 Nabil, P2 Issa
                    t = {'1': 'Nabil', '2': 'Issa'}.get(p, t)
                subj += [SUBJECTS[(k + ci) % len(SUBJECTS)], None]
                det += [t, f'R{ci + 1:02d}']
                seen.setdefault(t, [sec, 0])[1] += 1
                n_slots += 1
            ws.append(subj); ws.append(det)
        ws.append([])
    idx = wb.create_sheet('Index')
    idx.append(['No.', 'Instructor', 'Section', 'Sessions'])
    for i, (t, (sec, n)) in enumerate(sorted(seen.items()), 1):
        idx.append([i, t, HOME.get(t, sec), n])
    wb.save(path)
    return n_slots

if __name__ == '__main__':
    print(build(sys.argv[1] if len(sys.argv) > 1 else '/tmp/fake-timetable.xlsx'), 'sessions')
