// The order of the dashboard: by name as a person reads, and the choice that a device remembers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { byName, keepOrder, readOrder } from '../src/ui/order.ts';

const store = (order?: string) => {
  const kept = new Map(order === undefined ? [] : [['order', order]]);
  return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
};
const off = () => { throw new Error('storage is off'); };

test('apps are sorted by name as a person reads: numbers by their size, and capital letters do not matter', () => {
  const sorted = (...names: string[]) => names.map((name) => ({ name })).sort(byName).map(({ name }) => name);
  assert.deepEqual(sorted('worker 10', 'Search', 'Worker 2', 'catalog', 'Event bus', 'Catalog 2'), ['catalog', 'Catalog 2', 'Event bus', 'Search', 'Worker 2', 'worker 10']);
  assert.deepEqual(sorted('Zoo', 'Übersicht', 'Uploads'), ['Übersicht', 'Uploads', 'Zoo']);
  assert.deepEqual(sorted('SHOP', 'shop', 'Shop'), ['SHOP', 'shop', 'Shop'], 'the same name keeps the order of the file');
});

test('without a stored choice, with a broken one or without storage the apps are sorted by name', () => {
  assert.equal(readOrder(() => store('status')), 'status');
  for (const kept of [undefined, 'name', '', 'STATUS', 'null', '{"order":"status"}']) assert.equal(readOrder(() => store(kept)), 'name', kept);
  assert.equal(readOrder(off), 'name');
});

test('the choice is remembered in the storage of the device, and nothing breaks when that is off', () => {
  const device = store();
  keepOrder(() => device, 'status');
  assert.deepEqual([...device.kept], [['order', 'status']]);
  assert.equal(readOrder(() => device), 'status');
  keepOrder(() => device, 'name');
  assert.equal(readOrder(() => device), 'name');
  assert.doesNotThrow(() => keepOrder(off, 'status'));
});
