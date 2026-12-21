const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const DB_SCHEMA = (process.env.DB_SCHEMA || 'recruitpulse_bogdanov').replace(/[^a-zA-Z0-9_]/g, '') || 'recruitpulse_bogdanov';
const SQLITE_FILE = path.join(__dirname, '..', 'data', 'recruitpulse_bogdanov.db');

function hashPass(password) {
  const salt = 'rp_bogdanov_481_salt';
  return crypto.scryptSync(String(password), salt, 32).toString('hex');
}

function checkPass(password, hash) {
  return hashPass(password) === hash;
}

class RecruitPulseDatabase {
  constructor() {
    this.engine = 'uninitialized';
    this.label = '';
    this.schema = DB_SCHEMA;
    this.pool = null;
    this.sqlite = null;
  }

  async init() {
    const dbUrl = process.env.DATABASE_URL;
    if (dbUrl) {
      try {
        const parsedHost = (() => { try { return new URL(dbUrl).hostname; } catch (_) { return ''; } })();
        const isLocal = parsedHost === 'localhost' || parsedHost === '127.0.0.1';
        const isRenderInternal = parsedHost.startsWith('dpg-') && !parsedHost.includes('.');
        const sslModes = (isLocal || isRenderInternal)
          ? [false, { rejectUnauthorized: false }]
          : [{ rejectUnauthorized: false }, false];
        let pool = null;
        let client = null;
        let lastErr = null;
        for (const sslOption of sslModes) {
          const candidatePool = new Pool({
            connectionString: dbUrl,
            ssl: sslOption,
            connectionTimeoutMillis: 8000
          });
          try {
            client = await candidatePool.connect();
            pool = candidatePool;
            break;
          } catch (connectErr) {
            lastErr = connectErr;
            await candidatePool.end().catch(() => {});
          }
        }
        if (!client || !pool) throw lastErr || new Error('PostgreSQL connection failed');
        try {
          await client.query(`CREATE SCHEMA IF NOT EXISTS "${this.schema}"`);
          await client.query(`SET search_path TO "${this.schema}", public`);
        } finally {
          client.release();
        }
        this.pool = pool;
        this.engine = 'postgresql';
        this.label = isLocal
          ? `PostgreSQL 18 (локальная БД, схема ${this.schema})`
          : `PostgreSQL (Render Cloud, схема ${this.schema})`;
        await this.setupPostgresTables();
        await this.seedIfNeeded();
        await this.ensureAdminDisplayName();
        return;
      } catch (err) {
        console.warn('[DB2] PostgreSQL недоступен, переключение на SQLite:', err.message);
      }
    }

    const { DatabaseSync } = require('node:sqlite');
    fs.mkdirSync(path.dirname(SQLITE_FILE), { recursive: true });
    this.sqlite = new DatabaseSync(SQLITE_FILE);
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
    this.engine = 'sqlite';
    this.label = `SQLite (${path.basename(SQLITE_FILE)})`;
    await this.setupSqliteTables();
    await this.seedIfNeeded();
    await this.ensureAdminDisplayName();
  }

  async ensureAdminDisplayName() {
    await this.query("UPDATE accounts SET display_name = $1 WHERE login = $2", ['Богданов Андрей Алексеевич', 'admin']);
  }

  toSqlite(sql, params) {
    const flat = [];
    const text = sql.replace(/\$(\d+)/g, (_, n) => {
      const idx = Number(n) - 1;
      flat.push(params[idx] === undefined ? null : params[idx]);
      return '?';
    });
    return { text, flat };
  }

  async query(sql, params = []) {
    if (this.engine === 'postgresql') {
      const client = await this.pool.connect();
      try {
        await client.query(`SET search_path TO "${this.schema}", public`);
        const res = await client.query(sql, params);
        return { rows: res.rows, rowCount: res.rowCount };
      } finally {
        client.release();
      }
    }
    const { text, flat } = this.toSqlite(sql, params);
    const upper = text.trim().toUpperCase();
    const stmt = this.sqlite.prepare(text);
    if (upper.startsWith('SELECT') || upper.includes('RETURNING')) {
      const rows = stmt.all(...flat);
      return { rows, rowCount: rows.length };
    }
    const info = stmt.run(...flat);
    return { rows: [], rowCount: info.changes || 0 };
  }

