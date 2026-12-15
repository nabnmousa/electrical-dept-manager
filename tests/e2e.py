"""End-to-end click-through of the STC app against the in-memory database.
Run: python3 tests/e2e.py /path/to/STC_Timetable.xlsx  (serves the repo on :8765)"""
import http.server, threading, functools, sys, os
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if len(sys.argv) < 2:
    sys.exit('Usage: python3 tests/e2e.py /path/to/STC_Timetable_2026-2027.xlsx  (the timetable is not in the repo)')
TT = sys.argv[1]
SHOTS = '/tmp/shots'
SAMPLE = os.path.join(ROOT, 'tests', 'sample-trainees-EE.xlsx')
if not os.path.exists(SAMPLE):  # fake trainee list (never commit real names)
    import openpyxl
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'EE'
    ws.append(['Lebanese TVET - STC - Electronics TS1 2026-2027']); ws.append([])
    ws.append(['No.', 'Trainee ID', 'First Name', 'Last Name', 'Mobile'])
    for i, (f, l) in enumerate([('Ali','Haidar'),('Rami','Khoury'),('Hadi','Saleh'),('Maya','Darwish'),('Omar','Fakih'),('Nour','Hamdan')], 1):
        ws.append([i, f'EE{100+i}', f, l, f'03 12345{i}'])
    wb.save(SAMPLE)
