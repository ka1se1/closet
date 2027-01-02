import { changedFields, sameValue } from './changes'
import { errorCode } from './errors'
import { safeHttpUrl } from './format'
import { cleanHint } from './hint'
import { toUploadJpeg } from './image'
import { importErrorMessage, parseImported, siteImageErrorMessage } from './importUrl'
import { imageFileName, isSiteFile, type ImageSource } from './itemImages'
import { parseProducts, productsErrorMessage, toProductQuery } from './products'
import { parseRecognition, toBase64, toRecognitionError, type AiTag } from './recognize'
import { isUuid, newInviteCode } from './sharing'
import { supabase } from './supabase'
import {
  SHARED_LOG_LIMIT,
  WEAR_LOG_LIMIT,
  type AppData,
  type Brand,
  type ClosetItem,
  type ItemFields,
  type Outfit,
  type Partner,
  type Repo,
} from './types'

const BUCKET = 'item'
/** Googleレンズ用の一時ファイルを残しておく期間 */
const LENS_KEEP_MS = 7 * 86400000

// embedding(1536次元) を毎回取らないよう、列を明示する
const ITEM_SELECT =
  'id,user_id,name,brand_id,category,colors,pattern,material,season,size,formality,temp_min,temp_max,image_url,image_path,original_url,wear_count,last_worn_at,favorite,created_at,brands(name),item_tags(tag,source)'

const OUTFIT_SELECT = '*,outfit_items(item_id,role)'

type SelectedItem = Omit<ClosetItem, 'brand_name' | 'tags'> & {
  brands: { name: string } | null
  item_tags: { tag: string; source: string | null }[]
}

function toItem({ brands, item_tags, ...row }: SelectedItem): ClosetItem {
  return {
    ...row,
    brand_name: brands?.name ?? null,
    tags: [...new Set(item_tags.map((t) => t.tag))],
  }
}

/** Edge Function に渡す写真。縮小し、位置情報などを取り除く */
async function toImageBody(photo: File) {
  return { mime_type: 'image/jpeg', data: await toBase64(await toUploadJpeg(photo)) }
}

function toPartner(row: {
  [K in keyof Partner]: Partner[K] | null
}): Partner {
  return { ...row, link_id: row.link_id!, user_id: row.user_id! }
}

