"""End-to-end click-through of the STC app against the in-memory database.
Run: python3 tests/e2e.py [/path/to/STC_Timetable.xlsx]  (serves the repo on :8765)
Without a file it builds a fake timetable with tests/make_timetable.py (the real one is not in the repo)."""
import http.server, threading, functools, sys, os, json
import openpyxl
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tests'))
if len(sys.argv) > 1:
    TT = sys.argv[1]
else:
    import make_timetable
    TT = '/tmp/fake-timetable.xlsx'
    make_timetable.build(TT)
EXCELJS = os.path.join(ROOT, 'node_modules', 'exceljs', 'dist', 'exceljs.min.js')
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
    # ExcelJS comes from the CDN in the app; serve the npm copy instead.
    ctx.route('https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js', lambda r: r.fulfill(path=EXCELJS, content_type='application/javascript'))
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

    step('admin adds a new instructor and invites a principal (staff)')
    pg.click('button:has-text("+ Add instructor")')
    pg.locator('.modal label:has-text("Name") input').fill('Rana New')
    pg.locator('.modal label:has-text("Section") select').select_option('electrical')
    pg.click('.modal button:has-text("Save")')
    pg.wait_for_selector('td:text-is("Rana New")')
    rana = pg.evaluate("JSON.parse(JSON.stringify(window.__store.get('instructors/rana-new')))")
    assert rana['sectionId'] == 'electrical' and rana['placeholder'] is False, rana
    pg.click('button:has-text("+ Invite someone")')
    pg.fill('.modal input[type=email]', 'principal@stc.test')
    pg.locator('.modal label:has-text("Full name") input').fill('Head Principal')
    pg.locator('.modal label:has-text("Role") select').select_option('staff')
    assert pg.locator('.modal label:has-text("Job title")').is_visible()
    pg.locator('.modal label:has-text("Job title") select').select_option('Principal')
    pg.locator('.modal label:has-text("Section") select').select_option('')
    pg.click('.modal button:has-text("Send invitation")')
    pg.wait_for_selector('.modal >> text=Send the invitation to Head Principal')
    assert 'as principal' in pg.locator('.modal textarea').input_value()
    pg.click('.modal button[aria-label=Close]')
    inv = pg.evaluate("JSON.parse(JSON.stringify(window.__store.get('invites/principal@stc.test')))")
    assert inv['role'] == 'staff' and inv['staffTitle'] == 'Principal', inv
    # up to four admins; an admin can also lead a section and hold a title (double role)
    def invite_admin(email, title='', section=''):
        pg.click('button:has-text("+ Invite someone")')
        pg.fill('.modal input[type=email]', email)
        pg.locator('.modal label:has-text("Full name") input').fill(email.split('@')[0])
        pg.locator('.modal label:has-text("Role") select').select_option('admin')
        pg.locator('.modal label:has-text("Job title") select').select_option(title)
        pg.locator('.modal label:has-text("Section") select').select_option(section)
        pg.click('.modal button:has-text("Send invitation")')
    invite_admin('admin2@stc.test', 'Principal', 'civil')
    pg.wait_for_selector('.modal >> text=Send the invitation to admin2')
    pg.click('.modal button[aria-label=Close]')
    a2 = pg.evaluate("JSON.parse(JSON.stringify(window.__store.get('invites/admin2@stc.test')))")
    assert a2['role'] == 'admin' and a2['staffTitle'] == 'Principal' and a2['sectionId'] == 'civil', a2
    assert pg.evaluate("window.__store.get('sections/civil').seniorEmail") == 'admin2@stc.test'
    for e in ['admin3@stc.test', 'admin4@stc.test']:
        invite_admin(e)
        pg.wait_for_selector(f'.modal >> text=Send the invitation to {e.split("@")[0]}')
        pg.click('.modal button[aria-label=Close]')
    invite_admin('admin5@stc.test')
    pg.wait_for_selector('text=There can be at most 4 administrators.')
    pg.click('.modal button[aria-label=Close]')
    assert pg.evaluate("window.__store.has('invites/admin5@stc.test')") is False
    # Profile: the administrators list, and my own second role
    pg.click('nav >> text=Profile')
    pg.wait_for_selector('h3:has-text("Administrators (4 of 4)")')
    assert pg.locator('button:has-text("+ Add administrator")').count() == 0
    pg.click('button:has-text("My second role")')
    pg.locator('.modal label:has-text("Job title") select').select_option('Registrar')
    pg.click('.modal button:has-text("Save")')
    pg.wait_for_selector('.who >> text=Registrar')
    assert pg.evaluate("window.__store.get('users/u_admin_stc_test').staffTitle") == 'Registrar'
    assert pg.locator('.item:has-text("(you)") button:has-text("Delete")').count() == 0, 'cannot delete yourself'
    # delete administrators: cancel an invitation, demote one, remove another completely
    pg.locator('.item:has-text("admin4@stc.test") button:has-text("Cancel")').click()
    pg.wait_for_selector('h3:has-text("Administrators (3 of 4)")')
    assert pg.evaluate("window.__store.has('invites/admin4@stc.test')") is False
    pg.evaluate("""() => {
      window.__store.set('users/u_x1', { email: 'x1@stc.test', name: 'X One', role: 'admin', sectionId: 'academic', staffTitle: 'Registrar', instructorId: '' });
      window.__store.set('users/u_x2', { email: 'x2@stc.test', name: 'X Two', role: 'admin', sectionId: '', staffTitle: '', instructorId: '' });
      const s = window.__store.get('sections/academic'); window.__store.set('sections/academic', { ...s, seniorEmail: 'x2@stc.test', seniorName: 'X Two' });
    }""")
    pg.click('nav >> text=People'); pg.click('nav >> text=Profile')
    pg.wait_for_selector('.item:has-text("X One")')
    # an account with several roles: remove one role at a time, or the whole account
    pg.locator('.item:has-text("X One") button:has-text("Delete")').click()
    pg.wait_for_selector('.modal >> text=has 3 roles')
    pg.click('.modal button:has-text("Remove Registrar")')
    pg.wait_for_selector('text=X One is now: Admin · Senior Academic.')
    assert pg.evaluate("window.__store.get('users/u_x1').role") == 'admin'
    assert pg.evaluate("window.__store.get('users/u_x1').staffTitle") == ''
    pg.locator('.item:has-text("X One") button:has-text("Delete")').click()
    pg.wait_for_selector('.modal >> text=has 2 roles')
    pg.click('.modal button:has-text("Remove Administrator")')
    pg.wait_for_selector('text=X One is now: Senior of Academic.')
    x1 = pg.evaluate("JSON.parse(JSON.stringify(window.__store.get('users/u_x1')))")
    assert x1['role'] == 'senior' and x1['staffTitle'] == '' and x1['sectionId'] == 'academic', x1
    # a single role goes straight to the warning
    pg.locator('.item:has-text("X Two") button:has-text("Delete")').click()
    pg.wait_for_selector('.modal .warnbox:has-text("This is an administrator account.")')
    pg.wait_for_selector('.modal >> text=Academic will have no senior instructor.')
    pg.click('.modal button:has-text("Delete account")')
    pg.wait_for_selector('text=X Two was deleted.')
    assert pg.evaluate("window.__store.has('users/u_x2')") is False
    assert pg.evaluate("window.__store.get('sections/academic').seniorEmail") == ''
    pg.wait_for_selector('h3:has-text("Administrators (3 of 4)")')
    assert pg.locator('button:has-text("+ Add administrator")').count() == 1
    # People: any account (not your own) has Delete, behind a warning; Cancel keeps it
    pg.evaluate("window.__store.set('users/u_x3', { email: 'x3@stc.test', name: 'X Three', role: 'staff', sectionId: '', staffTitle: 'Clerk', instructorId: '' })")
    pg.click('nav >> text=People')
    pg.wait_for_selector('.item:has-text("X Three")')
    assert pg.locator('.item:has-text("admin@stc.test") button:has-text("Delete")').count() == 0
    pg.locator('.item:has-text("X Three") button:has-text("Delete")').click()
    pg.wait_for_selector('.modal >> text=They lose access to the app at once.')
    pg.click('.modal button:has-text("Cancel")')
    assert pg.evaluate("window.__store.has('users/u_x3')") is True
    pg.locator('.item:has-text("X Three") button:has-text("Delete")').click()
    pg.click('.modal button:has-text("Delete account")')
    pg.wait_for_selector('text=X Three was deleted.')
    assert pg.evaluate("window.__store.has('users/u_x3')") is False
    # give the new instructor a period from the course page
    pg.goto('http://127.0.0.1:8765/tests/harness.html#/course/GE')
    pg.wait_for_selector('table.tt')
    assert pg.locator('table.tt td.clickable').count() == 0, 'course page timetable is read only'
    pg.click('a:has-text("Edit in Schedules")')
    pg.wait_for_selector('h3:has-text("GE – General Electricity")')
    pg.locator('table.tt tbody tr').nth(4 - 1).locator('td').nth(6).click()  # Thursday P7
    pg.locator('.modal label:has-text("Instructor") select').select_option('rana-new')
    pg.click('.modal button:has-text("Save")')
    pg.wait_for_selector('table.tt')
    assert 'rana-new' in pg.evaluate("window.__store.get('courses/GE').instructorIds")

    step('admin: AI assistant settings')
    pg.click('nav >> text=Admin')
    msel = pg.locator('label:has-text("Gemini model") select')
    assert msel.input_value() == 'gemini-3.8-flash', 'new default model'
    assert pg.locator('label:has-text("App Check") select').input_value() == 'enterprise'
    assert pg.locator('label:has-text("Site key") input').input_value().startswith('6L')
    assert pg.locator('label:has-text("Model id")').is_hidden()
    msel.select_option('')
    pg.locator('label:has-text("Model id") input').fill('gemini-test-model')
    pg.locator('label:has-text("Gemini model")').locator('xpath=..').locator('button:has-text("Save")').click()
    pg.wait_for_selector('text=Saved.')
    st = pg.evaluate("JSON.parse(JSON.stringify(window.__store.get('meta/settings')))")
    assert st['aiModel'] == 'gemini-test-model' and st['aiModelChosen'] is True and st['appCheckProvider'] == 'enterprise', st
    pg.click('button:has-text("Test App Check")')
    pg.wait_for_selector('text=App Check works')
    msel.select_option('gemini-3.8-flash')
    pg.locator('label:has-text("Gemini model")').locator('xpath=..').locator('button:has-text("Save")').click()
    pg.wait_for_function("window.__store.get('meta/settings').aiModel === 'gemini-3.8-flash'")

    step('schedules: instructor grid + Excel export')
    pg.click('nav >> text=Schedules')
    pg.wait_for_selector('h2:text("Schedules")')
    pg.click('.tabs >> text=Instructors')
    pg.locator('label:has-text("Instructor") select').select_option('issa')
    pg.wait_for_selector('h3:has-text("Issa")')
    assert pg.locator('table.tt td.filled').count() > 5
    shot('03b-schedules')
    with pg.expect_download() as d:
        pg.click('button:has-text("Download Excel")')
    d.value.save_as('/tmp/shots/schedule-issa.xlsx')
    wb = openpyxl.load_workbook('/tmp/shots/schedule-issa.xlsx')
    ws = wb.worksheets[0]
    assert 'Issa' in ws['A2'].value and ws['A6'].value == 'Monday', (ws['A2'].value, ws['A6'].value)
    assert 'EE' in (ws['C6'].value or ''), ws['C6'].value  # Monday P2
    with pg.expect_download() as d:
        pg.click('button:has-text("Download all instructors")')
    d.value.save_as('/tmp/shots/schedule-all.xlsx')
    wb = openpyxl.load_workbook('/tmp/shots/schedule-all.xlsx')
    assert wb.sheetnames[0] == 'Summary' and 'Issa' in wb.sheetnames and len(wb.sheetnames) > 10, wb.sheetnames
    pg.click('.tabs >> text=Rooms')
    pg.wait_for_selector('label:has-text("Room") select')
    with pg.expect_download() as d:
        pg.click('button:has-text("Download all rooms")')
    d.value.save_as('/tmp/shots/schedule-rooms.xlsx')
    assert len(openpyxl.load_workbook('/tmp/shots/schedule-rooms.xlsx').sheetnames) == 16
    pg.click('.tabs >> text=Instructors')
    signout()

    step('senior joins, imports trainees, sets WhatsApp group')
    signup('Nabil', 'senior@stc.test')
    pg.wait_for_selector('text=verification link')
    pg.click('button:has-text("Continue")')
    pg.wait_for_selector('text=Live board')
    assert 'Senior instructor' in pg.inner_text('header')
    assert pg.locator('nav >> text=My sessions').count() == 1, 'senior who teaches sees My sessions'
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
    pg.click('button:has-text("Continue")')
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
    # A plain instructor sees only My sessions, their courses and Profile.
    nav = [x[1:].strip() for x in pg.locator('nav a').all_inner_texts()]
    assert nav == ['My sessions', 'Courses', 'Profile'], nav
    pg.click('nav >> text=Courses')
    pg.wait_for_selector('h2:text("My courses")')
    mine = sorted(pg.locator('.card.course .code').all_inner_texts())
    taught = pg.evaluate("""(() => { const all = [...window.__store.entries()];
      const me = all.find(([k, u]) => k.startsWith('users/') && u.email === 'issa@stc.test')[1].instructorId;
      return all.filter(([k, c]) => k.startsWith('courses/') && (c.instructorIds || []).includes(me)).map(([, c]) => c.code).sort(); })()""")
    assert 'EE' in mine and mine == taught, (mine, taught)
    other = pg.evaluate("[...window.__store.entries()].filter(([k])=>k.startsWith('courses/')).map(([,c])=>c.code).find(c=>!%s.includes(c))" % json.dumps(mine))
    pg.goto(f'http://127.0.0.1:8765/tests/harness.html#/course/{other}')
    pg.wait_for_selector(f'text=You do not teach {other}')
    pg.goto('http://127.0.0.1:8765/tests/harness.html#/board')
    pg.wait_for_selector('h2:text("My sessions")')  # no live board: My sessions is the home page
    signout()

    step('senior edits attendance next day & runs reports')
    pg.click('text=I already have an account') if pg.locator('text=I already have an account').count() else None
    pg.fill('input[type=email]', 'senior@stc.test'); pg.fill('input[type=password]', 'secret123')
    pg.click('button:has-text("Sign in")')
    pg.wait_for_selector('nav >> text=Reports')
    pg.click('nav >> text=Live board')
    pg.wait_for_selector('.card.course')
    assert pg.locator('.chips').count() == 0, 'a senior sees only their section (and its common courses) on the board'
    ee = pg.locator('.card.course', has_text='Electronics').first
    assert 'In session' in ee.inner_text(), ee.inner_text()
    assert ee.locator('a:has-text("Course group")').get_attribute('href') == 'https://chat.whatsapp.com/AbCdEf123'
    pg.click('.tabs >> text=Instructors')
    shot('08-board-instructors')
    strip = pg.locator('.item', has_text='Issa').locator('.pstrip').inner_text()
    assert 'P2 EE' in strip and '✓' in strip, strip
    assert pg.locator('.item', has_text='Issa').locator('a.wa').get_attribute('href').startswith('https://wa.me/9613111222')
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

    step('senior: courses, schedules and board limited to the section')
    pg.click('nav >> text=Courses')
    pg.wait_for_selector('h3:text-is("Electrical")')
    assert pg.locator('section h3').all_inner_texts() == ['Electrical', 'Common courses'], pg.locator('section h3').all_inner_texts()
    # Common courses: other sections' courses where Electrical's own instructors teach, view only.
    common_codes = pg.evaluate("""(() => { const all = [...window.__store.entries()];
      const own = new Set(all.filter(([k, i]) => k.startsWith('instructors/') && i.sectionId === 'electrical').map(([k]) => k.split('/')[1]));
      return all.filter(([k, c]) => k.startsWith('courses/') && c.sectionId !== 'electrical' && (c.instructorIds || []).some((id) => own.has(id))).map(([, c]) => c.code).sort(); })()""")
    shown = sorted(pg.locator('section', has_text='Common courses').locator('.card.course .code').all_inner_texts())
    assert shown == common_codes and common_codes, (shown, common_codes)
    assert pg.locator('section', has_text='Common courses').locator('.badge:text-is("View only")').count() == len(common_codes)
    pg.goto(f'http://127.0.0.1:8765/tests/harness.html#/course/{common_codes[0]}')
    pg.wait_for_selector('text=common course · view only')
    assert pg.locator('button:has-text("Edit course")').count() == 0 and pg.locator('h3:text-is("Trainees")').count() == 0
    stranger = pg.evaluate("[...window.__store.entries()].filter(([k,c])=>k.startsWith('courses/')&&c.sectionId!=='electrical').map(([,c])=>c.code).find(c=>!%s.includes(c))" % json.dumps(common_codes))
    pg.goto(f'http://127.0.0.1:8765/tests/harness.html#/course/{stranger}')
    pg.wait_for_selector('text=which is not your section')
    pg.click('nav >> text=Schedules')
    pg.wait_for_selector('h2:text("Schedules")')
    assert pg.locator('.chips').count() == 0
    load = pg.locator('table.plain').inner_text()
    assert 'Teacher AM A' in load and 'common' in load and 'Mechanical 1' in load, load
    assert 'Teacher LT A' not in load
    pg.locator('label:has-text("Instructor") select').select_option('rana-new')
    pg.wait_for_selector('h3:has-text("Rana New")')
    thu_p7 = lambda: pg.locator('table.tt tbody tr').nth(3).locator('td').nth(6)
    thu_p7().click()  # her GE period: clear it
    pg.click('.modal button:has-text("Clear this period")')
    pg.wait_for_selector('h3:has-text("Rana New")')
    assert 'filled' not in (thu_p7().get_attribute('class') or '')
    thu_p7().click()  # empty cell, GE is free then: give her the period again
    pg.wait_for_selector('.modal >> text=Course (free at this time)')
    assert pg.locator('.modal select option').all_inner_texts() == ['GE – General Electricity']
    pg.click('.modal button:has-text("Next")')
    pg.wait_for_selector('.modal label:has-text("Subject")')
    assert pg.locator('.modal label:has-text("Instructor") select').input_value() == 'rana-new'
    pg.locator('.modal label:has-text("Subject") input').fill('Extra workshop')
    pg.click('.modal button:has-text("Save")')
    pg.wait_for_selector('h3:has-text("Rana New")')
    assert pg.locator('table.tt td.filled', has_text='Extra workshop').count() == 1
    pg.click('nav >> text=Live board')
    pg.click('.tabs >> text=Instructors')
    pg.wait_for_selector('.pstrip')
    am = pg.locator('.item', has_text='Teacher AM A')
    assert 'common' in am.inner_text() and all('GE' in c for c in am.locator('.pchip').all_inner_texts()), am.inner_text()
    nabil_chips = pg.locator('.item', has_text='Nabil').first.locator('.pchip').count()
    expected = pg.evaluate("[...window.__store.entries()].filter(([k])=>k.startsWith('courses/')).flatMap(([,c])=>c.slots).filter(s=>s.day===1&&s.instructorId==='nabil').length")
    assert nabil_chips == expected, (nabil_chips, expected)
    pg.click('.tabs >> text=Courses')

    step('senior: daily report (staff + trainees) and Excel')
    tid = {r['name']: r['id'] for r in pg.evaluate("[...window.__store.entries()].filter(([k])=>k.startsWith('trainees/')).map(([k,v])=>({id:k.split('/')[1],name:v.name}))")}
    # the previous school day (Thursday 10 Dec): Ali was absent (U)
    pg.evaluate("([id]) => window.__store.set('attendance/EE_2026-12-10', {courseCode:'EE', date:'2026-12-10', daily:{[id]:'U'}})", [tid['Ali Haidar']])
    pg.click('nav >> text=Daily report')
    pg.wait_for_selector('text=Staff DSR')
    assert pg.locator('.chips').count() == 0  # a senior sees only their section
    nav = [t.strip() for t in pg.locator('nav a').all_inner_texts()]
    assert [n.split()[-1] if False else n for n in nav][:5] == ['◉Live board', '☰Daily report', '▦Courses', '▥Schedules', '✓My sessions'] or \
        [x[1:].strip() for x in nav[:5]] == ['Live board', 'Daily report', 'Courses', 'Schedules', 'My sessions'], nav
    common = pg.locator('.insblock', has_text='Teacher AM A').locator('.sess.common')
    assert common.count() > 0 and common.first.locator('.seg button').first.is_disabled()
    assert pg.locator('h3:has-text("Common instructors")').count() == 1
    nabil = pg.locator('.insblock', has_text='Nabil').first
    assert nabil.locator('.inshead').inner_text().startswith('Nabil')
    periods = [int(t.split('\n')[0][1:]) for t in nabil.locator('.pbox').all_inner_texts()]
    assert periods == sorted(periods), periods  # one block per instructor, in time order
    nabil_p1 = nabil.locator('.sess', has_text='P1').filter(has_text='EE').first
    nabil_p1.locator('.seg button:has-text("U")').click()
    nabil_p1.locator('.extra select').select_option('karim')
    nabil_p1.locator('.extra input').fill('Sick leave')
    assert '1 instructor(s) absent' in pg.inner_text('.summary')
    shot('13-daily-staff')
    pg.click('button:has-text("Save periods")')
    pg.wait_for_selector('text=Saved.')
    ck = pg.evaluate("JSON.parse(JSON.stringify(window.__store.get('checkins/2026-12-14_EE_1')))")
    assert ck['status'] == 'U' and ck['replacementId'] == 'karim' and ck['remark'] == 'Sick leave', ck
    # Issa checked in himself: untouched; a later period (not started) is not written
    assert pg.evaluate("window.__store.get('checkins/2026-12-14_EE_2').status") == 'P'
    assert pg.evaluate("window.__store.has('checkins/2026-12-14_EE_5')") is False
    pg.click('.tabs >> text=Trainees DSR')
    pg.wait_for_selector('text=Absent today')
    today_txt = pg.inner_text('.main')
    assert 'Maya Darwish' in today_txt and 'Hadi Saleh' in today_txt, today_txt
    y = pg.locator('.item', has_text='Ali Haidar')
    y.locator('button:text-is("S")').click()
    pg.wait_for_selector('text=Ali Haidar: Authorized absence.')
    assert pg.evaluate("([id]) => window.__store.get('attendance/EE_2026-12-10').daily[id]", [tid['Ali Haidar']]) == 'S'
    shot('14-daily-trainees')
    with pg.expect_download() as d:
        pg.click('button:has-text("Download Excel")')
    d.value.save_as('/tmp/shots/dsr.xlsx')
    wb = openpyxl.load_workbook('/tmp/shots/dsr.xlsx')
    assert wb.sheetnames == ['Staff DSR', 'Trainees DSR'], wb.sheetnames
    st = wb['Staff DSR']
    vals = [c.value for row in st.iter_rows() for c in row if c.value is not None]
    assert 'Electrical' in vals and 'Nabil' in vals and 'Karim' in vals and 'Normal' in vals, vals
    assert 'Teacher AM A' not in vals, 'common instructors belong to their own section report'
    assert st['E7'].value == 1, st['E7'].value
    tr = wb['Trainees DSR']
    tvals = [c.value for row in tr.iter_rows() for c in row if c.value is not None]
    assert 'Maya Darwish' in tvals and 'Ali Haidar' in tvals and 'U (P2)' in tvals, tvals
    assert pg.evaluate("window.__store.get('dsr/2026-12-14_electrical').downloadedAt") is not None

    step('senior: Riot and OFF days')
    pg.click('.seg.sit button:text-is("Riot")')
    pg.wait_for_selector('text=Day set to Riot.')
    assert pg.evaluate("window.__store.get('dsr/2026-12-14_electrical').situation") == 'Riot'
    pg.click('.tabs >> text=Trainees DSR')
    pg.wait_for_selector('text=Absent today')
    assert 'S (P2)' in pg.inner_text('.main') and 'U (P2)' not in pg.inner_text('.main')
    pg.click('nav >> text=Reports')
    pg.click('.tabs >> text=Monthly attendance')
    pg.click('button:has-text("Show")')
    pg.wait_for_selector('text=EE – Electronics – attendance 2026-12')
    heads = pg.locator('table.report th').all_inner_texts()
    cells = pg.locator('table.report tr', has_text='Hadi Saleh').locator('td').all_inner_texts()
    row = dict(zip(heads, cells))
    assert row['Period S'] == '1' and row['Period U'] == '0', row  # period U counted as S on a Riot day
    pg.click('nav >> text=Daily report')
    pg.click('.seg.sit button:text-is("OFF")')
    pg.wait_for_selector('text=Day set to OFF.')
    pg.click('.tabs >> text=Staff DSR')
    pg.wait_for_selector('text=OFF day: the periods are not counted.')
    pg.click('nav >> text=Reports')
    pg.click('button:has-text("Show")')
    pg.wait_for_selector('table.report th:text-is("10")')
    assert pg.locator('table.report th:text-is("14")').count() == 0, 'the OFF day is not counted'
    pg.click('nav >> text=Daily report')
    pg.click('.seg.sit button:text-is("Normal")')
    pg.wait_for_selector('text=Day set to Normal.')
    pg.click('nav >> text=Live board')
    pg.click('.tabs >> text=Instructors')
    pg.wait_for_selector('.pstrip')
    strip = pg.locator('.item', has_text='Nabil').locator('.pstrip').inner_text()
    assert 'U → Karim' in strip, strip
    signout()

    step('senior: AI assistant (fake Gemini), names never sent')
    signin_back = None
    pg.click('text=I already have an account') if pg.locator('text=I already have an account').count() else None
    pg.fill('input[type=email]', 'senior@stc.test'); pg.fill('input[type=password]', 'secret123')
    pg.click('button:has-text("Sign in")')
    pg.wait_for_selector('nav >> text=Assistant')
    pg.click('nav >> text=Assistant')
    pg.wait_for_selector('h2:text("Assistant")')
    pg.click('.chip:has-text("most unauthorized absences")')
    pg.wait_for_selector('.aimsg.model table')
    sent = pg.evaluate("window.__lastAsk")
    for name in ['Maya Darwish', 'Hadi Saleh', 'Ali Haidar', 'Issa', 'Nabil', 'Karim']:
        assert name not in sent['system'] and name not in sent['prompt'], f'{name} was sent to the AI'
    assert ' T1 ' in sent['system'] and ' I1 ' in sent['system']
    assert 'EE | Electronics' in sent['system'] and 'AM | Auto Mechanics' not in sent['system'], 'a senior sends only their section'
    assert 'FREE TODAY' in sent['system']
    answer = pg.inner_text('.aimsg.model')
    assert any(n in answer for n in ['Ali Haidar', 'Hadi Saleh', 'Maya Darwish', 'Omar Fakih', 'Nour Hamdan', 'Rami Khoury']), answer
    assert ' T1 ' not in answer and not __import__('re').search(r'\bT\d+\b', answer), answer
    with pg.expect_download() as d:
        pg.click('.aimsg.model button:has-text("Download Excel")')
    d.value.save_as('/tmp/shots/ai-table.xlsx')
    xl = [c.value for row in openpyxl.load_workbook('/tmp/shots/ai-table.xlsx').active.iter_rows() for c in row if c.value is not None]
    assert 'Trainee' in xl and any(isinstance(v, str) and ' ' in v and v[0].isupper() and 'report' not in v for v in xl), xl
    pg.fill('.aiinput textarea', 'Who can replace Issa at P3 today?')
    pg.click('.aiinput button:has-text("Ask")')
    pg.wait_for_function("document.querySelectorAll('.aimsg.model').length === 2 && !document.querySelectorAll('.aimsg.model')[1].innerText.startsWith('…')")
    prompt = pg.evaluate("window.__lastAsk.prompt")
    assert 'Issa' not in prompt and __import__('re').search(r'replace I\d+ at P3', prompt), prompt
    assert len(pg.evaluate("window.__lastAsk.history")) == 2
    shot('16-assistant')
    assert pg.evaluate("window.__lastAsk.appCheck.provider") == 'enterprise'
    # the chosen model is busy: the assistant falls back to the next one by itself
    pg.evaluate("window.__aiBusy = ['gemini-3.8-flash']; window.__asked = []")
    pg.fill('.aiinput textarea', 'How many periods today?')
    pg.click('.aiinput button:has-text("Ask")')
    pg.wait_for_function("document.querySelectorAll('.aimsg.model').length === 3 && !document.querySelectorAll('.aimsg.model')[2].innerText.startsWith('…')")
    assert pg.evaluate("window.__asked") == ['gemini-3.8-flash', 'gemini-3.5-flash-lite'], pg.evaluate("window.__asked")
    assert 'overloaded' not in pg.inner_text('.aimsg.model >> nth=2')
    pg.evaluate("window.__aiBusy = []")
    pg.evaluate("window.__aiError = '[400] Firebase AI Logic API has not been used in project'")
    pg.fill('.aiinput textarea', 'hello')
    pg.click('.aiinput button:has-text("Ask")')
    pg.wait_for_selector('text=The assistant is not switched on yet')
    pg.evaluate("window.__aiError = null")
    signout()

    step('principal (staff): verification email never arrives, admin admits')
    pg.evaluate("window.__noVerify = true")
    signup('Head Principal', 'principal@stc.test')
    pg.wait_for_selector('text=admit')
    inv = pg.evaluate("window.__store.get('invites/principal@stc.test')")
    assert inv['waitAdmit'] is True and inv['pendingUid'] == 'u_principal_stc_test', inv
    shot('16-waiting-to-be-admitted')
    pg.click('button:has-text("Continue")')
    pg.wait_for_selector('text=Not yet')
    assert pg.evaluate("window.__store.has('users/u_principal_stc_test')") is False
    pg.click('button:has-text("Sign out")')
    pg.wait_for_selector('text=Sign in to continue')
    def signin(email):
        pg.fill('input[type=email]', email)
        pg.fill('input[type=password]', 'secret123')
        pg.click('button:has-text("Sign in")')
    signin('admin@stc.test')
    pg.wait_for_selector('text=waiting for you to admit')
    assert pg.inner_text('nav a:has-text("People") .badge') == '1'
    pg.click('nav >> text=People')
    pg.wait_for_selector('.card.warn >> text=principal@stc.test')
    shot('17-people-admit')
    pg.click('.card.warn button:has-text("Admit")')
    pg.wait_for_selector('text=is admitted')
    inv = pg.evaluate("window.__store.get('invites/principal@stc.test')")
    assert inv['admittedUid'] == 'u_principal_stc_test' and inv['waitAdmit'] is False, inv
    assert pg.locator('.card.warn:has-text("waiting for you")').count() == 0
    signout()

    step('principal (staff) joins: read-only daily report and reports')
    signin('principal@stc.test')
    pg.wait_for_selector('nav >> text=Daily report')
    assert 'Principal' in pg.inner_text('header')
    nav = pg.inner_text('nav')
    assert 'People' not in nav and 'Admin' not in nav and 'Reports' in nav, nav
    pg.click('nav >> text=Daily report')
    pg.wait_for_selector('text=Staff DSR')
    pg.locator('.chips button', has_text='Electrical').click()
    pg.click('.tabs >> text=Staff DSR')
    pg.wait_for_selector('.sess')
    assert pg.locator('.seg button').first.is_disabled()
    assert pg.locator('button:has-text("Download all sections")').count() == 1
    pg.click('nav >> text=Reports')
    pg.click('.tabs >> text=Monthly attendance')
    pg.locator('.main select').first.select_option('EE')
    pg.click('button:has-text("Show")')
    pg.wait_for_selector('text=EE – Electronics – attendance 2026-12')
    assert pg.locator('td:text-is("Maya Darwish")').count() == 1
    assert pg.locator('button:has-text("Edit history")').count() == 0

    step('mobile view')
    pg.set_viewport_size({'width': 390, 'height': 844})
    pg.click('nav >> text=Live board')
    pg.click('.tabs >> text=Courses')
    pg.wait_for_selector('.card.course')
    shot('12-mobile-board')
    pg.click('nav >> text=Daily report')
    pg.wait_for_selector('text=Staff DSR')
    shot('15-mobile-daily')
    pw = pg.evaluate('document.documentElement.scrollWidth')
    assert pw <= 400, f'page wider than the phone: {pw}px'
    b.close()

srv.shutdown()
real = [e for e in errors if 'favicon' not in e and 'has not been used in project' not in e]  # the AI error is on purpose
print('\nERRORS:' if real else '\nNo console/page errors.')
for e in real: print('  ', e)
print('PASS')
