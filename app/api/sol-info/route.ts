import { NextResponse } from 'next/server';
import {
  COINGECKO_SOL_INFO_URL,
  fetchCoinGeckoEndpoint,
  readCoinGeckoApiKey,
} from '@/lib/coingecko';

export const dynamic = 'force-dynamic';

export async function GET() {
  const apiKey = readCoinGeckoApiKey(process.env);
  const result = await fetchCoinGeckoEndpoint(COINGECKO_SOL_INFO_URL, apiKey);

  if (!result.ok) {
    return NextResponse.json(
      {
        error: result.error,
        ...(result.upstreamStatus ? { upstreamStatus: result.upstreamStatus } : {}),
        ...(result.details !== undefined ? { details: result.details } : {}),
      },
      {
        status: result.status,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  }

  return NextResponse.json(result.data, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
