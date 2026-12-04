'use strict';

// Локальний приймач ТІЛЬКИ для перевірки емулятора без хмари.
// Імітує поведінку майбутнього хмарного приймача: перевіряє ключ x-api-key, валідує тіло,
// відповідає 202 (з ідентифікатором повідомлення), 400 (з описом помилок) або 401.
// Нічого не зберігає, лише рахує повідомлення за типами.
//
// Запуск:  API_KEY=dev-key node dev/mock-receiver.js
// Змінні:  PORT (8080), API_KEY (dev-key), FAIL_RATE (частка запитів, на які відповісти 500, для перевірки помилок)

const http = require('http');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || 8080);
const API_KEY = process.env.API_KEY || 'dev-key';
const FAIL_RATE = Number(process.env.FAIL_RATE || 0);
const SENSOR_TYPES = ['temperature', 'humidity', 'illuminance'];

const counts = { accepted: 0, rejected: 0, unauthorized: 0, failed: 0, byType: {} };

function validate(body) {
  const errors = [];
  const isStr = (v) => typeof v === 'string' && v.trim() !== '';
  if (!isStr(body.sensor_id)) errors.push('sensor_id: обовʼязковий непорожній рядок');
  if (!SENSOR_TYPES.includes(body.sensor_type)) errors.push(`sensor_type: одне з ${SENSOR_TYPES.join(', ')}`);
  if (typeof body.value !== 'number' || !Number.isFinite(body.value)) errors.push('value: обовʼязкове число');
  if (!isStr(body.unit)) errors.push('unit: обовʼязковий непорожній рядок');
  const loc = body.location;
  if (!loc || typeof loc.lat !== 'number' || typeof loc.lon !== 'number') errors.push('location: обʼєкт з числами lat і lon');
  else if (loc.lat < -90 || loc.lat > 90 || loc.lon < -180 || loc.lon > 180) errors.push('location: lat у [-90, 90], lon у [-180, 180]');
  if (!isStr(body.measured_at) || Number.isNaN(Date.parse(body.measured_at)) || !body.measured_at.endsWith('Z')) {
    errors.push('measured_at: час ISO 8601 в UTC (закінчується на Z)');
  }
  return errors;
}

function reply(res, status, obj) {
  const payload = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) });
  res.end(payload);
}

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/measurements') return reply(res, 404, { error: 'not found' });

  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    if (req.headers['x-api-key'] !== API_KEY) {
      counts.unauthorized++;
      return reply(res, 401, { error: 'invalid api key' });
    }
    if (FAIL_RATE > 0 && Math.random() < FAIL_RATE) {
      counts.failed++;
      return reply(res, 500, { error: 'simulated failure' });
    }
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      counts.rejected++;
      return reply(res, 400, { errors: ['тіло запиту не є коректним JSON'] });
    }
    const errors = validate(body);
    if (errors.length) {
      counts.rejected++;
      return reply(res, 400, { errors });
    }
    counts.accepted++;
    counts.byType[body.sensor_type] = (counts.byType[body.sensor_type] || 0) + 1;
    reply(res, 202, { message_id: crypto.randomUUID() });
  });
});

setInterval(() => {
  const types = Object.entries(counts.byType).map(([t, n]) => `${t}=${n}`).join(' ');
  console.log(
    `[${new Date().toISOString().slice(11, 19)}] прийнято=${counts.accepted} (${types}) відхилено=${counts.rejected} ` +
      `без ключа=${counts.unauthorized} збоїв=${counts.failed}`
  );
}, 5000).unref();

server.listen(PORT, () => console.log(`Локальний приймач: http://localhost:${PORT}/measurements, ключ: ${API_KEY}`));
