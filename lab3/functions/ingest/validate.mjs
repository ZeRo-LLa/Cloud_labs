// Валідація вимірювання від датчика (лабораторна 3, завдання 2).
// Приймач перевіряє лише ФОРМУ повідомлення. Чи значення правдоподібне (аномалія),
// вирішує обробка в завданні 3, тому значення поза діапазоном датчика тут НЕ відхиляються.

export const SENSOR_TYPES = ['temperature', 'humidity', 'illuminance'];

const SENSOR_ID = /^[A-Za-z0-9_.-]{1,64}$/; // безпечний для URL-шляху і ключа в базі
const ISO_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

// Час має бути в UTC (суфікс Z) і справді існувати: Date.parse пропустив би, наприклад, 30 лютого.
export function isValidIsoUtc(value) {
  if (typeof value !== 'string') return false;
  const m = ISO_UTC.exec(value);
  if (!m) return false;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === mo - 1 &&
    dt.getUTCDate() === d &&
    dt.getUTCHours() === h &&
    dt.getUTCMinutes() === mi &&
    dt.getUTCSeconds() === s
  );
}

// Повертає { errors: [...] } або { message: {...} } з очищеним повідомленням (лише відомі поля).
export function validateMeasurement(body) {
  if (!isObject(body)) {
    return { errors: ['тіло запиту має бути JSON-об\'єктом'] };
  }

  const errors = [];

  if (typeof body.sensor_id !== 'string' || !SENSOR_ID.test(body.sensor_id)) {
    errors.push('sensor_id: рядок з літер, цифр, ".", "_", "-" довжиною 1-64');
  }
  if (!SENSOR_TYPES.includes(body.sensor_type)) {
    errors.push(`sensor_type: одне зі значень ${SENSOR_TYPES.join(', ')}`);
  }
  if (!isFiniteNumber(body.value)) {
    errors.push('value: скінченне число');
  }
  if (typeof body.unit !== 'string' || body.unit.trim() === '' || body.unit.length > 16) {
    errors.push('unit: непорожній рядок довжиною до 16 символів');
  }

  const loc = body.location;
  if (!isObject(loc)) {
    errors.push('location: об\'єкт з полями lat і lon');
  } else {
    if (!isFiniteNumber(loc.lat) || loc.lat < -90 || loc.lat > 90) errors.push('location.lat: число від -90 до 90');
    if (!isFiniteNumber(loc.lon) || loc.lon < -180 || loc.lon > 180) errors.push('location.lon: число від -180 до 180');
  }

  if (!isValidIsoUtc(body.measured_at)) {
    errors.push('measured_at: час у форматі ISO 8601 в UTC, наприклад 2026-12-04T10:15:30.000Z');
  }

  if (errors.length > 0) return { errors };

  return {
    message: {
      sensor_id: body.sensor_id,
      sensor_type: body.sensor_type,
      value: body.value,
      unit: body.unit,
      location: { lat: body.location.lat, lon: body.location.lon },
      measured_at: body.measured_at,
    },
  };
}
