// How the dashboard sorts its apps. The choice is remembered on this device, as the theme is.
export type Order = 'name' | 'status';

/** As a person reads: "Worker 2" before "worker 10". */
export const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'accent' });

export function readOrder(storage: () => Pick<Storage, 'getItem'>): Order {
  try { return storage().getItem('order') === 'status' ? 'status' : 'name'; } catch { return 'name'; }
}
export function keepOrder(storage: () => Pick<Storage, 'setItem'>, order: Order): void {
  try { storage().setItem('order', order); } catch { /* storage is off: the choice lasts until the page closes */ }
}
