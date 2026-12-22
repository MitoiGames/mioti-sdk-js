import { beforeEach, expect, it } from 'vitest';
import { callJson } from '../src/glue';
import { createMock } from '../src/index';

beforeEach(() => window.localStorage.clear());

it('passes JSON both ways, with bytes as base64', async () => {
  const sdk = createMock(window.localStorage);
  expect(JSON.parse(await callJson('save', JSON.stringify([2, { $bytes: 'AQID' }]), sdk))).toMatchObject({ ok: true, value: { slot: 2, version: 1 } });
  expect(JSON.parse(await callJson('load', '[2]', sdk)).value.data).toEqual({ $bytes: 'AQID' });
  expect(JSON.parse(await callJson('submitScore', '["Bad", 1]', sdk))).toMatchObject({ ok: false, code: 'invalid' });
  expect(JSON.parse(await callJson('constructor', '[]', sdk))).toMatchObject({ ok: false, code: 'invalid' });
  expect(JSON.parse(await callJson('deleteSave', '[2]', sdk))).toEqual({ ok: true, value: null });
});
