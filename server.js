const fs = require('fs');
const path = require('path');
const express = require('express');
const Database = require('better-sqlite3');
const ExcelJS = require('exceljs');

const PORT = process.env.PORT || 3000;
const ID_LENGTH = 7;
const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'entries.db');
const ELIGIBLE_CSV = path.join(__dirname, 'eligible.csv');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id TEXT NOT NULL,
    name TEXT,
    department TEXT,
    job_title TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );
  CREATE INDEX IF NOT EXISTS idx_entries_emp ON entries(employee_id);
  CREATE INDEX IF NOT EXISTS idx_entries_created ON entries(created_at);
`);

function loadEligible() {
  if (!fs.existsSync(ELIGIBLE_CSV)) return null;
  const text = fs.readFileSync(ELIGIBLE_CSV, 'utf8').replace(/^﻿/, '');
  const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length === 0) return null;
  const header = lines[0].split(',').map(s => s.trim().toLowerCase());
  const idIdx = header.findIndex(h => ['employee_id', 'emp_id', 'id', '사번'].includes(h));
  const nameIdx = header.findIndex(h => ['name', '이름', '성명'].includes(h));
  const deptIdx = header.findIndex(h => ['department', 'dept', '부서'].includes(h));
  const titleIdx = header.findIndex(h => ['job_title', 'title', '직군', '직책', '직급'].includes(h));
  if (idIdx === -1) {
    console.warn('[eligible.csv] employee_id 컬럼을 찾지 못해 화이트리스트를 비활성화합니다.');
    return null;
  }
  const map = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map(s => s.trim());
    const empId = cols[idIdx];
    if (!empId) continue;
    map.set(empId, {
      employee_id: empId,
      name: nameIdx >= 0 ? cols[nameIdx] || null : null,
      department: deptIdx >= 0 ? cols[deptIdx] || null : null,
      job_title: titleIdx >= 0 ? cols[titleIdx] || null : null,
    });
  }
  return map;
}

let eligible = loadEligible();
if (eligible) {
  console.log(`[eligible.csv] 화이트리스트 ${eligible.size}건 로드됨`);
} else {
  console.log('[eligible.csv] 없음 — 7자리 사번 모두 허용 모드');
}

fs.watchFile(ELIGIBLE_CSV, { interval: 2000 }, () => {
  try {
    eligible = loadEligible();
    console.log('[eligible.csv] 변경 감지 — 재로딩 완료', eligible ? `${eligible.size}건` : '(파일 없음)');
  } catch (e) {
    console.error('[eligible.csv] 재로딩 실패:', e.message);
  }
});

const insertStmt = db.prepare(
  'INSERT INTO entries (employee_id, name, department, job_title) VALUES (?, ?, ?, ?)'
);
const countByEmpStmt = db.prepare('SELECT COUNT(*) AS c FROM entries WHERE employee_id = ?');
const listStmt = db.prepare('SELECT id, employee_id, name, department, job_title, created_at FROM entries ORDER BY id DESC');
const totalStmt = db.prepare('SELECT COUNT(*) AS total, COUNT(DISTINCT employee_id) AS unique_total FROM entries');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.post('/api/submit', (req, res) => {
  const empId = String((req.body && req.body.employee_id) || '').trim();
  if (!/^\d{7}$/.test(empId)) {
    return res.status(400).json({ ok: false, code: 'INVALID', message: '사번은 숫자 7자리여야 합니다.' });
  }
  let person = null;
  if (eligible) {
    person = eligible.get(empId);
    if (!person) {
      return res.status(403).json({ ok: false, code: 'NOT_ELIGIBLE', message: '대상자가 아닙니다.' });
    }
  }
  const already = countByEmpStmt.get(empId).c;
  insertStmt.run(
    empId,
    person ? person.name : null,
    person ? person.department : null,
    person ? person.job_title : null,
  );
  const totals = totalStmt.get();
  return res.json({
    ok: true,
    duplicate: already > 0,
    employee_id: empId,
    name: person ? person.name : null,
    total: totals.total,
    unique_total: totals.unique_total,
  });
});

app.get('/api/stats', (_req, res) => {
  res.json(totalStmt.get());
});

app.get('/admin/entries.json', (_req, res) => {
  res.json(listStmt.all());
});

app.get('/admin/export.csv', (_req, res) => {
  const rows = listStmt.all();
  const header = ['id', 'employee_id', 'name', 'department', 'job_title', 'created_at'];
  const csv = [header.join(',')]
    .concat(rows.map(r => header.map(h => csvEscape(r[h])).join(',')))
    .join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="entries_${stamp()}.csv"`);
  res.send('﻿' + csv);
});

app.get('/admin/export.xlsx', async (_req, res) => {
  const rows = listStmt.all();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('entries');
  ws.columns = [
    { header: 'No', key: 'id', width: 8 },
    { header: '사번', key: 'employee_id', width: 14 },
    { header: '이름', key: 'name', width: 14 },
    { header: '부서', key: 'department', width: 20 },
    { header: '직군', key: 'job_title', width: 16 },
    { header: '입력시각', key: 'created_at', width: 22 },
  ];
  ws.getRow(1).font = { bold: true };
  rows.forEach(r => ws.addRow(r));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="entries_${stamp()}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

function csvEscape(v) {
  if (v == null) return '';
  const s = String(v);
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function stamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

app.listen(PORT, () => {
  console.log(`키패드 체크인 서버: http://localhost:${PORT}`);
  console.log(`관리자: /admin/entries.json | /admin/export.csv | /admin/export.xlsx`);
});
