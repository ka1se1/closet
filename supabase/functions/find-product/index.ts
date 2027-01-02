// Edge Function find-product: 写真の認識結果をもとに、Tavily の検索で商品ページの候補を探す。
// 写真も受け取ったときは、候補の画像と Gemini で見比べ、似ている順に並べ替える。
//
// verify_jwt は既定（有効）のまま使う。利用者としてログインしているかは、handler.ts でも確かめる。
// Tavily に送るのは検索語だけで、写真は Gemini にだけ送る。写真は、ここでは保存もログ出力もしない。
//
// 秘密情報: TAVILY_API_KEY（任意。なければキーなしで使い、IP単位の回数制限を受ける）
//           GEMINI_API_KEY（任意。recognize-item と共用。なければ見比べない）
// 任意の設定: GEMINI_MODEL、GEMINI_FALLBACK_MODEL、AI_RECOGNITION_DAILY_LIMIT（docs/ai-recognition-setup.md）

import { DEFAULTS, handle, parseLimit } from './handler.ts'

Deno.serve((req) =>
  handle(req, {
    fetch,
    // 要求のたびに読む。Secrets の変更がすぐ反映されるようにするため
    config: {
      supabaseUrl: Deno.env.get('SUPABASE_URL') ?? '',
      anonKey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      tavilyKey: Deno.env.get('TAVILY_API_KEY')?.trim() ?? '',
      geminiKey: Deno.env.get('GEMINI_API_KEY')?.trim() ?? '',
      model: Deno.env.get('GEMINI_MODEL')?.trim() || DEFAULTS.model,
      rerankModel: Deno.env.get('GEMINI_FALLBACK_MODEL')?.trim() || DEFAULTS.rerankModel,
      dailyLimit: parseLimit(Deno.env.get('AI_RECOGNITION_DAILY_LIMIT')),
    },
  }),
)
