/**
 * Super efficient Bitcoin price API endpoint
 *
 * This endpoint is specifically designed to:
 * 1. Only fetch the absolute minimum data needed
 * 2. Only make 1 API call
 * 3. Use proper caching to avoid redundant requests
 * 4. Store data in memory cache for 5 minutes
 */
import type { NextApiRequest, NextApiResponse } from 'next';

interface RateLimitInfo {
  limit: string | null;
  remaining: string | null;
  reset: string | null;
}

interface PriceCheckResult {
  success: true;
  price: number;
  change24h: number;
  timestamp: number;
  status?: number;
  cacheExpires?: string;
  rateLimit?: RateLimitInfo;
  hasRateLimitHeaders?: boolean;
  fromExpiredCache?: boolean;
}

interface PriceCheckError {
  success: false;
  error: string;
}

interface CoinGeckoSimplePrice {
  bitcoin?: {
    usd?: number;
    usd_24h_change?: number;
  };
}

let cachedData: PriceCheckResult | null = null;
let cacheTimestamp = 0;
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<PriceCheckResult | PriceCheckError>
) {
  // Set proper cache headers to improve performance
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');

  try {
    // Try to use cache if available and not expired
    const now = Date.now();
    if (cachedData && (now - cacheTimestamp < CACHE_TTL)) {
      return res.status(200).json(cachedData);
    }

    // Get API key (optional - public endpoints work with stricter rate limits)
    const apiKey = process.env.COINGECKO_API_KEY;

    // Use simple price endpoint (minimal data, minimal credits)
    const url = 'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd&include_24h_change=true';

    // Make a SINGLE API call with proper authentication
    // Set a timeout to prevent hanging requests
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000); // 5 second timeout

    try {
      const response = await fetch(url, {
        headers: apiKey ? { 'x-cg-demo-api-key': apiKey } : {},
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`API error: ${response.status}`);
      }

      // Parse the response
      const data: CoinGeckoSimplePrice = await response.json();

      if (!data?.bitcoin?.usd) {
        throw new Error('Invalid response format');
      }

      // Get rate limit headers
      const rateLimit: RateLimitInfo = {
        limit: response.headers.get('x-ratelimit-limit'),
        remaining: response.headers.get('x-ratelimit-remaining'),
        reset: response.headers.get('x-ratelimit-reset')
      };

      // Format the data
      const result: PriceCheckResult = {
        success: true,
        status: response.status,
        price: data.bitcoin.usd,
        change24h: data.bitcoin.usd_24h_change || 0,
        timestamp: Date.now(),
        cacheExpires: new Date(Date.now() + CACHE_TTL).toISOString(),
        rateLimit,
        hasRateLimitHeaders: !!(rateLimit.limit || rateLimit.remaining)
      };

      // Cache the result
      cachedData = result;
      cacheTimestamp = now;

      // Return the data
      return res.status(200).json(result);
    } catch (fetchError) {
      clearTimeout(timeoutId);
      throw fetchError; // Re-throw to be caught by the outer try-catch
    }
  } catch (error) {
    // If cache is available but expired, still use it as fallback
    if (cachedData) {
      return res.status(200).json({
        ...cachedData,
        fromExpiredCache: true
      });
    }

    // No cache: report the failure. The client must not be handed an invented price.
    return res.status(503).json({
      success: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}
