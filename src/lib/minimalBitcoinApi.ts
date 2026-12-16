/**
 * Minimal Bitcoin Price API
 * 
 * Extremely efficient implementation that only makes ONE API call
 * and uses local storage for caching.
 */

import { BitcoinPrice, TimeFrame } from '@/types';

// Cached data with timestamp
interface CachedData {
  timestamp: number;
  data: any;
}

// Maximum age of cached data (5 minutes)
const MAX_CACHE_AGE = 5 * 60 * 1000;

/**
 * Get cached data if available and not expired
 */
function getCachedData(): CachedData | null {
  try {
    if (typeof window === 'undefined') return null;
    
    const cachedString = localStorage.getItem('btc-price-data');
    if (!cachedString) return null;
    
    const cached = JSON.parse(cachedString) as CachedData;
    
    // Check if cache is expired
    if (Date.now() - cached.timestamp > MAX_CACHE_AGE) {
      return null;
    }
    
    return cached;
  } catch (err) {
    return null;
  }
}

/**
 * Save data to cache
 */
function saveToCache(data: any): void {
  try {
    if (typeof window === 'undefined') return;
    
    const cacheData: CachedData = {
      timestamp: Date.now(),
      data
    };
    
    localStorage.setItem('btc-price-data', JSON.stringify(cacheData));
  } catch {
    // Ignore storage errors - caching is best-effort
  }
}

/**
 * Fetch Bitcoin price data with proper API key
 * Only makes ONE API call when needed
 */
export async function getBitcoinPrice(timeframe: TimeFrame): Promise<BitcoinPrice> {
  // STEP 1: Get real-time current price from Coinbase WebSocket API (no rate limits)
  let realtimePrice = null;
  try {
    // Add a timeout to prevent hanging if the API is slow
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000); // 3 second timeout
    
    const realtimeResponse = await fetch('/api/coinbase-realtime', {
      signal: controller.signal,
      cache: 'no-store' // Ensure we always get fresh data
    });
    
    clearTimeout(timeoutId);
    
    // Try to parse even if status is not OK
    let realtimeData;
    try {
      realtimeData = await realtimeResponse.json();
    } catch (parseError) {
      const text = await realtimeResponse.text();
    }
    
    if (realtimeData && realtimeData.success && realtimeData.price) {
      realtimePrice = realtimeData.price;
    } else if (!realtimeResponse.ok) {
      // Non-OK status handled silently
    } else {
      // Invalid data handled silently
    }
  } catch (error) {
    // Error fetching real-time price
  }
  
  // STEP 2: Try to use cached historical data for changes
  const cached = getCachedData();
  if (cached && cached.data) {
    // Use cached historical data with real-time price if available
    if (realtimePrice) {
      return extractHistoricalTimeframeDataWithRealtime(cached.data, timeframe, realtimePrice);
    }
    
    // Otherwise just use cached historical data
    return extractHistoricalTimeframeData(cached.data, timeframe);
  }
  
  // STEP 3: If no valid cache, fetch fresh historical data
  try {
    // Add a timeout to prevent hanging if the API is slow
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000); // 5 second timeout

    const response = await fetch('/api/price-history', {
      signal: controller.signal,
      cache: 'no-store' // Ensure we always get fresh data
    });

    clearTimeout(timeoutId);

    const result = await response.json();

    // Error responses carry success: false and no price
    if (!result || !result.success || !result.price || !result.timeframes) {
      throw new Error('Invalid historical data');
    }

    // Save to cache for future use
    saveToCache(result);

    // If we have real-time price, use it with historical change data
    if (realtimePrice) {
      return extractHistoricalTimeframeDataWithRealtime(result, timeframe, realtimePrice);
    }

    // Otherwise just use historical data
    return extractHistoricalTimeframeData(result, timeframe);
  } catch (error) {
    // STEP 4: Historical data failed - fall back to the simple price endpoint.
    // It only knows the 24h change, so other timeframes report no change.
    let simple: { success?: boolean; price?: number; change24h?: number } | null = null;
    try {
      const response = await fetch('/api/price-check');
      simple = await response.json();
    } catch {
      // Handled below
    }
    if (!simple?.success || !simple.price) simple = null;

    const price = realtimePrice ?? simple?.price;
    if (!price) {
      // Every source failed. Throw so the UI shows its error state instead of a made-up price.
      throw new Error('All Bitcoin price sources failed', { cause: error });
    }

    const change24h = timeframe === '1D' ? (simple?.change24h ?? 0) : 0;
    return {
      price,
      change: Math.abs(price * (change24h / 100)),
      changePercent: Math.abs(change24h),
      direction: change24h >= 0 ? 'up' : 'down',
      timeframe
    };
  }
}

