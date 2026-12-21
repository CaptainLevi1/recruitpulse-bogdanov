// Модуль защитного программирования и локализации ошибок (ПЗ 4-5 — Богданов А.А.)
const GENDERS = ['Мужской', 'Женский'];
const OPENING_GENDERS = ['Любой', 'Мужской', 'Женский'];
const OPENING_STATES = ['Открыта', 'Срочная', 'На паузе', 'Закрыта'];
const SPEC_AVAILABILITY = ['Свободен', 'На рассмотрении', 'Предложение', 'Принят', 'Архив'];
const PIPELINE_STAGES = ['Кандидат выбран', 'Собеседование', 'Проверка СБ', 'Оффер', 'Оформлен', 'Отказ'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^[+0-9()\-\s]{7,25}$/;
const UNSAFE_RE = /<script|javascript:|onerror=|onload=|--\s|;\s*DROP\s+TABLE/i;

function cleanStr(val, limit = 300) {
  if (val === null || val === undefined) return '';
  return String(val).trim().slice(0, limit);
}

function checkInt(raw, field, errors, snapshot, { required = false, min = null, max = null } = {}) {
  snapshot[field] = raw;
  const empty = raw === '' || raw === null || raw === undefined;
  if (empty) {
    if (required) errors.push({ field, code: 'E_EMPTY', message: `Обязательное поле «${field}» не заполнено.` });
    return null;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    errors.push({ field, code: 'E_NOT_INT', message: `Поле «${field}» ожидает целое число (передано: ${String(raw)}).` });
    return null;
  }
  if (min !== null && num < min) errors.push({ field, code: 'E_MIN', message: `Поле «${field}» (${num}) ниже минимума (${min}).` });
  if (max !== null && num > max) errors.push({ field, code: 'E_MAX', message: `Поле «${field}» (${num}) выше максимума (${max}).` });
  return num;
}

function checkSafeText(val, field, errors) {
  if (UNSAFE_RE.test(val)) {
    errors.push({ field, code: 'E_INJECTION', message: `Обнаружена и заблокирована инъекция (XSS/SQL) в поле «${field}».` });
  }
}

function validateSpecialist(body) {
  const errors = [];
  const snapshot = {};

  const full_name = cleanStr(body.full_name, 150);
  snapshot.full_name = full_name;
  if (full_name.length < 3) errors.push({ field: 'full_name', code: 'E_LEN', message: 'ФИО специалиста должно быть не короче 3 символов.' });
  checkSafeText(full_name, 'full_name', errors);

  const age = checkInt(body.age, 'age', errors, snapshot, { required: true, min: 16, max: 80 });
  const work_years = checkInt(body.work_years, 'work_years', errors, snapshot, { required: true, min: 0, max: 60 });
  if (age !== null && work_years !== null && work_years > age - 14) {
    errors.push({
      field: 'work_years',
      code: 'E_LOGIC_WORK_AGE',
      message: `Логическая ошибка: стаж (${work_years} лет) не может превышать (возраст - 14) = ${age - 14} лет.`
    });
  }

  const gender = cleanStr(body.gender, 20);
  snapshot.gender = gender;
  if (!GENDERS.includes(gender)) errors.push({ field: 'gender', code: 'E_ENUM', message: `Некорректный пол: «${gender}».` });

  const education = cleanStr(body.education, 60);
  snapshot.education = education;
  if (!education) errors.push({ field: 'education', code: 'E_EMPTY', message: 'Укажите образование.' });

  const profession = cleanStr(body.profession, 120);
  snapshot.profession = profession;
  if (profession.length < 2) errors.push({ field: 'profession', code: 'E_EMPTY', message: 'Укажите профессию / профиль.' });
  checkSafeText(profession, 'profession', errors);

  const desired_pay = checkInt(body.desired_pay, 'desired_pay', errors, snapshot, { required: true, min: 15000, max: 2000000 });
  const city = cleanStr(body.city, 80);
  snapshot.city = city;
  if (city.length < 2) errors.push({ field: 'city', code: 'E_EMPTY', message: 'Укажите город.' });

  const competencies = cleanStr(body.competencies, 500);
  checkSafeText(competencies, 'competencies', errors);

  const availability = cleanStr(body.availability || 'Свободен', 30);
  snapshot.availability = availability;
  if (!SPEC_AVAILABILITY.includes(availability)) errors.push({ field: 'availability', code: 'E_ENUM', message: `Некорректный статус: «${availability}».` });

  const phone = cleanStr(body.phone, 40);
  snapshot.phone = phone;
  if (!PHONE_RE.test(phone)) errors.push({ field: 'phone', code: 'E_PHONE', message: 'Неверный формат номера телефона.' });

  const email = cleanStr(body.email, 120).toLowerCase();
  snapshot.email = email;
  if (!EMAIL_RE.test(email)) errors.push({ field: 'email', code: 'E_EMAIL', message: `Неверный формат e-mail: «${email}».` });

  const messenger = cleanStr(body.messenger, 60);
  const about = cleanStr(body.about, 1000);
  checkSafeText(about, 'about', errors);

  return {
    ok: errors.length === 0,
    errors,
    snapshot,
    data: { full_name, age, gender, work_years, education, profession, desired_pay, city, competencies, availability, phone, email, messenger, about }
  };
}

function validateOpening(body) {
  const errors = [];
  const snapshot = {};

  const position_name = cleanStr(body.position_name, 150);
  snapshot.position_name = position_name;
  if (position_name.length < 3) errors.push({ field: 'position_name', code: 'E_LEN', message: 'Наименование должности должно содержать минимум 3 символа.' });
  checkSafeText(position_name, 'position_name', errors);

  const division_id = checkInt(body.division_id, 'division_id', errors, snapshot, { required: true, min: 1 });
  const age_from = checkInt(body.age_from ?? 18, 'age_from', errors, snapshot, { required: true, min: 16, max: 75 });
  const age_to = checkInt(body.age_to ?? 60, 'age_to', errors, snapshot, { required: true, min: 16, max: 80 });
  if (age_from !== null && age_to !== null && age_from > age_to) {
    errors.push({ field: 'age_from', code: 'E_ORDER', message: `Возраст «от» (${age_from}) превышает возраст «до» (${age_to}).` });
  }

  const gender_pref = cleanStr(body.gender_pref || 'Любой', 20);
  if (!OPENING_GENDERS.includes(gender_pref)) errors.push({ field: 'gender_pref', code: 'E_ENUM', message: 'Недопустимый параметр пола.' });

  const exp_min = checkInt(body.exp_min ?? 0, 'exp_min', errors, snapshot, { required: true, min: 0, max: 50 });
  const education_req = cleanStr(body.education_req || 'Любое', 60);
  const pay_min = checkInt(body.pay_min ?? 50000, 'pay_min', errors, snapshot, { required: true, min: 0, max: 2000000 });
  const pay_max = checkInt(body.pay_max ?? 150000, 'pay_max', errors, snapshot, { required: true, min: 0, max: 3000000 });
  if (pay_min !== null && pay_max !== null && pay_min > pay_max) {
    errors.push({ field: 'pay_min', code: 'E_PAY_ORDER', message: `Оклад «от» (${pay_min}) превышает оклад «до» (${pay_max}).` });
  }

  const city = cleanStr(body.city || 'Екатеринбург', 80);
  const key_skills = cleanStr(body.key_skills, 500);
  checkSafeText(key_skills, 'key_skills', errors);

  const state = cleanStr(body.state || 'Открыта', 30);
  if (!OPENING_STATES.includes(state)) errors.push({ field: 'state', code: 'E_ENUM', message: `Некорректный статус вакансии: «${state}».` });

  const details = cleanStr(body.details, 1000);
  checkSafeText(details, 'details', errors);

  return {
    ok: errors.length === 0,
    errors,
    snapshot,
    data: { position_name, division_id, age_from, age_to, gender_pref, exp_min, education_req, pay_min, pay_max, city, key_skills, state, details }
  };
}

function validateFilterQuery(body) {
  const errors = [];
  const snapshot = {};

  const ageFrom = checkInt(body.ageFrom, 'ageFrom', errors, snapshot, { required: false, min: 16, max: 80 });
  const ageTo = checkInt(body.ageTo, 'ageTo', errors, snapshot, { required: false, min: 16, max: 80 });
  if (ageFrom !== null && ageTo !== null && ageFrom > ageTo) {
    errors.push({ field: 'ageFrom', code: 'E_AGE_ORDER', message: `Возраст «от» (${ageFrom}) больше возраста «до» (${ageTo}).` });
  }

  const minYears = checkInt(body.minYears, 'minYears', errors, snapshot, { required: false, min: 0, max: 60 });
  const maxPay = checkInt(body.maxPay, 'maxPay', errors, snapshot, { required: false, min: 10000, max: 5000000 });

  const gender = cleanStr(body.gender || '', 20);
  snapshot.gender = gender;
  if (gender && !OPENING_GENDERS.includes(gender)) {
    errors.push({ field: 'gender', code: 'E_ENUM', message: `Недопустимый фильтр пола: «${gender}».` });
  }

  const city = cleanStr(body.city || '', 80);
  const education = cleanStr(body.education || '', 60);
  const query = cleanStr(body.query || '', 120);
  const skills = cleanStr(body.skills || '', 300);
  const availability = cleanStr(body.availability || '', 30);
  const mode = body.mode === 'baseline' ? 'baseline' : 'indexed';

  checkSafeText(query, 'query', errors);
  checkSafeText(skills, 'skills', errors);

  snapshot.city = city;
  snapshot.education = education;
  snapshot.query = query;
  snapshot.skills = skills;
  snapshot.mode = mode;

  return {
    ok: errors.length === 0,
    errors,
    snapshot,
    data: { ageFrom, ageTo, minYears, maxPay, gender, city, education, query, skills, availability, mode }
  };
}

function verifyOutputContract(items) {
  const violations = [];
  if (!Array.isArray(items)) return { ok: false, violations: ['Ожидался массив результатов.'] };
  for (let i = 0; i < items.length; i++) {
    if (typeof items[i].fitPercent !== 'number' || items[i].fitPercent < 0 || items[i].fitPercent > 100) {
      violations.push(`Некорректный fitPercent у ID ${items[i].id}`);
    }
    if (i > 0 && items[i - 1].fitPercent < items[i].fitPercent) {
      violations.push(`Нарушена сортировка по убыванию на индексе ${i}`);
    }
  }
  return { ok: violations.length === 0, violations };
}

function executeDiagnosticCases() {
  const suite = [
    {
      title: '1. Обратный диапазон возраста (ageFrom = 50 > ageTo = 24)',
      kind: 'Ошибка границ ввода',
      payload: { ageFrom: 50, ageTo: 24 },
      fn: validateFilterQuery,
      expectError: true
    },
    {
      title: '2. Противоречие стажа и возраста (20 лет, стаж 10 лет)',
      kind: 'Ошибка инварианта обработки',
      payload: { full_name: 'Иванов Пётр', age: 20, gender: 'Мужской', work_years: 10, education: 'Высшее', profession: 'Механик', desired_pay: 95000, city: 'Екатеринбург', phone: '+79121112233', email: 'petr@rp.ru' },
      fn: validateSpecialist,
      expectError: true
    },
    {
      title: '3. Текстовое значение в числовом поле оклада (maxPay = "много")',
      kind: 'Ошибка типа данных',
      payload: { maxPay: 'много', minYears: 2 },
      fn: validateFilterQuery,
      expectError: true
    },
    {
      title: '4. Невалидные контактные поля (email и телефон)',
      kind: 'Ошибка формата',
      payload: { full_name: 'Ковалёв Олег', age: 30, gender: 'Мужской', work_years: 5, education: 'Высшее', profession: 'Логист', desired_pay: 90000, city: 'Пермь', phone: 'нет', email: 'broken@' },
      fn: validateSpecialist,
      expectError: true
    },
    {
      title: '5. Перевёрнутая вилка оклада вакансии (pay_min > pay_max)',
      kind: 'Ошибка границ диапазона',
      payload: { position_name: 'Инженер', division_id: 1, age_from: 22, age_to: 45, pay_min: 190000, pay_max: 90000 },
      fn: validateOpening,
      expectError: true
    },
    {
      title: '6. Блокировка XSS / SQL-конструкции в строке поиска',
      kind: 'Защита от инъекций',
      payload: { query: '<script>evil()</script>; DROP TABLE specialists' },
      fn: validateFilterQuery,
      expectError: true
    },
    {
      title: '7. Выход возраста за допустимый предел (age = 12)',
      kind: 'Ошибка допустимого интервала',
      payload: { full_name: 'Школьников Тест', age: 12, gender: 'Мужской', work_years: 0, education: 'Среднее', profession: 'Стажёр', desired_pay: 30000, city: 'Тюмень', phone: '+79001112233', email: 'kid@rp.ru' },
      fn: validateSpecialist,
      expectError: true
    },
    {
      title: '8. Эталонный корректный многокритериальный запрос',
      kind: 'Позитивный тест',
      payload: { ageFrom: 24, ageTo: 45, gender: 'Мужской', minYears: 2, maxPay: 160000, city: 'Екатеринбург', skills: 'Диагностика, 1С' },
      fn: validateFilterQuery,
      expectError: false
    }
  ];

  return suite.map((item) => {
    const res = item.fn(item.payload);
    const passed = item.expectError ? !res.ok : res.ok;
    return {
      title: item.title,
      kind: item.kind,
      passed,
      errors: res.errors,
      snapshot: res.snapshot
    };
  });
}

module.exports = {
  PIPELINE_STAGES,
  cleanStr,
  validateSpecialist,
  validateOpening,
  validateFilterQuery,
  verifyOutputContract,
  executeDiagnosticCases
};