  async withTransaction(fn) {
    if (this.engine === 'postgresql') {
      const client = await this.pool.connect();
      try {
        await client.query(`SET search_path TO "${this.schema}", public`);
        await client.query('BEGIN');
        const tx = {
          query: async (sql, params = []) => {
            const res = await client.query(sql, params);
            return { rows: res.rows, rowCount: res.rowCount };
          }
        };
        const out = await fn(tx);
        await client.query('COMMIT');
        return out;
      } catch (err) {
        try { await client.query('ROLLBACK'); } catch (_) {}
        throw err;
      } finally {
        client.release();
      }
    }

    this.sqlite.exec('BEGIN TRANSACTION');
    try {
      const tx = {
        query: async (sql, params = []) => {
          const { text, flat } = this.toSqlite(sql, params);
          const upper = text.trim().toUpperCase();
          const stmt = this.sqlite.prepare(text);
          if (upper.startsWith('SELECT') || upper.includes('RETURNING')) {
            const rows = stmt.all(...flat);
            return { rows, rowCount: rows.length };
          }
          const info = stmt.run(...flat);
          return { rows: [], rowCount: info.changes || 0 };
        }
      };
      const out = await fn(tx);
      this.sqlite.exec('COMMIT');
      return out;
    } catch (err) {
      try { this.sqlite.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  }

  async setupPostgresTables() {
    let sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
    sql = sql.replace(/recruitpulse_bogdanov/g, this.schema);
    const client = await this.pool.connect();
    try {
      await client.query(sql);
    } finally {
      client.release();
    }
  }

  async setupSqliteTables() {
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        login TEXT NOT NULL UNIQUE,
        pass_hash TEXT NOT NULL,
        display_name TEXT NOT NULL,
        access_role TEXT NOT NULL CHECK (access_role IN ('admin', 'recruiter', 'viewer')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS divisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL UNIQUE,
        manager_name TEXT NOT NULL,
        region TEXT NOT NULL,
        summary TEXT DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS job_openings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        position_name TEXT NOT NULL,
        division_id INTEGER NOT NULL REFERENCES divisions(id) ON DELETE RESTRICT,
        age_from INTEGER NOT NULL DEFAULT 18 CHECK (age_from >= 16 AND age_from <= 75),
        age_to INTEGER NOT NULL DEFAULT 60 CHECK (age_to >= age_from AND age_to <= 80),
        gender_pref TEXT NOT NULL DEFAULT 'Любой' CHECK (gender_pref IN ('Любой', 'Мужской', 'Женский')),
        exp_min INTEGER NOT NULL DEFAULT 0 CHECK (exp_min >= 0 AND exp_min <= 50),
        education_req TEXT NOT NULL DEFAULT 'Любое',
        pay_min INTEGER NOT NULL DEFAULT 50000 CHECK (pay_min >= 0),
        pay_max INTEGER NOT NULL DEFAULT 150000 CHECK (pay_max >= pay_min),
        city TEXT NOT NULL DEFAULT 'Екатеринбург',
        key_skills TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL DEFAULT 'Открыта' CHECK (state IN ('Открыта', 'Срочная', 'На паузе', 'Закрыта')),
        details TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS specialists (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        full_name TEXT NOT NULL,
        age INTEGER NOT NULL CHECK (age >= 16 AND age <= 80),
        gender TEXT NOT NULL CHECK (gender IN ('Мужской', 'Женский')),
        work_years INTEGER NOT NULL DEFAULT 0 CHECK (work_years >= 0 AND work_years <= 60),
        education TEXT NOT NULL,
        profession TEXT NOT NULL,
        desired_pay INTEGER NOT NULL CHECK (desired_pay >= 0),
        city TEXT NOT NULL,
        competencies TEXT NOT NULL DEFAULT '',
        availability TEXT NOT NULL DEFAULT 'Свободен' CHECK (availability IN ('Свободен', 'На рассмотрении', 'Предложение', 'Принят', 'Архив')),
        phone TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        messenger TEXT DEFAULT '',
        about TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS placements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        opening_id INTEGER NOT NULL REFERENCES job_openings(id) ON DELETE CASCADE,
        specialist_id INTEGER NOT NULL REFERENCES specialists(id) ON DELETE CASCADE,
        fit_percent INTEGER NOT NULL DEFAULT 0 CHECK (fit_percent >= 0 AND fit_percent <= 100),
        pipeline_stage TEXT NOT NULL DEFAULT 'Кандидат выбран' CHECK (pipeline_stage IN ('Кандидат выбран', 'Собеседование', 'Проверка СБ', 'Оффер', 'Оформлен', 'Отказ')),
        recruiter_note TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (opening_id, specialist_id)
      );

      CREATE TABLE IF NOT EXISTS validation_journal (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        level TEXT NOT NULL CHECK (level IN ('INFO', 'WARN', 'ERROR', 'OK')),
        component TEXT NOT NULL,
        summary TEXT NOT NULL,
        vars_snapshot TEXT DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
  }

  async seedIfNeeded() {
    const cnt = await this.query('SELECT COUNT(*) AS cnt FROM accounts');
    if (Number(cnt.rows[0].cnt) > 0) return;

    await this.withTransaction(async (tx) => {
      const accounts = [
        ['admin', hashPass('admin123'), 'Богданов Андрей Алексеевич', 'admin'],
        ['hr_andrey', hashPass('andrey123'), 'Крылова Марина Сергеевна', 'recruiter'],
        ['guest', hashPass('guest123'), 'Соловьёв Игорь Петрович', 'viewer']
      ];
      for (const acc of accounts) {
        await tx.query('INSERT INTO accounts (login, pass_hash, display_name, access_role) VALUES ($1,$2,$3,$4)', acc);
      }

      const divisions = [
        ['Автотранспортный и сервисный центр', 'Воронов С.Е.', 'Екатеринбург', 'Обслуживание корпоративного автопарка, диагностика и приёмка'],
        ['Производственно-технический отдел', 'Никифоров П.Г.', 'Челябинск', 'Технологический контроль, КИПиА, эксплуатация оборудования'],
        ['Складская и транспортная логистика', 'Ефимова О.В.', 'Екатеринбург', 'Маршрутизация поставок, WMS-учёт и управление запасами'],
        ['Отдел закупок и снабжения', 'Захаров А.М.', 'Тюмень', 'Работа с поставщиками, тендеры, контроль контрактов'],
        ['Коммерческий департамент', 'Ковалёва Е.А.', 'Пермь', 'B2B-продажи, ведение ключевых клиентов и CRM-аналитика'],
        ['Финансово-экономический блок', 'Семёнов В.К.', 'Екатеринбург', 'Бюджетирование, управленческий учёт, 1С и налоговый контроль']
      ];
      const divIds = [];
      for (const div of divisions) {
        const r = await tx.query('INSERT INTO divisions (title, manager_name, region, summary) VALUES ($1,$2,$3,$4) RETURNING id', div);
        divIds.push(r.rows[0].id);
      }

      const openings = [
        ['Инженер-механик сервисного центра', divIds[0], 24, 52, 'Мужской', 3, 'Высшее', 95000, 145000, 'Екатеринбург', 'Диагностика, Автосервис, Ремонт ДВС, Техдокументация, 1С', 'Срочная', 'Организация технического обслуживания автопарка и контроль качества работ.'],
        ['Автоэлектрик-диагност', divIds[0], 22, 48, 'Мужской', 2, 'Среднее специальное', 90000, 150000, 'Екатеринбург', 'Автоэлектрика, OBD-II, Диагностика, Электросхемы, Пайка', 'Открыта', 'Поиск и устранение неисправностей электронных блоков и проводки коммерческих авто.'],
        ['Инженер-технолог производства', divIds[1], 25, 50, 'Любой', 3, 'Высшее', 100000, 155000, 'Челябинск', 'AutoCAD, КОМПАС-3Д, ГОСТ, Техпроцессы, ОТК', 'Открыта', 'Разработка технологических карт, нормирование и оптимизация производственных циклов.'],
        ['Инженер КИПиА и автоматизации', divIds[1], 23, 55, 'Мужской', 2, 'Высшее', 110000, 170000, 'Челябинск', 'ПЛК, SCADA, Электротехника, КИПиА, Монтаж', 'Срочная', 'Наладка контрольно-измерительных приборов и промышленных контроллеров.'],
        ['Логист-диспетчер грузоперевозок', divIds[2], 21, 45, 'Любой', 2, 'Среднее специальное', 75000, 115000, 'Екатеринбург', '1С:Логистика, Маршрутизация, Excel, WMS, Документооборот', 'Открыта', 'Координация рейсов, контроль сроков доставки и работа с транспортными накладными.'],
        ['Руководитель складского комплекса', divIds[2], 28, 52, 'Мужской', 4, 'Высшее', 120000, 180000, 'Тюмень', 'WMS, Управление персоналом, Инвентаризация, 1С, Охрана труда', 'Открыта', 'Организация бесперебойной работы склада класса А, управление сменами.'],
        ['Специалист по закупкам и тендерам', divIds[3], 23, 44, 'Любой', 2, 'Высшее', 85000, 130000, 'Тюмень', '44-ФЗ, 223-ФЗ, Закупки, Excel, Переговоры, 1С', 'Открыта', 'Поиск поставщиков запчастей и материалов, проведение конкурентных процедур.'],
        ['Менеджер по работе с корпоративными клиентами', divIds[4], 22, 42, 'Любой', 2, 'Высшее', 90000, 160000, 'Пермь', 'B2B-продажи, CRM, Переговоры, Договоры, Презентации', 'Срочная', 'Привлечение и сопровождение корпоративных контрактов на обслуживание техники.'],
        ['Ведущий экономист по планированию', divIds[5], 25, 50, 'Женский', 3, 'Высшее', 95000, 140000, 'Екатеринбург', '1С:Предприятие, Бюджетирование, Excel, Финансовый анализ, БДДС', 'Открыта', 'Составление бюджетов подразделений, план-фактный анализ себестоимости.'],
        ['Специалист по охране труда и промбезопасности', divIds[1], 24, 58, 'Любой', 2, 'Высшее', 80000, 120000, 'Пермь', 'Охрана труда, СОУТ, Инструктажи, ГОСТ, Документооборот', 'На паузе', 'Ведение журналов, проведение инструктажей и взаимодействие с надзорными органами.']
      ];
      const openIds = [];
      for (const op of openings) {
        const r = await tx.query(
          `INSERT INTO job_openings (
            position_name, division_id, age_from, age_to, gender_pref, exp_min,
            education_req, pay_min, pay_max, city, key_skills, state, details
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
          op
        );
        openIds.push(r.rows[0].id);
      }

      const specialists = [
        ['Морозов Дмитрий Викторович', 35, 'Мужской', 11, 'Высшее', 'Инженер-механик', 130000, 'Екатеринбург', 'Диагностика, Автосервис, Ремонт ДВС, Техдокументация, 1С', 'Свободен', '+7 (922) 104-55-12', 'd.morozov@rp-hr.ru', '@dmorozov_auto', 'Опыт руководства ремонтной зоной на 12 постов, права категорий B, C.'],
        ['Кравцов Антон Олегович', 28, 'Мужской', 6, 'Среднее специальное', 'Автоэлектрик-диагност', 135000, 'Екатеринбург', 'Автоэлектрика, OBD-II, Диагностика, Электросхемы, Пайка', 'Свободен', '+7 (912) 608-22-91', 'a.kravtsov@rp-hr.ru', '@akravtsov_diag', 'Специалист по дилерскому диагностическому оборудованию, ремонт CAN-шин.'],
        ['Смирнова Татьяна Николаевна', 33, 'Женский', 8, 'Высшее', 'Инженер-технолог', 138000, 'Челябинск', 'AutoCAD, КОМПАС-3Д, ГОСТ, Техпроцессы, ОТК', 'На рассмотрении', '+7 (951) 412-77-30', 't.smirnova@rp-hr.ru', '@tsmirnova_tech', 'Внедряла стандарты бережливого производства и обновляла маршрутные карты.'],
        ['Гаврилов Алексей Борисович', 40, 'Мужской', 14, 'Высшее', 'Инженер КИПиА', 160000, 'Челябинск', 'ПЛК, SCADA, Электротехника, КИПиА, Монтаж', 'Свободен', '+7 (908) 553-19-44', 'a.gavrilov@rp-hr.ru', '@agavrilov_plc', '4 группа электробезопасности, пусконаладка Siemens и ОВЕН.'],
        ['Кузнецова Олеся Игоревна', 27, 'Женский', 4, 'Высшее', 'Логист-диспетчер', 95000, 'Екатеринбург', '1С:Логистика, Маршрутизация, Excel, WMS, Документооборот', 'Свободен', '+7 (904) 981-63-25', 'o.kuznetsova@rp-hr.ru', '@okuznetsova_log', 'Ежедневная координация до 45 машин по УрФО, низкий процент срывов.'],
        ['Трофимов Вячеслав Юрьевич', 44, 'Мужской', 17, 'Высшее', 'Начальник склада', 165000, 'Тюмень', 'WMS, Управление персоналом, Инвентаризация, 1С, Охрана труда', 'Свободен', '+7 (919) 920-41-08', 'v.trofimov@rp-hr.ru', '@vtrofimov_wms', 'Запускал адресное хранение на складе 14 000 м², штат 38 человек.'],
        ['Лебедева Наталья Андреевна', 31, 'Женский', 6, 'Высшее', 'Менеджер по закупкам', 118000, 'Тюмень', '44-ФЗ, 223-ФЗ, Закупки, Excel, Переговоры, 1С', 'Свободен', '+7 (922) 478-11-53', 'n.lebedeva@rp-hr.ru', '@nlebedeva_proc', 'Снизила стоимость закупок комплектующих на 11% за счёт прямых контрактов.'],
        ['Козлов Станислав Евгеньевич', 29, 'Мужской', 5, 'Высшее', 'Менеджер B2B-продаж', 140000, 'Пермь', 'B2B-продажи, CRM, Переговоры, Договоры, Презентации', 'На рассмотрении', '+7 (912) 881-34-60', 's.kozlov@rp-hr.ru', '@skozlov_b2b', 'Работа в Битрикс24 и amoCRM, личный портфель корпоративных автопарков.'],
        ['Баранова Елена Павловна', 37, 'Женский', 12, 'Высшее', 'Ведущий экономист', 132000, 'Екатеринбург', '1С:Предприятие, Бюджетирование, Excel, Финансовый анализ, БДДС', 'Свободен', '+7 (902) 264-90-17', 'e.baranova@rp-hr.ru', '@ebaranova_fin', 'Свободное владение сводными таблицами, макросами Excel и управленческим учётом.'],
        ['Степанов Владимир Геннадьевич', 49, 'Мужской', 21, 'Высшее', 'Инженер по охране труда', 110000, 'Пермь', 'Охрана труда, СОУТ, Инструктажи, ГОСТ, Документооборот', 'Свободен', '+7 (902) 809-15-72', 'v.stepanov@rp-hr.ru', '@vstepanov_ot', 'Аттестация Ростехнадзора, успешное прохождение проверок ГИТ без штрафов.'],
        ['Егоров Руслан Тимурович', 26, 'Мужской', 4, 'Среднее специальное', 'Мастер-приёмщик / Механик', 105000, 'Екатеринбург', 'Автосервис, Диагностика, 1С, Переговоры, Ремонт ДВС', 'Свободен', '+7 (912) 219-48-63', 'r.egorov@rp-hr.ru', '@regorov_srv', 'Ведение заказ-нарядов в 1С:Автосервис, высокая оценка удовлетворённости клиентов.'],
        ['Павлова Кристина Максимовна', 24, 'Женский', 2, 'Высшее', 'Младший логист', 82000, 'Челябинск', 'Маршрутизация, Excel, Документооборот, 1С:Логистика, CRM', 'Свободен', '+7 (951) 774-20-19', 'k.pavlova@rp-hr.ru', '@kpavlova_log', 'Оперативное оформление ТТН и взаимодействие с водителями-экспедиторами.'],
        ['Макаров Евгений Сергеевич', 32, 'Мужской', 8, 'Высшее', 'Инженер-конструктор', 142000, 'Челябинск', 'КОМПАС-3Д, AutoCAD, ГОСТ, Техпроцессы, Техдокументация', 'Свободен', '+7 (908) 045-62-88', 'e.makarov@rp-hr.ru', '@emakarov_cad', 'Проектирование оснастки и узлов спецтехники, сопровождение в цехе.'],
        ['Орловский Максим Денисович', 30, 'Мужской', 6, 'Высшее', 'Специалист по тендерам', 125000, 'Екатеринбург', '44-ФЗ, 223-ФЗ, Закупки, Договоры, Excel, Переговоры', 'Свободен', '+7 (922) 159-03-41', 'm.orlovsky@rp-hr.ru', '@morlovsky_tnd', 'Опыт аккредитации на 8 ЭТП, подготовка сложных технических заданий.'],
        ['Федотова Светлана Витальевна', 42, 'Женский', 16, 'Высшее', 'Финансовый контролёр', 148000, 'Тюмень', 'Финансовый анализ, 1С:Предприятие, Бюджетирование, Excel, БДДС', 'Предложение', '+7 (919) 933-71-04', 's.fedotova@rp-hr.ru', '@sfedotova_fin', 'Контроль дебиторской задолженности, расчёт рентабельности филиалов.'],
        ['Игнатов Павел Аркадьевич', 23, 'Мужской', 2, 'Среднее специальное', 'Техник КИПиА', 92000, 'Пермь', 'КИПиА, Электротехника, Монтаж, Пайка, Электросхемы', 'Свободен', '+7 (912) 480-95-21', 'p.ignatov@rp-hr.ru', '@pignatov_kip', 'Чтение принципиальных схем, калибровка датчиков давления и температуры.'],
        ['Белякова Юлия Романовна', 29, 'Женский', 5, 'Высшее', 'Менеджер клиентского сервиса', 112000, 'Пермь', 'CRM, B2B-продажи, Переговоры, Документооборот, Презентации', 'Свободен', '+7 (902) 471-38-66', 'y.belyakova@rp-hr.ru', '@ybelyakova_crm', 'Увеличила повторные продажи сервисных договоров на 24% за год.'],
        ['Зиновьев Олег Владимирович', 39, 'Мужской', 13, 'Высшее', 'Руководитель транспортного отдела', 175000, 'Екатеринбург', 'Управление персоналом, 1С:Логистика, Маршрутизация, Охрана труда, Автосервис', 'Свободен', '+7 (912) 204-86-59', 'o.zinoviev@rp-hr.ru', '@ozinoviev_tr', 'Контроль ГСМ, техосмотров, графика ремонтов и диспетчеризации.'],
        ['Антонова Анастасия Валерьевна', 26, 'Женский', 3, 'Высшее', 'Экономист-аналитик', 98000, 'Челябинск', 'Excel, 1С:Предприятие, Финансовый анализ, Бюджетирование', 'Свободен', '+7 (951) 118-50-92', 'a.antonova@rp-hr.ru', '@aantonova_ec', 'Автоматизировала еженедельную отчётность по остаткам и маржинальности.'],
        ['Чернов Игорь Анатольевич', 46, 'Мужской', 19, 'Среднее специальное', 'Мастер по ремонту ДВС и трансмиссий', 140000, 'Тюмень', 'Ремонт ДВС, Диагностика, Автосервис, Техдокументация, Автоэлектрика', 'Свободен', '+7 (922) 267-04-39', 'i.chernov@rp-hr.ru', '@ichernov_dvs', 'Капитальный ремонт дизельных двигателей и гидромеханических КПП.'],
        ['Васильева Маргарита Львовна', 34, 'Женский', 9, 'Высшее', 'Специалист ОТК и стандартизации', 115000, 'Екатеринбург', 'ОТК, ГОСТ, Техпроцессы, Охрана труда, Документооборот', 'Свободен', '+7 (904) 388-74-11', 'm.vasileva@rp-hr.ru', '@mvasileva_otk', 'Проведение внутренних аудитов ISO 9001 и входного контроля комплектующих.'],
        ['Новиков Арсений Кириллович', 22, 'Мужской', 1, 'Неполное высшее', 'Помощник специалиста по закупкам', 72000, 'Екатеринбург', 'Excel, 1С, Закупки, Документооборот, Переговоры', 'Свободен', '+7 (992) 014-63-70', 'a.novikov@rp-hr.ru', '@anovikov_sup', 'Быстрая работа с прайсами, сверка счетов и контроль поставок на склад.'],
        ['Сафонов Григорий Иванович', 36, 'Мужской', 10, 'Высшее', 'Инженер АСУ ТП', 168000, 'Екатеринбург', 'ПЛК, SCADA, КИПиА, Электротехника, AutoCAD', 'Свободен', '+7 (912) 643-29-15', 'g.safonov@rp-hr.ru', '@gsafonov_asu', 'Разработка шкафов автоматики и диспетчеризация котельных/цехов.'],
        ['Демидова Полина Олеговна', 28, 'Женский', 5, 'Высшее', 'Координатор складских операций', 108000, 'Тюмень', 'WMS, Инвентаризация, 1С, Excel, Управление персоналом', 'Архив', '+7 (919) 945-82-30', 'p.demidova@rp-hr.ru', '@pdemidova_skl', 'Успешная реорганизация зоны приёмки и сокращение пересортицы в 3 раза.']
      ];
      const specIds = [];
      for (const sp of specialists) {
        const r = await tx.query(
          `INSERT INTO specialists (
            full_name, age, gender, work_years, education, profession,
            desired_pay, city, competencies, availability, phone, email, messenger, about
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
          sp
        );
        specIds.push(r.rows[0].id);
      }

      const placements = [
        [openIds[0], specIds[0], 98, 'Собеседование', 'Идеальный опыт механика и знания 1С в Екатеринбурге'],
        [openIds[1], specIds[1], 97, 'Кандидат выбран', 'Опыт с дилерскими сканерами и CAN-шинами'],
        [openIds[2], specIds[2], 95, 'Собеседование', 'Уверенный КОМПАС-3Д, AutoCAD и стандарты ГОСТ'],
        [openIds[3], specIds[3], 96, 'Проверка СБ', 'Высокая квалификация ПЛК/SCADA, 4 гр. электробезопасности'],
        [openIds[4], specIds[4], 94, 'Кандидат выбран', 'Опыт ведения маршрутов УрФО и 1С:Логистика'],
        [openIds[5], specIds[5], 97, 'Оффер', 'Большой опыт запуска WMS и управления сменами'],
        [openIds[7], specIds[7], 95, 'Собеседование', 'Сильные навыки B2B-продаж и CRM в Перми'],
        [openIds[8], specIds[8], 96, 'Кандидат выбран', 'Полное соответствие по бюджетированию и 1С']
      ];
      for (const pl of placements) {
        await tx.query('INSERT INTO placements (opening_id, specialist_id, fit_percent, pipeline_stage, recruiter_note) VALUES ($1,$2,$3,$4,$5)', pl);
      }

      const journal = [
        ['DB_INIT', 'OK', 'RecruitPulseDatabase', 'Создана схема БД recruitpulse_bogdanov и загружены стартовые данные в транзакции COMMIT.', JSON.stringify({ divisions: 6, openings: 10, specialists: 24, placements: 8 })],
        ['DEFENSIVE', 'INFO', 'DefensiveGuard', 'Активирован контроль входных/выходных данных и локализация ошибок (ПЗ 4-5).', JSON.stringify({ validators: 15, xssShield: true })],
        ['OPTIMIZER', 'INFO', 'SpecialistBucketIndex', 'Инициализирован бакет-индекс возрастов, инвертированный индекс навыков и MergeSort O(k log k) для ПЗ 6-7.', JSON.stringify({ bucketStep: 5, sort: 'MergeSort' })]
      ];
      for (const row of journal) {
        await tx.query('INSERT INTO validation_journal (event_type, level, component, summary, vars_snapshot) VALUES ($1,$2,$3,$4,$5)', row);
      }
    });
  }
}

module.exports = {
  db: new RecruitPulseDatabase(),
  hashPass,
  checkPass
};
