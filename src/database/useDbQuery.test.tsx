import { act, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { usePreferences } from '../store/preferences';
import { fixedClock } from '../utils/clock';
import { RepoProvider } from './DatabaseProvider';
import type { Database } from './database';
import type { RepoContext } from './repositories/context';
import { useDbQuery } from './useDbQuery';

let mockFocused = true;
jest.mock('expo-router', () => ({ useIsFocused: () => mockFocused }));
jest.mock('./expoDriver', () => ({ openAppDatabase: jest.fn() }));

const ctx: RepoContext = { db: {} as Database, clock: fixedClock('2026-12-16T07:00:00.000Z') };

function Probe({ query }: { query: () => Promise<number> }) {
  const q = useDbQuery(query, 'probe');
  return <Text>{q.status === 'ready' ? `v${q.data}` : q.status}</Text>;
}

describe('useDbQuery', () => {
  afterEach(() => {
    mockFocused = true;
  });

  test('arka plandaki ekran her veri değişiminde sorgulamaz; odaklanınca bir kez okur', async () => {
    let calls = 0;
    const query = () => Promise.resolve(++calls);
    const view = await render(
      <RepoProvider ctx={ctx}>
        <Probe query={query} />
      </RepoProvider>,
    );
    expect(await screen.findByText('v1')).toBeTruthy();

    mockFocused = false;
    await view.rerender(
      <RepoProvider ctx={ctx}>
        <Probe query={query} />
      </RepoProvider>,
    );
    for (let i = 0; i < 3; i++) await act(async () => usePreferences.getState().bumpData());
    expect(calls).toBe(1);

    mockFocused = true;
    await view.rerender(
      <RepoProvider ctx={ctx}>
        <Probe query={query} />
      </RepoProvider>,
    );
    expect(await screen.findByText('v2')).toBeTruthy();
    expect(calls).toBe(2);
  });

  test('odaktaki ekran veri değişince yeniden okur', async () => {
    let calls = 0;
    const query = () => Promise.resolve(++calls);
    await render(
      <RepoProvider ctx={ctx}>
        <Probe query={query} />
      </RepoProvider>,
    );
    expect(await screen.findByText('v1')).toBeTruthy();
    await act(async () => usePreferences.getState().bumpData());
    expect(await screen.findByText('v2')).toBeTruthy();
  });
});