/**
 * Extract data from the historical API response for a specific timeframe
 */
function extractHistoricalTimeframeData(data: any, timeframe: TimeFrame): BitcoinPrice {
  if (!data || !data.price || !data.timeframes || !data.timeframes[timeframe]) {
    return {
      price: 0,
      change: 0,
      changePercent: 0,
      direction: 'up',
      timeframe
    };
  }
  
  // Special handling for ALL timeframe
  if (timeframe === 'ALL') {
    const currentPrice = data.price;
    const allTimeChange = currentPrice - 100;
    const allTimePercent = ((currentPrice - 100) / 100) * 100;
    
    // ALL timeframe calculated from $100 base price with historical current price
    
    return {
      price: currentPrice,
      change: allTimeChange,
      changePercent: allTimePercent,
      direction: 'up', // Bitcoin is always up from $100
      timeframe
    };
  }
  
  // For other timeframes, use the data from the API
  const tfData = data.timeframes[timeframe];
  
  return {
    price: data.price,
    change: Math.abs(tfData.change),
    changePercent: Math.abs(tfData.percentChange),
    direction: tfData.direction,
    timeframe
  };
}

/**
 * Combines real-time price with historical change data
 * This gives us frequent price updates while maintaining accurate historical changes
 */
function extractHistoricalTimeframeDataWithRealtime(data: any, timeframe: TimeFrame, realtimePrice: number): BitcoinPrice {
  if (!data || !data.timeframes || !data.timeframes[timeframe]) {
    return {
      price: realtimePrice,
      change: 0,
      changePercent: 0,
      direction: 'up',
      timeframe
    };
  }
  
  const tfData = data.timeframes[timeframe];
  const historicalPrice = data.price;
  
  // Special handling for ALL timeframe
  if (timeframe === 'ALL') {
    // For ALL timeframe, we always use $100 as the starting price
    const allTimeChange = realtimePrice - 100;
    const allTimePercent = ((realtimePrice - 100) / 100) * 100;
    
    // ALL timeframe calculated from $100 base price with real-time current price
    
    return {
      price: realtimePrice,
      change: allTimeChange,
      changePercent: allTimePercent,
      direction: 'up', // Bitcoin is always up from $100
      timeframe
    };
  }
  
  // For all timeframes except ALL, use a direct calculation without complex adjustments
  // This ensures consistent percentages with external sources
  if (timeframe !== 'ALL' as TimeFrame) {
    try {
      // Use the proper historical data - the "previous" price should be accurate
      // because we're now calculating it correctly in the price-history API
      const previousPrice = tfData.previous;
      
      // Calculate direction and change based on realtime price vs historical previous
      const calculatedChange = realtimePrice - previousPrice;
      const calculatedPercent = (calculatedChange / previousPrice) * 100;
      const direction = calculatedChange >= 0 ? 'up' : 'down';
      
      // The key difference: Do NOT adjust the percent by the priceDiffPercent like we do below
      // Just use the direct calculation between previous price and current price
      
      return {
        price: realtimePrice,
        change: Math.abs(calculatedChange),
        changePercent: Math.abs(calculatedPercent),
        direction,
        timeframe
      };
    } catch (error) {
      // If something goes wrong, fall back to standard calculation below
    }
  }
  
  // For other timeframes, use the original calculation method
  // Calculate the percent difference between the historical and real-time price
  const priceDiffPercent = ((realtimePrice - historicalPrice) / historicalPrice) * 100;
  
  // Adjust the change percentage by the price difference
  const adjustedPercentChange = tfData.percentChange + priceDiffPercent;
  
  // Recalculate the dollar change based on the new percentage
  const previousPrice = tfData.previous;
  const adjustedChange = realtimePrice - previousPrice;
  
  // Determine the direction based on the adjusted values
  const direction = adjustedChange >= 0 ? 'up' : 'down';
  
  return {
    price: realtimePrice,
    change: Math.abs(adjustedChange),
    changePercent: Math.abs(adjustedPercentChange),
    direction,
    timeframe
  };
}

// Old extractTimeframeData function removed - no longer needed with new implementation