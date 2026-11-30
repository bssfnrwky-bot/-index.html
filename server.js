const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'submissions.db');

const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new sqlite3.Database(DB_PATH);

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      carrier TEXT NOT NULL,
      phone TEXT NOT NULL,
      similar_name TEXT NOT NULL,
      similar_phone TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const MALE_NAMES = [
  'أحمد', 'علي', 'حسين', 'مصطفى', 'حيدر', 'محمد', 'كرار', 'عباس', 'يوسف', 'عمر',
  'مرتضى', 'باقر', 'رضا', 'سجاد', 'ياسر', 'حسن', 'زيد', 'أمير', 'منتظر', 'عبدالله',
  'مهند', 'عمار', 'بلال', 'طارق', 'وسام', 'سيف', 'قاسم', 'جعفر', 'كاظم', 'ليث'
];

const FEMALE_NAMES = [
  'زينب', 'نور', 'مريم', 'آسية', 'زهراء', 'فاطمة', 'سارة', 'هدى', 'رقية', 'ضحى',
  'ميس', 'إيمان', 'تبارك', 'حوراء', 'بتول', 'عائشة', 'ملاك', 'شهد', 'آية', 'دعاء',
  'نبأ', 'غدير', 'رغد', 'سجى', 'هبة', 'أبرار', 'نرجس', 'صفا', 'مروة', 'بنين'
];

function normalizeFirstName(name) {
  return name
    .trim()
    .split(/\s+/)[0]
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي');
}

function resolveOppositeGender(fullName) {
  const first = normalizeFirstName(fullName);
  const maleSet = new Set(MALE_NAMES.map(n => normalizeFirstName(n)));
  const femaleSet = new Set(FEMALE_NAMES.map(n => normalizeFirstName(n)));

  if (femaleSet.has(first)) return 'male';
  if (maleSet.has(first)) return 'female';

  const maleExceptions = new Set([
    'حمزة', 'أسامة', 'اسامة', 'قتيبة', 'حذيفة', 'طلحة', 'معاوية',
    'عبيدة', 'عكرمة', 'علاء', 'بهاء', 'ضياء', 'صفاء', 'وفاء'
  ]);
  if (maleExceptions.has(first)) return 'female';
  if (first.endsWith('ة') || first.endsWith('اء')) return 'male';
  return 'female';
}

const PHONE_REGEX = /^07[789]\d{8}$/;
const NAME_REGEX = /^[\u0621-\u064A]+(?: [\u0621-\u064A]+){0,4}$/;
const randInt = (max) => crypto.randomInt(max);

function detectCarrier(phone) {
  return phone.startsWith('077') ? 'asiacell' : 'zain';
}

function generateLookalike(phone, fullName) {
  const carrier = detectCarrier(phone);
  const digits = phone.split('');
  const startIndex = carrier === 'asiacell' ? 3 : 2;
  const targetIndex = startIndex + randInt(11 - startIndex);

  let replacementDigit;
  if (targetIndex === 2) {
    replacementDigit = digits[2] === '8' ? '9' : '8';
  } else {
    do {
      replacementDigit = String(randInt(10));
    } while (replacementDigit === digits[targetIndex]);
  }

  digits[targetIndex] = replacementDigit;
  const similarPhone = digits.join('');

  const targetGender = resolveOppositeGender(fullName);
  const candidateList = targetGender === 'female' ? FEMALE_NAMES : MALE_NAMES;
  const similarName = candidateList[randInt(candidateList.length)];

  return { similarName, similarPhone, carrier };
}

app.post('/api/submit', (req, res) => {
  const fullName = String(req.body.fullName || '').trim();
  const carrier = String(req.body.carrier || '').trim();
  const phone = String(req.body.phone || '').trim();

  if (!NAME_REGEX.test(fullName)) {
    return res.status(400).json({ error: 'يرجى إدخال الاسم الكامل باللغة العربية بشكل صحيح.' });
  }

  if (!['asiacell', 'zain'].includes(carrier)) {
    return res.status(400).json({ error: 'يرجى اختيار شركة الاتصال (آسياسيل أو زين).' });
  }

  if (!PHONE_REGEX.test(phone)) {
    return res.status(400).json({ error: 'يرجى إدخال رقم هاتف عراقي صحيح من 11 رقماً يبدأ بـ 077 أو 078 أو 079.' });
  }

  const matchedCarrier = detectCarrier(phone);
  if (carrier !== matchedCarrier) {
    return res.status(400).json({
      error: carrier === 'asiacell'
        ? 'رقم آسياسيل يجب أن يبدأ بـ 077.'
        : 'رقم زين يجب أن يبدأ بـ 078 أو 079.'
    });
  }

  const { similarName, similarPhone } = generateLookalike(phone, fullName);
  const createdAt = new Date().toISOString();

  db.run(
    `INSERT INTO submissions (full_name, carrier, phone, similar_name, similar_phone, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [fullName, carrier, phone, similarName, similarPhone, createdAt],
    function (err) {
      if (err) {
        return res.status(500).json({ error: 'تعذر حفظ البيانات في قاعدة البيانات.' });
      }
      return res.json({
        id: this.lastID,
        fullName,
        carrier,
        phone,
        similarName,
        similarPhone,
        createdAt
      });
    }
  );
});

app.get('/api/records', (req, res) => {
  db.all(
    `SELECT id, full_name, carrier, phone, similar_name, similar_phone, created_at
     FROM submissions
     ORDER BY id DESC`,
    [],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ error: 'تعذر قراءة السجل من قاعدة البيانات.' });
      }
      return res.json({ records: rows });
    }
  );
});

app.delete('/api/records/:id', (req, res) => {
  const recordId = Number(req.params.id);
  if (!Number.isInteger(recordId) || recordId <= 0) {
    return res.status(400).json({ error: 'معرف السجل غير صالح.' });
  }
  db.run(`DELETE FROM submissions WHERE id = ?`, [recordId], function (err) {
    if (err) {
      return res.status(500).json({ error: 'تعذر حذف السجل.' });
    }
    return res.json({ deleted: this.changes > 0 });
  });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