os.makedirs(SHOTS, exist_ok=True)

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8765), functools.partial(Q, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()

errors = []
def step(msg): print('•', msg, flush=True)

with sync_playwright() as p:
    chrome = '/usr/bin/google-chrome'
    b = p.chromium.launch(executable_path=chrome, args=['--no-sandbox']) if os.path.exists(chrome) else p.chromium.launch()
    ctx = b.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
    # Monday 14 Dec 2026, 08:45 Beirut (UTC+2) -> period 2
    ctx.add_init_script("window.__NOW = '2026-12-14T06:45:00Z';")  # timetable imported 'today'
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
    pg.on('console', lambda m: errors.append(f'console.{m.type}: {m.text}') if m.type == 'error' else None)
    pg.on('dialog', lambda d: d.accept())
    pg.goto('http://127.0.0.1:8765/tests/harness.html')

    def shot(name): pg.screenshot(path=f'{SHOTS}/{name}.png', full_page=True)
    def signup(name, email):
        pg.click('text=First time? Create account')
        pg.fill('input[placeholder="Full name"]', name)
        pg.fill('input[type=email]', email)
        pg.fill('input[type=password]', 'secret123')
        pg.click('button:has-text("Create account")')
    def signout():
        pg.goto('http://127.0.0.1:8765/tests/harness.html#/profile')
        pg.click('button:has-text("Sign out")')
        pg.wait_for_selector('text=Sign in to continue')

    step('admin bootstrap')
    signup('Centre Admin', 'admin@stc.test')
    pg.click('text=Become administrator')
    pg.wait_for_selector('text=Live board')

    step('create sections + import timetable')
    pg.click('nav >> text=Admin')
    pg.click('button:has-text("standard section")')
    pg.wait_for_selector('text=Mechanical 2')
    pg.set_input_files('input[type=file]', TT)
    pg.wait_for_selector('button:has-text("Import 15 courses")')
    shot('01-import-preview')
    # RAC should be unassigned, EE electrical
    rac_sel = pg.locator('tr:has(b:text-is("RAC")) select').input_value()
    ee_sel = pg.locator('tr:has(b:text-is("EE")) select').input_value()
    assert rac_sel == '' and ee_sel == 'electrical', (rac_sel, ee_sel)
    pg.click('button:has-text("Import 15 courses")')
    pg.wait_for_selector('text=Last import')
    n_courses = pg.evaluate("[...window.__store.keys()].filter(k=>k.startsWith('courses/')).length")
    assert n_courses == 15, n_courses

    step('live board')
    pg.click('nav >> text=Live board')
    pg.wait_for_selector('.card.course')
    shot('02-board-admin')
    ee = pg.locator('.card.course', has_text='Electronics').first
    assert 'Starting' in ee.inner_text() or 'Not started' in ee.inner_text(), ee.inner_text()
    assert 'Issa' in ee.inner_text(), ee.inner_text()

    step('invite senior (electrical) + instructor Issa')
    pg.click('nav >> text=Admin')
    pg.locator('.item', has_text='Electrical').locator('button:has-text("Assign senior")').click()
    pg.fill('.modal input[type=email]', 'senior@stc.test')
    pg.locator('.modal label:has-text("Full name") input').fill('Nabil Senior')
    pg.locator('.modal label:has-text("Role") select').select_option('senior')
    pg.locator('.modal label:has-text("Name in the timetable") select').select_option('nabil')
    pg.click('.modal button:has-text("Send invitation")')
    pg.wait_for_selector('.modal >> text=Send the invitation to Nabil Senior')
    msg = pg.locator('.modal textarea').input_value()
    assert '#/join/senior%40stc.test' in msg and 'senior instructor (Electrical)' in msg, msg
    pg.click('.modal button[aria-label=Close]')
    pg.wait_for_selector('text=Senior: Nabil Senior')

    pg.click('nav >> text=People')
    pg.locator('tr:has(td:text-is("Issa"))').locator('button:has-text("Invite")').click()
    pg.fill('.modal input[type=email]', 'issa@stc.test')
    pg.locator('.modal label:has-text("Phone") input').fill('03 111222')
    pg.click('.modal button:has-text("Send invitation")')
    pg.wait_for_selector('.modal a.wa')
    assert pg.locator('.modal a.wa').get_attribute('href').startswith('https://wa.me/9613111222?text=')
    pg.click('.modal button[aria-label=Close]')
    pg.wait_for_selector('text=invited: issa@stc.test')
    # inviting an email that already has an account updates it instead
    pg.click('button:has-text("+ Invite someone")')
    pg.fill('.modal input[type=email]', 'Admin@stc.test')
    pg.locator('.modal label:has-text("Section") select').select_option('electrical')
    pg.locator('.modal label:has-text("Name in the timetable") select').select_option('nabil')
    pg.click('.modal button:has-text("Send invitation")')
    pg.wait_for_selector('text=already had an account')
    me = pg.evaluate("JSON.parse(JSON.stringify(window.__store.get('users/u_admin_stc_test')))")
    assert me['role'] == 'admin' and me['sectionId'] == 'electrical' and me['instructorId'] == 'nabil', me
    assert pg.evaluate("window.__store.has('invites/admin@stc.test')") is False
    shot('03-people-admin')
    signout()

    step('senior joins, imports trainees, sets WhatsApp group')
    signup('Nabil', 'senior@stc.test')
    pg.wait_for_selector('text=verification link')
    pg.click('text=I opened the link')
    pg.wait_for_selector('text=Live board')
    assert 'Senior instructor' in pg.inner_text('header')
    pg.goto('http://127.0.0.1:8765/tests/harness.html#/course/EE')
    pg.click('button:has-text("Import from Excel")')
    pg.set_input_files('.modal input[type=file]', os.path.join(ROOT, 'tests/sample-trainees-EE.xlsx'))
    pg.wait_for_selector('.modal >> text=6 trainee(s) found')
    shot('04-trainee-import')
    pg.click('.modal button:has-text("Import")')
    pg.wait_for_selector('text=6 active trainee(s)')
    assert pg.locator('td:text-is("Ali Haidar")').count() == 1
    assert pg.locator('td:text-is("EE101")').count() == 1, 'trainee code column'
    pg.click('button:has-text("Edit course")')
    pg.locator('.modal label:has-text("WhatsApp group") input').fill('https://chat.whatsapp.com/AbCdEf123')
    pg.click('.modal button:has-text("Save")')
    pg.wait_for_selector('a:has-text("WhatsApp group")')
    shot('05-course-EE')
    # senior should not be able to change section
    pg.click('button:has-text("Edit course")')
    assert pg.locator('.modal label:has-text("Section") select').is_disabled()
    pg.click('.modal button[aria-label=Close]')
    signout()

    step('instructor Issa: join link, start session + attendance')
    pg.evaluate("location.hash = '#/join/issa%40stc.test'; window.__setUser(null)")
    pg.wait_for_selector('text=Choose a password')
    assert pg.locator('input[type=email]').input_value() == 'issa@stc.test'
    pg.fill('input[placeholder="Full name"]', 'Issa')
    pg.fill('input[type=password]', 'secret123')
    pg.click('button:has-text("Create account")')
    pg.click('text=I opened the link')
    pg.wait_for_selector('nav >> text=My sessions')
    pg.click('nav >> text=My sessions')
    pg.wait_for_selector('text=Start session')
    shot('06-my-sessions')
    item = pg.locator('.item', has_text='P2').first
    assert 'EE' in item.inner_text(), item.inner_text()
    item.locator('button:has-text("Start session")').click()
    pg.wait_for_selector('text=Checked in ✓')
    item.locator('a:has-text("Attendance")').click()
    pg.wait_for_selector('table.att')
    row = pg.locator('table.att tr', has_text='Rami Khoury')
    row.locator('td').nth(2).locator('button').click()   # Day P -> S
    row.locator('td').nth(2).locator('button').click()   # S -> U
    maya = pg.locator('table.att tr', has_text='Maya Darwish')
    maya.locator('td').nth(2).locator('button').click()  # P -> S
    # per-period override for Hadi in P2 (column index 3 + (2-1))
    hadi = pg.locator('table.att tr', has_text='Hadi Saleh')
    hadi.locator('td.focus button').click()  # inherit -> P
    hadi.locator('td.focus button').click()  # P -> S
    hadi.locator('td.focus button').click()  # S -> U
    # P1 column (not Issa's period) must be locked
    assert hadi.locator('td').nth(3).locator('button').is_disabled()
    shot('07-attendance')
    pg.click('button:has-text("Save attendance")')
    pg.wait_for_selector('text=Saved by Issa')
    att = pg.evaluate("JSON.parse(JSON.stringify(window.__store.get('attendance/EE_2026-12-14')))")
    tid = {r['name']: r['id'] for r in pg.evaluate("[...window.__store.entries()].filter(([k])=>k.startsWith('trainees/')).map(([k,v])=>({id:k.split('/')[1],name:v.name}))")}
    assert att['daily'][tid['Rami Khoury']] == 'U' and att['daily'][tid['Maya Darwish']] == 'S' and att['daily'][tid['Ali Haidar']] == 'P', att['daily']
    assert att['periods']['2'][tid['Hadi Saleh']] == 'U', att.get('periods')
    pg.click('nav >> text=Live board')
    pg.wait_for_selector('.card.course')
    ee = pg.locator('.card.course', has_text='Electronics').first
    assert 'In session' in ee.inner_text(), ee.inner_text()
    assert ee.locator('a:has-text("Course group")').get_attribute('href') == 'https://chat.whatsapp.com/AbCdEf123'
    pg.click('.tabs >> text=Instructors')
    shot('08-board-instructors')
    assert pg.locator('.item', has_text='Issa').locator('a.wa').get_attribute('href').startswith('https://wa.me/9613111222')
    signout()

    step('senior edits attendance next day & runs reports')
    pg.click('text=I already have an account') if pg.locator('text=I already have an account').count() else None
    pg.fill('input[type=email]', 'senior@stc.test'); pg.fill('input[type=password]', 'secret123')
    pg.click('button:has-text("Sign in")')
    pg.wait_for_selector('nav >> text=Reports')
    pg.goto('http://127.0.0.1:8765/tests/harness.html#/attendance/EE/2026-12-14')
    pg.wait_for_selector('text=Edit history')
    pg.locator('table.att tr', has_text='Rami Khoury').locator('td').nth(2).locator('button').click()  # U -> P
    pg.click('button:has-text("Save changes")')
    pg.wait_for_selector('text=Saved by Nabil Senior')
    pg.click('button:has-text("Edit history")')
    pg.wait_for_selector('.modal >> text=Rami Khoury → P')
    pg.click('.modal button[aria-label=Close]')
    pg.click('nav >> text=Reports')
    pg.click('button:has-text("Show")')
    pg.wait_for_selector('text=attendance 2026-12')
    shot('09-report-monthly')
    with pg.expect_download() as d:
        pg.click('button:has-text("Download Excel")')
    d.value.save_as('/tmp/shots/monthly.xlsx')
    pg.click('.tabs >> text=Instructor attendance')
    pg.click('button:has-text("Show")')
    pg.wait_for_selector('text=Instructor attendance 2026-12')
    shot('10-report-instructors')
    pg.click('.tabs >> text=Annual attendance')
    pg.click('button:has-text("Show")')
    pg.wait_for_selector('text=annual attendance 2026–2027')
    pg.click('.tabs >> text=Section summary')
    pg.click('button:has-text("Show")')
    pg.wait_for_selector('text=Attendance summary 2026-12')
    shot('11-report-summary')

    step('mobile view')
    pg.set_viewport_size({'width': 390, 'height': 844})
    pg.click('nav >> text=Live board')
    pg.click('.tabs >> text=Courses')
    pg.wait_for_selector('.card.course')
    shot('12-mobile-board')
    b.close()

srv.shutdown()
real = [e for e in errors if 'favicon' not in e]
print('\nERRORS:' if real else '\nNo console/page errors.')
for e in real: print('  ', e)
print('PASS')
