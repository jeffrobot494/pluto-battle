import assert from 'node:assert/strict';
import test from 'node:test';
import { SquadScreenState, type SquadPage } from '../src/squad-screen-state.ts';

const army = { soldiers: [1, 2, 3].map(id => ({ id, name: `Troop${id}`, level: 1, inventory: 1 })),
  squads: [{ id: 'alpha', name: 'Alpha', leader: 1, members: [1, 2] }] };
const context = { focusedId: 'alpha', viewMode: 'army' as const, page: 'equip' as const,
  selectedSoldiers: [1, 3, 99], itemId: 'sniper' as const };

test('a first visit keeps the existing largest-formation default', () => {
  assert.equal(new SquadScreenState(army).activeId, 'alpha');
  assert.equal(new SquadScreenState({ ...army, squads: [] }).activeId, 'unassigned');
});

test('restored squad context retains valid focus/view/selection and drops missing members', () => {
  const state = new SquadScreenState(army, context);
  assert.equal(state.activeId, 'alpha');
  assert.equal(state.page, 'equip');
  assert.equal(state.itemId, 'sniper');
  assert.equal(state.viewMode, 'army');
  assert.deepEqual([...state.selected], [1]);
  const saved = state.context();
  state.selected.add(2);
  assert.deepEqual(saved.selectedSoldiers, [1]);
  assert.throws(() => saved.selectedSoldiers.push(2), TypeError);
});

test('deleted squads return safely to Unassigned and home', () => {
  const state = new SquadScreenState({ ...army, squads: [] }, context);
  assert.equal(state.activeId, 'unassigned');
  assert.equal(state.page, 'home');
  assert.equal(state.selected.size, 0);
});

test('Back follows Equip and Manage parents before allowing exit', () => {
  const state = new SquadScreenState(army, context);
  const parents: [SquadPage, string][] = [['equip', 'home'], ['manage', 'home'], ['remove', 'manage'], ['leader', 'manage'],
    ['delete', 'manage'], ['duplicate', 'manage'], ['rename', 'home'], ['home', 'exit']];
  for (const [page, parent] of parents) { state.page = page; assert.equal(state.backAction(), parent, page); }
  state.page = 'equip'; state.go('home');
  assert.equal(state.itemId, undefined, 'leaving Equip puts the held item down');
  assert.equal(state.selected.size, 0);
});

test('a remembered page from an older screen layout restores to home', () => {
  const state = new SquadScreenState(army, { ...context, page: 'catalog' as SquadPage });
  assert.equal(state.page, 'home');
});

test('pending writes and errors take precedence; new and existing assemblies use cancellation policy', () => {
  const state = new SquadScreenState(army, context);
  state.assembly = { id: 'draft', name: 'Draft', fresh: true };
  state.message = 'Save failed'; state.pending = true;
  assert.equal(state.backAction(), 'blocked');
  state.pending = false; assert.equal(state.backAction(), 'dismiss');
  state.message = ''; assert.equal(state.backAction(), 'cancel-add');
  assert.equal(state.context().page, 'home', 'assembly drafts are not restored as editor subpages');
  state.assembly.fresh = false; assert.equal(state.backAction(), 'cancel-add');
});
