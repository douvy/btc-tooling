import { renderHook, waitFor } from '@testing-library/react';
import { useHalvingData } from '../useHalvingData';
import { HalvingInfo } from '@/types';

const cached: HalvingInfo = {
  daysRemaining: 483,
  date: 'Apr. 12, 2028',
  blocksRemaining: 69608,
  currentReward: 3.125,
  nextReward: 1.5625,
  targetBlock: 1050000,
  progress: 67,
};

describe('useHalvingData', () => {
  beforeEach(() => {
    localStorage.clear();
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503 });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns no data when the fetch fails and nothing is cached', async () => {
    const { result } = renderHook(() => useHalvingData());

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.halvingData).toBeNull();
    expect(result.current.error).not.toBeNull();
  });

  it('returns the last cached response when the fetch fails', async () => {
    // Older than the 6 hour freshness window, so the hook refetches first
    const timestamp = Date.now() - 7 * 60 * 60 * 1000;
    localStorage.setItem('halvingData', JSON.stringify({ data: cached, timestamp }));

    const { result } = renderHook(() => useHalvingData());

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.halvingData).toEqual(cached);
  });
});
