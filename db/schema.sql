-- База данных №2: СпецПодбор / RecruitPulse (Богданов А.А., гр. 481)
-- Предметная область: Автоматизированный банк данных вакансий и подбора персонала (ПР 1-7)

CREATE SCHEMA IF NOT EXISTS recruitpulse_bogdanov;
SET search_path TO recruitpulse_bogdanov, public;

CREATE TABLE IF NOT EXISTS accounts (
  id SERIAL PRIMARY KEY,
  login VARCHAR(60) NOT NULL UNIQUE,
  pass_hash VARCHAR(255) NOT NULL,
  display_name VARCHAR(150) NOT NULL,
  access_role VARCHAR(30) NOT NULL CHECK (access_role IN ('admin', 'recruiter', 'viewer')),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS divisions (
  id SERIAL PRIMARY KEY,
  title VARCHAR(120) NOT NULL UNIQUE,
  manager_name VARCHAR(120) NOT NULL,
  region VARCHAR(100) NOT NULL,
  summary TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS job_openings (
  id SERIAL PRIMARY KEY,
  position_name VARCHAR(150) NOT NULL,
  division_id INTEGER NOT NULL REFERENCES divisions(id) ON DELETE RESTRICT,
  age_from INTEGER NOT NULL DEFAULT 18 CHECK (age_from >= 16 AND age_from <= 75),
  age_to INTEGER NOT NULL DEFAULT 60 CHECK (age_to >= age_from AND age_to <= 80),
  gender_pref VARCHAR(20) NOT NULL DEFAULT 'Любой' CHECK (gender_pref IN ('Любой', 'Мужской', 'Женский')),
  exp_min INTEGER NOT NULL DEFAULT 0 CHECK (exp_min >= 0 AND exp_min <= 50),
  education_req VARCHAR(60) NOT NULL DEFAULT 'Любое',
  pay_min INTEGER NOT NULL DEFAULT 50000 CHECK (pay_min >= 0),
  pay_max INTEGER NOT NULL DEFAULT 150000 CHECK (pay_max >= pay_min),
  city VARCHAR(80) NOT NULL DEFAULT 'Екатеринбург',
  key_skills TEXT NOT NULL DEFAULT '',
  state VARCHAR(30) NOT NULL DEFAULT 'Открыта' CHECK (state IN ('Открыта', 'Срочная', 'На паузе', 'Закрыта')),
  details TEXT DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS specialists (
  id SERIAL PRIMARY KEY,
  full_name VARCHAR(150) NOT NULL,
  age INTEGER NOT NULL CHECK (age >= 16 AND age <= 80),
  gender VARCHAR(20) NOT NULL CHECK (gender IN ('Мужской', 'Женский')),
  work_years INTEGER NOT NULL DEFAULT 0 CHECK (work_years >= 0 AND work_years <= 60),
  education VARCHAR(60) NOT NULL,
  profession VARCHAR(120) NOT NULL,
  desired_pay INTEGER NOT NULL CHECK (desired_pay >= 0),
  city VARCHAR(80) NOT NULL,
  competencies TEXT NOT NULL DEFAULT '',
  availability VARCHAR(30) NOT NULL DEFAULT 'Свободен' CHECK (availability IN ('Свободен', 'На рассмотрении', 'Предложение', 'Принят', 'Архив')),
  phone VARCHAR(40) NOT NULL,
  email VARCHAR(120) NOT NULL UNIQUE,
  messenger VARCHAR(60) DEFAULT '',
  about TEXT DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS placements (
  id SERIAL PRIMARY KEY,
  opening_id INTEGER NOT NULL REFERENCES job_openings(id) ON DELETE CASCADE,
  specialist_id INTEGER NOT NULL REFERENCES specialists(id) ON DELETE CASCADE,
  fit_percent INTEGER NOT NULL DEFAULT 0 CHECK (fit_percent >= 0 AND fit_percent <= 100),
  pipeline_stage VARCHAR(40) NOT NULL DEFAULT 'Кандидат выбран' CHECK (pipeline_stage IN ('Кандидат выбран', 'Собеседование', 'Проверка СБ', 'Оффер', 'Оформлен', 'Отказ')),
  recruiter_note TEXT DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (opening_id, specialist_id)
);

CREATE TABLE IF NOT EXISTS validation_journal (
  id SERIAL PRIMARY KEY,
  event_type VARCHAR(40) NOT NULL,
  level VARCHAR(20) NOT NULL CHECK (level IN ('INFO', 'WARN', 'ERROR', 'OK')),
  component VARCHAR(80) NOT NULL,
  summary TEXT NOT NULL,
  vars_snapshot TEXT DEFAULT '{}',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_openings_division ON job_openings(division_id);
CREATE INDEX IF NOT EXISTS idx_specialists_age ON specialists(age);
CREATE INDEX IF NOT EXISTS idx_specialists_city_gender ON specialists(city, gender);
CREATE INDEX IF NOT EXISTS idx_specialists_pay ON specialists(desired_pay);
CREATE INDEX IF NOT EXISTS idx_placements_opening ON placements(opening_id);
