import { NextRequest, NextResponse } from 'next/server';
import { analyzeSolanaToken } from '@/lib/analyze';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === 'object') {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const outcome = await analyzeSolanaToken(body.address, body.language);

  if (!outcome.ok) {
    return NextResponse.json(
      { error: outcome.error },
      { status: outcome.status, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return NextResponse.json(
    {
      analysis: outcome.analysis,
      aiExplanation: outcome.aiExplanation,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
