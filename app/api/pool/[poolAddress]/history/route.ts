import { NextRequest, NextResponse } from 'next/server';
import { fetchPoolHistory } from '@/lib/autopsy';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ poolAddress: string }> },
) {
  const { poolAddress } = await context.params;
  const { searchParams } = new URL(req.url);
  const timeframe = searchParams.get('timeframe') ?? 'day';
  const tokenAddress = searchParams.get('token');
  const poolCreatedAt = searchParams.get('poolCreatedAt');
  const earliestPoolCreatedAt = searchParams.get('earliestPoolCreatedAt');

  const outcome = await fetchPoolHistory(poolAddress, timeframe, {
    tokenAddress,
    poolCreatedAt,
    earliestPoolCreatedAt,
  });

  if (!outcome.ok) {
    return NextResponse.json(
      { error: outcome.error },
      {
        status: outcome.status,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  }

  return NextResponse.json(outcome.data, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
