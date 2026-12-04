'use strict';

// Емулятор IoT-датчиків (лабораторна 3, завдання 1).
// Три датчики різних типів, кожен зі своєю частотою надсилання (20-100 мс).
// Кожне вимірювання йде окремим HTTP POST на адресу приймача з ключем у заголовку x-api-key.
// Залежностей немає: використовується вбудований fetch з Node.js 20.

const fs = require('fs');
const path = require('path');

const SENSOR_TYPES = ['temperature', 'humidity', 'illuminance'];
const MIN_INTERVAL_MS = 20;
const MAX_INTERVAL_MS = 100;

// ---------- Конфігурація: файл config.json + перевизначення змінними середовища ----------

function loadConfig() {
  const configPath = process.env.CONFIG_PATH || path.join(__dirname, '..', 'config.json');
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));

  const num = (name) => (process.env[name] !== undefined && process.env[name] !== '' ? Number(process.env[name]) : undefined);

  if (process.env.TARGET_URL) cfg.targetUrl = process.env.TARGET_URL;
  if (process.env.API_KEY) cfg.apiKey = process.env.API_KEY; // ключ краще передавати змінною, а не файлом
  if (num('DURATION_SECONDS') !== undefined) cfg.durationSeconds = num('DURATION_SECONDS');
  if (num('LOG_INTERVAL_SECONDS') !== undefined) cfg.logIntervalSeconds = num('LOG_INTERVAL_SECONDS');
  if (num('MAX_IN_FLIGHT') !== undefined) cfg.maxInFlight = num('MAX_IN_FLIGHT');
  if (num('REQUEST_TIMEOUT_MS') !== undefined) cfg.requestTimeoutMs = num('REQUEST_TIMEOUT_MS');
  if (num('ANOMALY_RATE') !== undefined) cfg.anomalyRate = num('ANOMALY_RATE');

  // SENSOR_INTERVALS_MS="temp-01:100,hum-01:80,lux-01:50"
  if (process.env.SENSOR_INTERVALS_MS) {
    for (const pair of process.env.SENSOR_INTERVALS_MS.split(',')) {
      const [id, ms] = pair.split(':');
      const sensor = cfg.sensors.find((s) => s.id === id.trim());
      if (!sensor) throw new Error(`SENSOR_INTERVALS_MS: невідомий датчик "${id}"`);
      sensor.intervalMs = Number(ms);
    }
  }
  return cfg;
}

