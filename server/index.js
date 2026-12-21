require('dotenv').config();
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const { db, hashPass, checkPass } = require('./database');
const {
  PIPELINE_STAGES,
  cleanStr,
  validateSpecialist,
  validateOpening,
  validateFilterQuery,
  verifyOutputContract,
  executeDiagnosticCases
} = require('./defensiveGuard');
const {
  runBaselineSearch,
  SpecialistBucketIndex,
  runPerfComparison
} = require('./matcherEngine');

const app = express();
const PORT = Number(process.env.PORT) || 3002;
const SECRET = process.env.SESSION_SECRET || 'recruitpulse-bogdanov-481-secret-key';

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

function signToken(acc) {
  const body = Buffer.from(JSON.stringify({
    id: acc.id,
    login: acc.login,
    display_name: acc.display_name,
    access_role: acc.access_role,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function readToken(tok) {
  if (!tok || typeof tok !== 'string' || !tok.includes('.')) return null;
  const [body, sig] = tok.split('.');
  const expected = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (sig !== expected) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

async function writeJournal(eventType, level, component, summary, vars = {}) {
  try {
    await db.query(
      'INSERT INTO validation_journal (event_type, level, component, summary, vars_snapshot) VALUES ($1,$2,$3,$4,$5)',
      [eventType, level, component, summary, JSON.stringify(vars)]
    );
  } catch (_) {}
}

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const tok = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  const acc = readToken(tok);
  if (!acc) return res.status(401).json({ error: 'Необходима авторизация.' });
  req.account = acc;
  next();
}

function requireEditor(req, res, next) {
  if (req.account.access_role === 'viewer') return res.status(403).json({ error: 'Недостаточно прав (режим только чтение).' });
  next();
}

function requireAdmin(req, res, next) {
  if (req.account.access_role !== 'admin') return res.status(403).json({ error: 'Доступно только администратору.' });
  next();
}

app.get('/api/health', async (_req, res) => {
  try {
    const o = await db.query('SELECT COUNT(*) AS cnt FROM job_openings');
    const s = await db.query('SELECT COUNT(*) AS cnt FROM specialists');
    res.json({
      status: 'ok',
      app: 'СпецПодбор / RecruitPulse (Богданов А.А.)',
      engine: db.engine,
      dbLabel: db.label,
      schema: db.schema,
      counts: { openings: Number(o.rows[0].cnt), specialists: Number(s.rows[0].cnt) }
    });
  } catch (err) {
    res.status(500).json({ status: 'error', error: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const login = cleanStr(req.body.login, 60);
    const password = String(req.body.password || '');
    const found = await db.query('SELECT * FROM accounts WHERE login = $1', [login]);
    const acc = found.rows[0];
    if (!acc || !checkPass(password, acc.pass_hash)) {
      await writeJournal('AUTH', 'WARN', 'AuthService', `Отклонён вход для «${login}».`, { login });
      return res.status(401).json({ error: 'Неверный логин или пароль.' });
    }
    res.json({
      token: signToken(acc),
      account: { id: acc.id, login: acc.login, display_name: acc.display_name, access_role: acc.access_role }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const display_name = cleanStr(req.body.display_name, 150);
    const login = cleanStr(req.body.login, 60).toLowerCase();
    const password = String(req.body.password || '');
    const access_role = ['recruiter', 'viewer'].includes(req.body.access_role) ? req.body.access_role : 'viewer';
    if (display_name.length < 3) return res.status(400).json({ error: 'ФИО должно содержать минимум 3 символа.' });
    if (!/^[a-z0-9_.-]{3,40}$/i.test(login)) return res.status(400).json({ error: 'Логин от 3 символов (латиница/цифры).' });
    if (password.length < 6) return res.status(400).json({ error: 'Пароль не менее 6 символов.' });

    const exists = await db.query('SELECT id FROM accounts WHERE login = $1', [login]);
    if (exists.rows.length > 0) return res.status(409).json({ error: 'Логин уже занят.' });

    const created = await db.query(
      'INSERT INTO accounts (login, pass_hash, display_name, access_role) VALUES ($1,$2,$3,$4) RETURNING id, login, display_name, access_role',
      [login, hashPass(password), display_name, access_role]
    );
    const acc = created.rows[0];
    await writeJournal('AUTH', 'OK', 'AuthService', `Создана учётная запись «${login}».`, { login, access_role });
    res.status(201).json({ token: signToken(acc), account: acc });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ account: req.account, dbEngine: db.engine, dbLabel: db.label });
});

app.get('/api/summary', requireAuth, async (_req, res) => {
  const [openRes, specRes, plRes, divRes, jRes] = await Promise.all([
    db.query('SELECT * FROM job_openings ORDER BY id DESC'),
    db.query('SELECT * FROM specialists ORDER BY id DESC'),
    db.query(`
      SELECT p.*, o.position_name, s.full_name, s.profession
      FROM placements p
      JOIN job_openings o ON o.id = p.opening_id
      JOIN specialists s ON s.id = p.specialist_id
      ORDER BY p.id DESC
    `),
    db.query('SELECT * FROM divisions ORDER BY id ASC'),
    db.query('SELECT * FROM validation_journal ORDER BY id DESC LIMIT 8')
  ]);

  const openings = openRes.rows;
  const specialists = specRes.rows;
  const avgPay = specialists.length
    ? Math.round(specialists.reduce((acc, item) => acc + Number(item.desired_pay), 0) / specialists.length)
    : 0;

  const byDivision = divRes.rows.map((d) => ({
    id: d.id,
    title: d.title,
    count: openings.filter((o) => Number(o.division_id) === Number(d.id)).length
  }));

  const cityCounts = {};
  for (const s of specialists) cityCounts[s.city] = (cityCounts[s.city] || 0) + 1;

  res.json({
    dbEngine: db.engine,
    dbLabel: db.label,
    schema: db.schema,
    kpi: {
      openingsTotal: openings.length,
      urgentOpenings: openings.filter((o) => o.state === 'Срочная').length,
      specialistsTotal: specialists.length,
      freeSpecialists: specialists.filter((s) => s.availability === 'Свободен').length,
      placementsTotal: plRes.rows.length,
      divisionsTotal: divRes.rows.length,
      avgPay
    },
    byDivision,
    byCity: Object.entries(cityCounts).map(([city, count]) => ({ city, count })).sort((a, b) => b.count - a.count),
    recentPlacements: plRes.rows.slice(0, 6),
    recentJournal: jRes.rows
  });
});

app.get('/api/divisions', requireAuth, async (_req, res) => {
  const result = await db.query(`
    SELECT d.*, (SELECT COUNT(*) FROM job_openings o WHERE o.division_id = d.id) AS openings_count
    FROM divisions d ORDER BY d.id ASC
  `);
  res.json(result.rows);
});

app.post('/api/divisions', requireAuth, requireEditor, async (req, res) => {
  try {
    const title = cleanStr(req.body.title, 120);
    const manager_name = cleanStr(req.body.manager_name, 120);
    const region = cleanStr(req.body.region, 100);
    const summary = cleanStr(req.body.summary, 500);
    if (title.length < 2 || manager_name.length < 2 || region.length < 2) {
      return res.status(400).json({ error: 'Заполните название, руководителя и регион подразделения.' });
    }
    const created = await db.query(
      'INSERT INTO divisions (title, manager_name, region, summary) VALUES ($1,$2,$3,$4) RETURNING *',
      [title, manager_name, region, summary]
    );
    res.status(201).json(created.rows[0]);
  } catch (_) {
    res.status(400).json({ error: 'Подразделение с таким названием уже существует.' });
  }
});

app.delete('/api/divisions/:id', requireAuth, requireEditor, async (req, res) => {
  const id = Number(req.params.id);
  const used = await db.query('SELECT COUNT(*) AS cnt FROM job_openings WHERE division_id = $1', [id]);
  if (Number(used.rows[0].cnt) > 0) return res.status(409).json({ error: 'Нельзя удалить подразделение с активными вакансиями (FK).' });
  await db.query('DELETE FROM divisions WHERE id = $1', [id]);
  res.json({ deleted: true });
});

app.get('/api/openings', requireAuth, async (_req, res) => {
  const result = await db.query(`
    SELECT o.*, d.title AS division_title
    FROM job_openings o
    LEFT JOIN divisions d ON d.id = o.division_id
    ORDER BY o.id ASC
  `);
  res.json(result.rows);
});

app.post('/api/openings', requireAuth, requireEditor, async (req, res) => {
  const check = validateOpening(req.body);
  if (!check.ok) {
    await writeJournal('VALIDATION', 'ERROR', 'OpeningsAPI.create', check.errors.map((e) => e.message).join(' | '), check.snapshot);
    return res.status(400).json({ error: check.errors[0].message, errors: check.errors, snapshot: check.snapshot });
  }
  const d = check.data;
  const created = await db.query(
    `INSERT INTO job_openings (
      position_name, division_id, age_from, age_to, gender_pref, exp_min,
      education_req, pay_min, pay_max, city, key_skills, state, details
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [d.position_name, d.division_id, d.age_from, d.age_to, d.gender_pref, d.exp_min, d.education_req, d.pay_min, d.pay_max, d.city, d.key_skills, d.state, d.details]
  );
  await writeJournal('CRUD', 'OK', 'OpeningsAPI.create', `Добавлена вакансия «${d.position_name}».`, { id: created.rows[0].id });
  res.status(201).json(created.rows[0]);
});

app.put('/api/openings/:id', requireAuth, requireEditor, async (req, res) => {
  const id = Number(req.params.id);
  const check = validateOpening(req.body);
  if (!check.ok) {
    await writeJournal('VALIDATION', 'ERROR', 'OpeningsAPI.update', check.errors.map((e) => e.message).join(' | '), check.snapshot);
    return res.status(400).json({ error: check.errors[0].message, errors: check.errors });
  }
  const d = check.data;
  const up = await db.query(
    `UPDATE job_openings SET
      position_name=$1, division_id=$2, age_from=$3, age_to=$4, gender_pref=$5, exp_min=$6,
      education_req=$7, pay_min=$8, pay_max=$9, city=$10, key_skills=$11, state=$12, details=$13
    WHERE id=$14 RETURNING *`,
    [d.position_name, d.division_id, d.age_from, d.age_to, d.gender_pref, d.exp_min, d.education_req, d.pay_min, d.pay_max, d.city, d.key_skills, d.state, d.details, id]
  );
  if (up.rows.length === 0) return res.status(404).json({ error: 'Вакансия не найдена.' });
  res.json(up.rows[0]);
});

app.delete('/api/openings/:id', requireAuth, requireEditor, async (req, res) => {
  await db.query('DELETE FROM job_openings WHERE id = $1', [Number(req.params.id)]);
  res.json({ deleted: true });
});

app.get('/api/specialists', requireAuth, async (_req, res) => {
  const result = await db.query('SELECT * FROM specialists ORDER BY id ASC');
  res.json(result.rows);
});

app.post('/api/specialists', requireAuth, requireEditor, async (req, res) => {
  const check = validateSpecialist(req.body);
  if (!check.ok) {
    await writeJournal('VALIDATION', 'ERROR', 'SpecialistsAPI.create', check.errors.map((e) => e.message).join(' | '), check.snapshot);
    return res.status(400).json({ error: check.errors[0].message, errors: check.errors, snapshot: check.snapshot });
  }
  const d = check.data;
  const dup = await db.query('SELECT id FROM specialists WHERE LOWER(email) = LOWER($1)', [d.email]);
  if (dup.rows.length > 0) return res.status(409).json({ error: `Специалист с e-mail «${d.email}» уже есть в базе.` });

  const created = await db.query(
    `INSERT INTO specialists (
      full_name, age, gender, work_years, education, profession,
      desired_pay, city, competencies, availability, phone, email, messenger, about
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [d.full_name, d.age, d.gender, d.work_years, d.education, d.profession, d.desired_pay, d.city, d.competencies, d.availability, d.phone, d.email, d.messenger, d.about]
  );
  await writeJournal('CRUD', 'OK', 'SpecialistsAPI.create', `Зарегистрирован специалист «${d.full_name}».`, { id: created.rows[0].id });
  res.status(201).json(created.rows[0]);
});

app.put('/api/specialists/:id', requireAuth, requireEditor, async (req, res) => {
  const id = Number(req.params.id);
  const check = validateSpecialist(req.body);
  if (!check.ok) {
    await writeJournal('VALIDATION', 'ERROR', 'SpecialistsAPI.update', check.errors.map((e) => e.message).join(' | '), check.snapshot);
    return res.status(400).json({ error: check.errors[0].message, errors: check.errors });
  }
  const d = check.data;
  const dup = await db.query('SELECT id FROM specialists WHERE LOWER(email) = LOWER($1) AND id <> $2', [d.email, id]);
  if (dup.rows.length > 0) return res.status(409).json({ error: 'Этот e-mail уже используется другим специалистом.' });

  const up = await db.query(
    `UPDATE specialists SET
      full_name=$1, age=$2, gender=$3, work_years=$4, education=$5, profession=$6,
      desired_pay=$7, city=$8, competencies=$9, availability=$10, phone=$11, email=$12, messenger=$13, about=$14
    WHERE id=$15 RETURNING *`,
    [d.full_name, d.age, d.gender, d.work_years, d.education, d.profession, d.desired_pay, d.city, d.competencies, d.availability, d.phone, d.email, d.messenger, d.about, id]
  );
  if (up.rows.length === 0) return res.status(404).json({ error: 'Специалист не найден.' });
  res.json(up.rows[0]);
});

app.delete('/api/specialists/:id', requireAuth, requireEditor, async (req, res) => {
  await db.query('DELETE FROM specialists WHERE id = $1', [Number(req.params.id)]);
  res.json({ deleted: true });
});

app.post('/api/search', requireAuth, async (req, res) => {
  const check = validateFilterQuery(req.body || {});
  if (!check.ok) {
    await writeJournal('VALIDATION', 'ERROR', 'SearchFilter.validate', check.errors.map((e) => e.message).join(' | '), check.snapshot);
    return res.status(400).json({ error: check.errors[0].message, errors: check.errors, snapshot: check.snapshot });
  }
  const listRes = await db.query('SELECT * FROM specialists ORDER BY id ASC');
  const filter = check.data;
  const output = filter.mode === 'baseline'
    ? runBaselineSearch(listRes.rows, filter)
    : new SpecialistBucketIndex(listRes.rows).search(filter);

  const contract = verifyOutputContract(output.items);
  if (!contract.ok) {
    await writeJournal('VALIDATION', 'ERROR', 'SearchFilter.contract', contract.violations.join(' | '), output.metrics);
    return res.status(500).json({ error: 'Нарушение выходного контракта данных.' });
  }
  res.json({ ...output, varsSnapshot: check.snapshot, contractOk: true });
});

app.get('/api/placements', requireAuth, async (_req, res) => {
  const result = await db.query(`
    SELECT p.*, o.position_name, o.city AS opening_city,
           s.full_name, s.profession, s.phone, s.email
    FROM placements p
    JOIN job_openings o ON o.id = p.opening_id
    JOIN specialists s ON s.id = p.specialist_id
    ORDER BY p.id DESC
  `);
  res.json(result.rows);
});

app.post('/api/placements', requireAuth, requireEditor, async (req, res) => {
  try {
    const openingId = Number(req.body.opening_id);
    const specialistId = Number(req.body.specialist_id);
    const fitPercent = Math.max(0, Math.min(100, Number(req.body.fit_percent) || 82));
    const stage = PIPELINE_STAGES.includes(req.body.pipeline_stage) ? req.body.pipeline_stage : 'Кандидат выбран';
    const note = cleanStr(req.body.recruiter_note, 400);

    const row = await db.withTransaction(async (tx) => {
      const exists = await tx.query('SELECT id FROM placements WHERE opening_id=$1 AND specialist_id=$2', [openingId, specialistId]);
      if (exists.rows.length > 0) {
        const e = new Error('Специалист уже закреплён за данной вакансией.');
        e.statusCode = 409;
        throw e;
      }
      const ins = await tx.query(
        'INSERT INTO placements (opening_id, specialist_id, fit_percent, pipeline_stage, recruiter_note) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [openingId, specialistId, fitPercent, stage, note]
      );
      if (stage === 'Собеседование' || stage === 'Проверка СБ') {
        await tx.query("UPDATE specialists SET availability = 'На рассмотрении' WHERE id = $1", [specialistId]);
      } else if (stage === 'Оформлен') {
        await tx.query("UPDATE specialists SET availability = 'Принят' WHERE id = $1", [specialistId]);
      }
      return ins.rows[0];
    });
    await writeJournal('TRANSACTION', 'OK', 'PlacementsAPI.create', `COMMIT: специалист #${specialistId} направлен на вакансию #${openingId}.`, { openingId, specialistId, stage });
    res.status(201).json(row);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

app.put('/api/placements/:id', requireAuth, requireEditor, async (req, res) => {
  const id = Number(req.params.id);
  const stage = PIPELINE_STAGES.includes(req.body.pipeline_stage) ? req.body.pipeline_stage : 'Кандидат выбран';
  const note = cleanStr(req.body.recruiter_note, 400);
  const up = await db.withTransaction(async (tx) => {
    const r = await tx.query('UPDATE placements SET pipeline_stage=$1, recruiter_note=$2 WHERE id=$3 RETURNING *', [stage, note, id]);
    if (r.rows.length === 0) return null;
    if (stage === 'Оформлен') await tx.query("UPDATE specialists SET availability='Принят' WHERE id=$1", [r.rows[0].specialist_id]);
    if (stage === 'Оффер') await tx.query("UPDATE specialists SET availability='Предложение' WHERE id=$1", [r.rows[0].specialist_id]);
    return r.rows[0];
  });
  if (!up) return res.status(404).json({ error: 'Запись не найдена.' });
  res.json(up);
});

app.delete('/api/placements/:id', requireAuth, requireEditor, async (req, res) => {
  await db.query('DELETE FROM placements WHERE id = $1', [Number(req.params.id)]);
  res.json({ deleted: true });
});

app.post('/api/tx-lab', requireAuth, requireEditor, async (req, res) => {
  const action = req.body.action === 'rollback' ? 'rollback' : 'commit';
  const before = Number((await db.query('SELECT COUNT(*) AS cnt FROM validation_journal')).rows[0].cnt);
  const trace = ['1. BEGIN TRANSACTION — старт транзакции в БД'];

  if (action === 'rollback') {
    try {
      await db.withTransaction(async (tx) => {
        trace.push('2. INSERT промежуточной записи в validation_journal');
        await tx.query("INSERT INTO validation_journal (event_type, level, component, summary, vars_snapshot) VALUES ('TX_TMP','INFO','TxLab','Незафиксированная запись','{}')");
        trace.push('3. Возбуждение исключения (сбой бизнес-операции до Commit)');
        throw new Error('Тестовое исключение для проверки Rollback');
      });
    } catch (_) {
      trace.push('4. ROLLBACK — откат транзакции, промежуточная запись удалена');
    }
    const after = Number((await db.query('SELECT COUNT(*) AS cnt FROM validation_journal')).rows[0].cnt);
    return res.json({ action: 'rollback', before, after, unchanged: before === after, trace });
  }

  await db.withTransaction(async (tx) => {
    trace.push('2. INSERT проверочной записи в validation_journal');
    await tx.query(
      "INSERT INTO validation_journal (event_type, level, component, summary, vars_snapshot) VALUES ('TX_COMMIT','OK','TxLab','Фиксация транзакции COMMIT (ПР 1-3)',$1)",
      [JSON.stringify({ login: req.account.login })]
    );
    trace.push('3. COMMIT — окончательная фиксация изменений в БД');
  });
  const after = Number((await db.query('SELECT COUNT(*) AS cnt FROM validation_journal')).rows[0].cnt);
  res.json({ action: 'commit', before, after, unchanged: false, trace });
});

app.get('/api/journal', requireAuth, async (_req, res) => {
  const r = await db.query('SELECT * FROM validation_journal ORDER BY id DESC LIMIT 60');
  res.json(r.rows);
});

app.post('/api/journal/diagnostics', requireAuth, async (_req, res) => {
  const cases = executeDiagnosticCases();
  const okCount = cases.filter((c) => c.passed).length;
  await writeJournal('DIAG_SUITE', 'OK', 'DefensiveGuard', `Выполнены проверки ПЗ 4-5: ${okCount} из ${cases.length} успешно.`, { okCount, total: cases.length });
  res.json({ okCount, total: cases.length, cases });
});

app.post('/api/benchmark', requireAuth, async (_req, res) => {
  const listRes = await db.query('SELECT * FROM specialists ORDER BY id ASC');
  const report = runPerfComparison(listRes.rows);
  await writeJournal('BENCHMARK', 'OK', 'SpecialistBucketIndex', `Бенчмарк ПЗ 6-7: ускорение времени ×${report.summary.bestTimeGain}, операций ×${report.summary.bestOpsGain}.`, report.summary);
  res.json(report);
});

app.get('/api/accounts', requireAuth, requireAdmin, async (_req, res) => {
  const r = await db.query('SELECT id, login, display_name, access_role, created_at FROM accounts ORDER BY id ASC');
  res.json(r.rows);
});

app.delete('/api/accounts/:id', requireAuth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.account.id) return res.status(400).json({ error: 'Нельзя удалить собственную учётную запись.' });
  await db.query('DELETE FROM accounts WHERE id = $1', [id]);
  res.json({ deleted: true });
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

db.init()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`[СпецПодбор / RecruitPulse — Богданов А.А.] http://localhost:${PORT}`);
      console.log(`[СпецПодбор — БД] Активный драйвер: ${db.label}`);
    });
  })
  .catch((err) => {
    console.error('[FATAL]', err);
    process.exit(1);
  });
