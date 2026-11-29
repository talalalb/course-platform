/**
 * End-to-end smoke test + screenshots, run against a running server with fresh demo data:
 *   npm run db:seed -- --reset && npm run build && npm start   (in another terminal)
 *   npm run test:e2e
 * Uses the Playwright + Chromium already installed on the machine.
 */
import 'dotenv/config';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:3000';
const PASSWORD = 'Demo@12345';
const SHOTS = path.resolve('docs/screenshots');
const results = [];
// The students x assignments progress map; other charts have their own tables. A stable attribute, not the Arabic label.
const PMAP = 'figure[data-chart="progress-map"] table';

function check(name, condition, detail = '') {
  results.push({ name, ok: Boolean(condition), detail });
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const one = async (q, params = []) => (await db.query(q, params)).rows[0];

async function login(browser, email, viewport = { width: 1280, height: 860 }, password = PASSWORD) {
  const context = await browser.newContext({ viewport, locale: 'ar-SA' });
  const page = await context.newPage();
  await page.goto(`${BASE}/login`);
  await page.fill('#email', email);
  await page.fill('#password', password);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login')), page.click('button[type=submit]')]);
  return { context, page };
}

async function shot(page, name, fullPage = true) {
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage });
}

async function main() {
  await mkdir(SHOTS, { recursive: true });
  const browser = await chromium.launch();

  // Fixtures from the demo seed.
  const pendingSara = await one(
    `SELECT s.id FROM submissions s JOIN users u ON u.id = s.student_id JOIN assignments a ON a.id = s.assignment_id
     WHERE u.email = 'sara@demo.test' AND a.title LIKE 'الواجب 2%'`,
  );
  const saraFile = await one(
    `SELECT f.id FROM submission_files f JOIN submissions s ON s.id = f.submission_id JOIN users u ON u.id = s.student_id
     WHERE u.email = 'sara@demo.test' LIMIT 1`,
  );
  const abdullahReviewed = await one(
    `SELECT a.id AS assignment_id, s.grade,
            (SELECT e.body FROM submission_events e WHERE e.submission_id = s.id AND e.kind = 'internal' LIMIT 1) AS internal_note
     FROM submissions s JOIN users u ON u.id = s.student_id JOIN assignments a ON a.id = s.assignment_id
     WHERE u.email = 'abdullah@demo.test' AND a.title LIKE 'الواجب 1%'`,
  );
  const omarClosed = await one(
    `SELECT s.id, a.id AS assignment_id FROM submissions s JOIN users u ON u.id = s.student_id JOIN assignments a ON a.id = s.assignment_id
     WHERE u.email = 'omar@demo.test' AND a.title LIKE 'الواجب 1%' AND s.participation = 'closed'`,
  );
  const openAssignment = await one(`SELECT id FROM assignments WHERE title LIKE 'الواجب 3%'`);
  const posterAssignment = await one(`SELECT id FROM assignments WHERE title LIKE 'تصميم بوستر%'`);
  const progGroupA = await one(
    `SELECT g.id FROM groups g JOIN courses c ON c.id = g.course_id WHERE c.title LIKE 'دورة أساسيات%' AND g.name = 'المجموعة أ'`,
  );
  const progCourse = await one(`SELECT id FROM courses WHERE title LIKE 'دورة أساسيات%'`);
  const designCourse = await one(`SELECT id FROM courses WHERE title LIKE 'دورة التصميم%'`);
  const groupId = async (courseTitleLike, name) =>
    (await one(`SELECT g.id FROM groups g JOIN courses c ON c.id = g.course_id WHERE c.title LIKE $1 AND g.name = $2`, [courseTitleLike, name])).id;
  const progGroupB = { id: await groupId('دورة أساسيات%', 'المجموعة ب') };
  const designGroupA = { id: await groupId('دورة التصميم%', 'المجموعة أ') };
  const designGroupB = { id: await groupId('دورة التصميم%', 'المجموعة ب') };
  const allGroupIds = [progGroupA.id, progGroupB.id, designGroupA.id, designGroupB.id];
  const activeStudentsOfGroup = async (gid) =>
    (await one(`SELECT count(*)::int AS n FROM group_students gs JOIN users u ON u.id = gs.student_id WHERE gs.group_id = $1 AND u.is_active`, [gid])).n;
  const studentNamesOfGroup = async (gid) =>
    (await db.query(`SELECT u.name FROM group_students gs JOIN users u ON u.id = gs.student_id WHERE gs.group_id = $1`, [gid])).rows.map((r) => r.name);
  const lamaSubmission = await one(
    `SELECT s.id FROM submissions s JOIN users u ON u.id = s.student_id WHERE u.email = 'lama@demo.test' LIMIT 1`,
  );

  // ---------------- No data leaks through redirects ----------------
  {
    const anon = await browser.newContext();
    for (const url of [`${BASE}/admin`, `${BASE}/admin/courses`, `${BASE}/admin/groups/${progGroupA.id}`]) {
      const res = await anon.request.get(url, { maxRedirects: 0 });
      const body = await res.text();
      check(`anonymous ${new URL(url).pathname} leaks no student data`, res.status() === 307 && !body.includes('حصة المطيري') && !body.includes('@demo.test'), `status ${res.status()}, ${body.length} bytes`);
    }
    for (const url of [`${BASE}/staff/courses/${progCourse.id}`, `${BASE}/staff/groups/${progGroupA.id}`]) {
      const res = await anon.request.get(url, { maxRedirects: 0 });
      const body = await res.text();
      check(`anonymous ${new URL(url).pathname.replace(/[0-9a-f-]{36}/, '<id>')} is redirected and leaks nothing`, res.status() === 307 && !body.includes('حصة المطيري') && !body.includes('سارة الدوسري') && !body.includes('نسبة الاجتياز') && !body.includes('@demo.test'), `status ${res.status()}, ${body.length} bytes`);
    }
    await anon.close();
    const { context, page } = await login(browser, 'lama@demo.test');
    const res = await page.request.get(`${BASE}/admin`, { maxRedirects: 0 });
    const body = await res.text();
    check('a student requesting /admin gets no dashboard data', !body.includes('حصة المطيري') && !body.includes('متوسط الدرجات'), `${body.length} bytes`);
    for (const url of [`${BASE}/staff/courses/${progCourse.id}`, `${BASE}/staff/groups/${progGroupA.id}`]) {
      const r = await page.request.get(url, { maxRedirects: 0 });
      const b = await r.text();
      check(
        `a student requesting ${new URL(url).pathname.replace(/[0-9a-f-]{36}/, '<id>')} is redirected and sees no names or pass rate`,
        [303, 307].includes(r.status()) && !b.includes('حصة المطيري') && !b.includes('سارة الدوسري') && !b.includes('لمى السبيعي') && !b.includes('نسبة الاجتياز'),
        `status ${r.status()}, ${b.length} bytes`,
      );
    }
    await context.close();
  }

  let resetLink = '';
  // ---------------- Admin ----------------
  {
    const { context, page } = await login(browser, 'admin@demo.test');
    check('admin lands on admin dashboard', page.url().endsWith('/admin'), page.url());
    await shot(page, '01-admin-dashboard');
    const body = await page.textContent('body');
    check('admin dashboard shows group without supervisor', body.includes('بدون مشرف'));

    // Headline pass rate: passed / (pairs - upcoming) over active students x published assignments of their course.
    const passStats = await one(`
      WITH pairs AS (
        SELECT gs.student_id, a.id AS assignment_id, a.due_at
        FROM group_students gs
        JOIN users u ON u.id = gs.student_id AND u.is_active
        JOIN groups g ON g.id = gs.group_id
        JOIN assignments a ON a.course_id = g.course_id AND a.is_published
      ), j AS (
        SELECT p.due_at,
               COALESCE(s.is_passed, false) AS passed,
               EXISTS (SELECT 1 FROM submission_attempts sa WHERE sa.submission_id = s.id) AS has_attempt
        FROM pairs p LEFT JOIN submissions s ON s.student_id = p.student_id AND s.assignment_id = p.assignment_id
      )
      SELECT count(*)::int AS total,
             count(*) FILTER (WHERE NOT has_attempt AND due_at > now())::int AS upcoming,
             count(*) FILTER (WHERE passed)::int AS passed
      FROM j`);
    const expectedRate = Math.round((passStats.passed / (passStats.total - passStats.upcoming)) * 100);
    const headline = (await page.locator('section[aria-label="ملخص المتابعة"] .text-5xl').first().textContent()).trim();
    check('admin home shows the headline pass rate computed from the database', headline === `${expectedRate}%`, `page "${headline}", SQL ${passStats.passed}/${passStats.total - passStats.upcoming} = ${expectedRate}%`);
    const homeHrefs = await page.locator('a[href^="/staff/courses/"], a[href^="/staff/groups/"]').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    check('admin home links to both course pages', [progCourse.id, designCourse.id].every((id) => homeHrefs.includes(`/staff/courses/${id}`)), homeHrefs.filter((h) => h.includes('courses')).join(' '));
    check('admin home links to all four group pages', allGroupIds.every((id) => homeHrefs.includes(`/staff/groups/${id}`)), `${new Set(homeHrefs.filter((h) => h.includes('groups'))).size} distinct group links`);
    const mark = page.locator('[data-tip]').first();
    await mark.scrollIntoViewIfNeeded();
    await mark.hover();
    const tooltip = page.locator('[role=tooltip]');
    await tooltip.first().waitFor({ state: 'visible' });
    check('hovering a chart mark shows a tooltip with text', (await tooltip.first().isVisible()) && (await tooltip.first().innerText()).trim().length > 0, (await tooltip.first().innerText()).replace(/\s+/g, ' ').slice(0, 60));
    await page.mouse.move(0, 0);

    // Follow the course link from the dashboard.
    await page.locator(`a[href="/staff/courses/${progCourse.id}"]`).first().click();
    await page.waitForURL(`**/staff/courses/${progCourse.id}`);
    await page.getByText('مسار التقدّم').first().waitFor();
    const courseText = await page.textContent('body');
    check('course link opens the course dashboard with its sections', courseText.includes('مسار التقدّم') && courseText.includes('تقدّم الواجبات'), page.url());
    await shot(page, '15-course-dashboard');

    // Group dashboard: progress map rows = active students of the group.
    await page.goto(`${BASE}/staff/groups/${progGroupA.id}`);
    await page.locator(`${PMAP} tbody tr`).first().waitFor();
    const mapRows = await page.locator(`${PMAP} tbody tr`).count();
    const groupStudents = await activeStudentsOfGroup(progGroupA.id);
    check('group page progress map has one row per active student', mapRows === groupStudents && mapRows > 0, `${mapRows} rows, SQL ${groupStudents}`);
    await shot(page, '16-group-dashboard');
    const cellLink = page.locator(`${PMAP} tbody td a[href^="/staff/submissions/"]`).first();
    const cellHref = await cellLink.getAttribute('href');
    await cellLink.click();
    await page.waitForURL(/\/staff\/submissions\//);
    check('clicking a progress-map cell opens that submission', page.url().endsWith(cellHref), page.url());

    const phone = await login(browser, 'admin@demo.test', { width: 390, height: 844 });
    await phone.page.goto(`${BASE}/staff/groups/${progGroupA.id}`);
    await phone.page.locator(`${PMAP} tbody tr`).first().waitFor();
    await phone.page.waitForLoadState('networkidle');
    const widths = await phone.page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
    check('group dashboard has no horizontal page scroll on a 390px phone', widths.scroll <= widths.inner, `scrollWidth ${widths.scroll}, innerWidth ${widths.inner}`);
    await shot(phone.page, '17-group-dashboard-mobile');
    await phone.context.close();

    const saraUser = await one(`SELECT id FROM users WHERE email = 'sara@demo.test'`);
    await page.goto(`${BASE}/staff/students/${saraUser.id}`);
    check('student page shows the assignments map', (await page.textContent('body')).includes('خريطة الواجبات'));

    await page.goto(`${BASE}/admin/courses`);
    await shot(page, '02-admin-courses');
    await page.click('text=دورة أساسيات البرمجة');
    await page.waitForURL(/\/admin\/courses\//);
    await shot(page, '03-admin-course');
    // "الحلول" column = submissions of the assignment that have at least one attempt (see admin/courses/[courseId]/page.tsx).
    const hw1Expected = (
      await one(
        `SELECT count(*)::int AS n FROM submissions s JOIN assignments a ON a.id = s.assignment_id
         WHERE a.course_id = $1 AND a.title LIKE 'الواجب 1%'
           AND EXISTS (SELECT 1 FROM submission_attempts sa WHERE sa.submission_id = s.id)`,
        [progCourse.id],
      )
    ).n;
    const hw1Cells = await page.locator('tr', { hasText: 'الواجب 1' }).locator('td').allTextContents();
    check('course page shows real submission counts', hw1Expected > 0 && hw1Cells[2]?.trim() === String(hw1Expected), `column "${hw1Cells[2]?.trim()}", SQL ${hw1Expected}`);
    await page.goto(`${BASE}/admin/groups/${progGroupA.id}`);
    await shot(page, '04-admin-group');

    // Invite a new student to group A and accept the invitation in a fresh browser.
    await page.fill('#student-name', 'طالب تجريبي جديد');
    await page.fill('#student-email', 'new.student@demo.test');
    await page.click('text=إضافة وإنشاء رابط دعوة');
    const linkEl = page.locator('code').first();
    await linkEl.waitFor();
    const inviteLink = (await linkEl.textContent()).trim();
    check('admin gets an invitation link', inviteLink.includes('/invite/'), inviteLink.slice(0, 40) + '…');
    await shot(page, '05-admin-invite-link', false);

    await page.goto(`${BASE}/admin/users`);
    await shot(page, '06-admin-users');
    const khalidRow = await page.locator('tr', { hasText: 'khalid@demo.test' }).textContent();
    check('users page lists each supervisor\'s groups', khalidRow.includes('المجموعة أ') && khalidRow.includes('المجموعة ب'));

    // Password reset link for a student
    const saraRow = page.locator('tr', { hasText: 'sara@demo.test' });
    await saraRow.locator('text=رابط كلمة مرور جديدة').click();
    const resetCode = saraRow.locator('code');
    await resetCode.waitFor();
    resetLink = (await resetCode.textContent()).trim();
    check('admin gets a password reset link', resetLink.includes('/reset/'));
    const csv = await page.request.get(`${BASE}/staff/export`);
    const csvText = await csv.text();
    check('admin CSV export includes students of all groups', csvText.includes('مها الرشيد') && csvText.includes('عبدالله الحربي'));
    await context.close();

    const guest = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const gp = await guest.newPage();
    const invitePath = new URL(inviteLink).pathname;
    await gp.goto(`${BASE}${invitePath}`);
    await shot(gp, '07-invite-accept', false);
    // Viewing must not consume the token: reload still shows the form.
    await gp.reload();
    check('viewing an invitation does not consume it', (await gp.locator('#password').count()) === 1);
    await gp.fill('#password', 'NewStudent#2026');
    await gp.fill('#confirm', 'NewStudent#2026');
    await Promise.all([gp.waitForURL(/\/student/), gp.click('button[type=submit]')]);
    check('accepted invitation signs the student in', gp.url().endsWith('/student'));
    await gp.goto(`${BASE}${invitePath}`);
    check('invitation link cannot be used twice', (await gp.textContent('body')).includes('غير صالح'));

    // Logout from the real button, then the session must be gone.
    await gp.goto(`${BASE}/student`);
    await Promise.all([gp.waitForURL(/\/login/), gp.click('text=خروج')]);
    await gp.goto(`${BASE}/student`);
    check('logout really ends the session', gp.url().includes('/login'), gp.url());
    await guest.close();
  }

  // ---------------- Password reset ----------------
  {
    const ctx = await browser.newContext();
    const rp = await ctx.newPage();
    await rp.goto(`${BASE}${new URL(resetLink).pathname}`);
    await rp.fill('#password', 'Sara#NewPass2026');
    await rp.fill('#confirm', 'Sara#NewPass2026');
    await Promise.all([rp.waitForURL(/\/student/), rp.click('button[type=submit]')]);
    check('password reset link signs the student in with the new password', rp.url().endsWith('/student'));
    await rp.goto(`${BASE}${new URL(resetLink).pathname}`);
    check('password reset link works only once', (await rp.textContent('body')).includes('غير صالح'));
    await ctx.close();
  }

  // ---------------- Supervisor ----------------
  {
    const { context, page } = await login(browser, 'noura@demo.test');
    check('supervisor lands on supervisor dashboard', page.url().endsWith('/supervisor'), page.url());
    await shot(page, '08-supervisor-dashboard');
    const body = await page.textContent('body');
    check('supervisor (group A only) does not see group B students', !body.includes('لمى السبيعي') && body.includes('سارة الدوسري'));
    const nouraRows = await page.locator(`${PMAP} tbody tr`).count();
    const nouraExpected = await activeStudentsOfGroup(progGroupA.id);
    const otherNames = [...(await studentNamesOfGroup(progGroupB.id)), ...(await studentNamesOfGroup(designGroupA.id)), ...(await studentNamesOfGroup(designGroupB.id))];
    const ownNames = await studentNamesOfGroup(progGroupA.id); // a student may be in several courses (e.g. عبدالله)
    const leaked = otherNames.filter((n) => !ownNames.includes(n) && body.includes(n));
    const designTitles = (await db.query(`SELECT title FROM assignments WHERE course_id = $1`, [designCourse.id])).rows.map((r) => r.title);
    const leakedTitles = designTitles.filter((t) => body.includes(t));
    check('supervisor home shows the progress map of her group only', nouraRows === nouraExpected && nouraRows > 0 && leaked.length === 0 && leakedTitles.length === 0, `${nouraRows} rows, SQL ${nouraExpected}, leaked names: ${leaked.join('، ') || 'none'}, leaked design titles: ${leakedTitles.join('، ') || 'none'}`);
    const status = async (url) => (await page.request.get(url, { maxRedirects: 0 })).status();
    const sg = await status(`${BASE}/staff/groups/${progGroupA.id}`);
    check('supervisor can open her own group page', sg === 200, `status ${sg}`);
    for (const [label, url] of [
      ['programming group B', `${BASE}/staff/groups/${progGroupB.id}`],
      ['design group A', `${BASE}/staff/groups/${designGroupA.id}`],
      ['design group B', `${BASE}/staff/groups/${designGroupB.id}`],
      ['the design course', `${BASE}/staff/courses/${designCourse.id}`],
    ]) {
      const st = await status(url);
      check(`supervisor gets 404 for ${label}`, st === 404, `status ${st}`);
    }
    const courseRes = await page.request.get(`${BASE}/staff/courses/${progCourse.id}`, { maxRedirects: 0 });
    const courseHtml = await courseRes.text();
    check(
      'supervisor course page (programming) is 200 and hides the other group',
      courseRes.status() === 200 && !courseHtml.includes('لمى السبيعي') && !courseHtml.includes('فيصل الدوسري') && !courseHtml.includes('المجموعة ب'),
      `status ${courseRes.status()}, contains لمى: ${courseHtml.includes('لمى السبيعي')}, فيصل: ${courseHtml.includes('فيصل الدوسري')}, المجموعة ب: ${courseHtml.includes('المجموعة ب')}`,
    );
    await page.goto(`${BASE}/staff/courses/${progCourse.id}`);
    await shot(page, '18-supervisor-course');
    await page.goto(`${BASE}/supervisor`);

    await page.goto(`${BASE}/staff/submissions/${pendingSara.id}`);
    const threadText = await page.textContent('body');
    check('supervisor sees every attempt of the student (cumulative)', threadText.includes('المحاولة 1') && threadText.includes('المحاولة 2'));
    await shot(page, '09-supervisor-review');

    await page.fill('textarea[name=body]', 'حل ممتاز، أحسنتِ في تنظيم الحلقات.');
    await page.click('button[name=visibility][value=student]');
    await page.locator('text=أُرسلت الملاحظة للطالب').waitFor();
    // Two internal notes in a row: neither may reach the student.
    await page.fill('textarea[name=body]', 'ملاحظة سرية للمشرفين: تحسن واضح.');
    await page.click('button[name=visibility][value=internal]');
    await page.locator('text=أُضيفت الملاحظة الداخلية').waitFor();
    await page.fill('textarea[name=body]', 'ملاحظة سرية ثانية للمشرفين.');
    await page.click('button[name=visibility][value=internal]');
    await page.locator('text=ملاحظة سرية ثانية للمشرفين.').waitFor();
    check('supervisor adds a note to the student and internal notes', true);

    await page.fill('#grade', '150');
    await page.click('text=حفظ الدرجة');
    await page.locator('text=الدرجة يجب أن تكون بين').waitFor();
    check('a rejected grade keeps what was typed', (await page.inputValue('#grade')) === '150');
    await page.fill('#grade', '86');
    await page.click('text=حفظ الدرجة');
    await page.locator('text=حُفظت الدرجة').waitFor();

    await page.click('text=وضع اجتياز ✓');
    await page.locator('text=تم وضع الاجتياز ✓ وأُغلقت المشاركة').waitFor();
    await page.reload();
    const afterPass = await page.textContent('body');
    check('pass is recorded and participation closes', afterPass.includes('مجتاز') && afterPass.includes('فتح المشاركة'));
    await shot(page, '09b-supervisor-after-pass');

    const other = await page.request.get(`${BASE}/staff/submissions/${lamaSubmission.id}`);
    check('supervisor cannot open a submission from another group', other.status() === 404, `status ${other.status()}`);
    const csv = await (await page.request.get(`${BASE}/staff/export`)).text();
    check('supervisor CSV export only has own students', csv.includes('سارة الدوسري') && !csv.includes('لمى السبيعي') && !csv.includes('مها الرشيد'));
    await context.close();
  }
  {
    const { context, page } = await login(browser, 'fahad@demo.test');
    const res = await page.request.get(`${BASE}/files/s/${saraFile.id}`);
    check('supervisor of another course cannot download the file', res.status() === 404, `status ${res.status()}`);
    const fc = await page.request.get(`${BASE}/staff/courses/${progCourse.id}`, { maxRedirects: 0 });
    check('supervisor fahad gets 404 for the programming course page', fc.status() === 404, `status ${fc.status()}`);
    await context.close();
  }
  {
    // Sara (password changed by the reset test) sees the pass and the note, never the grade or the internal note.
    const { context, page } = await login(browser, 'sara@demo.test', undefined, 'Sara#NewPass2026');
    const hw2 = await one(`SELECT id FROM assignments WHERE title LIKE 'الواجب 2%'`);
    await page.goto(`${BASE}/student/assignments/${hw2.id}`);
    const html = await page.content();
    check('student sees the pass and the supervisor note', html.includes('اجتزت هذا الواجب') && html.includes('أحسنتِ في تنظيم الحلقات'));
    check('student never sees the internal notes or the grade', !html.includes('ملاحظة سرية') && !html.includes('86 من') && !html.includes('"grade"'));
    const text = await page.textContent('body');
    check('student sees both of their attempts', text.includes('المحاولة 1') && text.includes('المحاولة 2'));
    await shot(page, '11b-student-timeline');
    await context.close();
  }
  {
    // Participation: Omar's assignment is closed; the supervisor opens it and he can add an attempt.
    const omar = await login(browser, 'omar@demo.test');
    await omar.page.goto(`${BASE}/student/assignments/${omarClosed.assignment_id}`);
    check('closed participation blocks new attempts', (await omar.page.textContent('body')).includes('أُغلقت المشاركة') && (await omar.page.locator('input[type=file]').count()) === 0);
    const khalid = await login(browser, 'khalid@demo.test');
    await khalid.page.goto(`${BASE}/staff/submissions/${omarClosed.id}`);
    await khalid.page.click('button:has-text("فتح المشاركة 🔓")');
    // The button flips to "close" only once the action has completed (the old timeline entry says "تم إغلاق المشاركة").
    await khalid.page.locator('button:has-text("إغلاق المشاركة 🔒")').waitFor();
    await khalid.page.locator('text=تم فتح المشاركة 🔓').first().waitFor();
    await omar.page.reload();
    check('opened participation allows a new attempt', (await omar.page.locator('input[type=file]').count()) === 1);
    await omar.context.close();
    await khalid.context.close();
  }

  // ---------------- Student ----------------
  {
    const { context, page } = await login(browser, 'abdullah@demo.test');
    check('student lands on student page', page.url().endsWith('/student'), page.url());
    await shot(page, '10-student-home');
    await page.goto(`${BASE}/student/assignments/${abdullahReviewed.assignment_id}`);
    await shot(page, '11-student-feedback');
    const html = await page.content();
    check('student sees the feedback', html.includes('عمل ممتاز'));
    check('student page does not contain the grade', !html.includes(`${abdullahReviewed.grade} من`) && !html.includes(`${abdullahReviewed.grade} /`) && !html.includes('"grade"'));
    check('student page does not contain the internal note', !html.includes(abdullahReviewed.internal_note));

    const peerFile = await page.request.get(`${BASE}/files/s/${saraFile.id}`);
    check("student cannot download a classmate's file", peerFile.status() === 404, `status ${peerFile.status()}`);
    const staffPage = await page.request.get(`${BASE}/staff/submissions/${pendingSara.id}`, { maxRedirects: 0 });
    check('student is redirected away from staff pages', staffPage.status() === 307 || staffPage.status() === 303, `status ${staffPage.status()}`);
    const exportRes = await page.request.get(`${BASE}/staff/export`);
    check('student cannot export performance data', exportRes.status() === 404, `status ${exportRes.status()}`);

    // Add a second attempt to the open assignment: the first one must stay.
    await page.goto(`${BASE}/student/assignments/${openAssignment.id}`);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    await page.setInputFiles('input[type=file]', { name: 'حل-الواجب.png', mimeType: 'image/png', buffer: png });
    await page.fill('#submission-note', 'هذه نسختي المعدلة.');
    await page.click('text=إضافة المحاولة');
    await page.locator('text=تم تسليم المحاولة 2').waitFor({ timeout: 15000 });
    await page.reload();
    const afterUpload = await page.textContent('body');
    check('a new attempt is added and the earlier one is kept', afterUpload.includes('المحاولة 1') && afterUpload.includes('المحاولة 2') && afterUpload.includes('هذه نسختي المعدلة'));
    await shot(page, '12-student-upload');

    // A disguised file is rejected.
    const fake = await page.request.post(`${BASE}/api/assignments/${openAssignment.id}/submission`, {
      headers: { Origin: BASE },
      multipart: { files: { name: 'virus.png', mimeType: 'image/png', buffer: Buffer.from('<html><script>alert(1)</script></html>') } },
    });
    check('upload of a disguised (non-image) file is rejected', fake.status() === 400, `status ${fake.status()}`);
    const crossSite = await page.request.post(`${BASE}/api/assignments/${openAssignment.id}/submission`, {
      headers: { Origin: 'https://evil.example' },
      multipart: { files: { name: 'a.png', mimeType: 'image/png', buffer: png } },
    });
    check('cross-site upload is blocked', crossSite.status() === 403, `status ${crossSite.status()}`);
    await context.close();
  }
  {
    // Student on a phone; Maha is not in the poster course group -> cannot see that assignment.
    const { context, page } = await login(browser, 'reem@demo.test', { width: 390, height: 844 });
    await shot(page, '13-student-mobile');
    await page.goto(`${BASE}/student/assignments/${posterAssignment.id}`);
    await shot(page, '14-student-assignment-mobile');
    await context.close();
  }
  {
    const { context, page } = await login(browser, 'maha@demo.test');
    const res = await page.request.get(`${BASE}/student/assignments/${openAssignment.id}`);
    check('student cannot open an assignment of a course they are not in', res.status() === 404, `status ${res.status()}`);
    await context.close();
  }

  await browser.close();
  await db.end();
  const failed = results.filter((r) => !r.ok);
  await writeFile(path.join(SHOTS, 'e2e-results.json'), JSON.stringify(results, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch(async (err) => {
  console.error(err);
  await db.end().catch(() => {});
  // A failed step leaves the browser open, which would keep the process alive: end it explicitly.
  process.exit(1);
});
