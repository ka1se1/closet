import { errorCode } from './errors'
import { safeHttpUrl } from './format'
import { toUploadJpeg } from './image'
import { supabase } from './supabase'
import type { AppData, Brand, ClosetItem, Repo } from './types'

const BUCKET = 'item'

// embedding(1536次元) を毎回取らないよう、列を明示する
const ITEM_SELECT =
  'id,user_id,name,brand_id,category,colors,pattern,material,season,size,formality,temp_min,temp_max,image_url,image_path,original_url,purchase_price,purchase_date,purchase_place,wear_count,last_worn_at,favorite,created_at,brands(name),item_tags(tag)'

type SelectedItem = Omit<ClosetItem, 'brand_name' | 'tags'> & {
  brands: { name: string } | null
  item_tags: { tag: string }[]
}

function toItem({ brands, item_tags, ...row }: SelectedItem): ClosetItem {
  return {
    ...row,
    brand_name: brands?.name ?? null,
    tags: [...new Set(item_tags.map((t) => t.tag))],
  }
}

export function createSupabaseRepo(userId: string): Repo {
  let brands: Brand[] = []
  // 保存に失敗して再送するとき、同じ写真を二重にアップロードしないための控え
  let uploaded: { file: File; itemId: string; path: string } | null = null

  async function removeObject(path: string): Promise<boolean> {
    const { data, error } = await supabase.storage.from(BUCKET).remove([path])
    return !error && data.length > 0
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

  async function uploadPhoto(file: File, itemId: string): Promise<string> {
    if (uploaded?.file === file && uploaded.itemId === itemId) return uploaded.path
    const blob = await toUploadJpeg(file)
    const path = `${userId}/${itemId}/${Date.now()}.jpg`
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' })
    if (error) throw error
    uploaded = { file, itemId, path }
    return path
  }

  return {
    demo: false,

    async load(): Promise<AppData> {
      const newestFirst = { ascending: false }
      const [items, brandRows, outfits, recs, profile, sub] = await Promise.all([
        supabase
          .from('closet_items')
          .select(ITEM_SELECT)
          .eq('user_id', userId)
          .order('created_at', newestFirst),
        supabase.from('brands').select('id,name').order('name'),
        supabase
          .from('outfits')
          .select('*,outfit_items(item_id,role)')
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
        supabase.from('subscriptions').select('*').eq('user_id', userId).maybeSingle(),
      ])
      for (const r of [items, brandRows, outfits, recs, profile, sub]) {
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
        profile: profile.data ?? {
          user_id: userId,
          display_name: null,
          gender: null,
          height_cm: null,
          weight_kg: null,
          skeleton_type: null,
          personal_color: null,
        },
        subscription: sub.data,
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

    async saveItem({ id, previous, fields, brandName, photo, removePhoto }) {
      const brand_id = await resolveBrand(brandName)
      const oldPath = previous?.image_path ?? null
      const newPath = photo ? await uploadPhoto(photo, id) : null
      const values = { ...fields, brand_id, image_path: newPath ?? (removePhoto ? null : oldPath) }

      const table = supabase.from('closet_items')
      // 新規は upsert。応答だけ失われた保存を再送しても重複エラーにならない
      const { data, error } = previous
        ? await table
            .update(values)
            .eq('id', id)
            .eq('user_id', userId)
            .select(ITEM_SELECT)
            .single()
        : await table
            .upsert({ ...values, id, user_id: userId })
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

      let warning: string | undefined
      if (oldPath && oldPath !== values.image_path && !(await removeObject(oldPath))) {
        warning = '保存しました。以前の写真ファイルは削除できませんでした。'
      }
      return { item: toItem(data), warning }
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

    imageUrl(item) {
      if (item.image_path) {
        return supabase.storage.from(BUCKET).getPublicUrl(item.image_path).data.publicUrl
      }
      return safeHttpUrl(item.image_url)
    },
  }
}
