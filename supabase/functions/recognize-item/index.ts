// Edge Function recognize-item: 服の写真を Gemini に渡し、名前・カテゴリ・色などの候補を返す。
//
// verify_jwt は既定（有効）のまま使う。利用者としてログインしているかは、handler.ts でも確かめる。
// 写真は Gemini に送るだけで、ここでは保存もログ出力もしない。
//
// 秘密情報: GEMINI_API_KEY（必須）
// 任意の設定: GEMINI_MODEL、GEMINI_FALLBACK_MODEL、AI_RECOGNITION_DAILY_LIMIT（docs/ai-recognition-setup.md）

import { DEFAULTS, handle, parseLimit } from './handler.ts'

Deno.serve((req) =>
  handle(req, {
    fetch,
    // 要求のたびに読む。Secrets の変更がすぐ反映されるようにするため
    config: {
      supabaseUrl: Deno.env.get('SUPABASE_URL') ?? '',
      anonKey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      geminiKey: Deno.env.get('GEMINI_API_KEY')?.trim() ?? '',
      model: Deno.env.get('GEMINI_MODEL')?.trim() || DEFAULTS.model,
      // 空文字は「代えない」という設定なので、未設定のときだけ既定値にする
      fallbackModel: Deno.env.get('GEMINI_FALLBACK_MODEL')?.trim() ?? DEFAULTS.fallbackModel,
      dailyLimit: parseLimit(Deno.env.get('AI_RECOGNITION_DAILY_LIMIT')),
    },
  }),
)
