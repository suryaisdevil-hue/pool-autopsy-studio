import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { RiskAnalysisPayload, SupportedLanguage } from './scoring.ts';

export interface AiExplanationSuccess {
  ok: true;
  language: SupportedLanguage;
  verdictText: string;
  reasons: string[];
  practicalTip: string;
  disclaimer: string;
}

export interface AiExplanationFailure {
  ok: false;
  language: SupportedLanguage;
  error: string;
}

export type AiExplanationResult = AiExplanationSuccess | AiExplanationFailure;

const LANGUAGE_NAMES: Record<SupportedLanguage, string> = {
  en: 'English',
  ta: 'Tamil (தமிழ்)',
  hi: 'Hindi (हिन्दी)',
};

export function normalizeLanguage(input: unknown): SupportedLanguage {
  if (typeof input !== 'string') return 'en';
  const lower = input.trim().toLowerCase();
  if (lower === 'ta' || lower === 'tamil') return 'ta';
  if (lower === 'hi' || lower === 'hindi') return 'hi';
  return 'en';
}

export async function generateRiskExplanation(
  analysis: RiskAnalysisPayload,
  language: SupportedLanguage,
): Promise<AiExplanationResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      language,
      error:
        'AI explanation is unavailable because GEMINI_API_KEY is not configured on the server. Rule-based risk results are still shown above.',
    };
  }

  const targetLanguage = LANGUAGE_NAMES[language];

  const evidencePayload = {
    requestedLanguage: targetLanguage,
    token: {
      name: analysis.token.name ?? 'Unknown token',
      symbol: analysis.token.symbol ?? 'Unknown',
      address: analysis.token.address,
      priceUsd: analysis.token.priceUsd,
      liquidityUsd: analysis.token.liquidityUsd,
      volume24hUsd: analysis.token.volume24hUsd,
      priceChange24hPct: analysis.token.priceChange24hPct,
      poolAgeDays: analysis.token.poolAgeDays,
      holdersCount: analysis.token.holdersCount,
      top10ConcentrationPct: analysis.token.top10ConcentrationPct,
      gtScore: analysis.token.gtScore,
      socialsCount: analysis.token.socialsCount,
      isEstablishedAsset: analysis.token.isEstablishedAsset,
    },
    computedResult: {
      verdict: analysis.verdict,
      ...(analysis.verdictFloorReason
        ? { verdictFloorReason: analysis.verdictFloorReason }
        : {}),
      riskScoreOutOf100: analysis.score,
      confidence: analysis.confidence,
      availableCoreSignals: analysis.availableCoreSignals,
      totalCoreSignals: analysis.totalCoreSignals,
      scale: 'Lower risk = 0-34, Elevated risk = 35-64, High risk = 65-100',
    },
    evidenceRules: analysis.rules.map((r) => ({
      signal: r.signal,
      status: r.status,
      rawValue: r.rawValue,
      pointsAdded: r.points,
      maxPoints: r.maxPoints,
      explanation: r.explanation,
      ...(r.note ? { note: r.note } : {}),
      sourceEndpoint: r.sourceEndpoint,
    })),
    tradersSummary: analysis.traders.available
      ? {
          trackedTraders: analysis.traders.count,
          topRealizedPnlUsd: analysis.traders.topRealizedPnlUsd,
        }
      : 'unavailable',
    recentNewsCount: analysis.news.length,
  };

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const systemInstruction = [
    `Explain in ${targetLanguage}, in simple words for a beginner.`,
    'Use only the numbers given in the JSON. Never invent data or predict future prices.',
    'Do not override or change the computed verdict or risk score.',
    'Never use the words rug, scam, fraud, or insider; use exit risk instead.',
    'Give a clear verdict summary, 3 to 5 short plain-language reasons referencing the exact numbers from the evidence, one practical safety tip, and a clear note that this is not financial advice.',
    'Write every output field strictly in the requested language.',
  ].join(' ');

  const requestConfig = {
    model: 'gemini-4-hydrogen',
    contents: `Here is the computed evidence JSON:\n${JSON.stringify(evidencePayload)}`,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          verdictText: {
            type: Type.STRING,
            description: 'One or two plain-language sentences stating the computed verdict and score.',
          },
          reasons: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '3 to 5 concise beginner-friendly reasons backed only by the given numbers.',
          },
          practicalTip: {
            type: Type.STRING,
            description: 'One practical, actionable safety tip for a beginner.',
          },
          disclaimer: {
            type: Type.STRING,
            description: 'Short plain-language reminder in the requested language that this is not financial advice.',
          },
        },
        required: ['verdictText', 'reasons', 'practicalTip', 'disclaimer'],
      },
    },
  };

  const GEMINI_TIMEOUT_MS = 12_000;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    try {
      const response = await Promise.race([
        ai.models.generateContent(requestConfig),
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error('Gemini timeout')), GEMINI_TIMEOUT_MS);
        }),
      ]);
      if (timeoutHandle) clearTimeout(timeoutHandle);

      let rawText = (response.text ?? '').trim();
      if (!rawText) {
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
        return {
          ok: false,
          language,
          error: 'Gemini returned an empty explanation. Rule-based results are still shown.',
        };
      }

      if (rawText.startsWith('```')) {
        rawText = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      }

      const parsed = JSON.parse(rawText) as {
        verdictText?: unknown;
        reasons?: unknown;
        practicalTip?: unknown;
        disclaimer?: unknown;
      };

      const verdictText =
        typeof parsed.verdictText === 'string' && parsed.verdictText.trim()
          ? parsed.verdictText.trim()
          : `${analysis.verdict} (${analysis.score}/100)`;

      const reasons = Array.isArray(parsed.reasons)
        ? parsed.reasons
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .slice(0, 5)
        : [];

      const practicalTip =
        typeof parsed.practicalTip === 'string' && parsed.practicalTip.trim()
          ? parsed.practicalTip.trim()
          : 'Always double-check the exact token contract address before making any swap.';

      const disclaimer =
        typeof parsed.disclaimer === 'string' && parsed.disclaimer.trim()
          ? parsed.disclaimer.trim()
          : 'This is not financial advice.';

      if (reasons.length === 0) {
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 600));
          continue;
        }
        return {
          ok: false,
          language,
          error: 'Gemini did not return structured reasons. Rule-based results are still shown.',
        };
      }

      return {
        ok: true,
        language,
        verdictText,
        reasons,
        practicalTip,
        disclaimer,
      };
    } catch {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }
      return {
        ok: false,
        language,
        error:
          'AI explanation temporarily unavailable. The rule-based risk score and evidence table above are complete and unaffected.',
      };
    }
  }

  return {
    ok: false,
    language,
    error:
      'AI explanation temporarily unavailable. The rule-based risk score and evidence table above are complete and unaffected.',
  };
}
