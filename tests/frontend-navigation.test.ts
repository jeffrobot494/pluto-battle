import assert from 'node:assert/strict';
import test from 'node:test';
import { FrontendNavigation, presentationScreen } from '../src/frontend-navigation.ts';

test('caller entries preserve mission context and position without retaining mutable caller objects', () => {
  const navigation = new FrontendNavigation();
  const route = { id: 'mission-details' as const, planetId: 'planet', missionId: 'mission' };
  navigation.open(route);
  navigation.remember({ scrollTop: 240, selectedId: 'soldier-7' });
  const saved = navigation.state;
  route.missionId = 'changed';
  navigation.open({ id: 'squads' });
  assert.equal(navigation.back(), true);
  assert.deepEqual(navigation.state.current, saved.current);
  assert.ok(navigation.state.generation > saved.generation);
  assert.throws(() => { navigation.state.current.view.scrollTop = 0; }, TypeError);
  assert.equal(navigation.state.current.view.scrollTop, 240);
});

test('replacement keeps caller, reset clears history, and repeated opens do not remount', () => {
  const navigation = new FrontendNavigation();
  navigation.open({ id: 'planet', planetId: 'planet' });
  navigation.open({ id: 'deploy', planetId: 'planet', missionId: 'mission' });
  navigation.replace({ id: 'battle', planetId: 'planet', missionId: 'mission' });
  navigation.replace({ id: 'results', planetId: 'planet', missionId: 'mission' });
  assert.equal(navigation.back(), true);
  assert.deepEqual(navigation.state.current.route, { id: 'planet', planetId: 'planet' });
  const generation = navigation.state.generation;
  assert.equal(navigation.open({ id: 'planet', planetId: 'planet' }), false);
  assert.equal(navigation.state.generation, generation);
  assert.equal(navigation.open({ planetId: 'planet', id: 'planet' }), false, 'property order does not change route identity');
  navigation.reset({ id: 'home' });
  assert.equal(navigation.back(), false);
  assert.equal(navigation.state.canBack, false);
  navigation.remember({ scrollTop: -12 });
  navigation.remember({ scrollTop: NaN });
  assert.equal(navigation.state.current.view.scrollTop, 0);
  assert.equal(presentationScreen({ id: 'battle', planetId: 'p', missionId: 'm' }), 'mission');
});
