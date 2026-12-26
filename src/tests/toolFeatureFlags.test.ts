import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_CALCULATORS } from '../data/calculatorList';
import {
  filterAdminTools,
  isToolDisabledByConfig,
  summarizeToolAvailability,
  toggleIdInList,
} from '../utils/toolFeatureFlags';

test('toggleIdInList enables and disables tool IDs immutably', () => {
  const initial = ['doodh', 'byaj'];
  const added = toggleIdInList(initial, 'emi');
  assert.deepEqual(added, ['doodh', 'byaj', 'emi']);
  assert.deepEqual(initial, ['doodh', 'byaj']);

  const removed = toggleIdInList(added, 'doodh');
  assert.deepEqual(removed, ['byaj', 'emi']);
});

test('filterAdminTools returns all tools for "all" + empty query and matches localized or roman search', () => {
  const all = filterAdminTools(ALL_CALCULATORS, 'all', '', 'en');
  assert.equal(all.length, ALL_CALCULATORS.length);

  const byId = filterAdminTools(ALL_CALCULATORS, 'all', 'gold-silver', 'en');
  assert.ok(byId.some((t) => t.id === 'gold-silver'));

  const byCategory = filterAdminTools(ALL_CALCULATORS, 'milk', '', 'ne');
  assert.ok(byCategory.length > 0);
  assert.ok(byCategory.every((t) => t.category === 'milk'));
});

test('summarizeToolAvailability counts enabled vs disabled tools accurately', () => {
  const summary = summarizeToolAvailability(
    ALL_CALCULATORS,
    ['doodh', 'byaj'],
    []
  );
  assert.equal(summary.total, ALL_CALCULATORS.length);
  assert.equal(summary.disabled, 2);
  assert.equal(summary.enabled, ALL_CALCULATORS.length - 2);
  assert.equal(summary.categoryCounts.all, ALL_CALCULATORS.length);
});

test('isToolDisabledByConfig respects both individual tool IDs and disabled categories', () => {
  assert.equal(
    isToolDisabledByConfig({ id: 'doodh', category: 'milk' }, ['doodh'], []),
    true
  );
  assert.equal(
    isToolDisabledByConfig({ id: 'doodh', category: 'milk' }, [], ['milk']),
    true
  );
  assert.equal(
    isToolDisabledByConfig({ id: 'doodh', category: 'milk' }, ['emi'], ['finance']),
    false
  );
});
