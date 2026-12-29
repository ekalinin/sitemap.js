import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { DateInput } from 'sitemap/xml';
import { render } from './helpers.ts';

const lastmod = async (value: unknown): Promise<string | undefined> => {
  const { xml, heard } = await render({
    url: '/',
    lastmod: value as DateInput,
  });
  const date = /<lastmod>(.*?)</.exec(xml)?.[1];
  assert.deepStrictEqual(
    heard,
    date === undefined ? [['value-dropped', 'lastmod']] : []
  );
  return date;
};

describe('a date', () => {
  for (const same of [
    '2026',
    '2026-12',
    '2026-12-01',
    '2028-02-29',
    '2026-12-01T10:00Z',
    '2026-12-01T10:00:00Z',
    '2026-12-01T10:00:00.123+05:30',
  ]) {
    it(`keeps ${same}`, async () => {
      assert.strictEqual(await lastmod(same), same);
    });
  }

  for (const [from, to] of [
    ['2026-12-01 10:00:00Z', '2026-12-01T10:00:00Z'],
    ['2026-12-01 10:00:00+00', '2026-12-01T10:00:00+00:00'],
    ['2026-12-01 10:00:00.5 -0730', '2026-12-01T10:00:00.5-07:30'],
    ['Tue, 01 Dec 2026 10:00:00 GMT', '2026-12-01T10:00:00.000Z'],
    ['2026-12-01T10:00:00+01:00[Europe/Paris]', '2026-12-01T10:00:00+01:00'],
    [
      '2026-12-01T10:00:00+01:00[Europe/Paris][u-ca=hebrew]',
      '2026-12-01T10:00:00+01:00',
    ],
  ]) {
    it(`converts ${from}`, async () => {
      assert.strictEqual(await lastmod(from), to);
      assert.strictEqual(await lastmod({ toJSON: () => from }), to);
    });
  }

  it('takes a Date', async () => {
    assert.strictEqual(
      await lastmod(new Date(Date.UTC(2026, 11, 1))),
      '2026-12-01T00:00:00.000Z'
    );
  });

  it('reads a time without a zone as local time', async () => {
    const local = new Date(2026, 11, 1, 10).toISOString();
    assert.strictEqual(await lastmod('2026-12-01 10:00:00'), local);
    assert.strictEqual(await lastmod('2026-12-01T10:00:00'), local);
  });

  for (const bad of [
    '',
    'never',
    'page 7',
    '2026-02-30',
    '2026-02-30T10:00:00Z',
    '2026-02-30 10:00:00',
    'Mon, 30 Feb 2026 10:00:00 GMT',
    '2026-13-01',
    '2026-00',
    '0000-01-01',
    '2026-12-01T25:00:00Z',
    '2026-12-01T10:00:00+99:00',
    '10:00:00',
    '12/01/2026',
    `2026-12-01T10:00:00Z${'1['.repeat(100_000)}`,
    '2026-12-01T10:00:00Z]',
    '[Europe/Paris]',
    1_796_083_200_000,
    new Date(NaN),
    { toJSON: () => 7 },
    {},
  ]) {
    it(`is not ${String(JSON.stringify(bad)).slice(0, 40)}`, async () => {
      assert.strictEqual(await lastmod(bad), undefined);
    });
  }
});
