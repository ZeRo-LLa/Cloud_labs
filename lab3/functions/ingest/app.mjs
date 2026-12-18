// Логіка приймача без прив'язки до AWS SDK (щоб її можна було перевірити тестами локально).
// Приймач: перевіряє ключ, валідує повідомлення, кладе його в чергу БЕЗ обробки.
import { createHash, timingSafeEqual } from 'node:crypto';
import { validateMeasurement } from './validate.mjs';

const MAX_BODY_BYTES = 4096; // одне вимірювання це кілька сотень байт

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

// Порівняння ключів за постійний час. Хешуємо обидва значення, щоб довжини збігались
// (timingSafeEqual інакше кидає помилку) і щоб за часом відповіді не можна було вгадати довжину ключа.
function keysMatch(provided, expected) {
  const a = createHash('sha256').update(String(provided ?? '')).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

// enqueue(messageBody: string, sensorType: string) -> Promise<messageId: string>
export function createHandler({ enqueue, apiKey, log = console }) {
  return async function handler(event) {
    if (!apiKey) {
      log.error(JSON.stringify({ msg: 'API_KEY не налаштовано' }));
      return json(500, { error: 'server misconfigured' });
    }

    // HTTP API v2 передає заголовки в нижньому регістрі
    if (!keysMatch(event?.headers?.['x-api-key'], apiKey)) {
      return json(401, { error: 'unauthorized' });
    }

    let raw = event.body ?? '';
    if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return json(413, { error: 'body too large' });
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return json(400, { error: 'validation failed', details: ['тіло запиту не є коректним JSON'] });
    }

    const { errors, message } = validateMeasurement(parsed);
    if (errors) {
      log.warn(JSON.stringify({ msg: 'rejected', details: errors }));
      return json(400, { error: 'validation failed', details: errors });
    }

    try {
      const messageId = await enqueue(JSON.stringify(message), message.sensor_type);
      return json(202, { message_id: messageId });
    } catch (err) {
      log.error(JSON.stringify({ msg: 'не вдалося записати в чергу', error: err.name, detail: err.message }));
      return json(500, { error: 'internal error' });
    }
  };
}
