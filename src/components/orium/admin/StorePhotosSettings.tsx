import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Eye, EyeOff, ImagePlus, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { optimizePhoto } from "@/lib/image-optimize";
import {
  adminStorePhotos,
  deleteStorePhoto,
  updateStorePhoto,
  uploadStorePhoto,
  type StorePhoto,
} from "@/lib/store-photos.functions";
import { STORE_ADDRESS } from "@/components/orium/HomeStore";

/**
 * Configurações › Loja física: fotos reais da loja que aparecem na Home
 * ("Nossa loja"). A foto é otimizada aqui no navegador (WebP) antes de subir.
 */
export function StorePhotosSettings() {
  const qc = useQueryClient();
  const list = useServerFn(adminStorePhotos);
  const upload = useServerFn(uploadStorePhoto);
  const update = useServerFn(updateStorePhoto);
  const remove = useServerFn(deleteStorePhoto);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { data: photos = [], isPending } = useQuery({
    queryKey: ["admin-store-photos"],
    queryFn: () => list(),
  });

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-store-photos"] }),
      qc.invalidateQueries({ queryKey: ["store-photos"] }),
    ]);

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy("upload");
    let ok = 0;
    try {
      for (const file of Array.from(files).slice(0, 12)) {
        if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
          toast.error(`${file.name}: use JPG, PNG ou WEBP.`);
          continue;
        }
        const p = await optimizePhoto(file);
        await upload({
          data: { mainBase64: p.main, cardBase64: p.card, width: p.width, height: p.height },
        });
        ok++;
      }
      if (ok)
        toast.success(
          ok === 1
            ? "Foto enviada. Já aparece na Home."
            : `${ok} fotos enviadas. Já aparecem na Home.`,
        );
      await refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  };

  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    try {
      await fn();
      await refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="w-full max-w-3xl space-y-4">
      <div>
        <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          Home › Nossa loja
        </p>
        <h2 className="mt-1 text-base font-semibold">Fotos da loja física</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Aparecem na Home, na seção “Nossa loja”, junto com o endereço ({STORE_ADDRESS}). Use fotos
          reais: a fachada, o balcão, as prateleiras, a equipe atendendo. A primeira foto é a maior
          no computador. Sem foto, a Home mostra um cartão com o endereço.
        </p>
      </div>

      <div className="rounded-2xl border border-border/70 bg-card p-4 sm:p-6">
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          hidden
          onChange={(e) => onFiles(e.target.files)}
        />
        <Button
          type="button"
          className="rounded-full"
          onClick={() => input.current?.click()}
          disabled={busy === "upload"}
        >
          {busy === "upload" ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <ImagePlus className="size-4" />
          )}
          {busy === "upload" ? "Enviando…" : "Enviar fotos"}
        </Button>
        <p className="mt-2 text-xs text-muted-foreground">
          Até 12 de uma vez. Fotos na vertical ficam melhores no celular.
        </p>

        {isPending ? (
          <p className="mt-6 text-sm text-muted-foreground">Carregando…</p>
        ) : photos.length === 0 ? (
          <p className="mt-6 text-sm text-muted-foreground">Nenhuma foto ainda.</p>
        ) : (
          <ul className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {photos.map((p, i) => (
              <PhotoItem
                key={p.id}
                photo={p}
                first={i === 0}
                last={i === photos.length - 1}
                busy={busy === p.id}
                onCaption={(caption) => run(p.id, () => update({ data: { id: p.id, caption } }))}
                onToggle={() => run(p.id, () => update({ data: { id: p.id, active: !p.active } }))}
                onMove={(move) => run(p.id, () => update({ data: { id: p.id, move } }))}
                onDelete={() => {
                  if (window.confirm("Apagar esta foto da loja?"))
                    void run(p.id, () => remove({ data: { id: p.id } }));
                }}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function PhotoItem({
  photo,
  first,
  last,
  busy,
  onCaption,
  onToggle,
  onMove,
  onDelete,
}: {
  photo: StorePhoto;
  first: boolean;
  last: boolean;
  busy: boolean;
  onCaption: (c: string) => void;
  onToggle: () => void;
  onMove: (m: "up" | "down") => void;
  onDelete: () => void;
}) {
  const [caption, setCaption] = useState(photo.caption ?? "");
  return (
    <li className="overflow-hidden rounded-xl border border-border/70">
      <div className="relative aspect-[4/3] bg-muted">
        <img
          src={photo.card}
          alt={photo.caption ?? ""}
          className={`size-full object-cover ${photo.active ? "" : "opacity-40"}`}
        />
        {!photo.active ? (
          <span className="absolute top-2 left-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-white">
            Escondida
          </span>
        ) : null}
        {busy ? (
          <span className="absolute inset-0 grid place-items-center bg-black/40">
            <Loader2 className="size-5 animate-spin text-white" />
          </span>
        ) : null}
      </div>
      <div className="space-y-2 p-3">
        <input
          value={caption}
          maxLength={120}
          placeholder="Legenda (opcional), ex.: Nosso balcão"
          onChange={(e) => setCaption(e.target.value)}
          onBlur={() => caption !== (photo.caption ?? "") && onCaption(caption)}
          className="h-9 w-full rounded-lg border border-border/70 bg-background px-3 text-sm outline-none focus:bg-[#2A2A2A]"
        />
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={first || busy}
            onClick={() => onMove("up")}
            aria-label="Mover para antes"
          >
            <ArrowUp className="size-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={last || busy}
            onClick={() => onMove("down")}
            aria-label="Mover para depois"
          >
            <ArrowDown className="size-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={busy}
            onClick={onToggle}
          >
            {photo.active ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            {photo.active ? "Esconder" : "Mostrar"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto rounded-full"
            disabled={busy}
            onClick={onDelete}
            aria-label="Apagar foto"
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>
    </li>
  );
}
