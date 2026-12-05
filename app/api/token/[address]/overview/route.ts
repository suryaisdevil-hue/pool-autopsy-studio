import { NextRequest, NextResponse } from 'next/server';
import { fetchTokenOverview } from '@/lib/autopsy';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ address: string }> },
) {
  const { address } = await context.params;
  const outcome = await fetchTokenOverview(address);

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
