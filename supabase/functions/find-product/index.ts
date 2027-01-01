// Edge Function find-product: 写真の認識結果をもとに、Tavily の検索で商品ページの候補を探す。
//
// verify_jwt は既定（有効）のまま使う。利用者としてログインしているかは、handler.ts でも確かめる。
// 受け取るのは認識結果の文字だけで、写真は受け取らない。
//
// 秘密情報: TAVILY_API_KEY（任意。なければキーなしで使い、IP単位の回数制限を受ける）
// 任意の設定: AI_RECOGNITION_DAILY_LIMIT（docs/ai-recognition-setup.md）

import { handle, parseLimit } from './handler.ts'

Deno.serve((req) =>
  handle(req, {
    fetch,
    // 要求のたびに読む。Secrets の変更がすぐ反映されるようにするため
    config: {
      supabaseUrl: Deno.env.get('SUPABASE_URL') ?? '',
      anonKey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      tavilyKey: Deno.env.get('TAVILY_API_KEY')?.trim() ?? '',
      dailyLimit: parseLimit(Deno.env.get('AI_RECOGNITION_DAILY_LIMIT')),
    },
  }),
)
