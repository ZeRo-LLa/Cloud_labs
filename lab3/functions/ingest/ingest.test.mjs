import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from './app.mjs';
import { validateMeasurement, isValidIsoUtc } from './validate.mjs';

const good = () => ({
  sensor_id: 'temp-01',
  sensor_type: 'temperature',
  value: 21.5,
  unit: '°C',
  location: { lat: 50.4501, lon: 30.5234 },
  measured_at: '2026-12-04T10:15:30.000Z',
});

const silent = { error() {}, warn() {}, log() {} };

function setup({ fail = false } = {}) {
  const sent = [];
  const enqueue = async (body, type) => {
    if (fail) throw Object.assign(new Error('boom'), { name: 'ServiceUnavailable' });
    sent.push({ body, type });
    return 'msg-123';
  };
  return { sent, handler: createHandler({ enqueue, apiKey: 'secret', log: silent }) };
}
const req = (body, headers = { 'x-api-key': 'secret' }, extra = {}) => ({
  headers,
  body: typeof body === 'string' ? body : JSON.stringify(body),
  ...extra,
});

test('коректне вимірювання: 202 і повідомлення в черзі', async () => {
  const { handler, sent } = setup();
  const res = await handler(req(good()));
  assert.equal(res.statusCode, 202);
  assert.deepEqual(JSON.parse(res.body), { message_id: 'msg-123' });
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(sent[0].body), good());
  assert.equal(sent[0].type, 'temperature');
});

test('без ключа: 401 і нічого не йде в чергу', async () => {
  const { handler, sent } = setup();
  const res = await handler(req(good(), {}));
  assert.equal(res.statusCode, 401);
  assert.equal(sent.length, 0);
});

test('хибний ключ: 401', async () => {
  const { handler } = setup();
  assert.equal((await handler(req(good(), { 'x-api-key': 'wrong' }))).statusCode, 401);
  assert.equal((await handler(req(good(), { 'x-api-key': 'secre' }))).statusCode, 401);
  assert.equal((await handler(req(good(), { 'x-api-key': 'secret-and-more' }))).statusCode, 401);
});

test('ключ не налаштовано на сервері: 500, а не відкритий доступ', async () => {
  const handler = createHandler({ enqueue: async () => 'x', apiKey: '', log: silent });
  const res = await handler(req(good(), {}));
  assert.equal(res.statusCode, 500);
});

test('некоректний JSON: 400', async () => {
  const { handler, sent } = setup();
  const res = await handler(req('{bad json'));
  assert.equal(res.statusCode, 400);
  assert.equal(sent.length, 0);
});

test('порожнє тіло: 400', async () => {
  const { handler } = setup();
  assert.equal((await handler({ headers: { 'x-api-key': 'secret' } })).statusCode, 400);
});

test('відсутні поля: 400 з переліком усіх помилок', async () => {
  const { handler, sent } = setup();
  const res = await handler(req({}));
  assert.equal(res.statusCode, 400);
  const details = JSON.parse(res.body).details;
  assert.ok(details.length >= 5, `очікувалось кілька помилок, є ${details.length}`);
  assert.equal(sent.length, 0);
});

test('невідомий тип датчика: 400', async () => {
  const { handler } = setup();
  const res = await handler(req({ ...good(), sensor_type: 'pressure' }));
  assert.equal(res.statusCode, 400);
  assert.match(JSON.parse(res.body).details.join(' '), /sensor_type/);
});

test('value не число / не скінченне: 400', () => {
  for (const value of ['21.5', null, NaN, Infinity, undefined]) {
    const { errors } = validateMeasurement({ ...good(), value });
    assert.ok(errors, `value=${String(value)} мало бути відхилено`);
  }
});

test('координати поза межами: 400', () => {
  assert.ok(validateMeasurement({ ...good(), location: { lat: 91, lon: 0 } }).errors);
  assert.ok(validateMeasurement({ ...good(), location: { lat: 0, lon: -181 } }).errors);
  assert.ok(validateMeasurement({ ...good(), location: { lat: 0 } }).errors);
  assert.ok(validateMeasurement({ ...good(), location: 'Kyiv' }).errors);
});

test('час: лише ISO 8601 в UTC і лише існуючі дати', () => {
  assert.ok(isValidIsoUtc('2026-12-04T10:15:30Z'));
  assert.ok(isValidIsoUtc('2026-12-04T10:15:30.123Z'));
  assert.ok(isValidIsoUtc('2028-02-29T00:00:00.000Z')); // високосний рік
  for (const bad of [
    '2026-12-04T10:15:30+02:00', // не UTC
    '2026-12-04 10:15:30Z',
    '2026-12-04',
    '2026-02-30T00:00:00Z', // такої дати не існує
    '2027-02-29T00:00:00Z',
    '2026-12-04T25:00:00Z',
    '1700000000',
    1700000000,
    null,
  ]) {
    assert.equal(isValidIsoUtc(bad), false, `${String(bad)} мало бути відхилено`);
  }
});

test('аномальне значення поза діапазоном датчика приймається (його позначає обробка, не приймач)', async () => {
  const { handler, sent } = setup();
  const res = await handler(req({ ...good(), value: 9999 }));
  assert.equal(res.statusCode, 202);
  assert.equal(sent.length, 1);
});

test('зайві поля відкидаються, у чергу йдуть лише відомі', async () => {
  const { handler, sent } = setup();
  await handler(req({ ...good(), hack: '<script>', location: { lat: 1, lon: 2, alt: 3 } }));
  const queued = JSON.parse(sent[0].body);
  assert.equal(queued.hack, undefined);
  assert.deepEqual(queued.location, { lat: 1, lon: 2 });
});

test('тіло в base64 (так буває за налаштувань шлюзу) розбирається', async () => {
  const { handler } = setup();
  const body = Buffer.from(JSON.stringify(good())).toString('base64');
  assert.equal((await handler(req(body, undefined, { isBase64Encoded: true }))).statusCode, 202);
});

test('завелике тіло: 413', async () => {
  const { handler } = setup();
  const res = await handler(req(JSON.stringify({ ...good(), junk: 'x'.repeat(5000) })));
  assert.equal(res.statusCode, 413);
});

test('збій черги: 500 без подробностей клієнту', async () => {
  const { handler } = setup({ fail: true });
  const res = await handler(req(good()));
  assert.equal(res.statusCode, 500);
  assert.deepEqual(JSON.parse(res.body), { error: 'internal error' });
});
