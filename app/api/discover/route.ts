import { NextResponse } from 'next/server';
import { fetchDiscoverPools } from '@/lib/discover';

export const dynamic = 'force-dynamic';

export async function GET() {
  const outcome = await fetchDiscoverPools();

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
