import { getBitcoinPrice } from '../minimalBitcoinApi';

type Reply = { status?: number; body: unknown } | 'network-error';

// Routes each mocked fetch by URL so tests can fail individual price sources
function mockFetch(routes: Record<string, Reply>) {
  global.fetch = jest.fn(async (url: string) => {
    const reply = routes[url];
    if (!reply || reply === 'network-error') throw new Error(`network error: ${url}`);
    const status = reply.status ?? 200;
    return { ok: status < 400, status, json: async () => reply.body };
  }) as unknown as typeof fetch;
}

const history = {
  success: true,
  price: 44000,
  timeframes: {
    '1D': { previous: 45000, change: 1000, percentChange: 2.22, direction: 'down' },
  },
};
const failed = { status: 503, body: { success: false, error: 'upstream down' } };

describe('getBitcoinPrice', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('combines the real-time price with the historical change', async () => {
    mockFetch({
      '/api/coinbase-realtime': { body: { success: true, price: 43200 } },
      '/api/price-history': { body: history },
    });

    const result = await getBitcoinPrice('1D');

    expect(result.price).toBe(43200);
    expect(result.change).toBe(1800);
    expect(result.changePercent).toBeCloseTo(4);
    expect(result.direction).toBe('down');
  });

  it('falls back to price-check when history fails', async () => {
    mockFetch({
      '/api/coinbase-realtime': failed,
      '/api/price-history': failed,
      '/api/price-check': { body: { success: true, price: 43000, change24h: -2 } },
    });

    const result = await getBitcoinPrice('1D');

    expect(result.price).toBe(43000);
    expect(result.change).toBeCloseTo(860);
    expect(result.changePercent).toBe(2);
    expect(result.direction).toBe('down');
  });

  it('keeps the real-time price when history and price-check both fail', async () => {
    mockFetch({
      '/api/coinbase-realtime': { body: { success: true, price: 43200 } },
      '/api/price-history': failed,
      '/api/price-check': failed,
    });

    const result = await getBitcoinPrice('1D');

    expect(result.price).toBe(43200);
    expect(result.change).toBe(0);
    expect(result.changePercent).toBe(0);
  });

  it('throws instead of inventing a price when every source fails', async () => {
    mockFetch({
      '/api/coinbase-realtime': 'network-error',
      '/api/price-history': failed,
      '/api/price-check': failed,
    });

    await expect(getBitcoinPrice('1D')).rejects.toThrow('All Bitcoin price sources failed');
  });
});
