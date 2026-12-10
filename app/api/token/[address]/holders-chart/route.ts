import { NextResponse } from 'next/server';
import { fetchTokenHoldersChart } from '@/lib/holders';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ address: string }> },
) {
  const { address } = await context.params;
  const { searchParams } = new URL(request.url);
  const days = searchParams.get('days') ?? '30';
  const outcome = await fetchTokenHoldersChart(address, days);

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