function validateConfig(cfg) {
  const errors = [];
  if (!cfg.targetUrl || !/^https?:\/\//.test(cfg.targetUrl)) errors.push('targetUrl: потрібна адреса http(s)://...');
  if (!cfg.apiKey) errors.push('apiKey: ключ доступу не задано (змінна середовища API_KEY або поле apiKey у config.json)');
  if (!Array.isArray(cfg.sensors) || cfg.sensors.length === 0) errors.push('sensors: потрібен принаймні один датчик');
  for (const s of cfg.sensors || []) {
    if (!s.id) errors.push('sensor: немає id');
    if (!SENSOR_TYPES.includes(s.type)) errors.push(`${s.id}: type має бути одним із ${SENSOR_TYPES.join(', ')}`);
    if (!Number.isInteger(s.intervalMs) || s.intervalMs < MIN_INTERVAL_MS || s.intervalMs > MAX_INTERVAL_MS) {
      errors.push(`${s.id}: intervalMs має бути цілим числом від ${MIN_INTERVAL_MS} до ${MAX_INTERVAL_MS} (зараз ${s.intervalMs})`);
    }
    if (!s.unit) errors.push(`${s.id}: немає unit`);
    if (!s.location || typeof s.location.lat !== 'number' || typeof s.location.lon !== 'number') {
      errors.push(`${s.id}: location має містити числа lat і lon`);
    }
  }
  return errors;
}

// ---------- Генерація значень ----------

const round2 = (v) => Math.round(v * 100) / 100;

function nextValue(sensor, state, anomalyRate) {
  // Звичайне значення: випадкове блукання в межах [min, max]
  state.value += (Math.random() - 0.5) * 2 * sensor.step;
  state.value = Math.min(sensor.max, Math.max(sensor.min, state.value));

  // Зрідка видаємо значення поза допустимим діапазоном, щоб обробка мала що позначати аномалією
  if (Math.random() < anomalyRate) {
    const span = sensor.max - sensor.min;
    const beyond = span * (0.1 + Math.random() * 0.4);
    return round2(Math.random() < 0.5 ? sensor.max + beyond : sensor.min - beyond);
  }
  return round2(state.value);
}

function buildMessage(sensor, value) {
  return {
    sensor_id: sensor.id,
    sensor_type: sensor.type,
    value,
    unit: sensor.unit,
    location: { lat: sensor.location.lat, lon: sensor.location.lon },
    measured_at: new Date().toISOString(), // UTC, формат ISO 8601
  };
}

// ---------- Статистика і журнал ----------

const stats = { sent: 0, errors: 0, skipped: 0, bySensor: {}, errorReasons: {} };
let inFlight = 0;

const ts = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const log = (msg) => console.log(`[${ts()}] ${msg}`);

function logStats(prefix) {
  const per = Object.entries(stats.bySensor)
    .map(([id, c]) => `${id}: ${c.sent} ok / ${c.errors} err`)
    .join(', ');
  const reasons = Object.entries(stats.errorReasons)
    .map(([r, n]) => `${r} x${n}`)
    .join('; ');
  log(`${prefix}надіслано=${stats.sent} помилок=${stats.errors} пропущено=${stats.skipped} в польоті=${inFlight} (${per})` + (reasons ? ` | помилки: ${reasons}` : ''));
}

function recordError(sensorId, reason) {
  stats.errors++;
  stats.bySensor[sensorId].errors++;
  stats.errorReasons[reason] = (stats.errorReasons[reason] || 0) + 1;
}

// ---------- Надсилання ----------

function send(cfg, sensor, state) {
  // Захист від накопичення запитів, коли приймач відповідає повільніше, ніж надсилаємо
  if (inFlight >= cfg.maxInFlight) {
    stats.skipped++;
    return;
  }
  const message = buildMessage(sensor, nextValue(sensor, state, cfg.anomalyRate));
  inFlight++;
  fetch(cfg.targetUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': cfg.apiKey },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(cfg.requestTimeoutMs),
  })
    .then(async (res) => {
      await res.text(); // вичитуємо тіло, щоб з'єднання повернулось у пул
      if (res.status >= 200 && res.status < 300) {
        stats.sent++;
        stats.bySensor[sensor.id].sent++;
      } else {
        recordError(sensor.id, `HTTP ${res.status}`);
      }
    })
    .catch((err) => recordError(sensor.id, err.name === 'TimeoutError' ? 'timeout' : err.cause?.code || err.message))
    .finally(() => {
      inFlight--;
    });
}

// ---------- Запуск ----------

async function main() {
  let cfg;
  try {
    cfg = loadConfig();
  } catch (err) {
    console.error(`Не вдалося прочитати конфігурацію: ${err.message}`);
    process.exit(2);
  }
  const problems = validateConfig(cfg);
  if (problems.length) {
    console.error('Помилки конфігурації:\n - ' + problems.join('\n - '));
    process.exit(2);
  }

  const handles = new Map(); // поточний таймер кожного датчика
  let stopping = false;

  for (const sensor of cfg.sensors) {
    stats.bySensor[sensor.id] = { sent: 0, errors: 0 };
  }

  log(`Старт. Адреса: ${cfg.targetUrl}`);
  for (const s of cfg.sensors) {
    log(`  датчик ${s.id} (${s.type}, ${s.unit}) кожні ${s.intervalMs} мс`);
  }
  if (cfg.durationSeconds > 0) log(`Працюю ${cfg.durationSeconds} с, потім зупинюсь.`);
  else log('Працюю, доки не буде натиснуто Ctrl+C.');

  for (const sensor of cfg.sensors) {
    const state = { value: sensor.start };
    let next = performance.now();
    const tick = () => {
      if (stopping) return;
      send(cfg, sensor, state);
      next += sensor.intervalMs;
      // Коригуємо затримку, щоб похибка таймера не накопичувалась
      handles.set(sensor.id, setTimeout(tick, Math.max(0, next - performance.now())));
    };
    tick();
  }

  const reporter = setInterval(() => logStats(''), cfg.logIntervalSeconds * 1000);

  const stop = async (reason) => {
    if (stopping) return;
    stopping = true;
    clearInterval(reporter);
    handles.forEach(clearTimeout);
    log(`Зупинка (${reason}). Чекаю відповіді на ${inFlight} запитів у польоті...`);
    const deadline = Date.now() + 5000;
    while (inFlight > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    logStats('ПІДСУМОК: ');
    process.exit(0);
  };

  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
  if (cfg.durationSeconds > 0) setTimeout(() => stop('вичерпано час'), cfg.durationSeconds * 1000);
}

main();
