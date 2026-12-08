import { describeAdapterConformance } from '~/adapter-tests/index.ts';
import { memoryAdapter } from './adapter.ts';

describeAdapterConformance('memoryAdapter', () => {
  const adapter = memoryAdapter();

  return { adapter, transaction: (fn) => adapter.transaction(fn), tamper: adapter.tamper };
});
