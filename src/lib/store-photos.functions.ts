/**
 * FOTOS DA LOJA FÍSICA — Home "Nossa loja" e Admin › Configurações › Loja física.
 *
 * O dono envia as fotos já otimizadas no navegador (WebP, `optimizePhoto`);
 * aqui só guardamos no bucket público `loja` e na tabela `store_photos`.
 * Leitura pública: `useStorePhotos` (HomeStore.tsx, acesso público, RLS só ativas). Escrita: equipe.
 * Sem foto, a Home mostra o cartão com endereço — nunca imagem inventada.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type StorePhoto = {
  id: string;
  main: string;
  card: string;
  width: number | null;
  height: number | null;
  caption: string | null;
  position: number;
  active: boolean;
};

type Row = {
  id: string;
  path_main: string;
  path_card: string;
  width: number | null;
  height: number | null;
  caption: string | null;
  position: number;
  active: boolean;
};

async function staffOnly(context: unknown) {
  const { supabase, userId } = context as { supabase: any; userId: string };
  const { data } = await supabase.rpc("is_staff", { _user_id: userId });
  if (!data) throw new Error("Sem permissão.");
  return userId;
}

function publicUrl(path: string) {
  const base = (process.env.SUPABASE_URL ?? import.meta.env.VITE_SUPABASE_URL ?? "").replace(
    /\/$/,
    "",
  );
  return `${base}/storage/v1/object/public/loja/${path}`;
}

const toPhoto = (r: Row): StorePhoto => ({
  id: r.id,
  main: publicUrl(r.path_main),
  card: publicUrl(r.path_card),
  width: r.width,
  height: r.height,
  caption: r.caption,
  position: r.position,
  active: r.active,
});

const COLS = "id, path_main, path_card, width, height, caption, position, active";

/** Todas as fotos (Admin). */
export const adminStorePhotos = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<StorePhoto[]> => {
    await staffOnly(context);
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data, error } = await db
      .from("store_photos" as never)
      .select(COLS)
      .order("position")
      .order("created_at");
    if (error) throw new Error(error.message);
    return ((data ?? []) as Row[]).map(toPhoto);
  });

/** Nova foto da loja (WebP já otimizado no navegador). */
export const uploadStorePhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (data: {
      mainBase64: string;
      cardBase64: string;
      width: number;
      height: number;
      caption?: string | null;
    }) => {
      if (!data.mainBase64 || !data.cardBase64) throw new Error("Escolha uma foto.");
      return data;
    },
  )
  .handler(async ({ data, context }) => {
    const userId = await staffOnly(context);
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const main = Buffer.from(data.mainBase64, "base64");
    const card = Buffer.from(data.cardBase64, "base64");
    if (main.byteLength > 5 * 1024 * 1024) throw new Error("Foto muito grande (máximo 5MB).");
    if (card.byteLength > 2 * 1024 * 1024) throw new Error("Miniatura muito grande.");
    const id = crypto.randomUUID();
    const pathMain = `${id}.webp`;
    const pathCard = `${id}-card.webp`;
    const up1 = await db.storage
      .from("loja")
      .upload(pathMain, main, { contentType: "image/webp", upsert: false });
    if (up1.error) throw new Error(up1.error.message);
    const up2 = await db.storage
      .from("loja")
      .upload(pathCard, card, { contentType: "image/webp", upsert: false });
    if (up2.error) throw new Error(up2.error.message);
    const { data: last } = await db
      .from("store_photos" as never)
      .select("position")
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();
    const caption = (data.caption ?? "").trim().slice(0, 120) || null;
    const { error } = await db.from("store_photos" as never).insert({
      path_main: pathMain,
      path_card: pathCard,
      width: Math.round(Number(data.width)) || null,
      height: Math.round(Number(data.height)) || null,
      caption,
      position: Number((last as { position?: number } | null)?.position ?? -1) + 1,
      created_by: userId,
    } as never);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Legenda, mostrar/esconder e ordem. */
export const updateStorePhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (data: { id: string; caption?: string | null; active?: boolean; move?: "up" | "down" }) => data,
  )
  .handler(async ({ data, context }) => {
    await staffOnly(context);
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const now = new Date().toISOString();
    if (data.move) {
      const { data: rows } = await db
        .from("store_photos" as never)
        .select("id, position")
        .order("position")
        .order("created_at");
      const list = ((rows ?? []) as Array<{ id: string; position: number }>).map((r) => r.id);
      const i = list.indexOf(data.id);
      const j = data.move === "up" ? i - 1 : i + 1;
      if (i >= 0 && j >= 0 && j < list.length) {
        [list[i], list[j]] = [list[j]!, list[i]!];
        for (let k = 0; k < list.length; k++) {
          await db
            .from("store_photos" as never)
            .update({ position: k, updated_at: now } as never)
            .eq("id", list[k]!);
        }
      }
    }
    const patch: Record<string, unknown> = {};
    if (data.caption !== undefined)
      patch.caption = (data.caption ?? "").trim().slice(0, 120) || null;
    if (data.active !== undefined) patch.active = data.active === true;
    if (Object.keys(patch).length) {
      const { error } = await db
        .from("store_photos" as never)
        .update({ ...patch, updated_at: now } as never)
        .eq("id", data.id);
      if (error) throw new Error(error.message);
    }
    return { ok: true };
  });

/** Apaga a foto (arquivo e registro). */
export const deleteStorePhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { id: string }) => data)
  .handler(async ({ data, context }) => {
    await staffOnly(context);
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data: row } = await db
      .from("store_photos" as never)
      .select("path_main, path_card")
      .eq("id", data.id)
      .maybeSingle();
    const r = row as { path_main?: string; path_card?: string } | null;
    if (r?.path_main)
      await db.storage.from("loja").remove([r.path_main, r.path_card ?? ""].filter(Boolean));
    const { error } = await db
      .from("store_photos" as never)
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