export function createSupabaseRepo(userId: string): Repo {
  let brands: Brand[] = []
  // 保存に失敗して再送するとき、同じ写真を二重にアップロードしないための控え
  let uploaded: { file: File; itemId: string; path: string } | null = null
  // AI認識と保存で、同じサイトの画像を何度も取得しないための控え（直近の1枚）
  let siteFile: { url: string; file: File } | null = null

  /**
   * ログインが切れた状態で読むと、エラーにならず0件になる（RLS）。
   * 「服が1点もない」「行が消えた」と取り違えないよう、先に確かめる
   */
  async function requireSession() {
    const { data, error } = await supabase.auth.getSession()
    if (error) throw error
    if (!data.session) {
      throw new Error(
        'ログインの状態を確認できませんでした。電波の状態を確認して、もう一度お試しください。',
      )
    }
  }

  async function removeObject(path: string): Promise<boolean> {
    const { data, error } = await supabase.storage.from(BUCKET).remove([path])
    return !error && data.length > 0
  }

  /** トリガーが数え直した値を読み直す。読めなければ null（書き込み自体は済んでいる） */
  async function readCounters(itemIds: string[]) {
    const { data, error } = await supabase
      .from('closet_items')
      .select('id,wear_count,last_worn_at')
      .eq('user_id', userId)
      .in('id', itemIds)
    return error ? null : data
  }

  /** 保存の直前の行。ほかの端末で削除されていればエラーにする */
  async function readItem(id: string): Promise<SelectedItem> {
    await requireSession()
    const { data, error } = await supabase
      .from('closet_items')
      .select(ITEM_SELECT)
      .eq('id', id)
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw error
    if (!data) throw new Error('この服は、ほかの端末などで削除されています。変更は保存していません。')
    return data
  }

  /** readItem のコーデ版 */
  async function readOutfit(id: string) {
    await requireSession()
    const { data, error } = await supabase
      .from('outfits')
      .select(OUTFIT_SELECT)
      .eq('id', id)
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw error
    if (!data) {
      throw new Error('このコーデは、ほかの端末などで削除されています。変更は保存していません。')
    }
    return data
  }

  async function resolveBrand(input: string): Promise<string | null> {
    const name = input.trim()
    if (!name) return null
    const known = brands.find((b) => b.name.toLowerCase() === name.toLowerCase())
    if (known) return known.id
    let res = await supabase.from('brands').insert({ name }).select('id,name').single()
    if (res.error?.code === '23505') {
      res = await supabase.from('brands').select('id,name').eq('name', name).single()
    }
    if (res.error) throw res.error
    brands = [...brands, res.data]
    return res.data.id
  }

  /** 以前のAIタグを消してから入れる。ほかの由来（手入力・取り込み）のタグには触れない */
  async function replaceAiTags(itemId: string, tags: AiTag[]) {
    const removed = await supabase
      .from('item_tags')
      .delete()
      .eq('item_id', itemId)
      .eq('source', 'ai')
    if (removed.error) return { removed: false, saved: false }
    if (tags.length === 0) return { removed: true, saved: true }
    const added = await supabase
      .from('item_tags')
      .insert(tags.map(({ tag, confidence }) => ({ item_id: itemId, tag, confidence, source: 'ai' })))
    return { removed: true, saved: !added.error }
  }

  async function fetchSiteImage(url: string): Promise<File> {
    if (siteFile?.url === url) return siteFile.file
    const { data, error } = await supabase.functions.invoke('import-url', {
      body: { image_url: url },
    })
    // 画像は application/octet-stream で届き、invoke が Blob にする
    if (error || typeof data?.arrayBuffer !== 'function') {
      throw new Error(await siteImageErrorMessage(error))
    }
    const file = new File([await (data as Blob).arrayBuffer()], 'site-image')
    siteFile = { url, file }
    return file
  }

  /** サイトの画像を取得し、保存できる形にする。取得や変換ができなければ null */
  async function prepareSiteImage(url: string) {
    try {
      const file = await fetchSiteImage(url)
      return { file, jpeg: await toUploadJpeg(file) }
    } catch {
      return null
    }
  }

  async function uploadImage(
    file: File,
    itemId: string,
    source: ImageSource,
    jpeg?: Blob,
  ): Promise<string> {
    if (uploaded?.file === file && uploaded.itemId === itemId) return uploaded.path
    const blob = jpeg ?? (await toUploadJpeg(file))
    const path = `${userId}/${itemId}/${imageFileName(source)}`
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' })
    if (error) throw error
    uploaded = { file, itemId, path }
    return path
  }

  /** Googleレンズ用の一時ファイルのうち、古いものを消す。アイテムの写真があるフォルダは見ない */
  async function cleanLensPhotos(folder: string, keep: string) {
    const bucket = supabase.storage.from(BUCKET)
    // 1回に読むのは100件まで（既定値）。溜まっていても片付くよう、古い順に読む
    const { data } = await bucket.list(folder, { sortBy: { column: 'created_at', order: 'asc' } })
    const limit = Date.now() - LENS_KEEP_MS
    const old = (data ?? [])
      .filter((f) => f.created_at && Date.parse(f.created_at) <= limit)
      .map((f) => `${folder}/${f.name}`)
      .filter((path) => path !== keep) // 端末の時計がずれていても、いま使うファイルは残す
    if (old.length > 0) await bucket.remove(old)
  }

  return {
    demo: false,

    async load(): Promise<AppData> {
      await requireSession()
      const newestFirst = { ascending: false }
      const [items, brandRows, outfits, recs, profile, logs] = await Promise.all([
        supabase
          .from('closet_items')
          .select(ITEM_SELECT)
          .eq('user_id', userId)
          .order('created_at', newestFirst),
        supabase.from('brands').select('id,name').order('name'),
        supabase
          .from('outfits')
          .select(OUTFIT_SELECT)
          .eq('user_id', userId)
          .order('created_at', newestFirst),
        supabase
          .from('ai_recommendations')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', newestFirst),
        supabase
          .from('profiles')
          .select('user_id,display_name,gender,height_cm,weight_kg,skeleton_type,personal_color')
          .eq('user_id', userId)
          .maybeSingle(),
        // 列を並べず * にする。0003 の適用前でも読み込みだけは失敗しないようにするため
        supabase
          .from('wear_logs')
          .select('*')
          .eq('user_id', userId)
          .order('worn_on', newestFirst)
          .order('created_at', newestFirst)
          .limit(WEAR_LOG_LIMIT),
      ])
      for (const r of [items, brandRows, outfits, recs, profile, logs]) {
        if (r.error) throw r.error
      }
      brands = brandRows.data ?? []
      return {
        items: (items.data ?? []).map(toItem),
        brands,
        outfits: (outfits.data ?? []).map(({ outfit_items, ...o }) => ({
          ...o,
          items: outfit_items,
        })),
        recommendations: recs.data ?? [],
        wearLogs: logs.data ?? [],
        profile: profile.data ?? {
          user_id: userId,
          display_name: null,
          gender: null,
          height_cm: null,
          weight_kg: null,
          skeleton_type: null,
          personal_color: null,
        },
      }
    },

    async setFavorite(id, favorite) {
      // .single() で「0件更新」（権限なし・削除済み）もエラーにする
      const { error } = await supabase
        .from('closet_items')
        .update({ favorite })
        .eq('id', id)
        .eq('user_id', userId)
        .select('id')
        .single()
      if (error) throw error
    },

    async saveItem({ id, previous, fields, brandName, photo, siteImage, removePhoto, aiTags }) {
      // 開いたままの古い画面からの保存に備え、今の行を先に読む。消えていたら何も書き込まない
      const current = previous && (await readItem(id))
      const oldPath = previous?.image_path ?? null
      const currentPath = current?.image_path ?? null

      // 保存済みの画像がなく、URLも変えていない。画像は変えていないが、取り込みはあらためて試す。
      // その間にほかの端末で画像が変わっていれば、そちらを残して何もしない
      const sameSite = !!previous && !oldPath && sameValue(siteImage, previous.image_url)
      const skipSite =
        sameSite && (currentPath !== null || !sameValue(current?.image_url, previous.image_url))
      const siteUrl = skipSite ? null : siteImage
      const site = siteUrl ? await prepareSiteImage(siteUrl) : null
      // 自分の写真は取り直せないことがあるので、代わりの画像がないまま消さない。何も書き込まずに中止する
      if (siteUrl && !site && currentPath && !isSiteFile(currentPath)) {
        throw new Error(
          'サイトの画像を取り込めませんでした。保存済みの写真は残してあります。時間をおいて試すか、自分の写真をメインにして保存してください。',
        )
      }
      const brandChanged = !previous || !sameValue(previous.brand_name, brandName)
      const brand_id = brandChanged ? await resolveBrand(brandName) : null
      let newPath: string | null = null
      if (site) newPath = await uploadImage(site.file, id, 'site', site.jpeg)
      else if (photo) newPath = await uploadImage(photo, id, 'mine')
      // 写真を変えないときは image_path を送らない。古い画面から保存しても、ほかの端末で
      // 変えた写真を消さないため。外す写真がもともとないときや、ほかの端末で別の写真に
      // 替わっていたときも、変えていないものとして扱う
      const imageChanged =
        !previous ||
        !!photo ||
        (!!siteUrl && (!sameSite || site !== null)) ||
        (removePhoto && oldPath !== null && oldPath === currentPath)
      const values = {
        // 変えた項目だけを送り、ほかの端末で変えた項目を古い値に戻さない
        ...(previous && changedFields<ItemFields>(previous, fields)),
        ...(brandChanged && { brand_id }),
        // サイトの画像を取り込めなかったときは image_path を空にし、image_url の画像を表示させる
        ...(imageChanged && { image_path: newPath }),
        // 取り込んだ画像と、その元のURLを食い違わせない
        ...(siteUrl && !sameSite && { image_url: fields.image_url }),
      }

      const table = supabase.from('closet_items')
      // 新規は upsert。応答だけ失われた保存を再送しても重複エラーにならない
      const { data, error } = !current
        ? await table
            .upsert({ ...fields, ...values, id, user_id: userId })
            .select(ITEM_SELECT)
            .single()
        : Object.keys(values).length === 0
          ? { data: current, error: null } // 空の更新は0件扱いでエラーになるので送らない
          : await table
              .update(values)
              .eq('id', id)
              .eq('user_id', userId)
              .select(ITEM_SELECT)
              .single()

      if (error) {
        // DBが明確に拒否したときだけ写真を片付ける。通信断では保存済みの可能性があり、
        // 消すと画像切れになるため残す（同じ画面から再送すれば再利用される）
        if (newPath && errorCode(error)) {
          uploaded = null
          await removeObject(newPath)
        }
        throw error
      }
      uploaded = null

      const problems: string[] = []
      if (siteUrl && !site) {
        problems.push(
          'サイトの画像は取り込めなかったため、元のサイトから直接表示します。元が消えると表示されなくなります。',
        )
      }
      // 消すのは、この画面が知っていて、直前まで使われていたファイルだけ
      const replaced = imageChanged && oldPath === currentPath && oldPath !== newPath
      if (replaced && oldPath && !(await removeObject(oldPath))) {
        problems.push('以前の写真ファイルは削除できませんでした。')
      }
      let item_tags: SelectedItem['item_tags'] = data.item_tags
      if (aiTags) {
        // タグは補助の情報なので、失敗しても服の保存は成功として扱う
        const { removed, saved } = await replaceAiTags(id, aiTags)
        if (removed) item_tags = item_tags.filter((t) => t.source !== 'ai')
        if (saved) item_tags = [...item_tags, ...aiTags.map(({ tag }) => ({ tag, source: 'ai' }))]
        else problems.push('AIが付けた特徴タグは保存できませんでした。')
      }
      return {
        item: toItem({ ...data, item_tags }),
        warning: problems.length > 0 ? `保存しました。${problems.join('')}` : undefined,
      }
    },

    async deleteItem(item) {
      const { error } = await supabase
        .from('closet_items')
        .delete()
        .eq('id', item.id)
        .eq('user_id', userId)
        .select('id')
        .single()
      if (error) throw error
      if (item.image_path && !(await removeObject(item.image_path))) {
        return { warning: '削除しました。写真ファイルは削除できませんでした。' }
      }
      return {}
    },

    async setAccepted(id, accepted) {
      const { error } = await supabase
        .from('ai_recommendations')
        .update({ accepted })
        .eq('id', id)
        .eq('user_id', userId)
        .select('id')
        .single()
      if (error) throw error
    },

    async saveProfile(profile) {
      const { error } = await supabase
        .from('profiles')
        .upsert({ ...profile, user_id: userId })
        .select('user_id')
        .single()
      if (error) throw error
    },

    async logWear({ itemIds, outfitId, wornOn }) {
      // 同時に記録されたとき、行のロック順が食い違わないよう並びをそろえる
      const rows = [...new Set(itemIds)].sort().map((item_id) => ({
        user_id: userId,
        item_id,
        outfit_id: outfitId,
        worn_on: wornOn,
      }))
      // 同じ日に記録済みの服は飛ばす。応答だけ失われて再送しても二重にならない
      const { data: added, error } = await supabase
        .from('wear_logs')
        .upsert(rows, { onConflict: 'item_id,worn_on', ignoreDuplicates: true })
        .select('*')
      if (error) throw error

      const [counters, existing] = await Promise.all([
        readCounters(itemIds),
        supabase
          .from('wear_logs')
          .select('*')
          .eq('user_id', userId)
          .eq('worn_on', wornOn)
          .in('item_id', itemIds),
      ])
      const stale = !counters || existing.error
      return {
        added: added.length,
        logs: existing.data ?? added,
        counters: counters ?? [],
        warning: stale ? '記録しました。回数の表示は、再読み込みすると更新されます。' : undefined,
      }
    },

    async deleteWear(logs) {
      const { error } = await supabase
        .from('wear_logs')
        .delete()
        .eq('user_id', userId)
        .in(
          'id',
          logs.map((l) => l.id),
        )
      if (error) throw error
      const counters = await readCounters(logs.flatMap((l) => l.item_id ?? []))
      return {
        counters: counters ?? [],
        warning: counters
          ? undefined
          : '取り消しました。回数の表示は、再読み込みすると更新されます。',
      }
    },

    async saveOutfit({ id, previous, items, ...fields }) {
      const current = previous && (await readOutfit(id))
      // 服もほかの列も、この画面で変えた分だけを送る
      const changed = previous ? changedFields<typeof fields>(previous, fields) : fields
      const has = (list: Outfit['items'], itemId: string) => list.some((i) => i.item_id === itemId)
      const before = previous?.items ?? []
      const addedItems = items.filter((i) => !has(before, i.item_id))
      const removedIds = before.map((i) => i.item_id).filter((itemId) => !has(items, itemId))

      const table = () => supabase.from('outfits')
      const { data, error } = !current
        ? await table()
            .upsert({ ...fields, id, user_id: userId, ai_generated: false })
            .select('*')
            .single()
        : Object.keys(changed).length === 0
          ? { data: current, error: null }
          : await table().update(changed).eq('id', id).eq('user_id', userId).select('*').single()
      if (error) throw error

      // 追加してから外す。途中で失敗しても、服が足りないコーデにはならない
      if (addedItems.length > 0) {
        const added = await supabase.from('outfit_items').upsert(
          addedItems.map((i) => ({ ...i, outfit_id: id })),
          { onConflict: 'outfit_id,item_id', ignoreDuplicates: true },
        )
        if (added.error) {
          // 新規なら、服のない空のコーデを残さない
          if (!previous) await table().delete().eq('id', id).eq('user_id', userId)
          throw added.error
        }
      }
      if (removedIds.length > 0) {
        const res = await supabase
          .from('outfit_items')
          .delete()
          .eq('outfit_id', id)
          .in('item_id', removedIds)
        if (res.error) throw res.error
      }
      // ほかの端末で足した服は残っているので、画面にも出す
      const { outfit_items = [], ...row } = { ...current, ...data }
      const kept = outfit_items.filter((i) => !removedIds.includes(i.item_id))
      return { ...row, items: [...kept, ...addedItems.filter((i) => !has(kept, i.item_id))] }
    },

    async deleteOutfit(id) {
      const { error } = await supabase
        .from('outfits')
        .delete()
        .eq('id', id)
        .eq('user_id', userId)
        .select('id')
        .single()
      if (error) throw error
    },

    async importUrl(url) {
      const { data, error } = await supabase.functions.invoke('import-url', { body: { url } })
      if (error) throw new Error(await importErrorMessage(error))
      const product = parseImported(data)
      if (!product) throw new Error(await importErrorMessage(null))
      return product
    },

    fetchSiteImage,

    async fetchStoredImage(path) {
      const { publicUrl } = supabase.storage.from(BUCKET).getPublicUrl(path).data
      // <img> が残したキャッシュは CORS の確認に通らないことがあるため、使わない
      const res = await fetch(publicUrl, { cache: 'no-store' })
      if (!res.ok) throw new Error('保存済みの画像を取得できませんでした。')
      return new File([await res.arrayBuffer()], 'stored.jpg')
    },

    async uploadLensPhoto(photo) {
      const blob = await toUploadJpeg(photo)
      const folder = `${userId}/lens`
      const path = `${folder}/${crypto.randomUUID()}.jpg`
      const bucket = supabase.storage.from(BUCKET)
      const { error } = await bucket.upload(path, blob, { contentType: 'image/jpeg' })
      if (error) throw error
      // 片付けは待たない。失敗しても、次に使うときにまた試す
      cleanLensPhotos(folder, path).catch(() => {})
      return bucket.getPublicUrl(path).data.publicUrl
    },

    async recognizeItem(photo, { quality, hint = '' } = {}) {
      const { data, error } = await supabase.functions.invoke('recognize-item', {
        // ヒントがなければ、項目ごと送らない
        body: { image: await toImageBody(photo), quality, hint: cleanHint(hint) || undefined },
      })
      if (error) throw await toRecognitionError(error)
      const result = parseRecognition(data)
      if (!result) throw await toRecognitionError(null)
      return result
    },

    async findProducts(result, photo, { hint = '' } = {}) {
      // 写真は並べ替えに使うだけなので、用意できなければ文字だけで探す
      const image = await toImageBody(photo).catch(() => undefined)
      const { data, error } = await supabase.functions.invoke('find-product', {
        body: { query: toProductQuery(result), image, hint: cleanHint(hint) || undefined },
      })
      if (error) throw new Error(await productsErrorMessage(error))
      const found = parseProducts(data)
      if (!found) throw new Error(await productsErrorMessage(null))
      return found
    },

    async loadSharing() {
      const [partners, invites] = await Promise.all([
        supabase.from('shared_partners').select('*').order('accepted_at'),
        supabase
          .from('friend_links')
          .select('id,invite_code,expires_at')
          .eq('requester_id', userId)
          .eq('status', 'pending')
          .order('created_at', { ascending: false }),
      ])
      if (partners.error) throw partners.error
      if (invites.error) throw invites.error
      return {
        partners: partners.data.map(toPartner),
        invites: invites.data.map(({ invite_code, ...i }) => ({ ...i, code: invite_code })),
      }
    },

    async createInvite() {
      // 状態・相手・期限は DB の既定値で決まる（ほかの列は書き込む権限がない）
      const { data, error } = await supabase
        .from('friend_links')
        .insert({ requester_id: userId, invite_code: newInviteCode() })
        .select('id,invite_code,expires_at')
        .single()
      if (error) throw error
      return { id: data.id, code: data.invite_code, expires_at: data.expires_at }
    },

    async acceptInvite(code) {
      const { data, error } = await supabase.rpc('accept_invite', { code })
      if (error) throw error
      return { partnerId: data }
    },

    async deleteLink(id) {
      const { error } = await supabase.from('friend_links').delete().eq('id', id)
      if (error) throw error
    },

    async loadPartner(partnerId) {
      if (!isUuid(partnerId)) return null
      const newestFirst = { ascending: false }
      const [partner, items, outfits, outfitItems, logs] = await Promise.all([
        supabase.from('shared_partners').select('*').eq('user_id', partnerId).maybeSingle(),
        supabase
          .from('shared_items')
          .select('*')
          .eq('user_id', partnerId)
          .order('created_at', newestFirst),
        supabase
          .from('shared_outfits')
          .select('*')
          .eq('user_id', partnerId)
          .order('created_at', newestFirst),
        // 持ち主の列がないので全員分を受け取り、下でコーデごとに振り分ける
        supabase.from('shared_outfit_items').select('*'),
        supabase
          .from('shared_wear_logs')
          .select('*')
          .eq('user_id', partnerId)
          .not('item_id', 'is', null)
          .order('worn_on', newestFirst)
          .limit(SHARED_LOG_LIMIT),
      ])
      for (const r of [partner, items, outfits, outfitItems, logs]) {
        if (r.error) throw r.error
      }
      if (!partner.data) return null
      // ビューの列は型の上ですべて null 可になる。主キーなど、実際には入っている列を ! で補う
      return {
        partner: toPartner(partner.data),
        items: (items.data ?? []).map((i) => ({ ...i, id: i.id!, category: i.category! })),
        outfits: (outfits.data ?? []).map((o) => ({
          ...o,
          id: o.id!,
          items: (outfitItems.data ?? [])
            .filter((i) => i.outfit_id === o.id)
            .map((i) => ({ item_id: i.item_id!, role: i.role })),
        })),
        wearLogs: (logs.data ?? []).map((l) => ({
          ...l,
          id: l.id!,
          worn_on: l.worn_on!,
          created_at: null,
        })),
      }
    },

    imageUrl(item) {
      if (item.image_path) {
        return supabase.storage.from(BUCKET).getPublicUrl(item.image_path).data.publicUrl
      }
      return safeHttpUrl(item.image_url)
    },
  }
}
