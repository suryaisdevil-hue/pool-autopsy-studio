import { NextResponse } from 'next/server';
import { fetchTokenAutopsy } from '@/lib/forensicAutopsy';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ address: string }> },
) {
  const { address } = await context.params;
  const url = new URL(request.url);
  const poolAddress = url.searchParams.get('pool');
  const skipGemini = url.searchParams.get('skipGemini') === '1';

  const outcome = await fetchTokenAutopsy(address, {
    poolAddress,
    skipGemini,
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
