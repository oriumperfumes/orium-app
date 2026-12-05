import { useQuery } from "@tanstack/react-query";
import { Droplets, MapPin, MessageCircle, ShieldCheck, Store } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useRevealOnce } from "@/components/orium/Reveal";
import type { StorePhoto } from "@/lib/store-photos.functions";
import { cn } from "@/lib/utils";

/**
 * "Nossa loja": um cartão só, curto, depois dos atalhos e dos mais vendidos.
 * O produto continua protagonista; aqui a loja física aparece em poucas
 * palavras, selos rápidos e "Como chegar". Fotos reais vêm do Admin
 * (Configurações › Loja física); sem foto, nada de cartão vazio.
 * Todo texto é fato da loja (endereço, decants, retirada, WhatsApp).
 */
export const STORE_ADDRESS = "R. Nilo Peçanha, 156 · Centro · Itaguaí, RJ";
export const STORE_MAPS_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
  "Orium Perfumes, R. Nilo Peçanha, 156, Centro, Itaguaí - RJ",
)}`;

const SEALS = [
  { icon: Droplets, label: "Prove com decant" },
  { icon: MessageCircle, label: "Atendimento humano" },
  { icon: Store, label: "Retirada grátis" },
  { icon: ShieldCheck, label: "Original e lacrado" },
] as const;

/** Só fotos ativas (RLS da tabela), lidas com o acesso público. */
export function useStorePhotos() {
  return useQuery({
    queryKey: ["store-photos"],
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<StorePhoto[]> => {
      const { data, error } = await supabase
        .from("store_photos" as never)
        .select("id, path_main, path_card, width, height, caption, position, active")
        .eq("active", true)
        .order("position")
        .order("created_at")
        .limit(12);
      if (error) return [];
      const url = (path: string) => supabase.storage.from("loja").getPublicUrl(path).data.publicUrl;
      return ((data ?? []) as Array<Record<string, any>>).map((r) => ({
        id: r.id,
        main: url(r.path_main),
        card: url(r.path_card),
        width: r.width ?? null,
        height: r.height ?? null,
        caption: r.caption ?? null,
        position: r.position ?? 0,
        active: true,
      }));
    },
  });
}

export function HomeStore() {
  const { ref, seen } = useRevealOnce<HTMLElement>();
  const { data: photos = [] } = useStorePhotos();
  const hasPhotos = photos.length > 0;
  return (
    <section
      ref={ref}
      id="nossa-loja"
      aria-labelledby="nossa-loja-title"
      className={cn(
        "home-card scroll-mt-24 overflow-hidden rounded-[28px] bg-[#1A1A1A] lg:rounded-[36px]",
        hasPhotos && "lg:grid lg:grid-cols-2",
        seen ? "home-cards-in" : "home-cards-pre",
      )}
    >
      {hasPhotos ? <StorePhotos photos={photos} /> : null}

      <div
        className={cn(
          "p-5 tab:p-7 lg:p-10",
          !hasPhotos && "lg:flex lg:items-center lg:justify-between lg:gap-10",
        )}
      >
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-[#FFD599]">Nossa loja · Itaguaí</p>
          <h2
            id="nossa-loja-title"
            className="mt-1.5 text-[24px] leading-[1.15] font-bold tracking-[-0.025em] text-balance text-white tab:text-[30px] lg:text-[34px]"
          >
            Uma loja de verdade do outro lado da tela.
          </h2>
          <p className="mt-2 max-w-[44ch] text-[15px] leading-snug text-[#A8A8A8] tab:text-[16px]">
            O cuidado do nosso balcão, agora no seu celular.
          </p>

          <ul className="-mx-5 mt-4 flex gap-2 overflow-x-auto px-5 [scrollbar-width:none] tab:mx-0 tab:flex-wrap tab:px-0">
            {SEALS.map((s) => (
              <li
                key={s.label}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-[#232323] px-3.5 text-[13.5px] font-semibold whitespace-nowrap text-[#E5E5E5]"
              >
                <s.icon className="size-[15px] text-[#FFD599]" strokeWidth={2.3} aria-hidden />
                {s.label}
              </li>
            ))}
          </ul>
        </div>

        <a
          href={STORE_MAPS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="press mt-4 flex items-center gap-3 rounded-[20px] bg-[#232323] p-3.5 pr-4 transition-colors hover:bg-[#2A2A2A] lg:mt-6 lg:shrink-0"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#FFD599] text-[#15130F]">
            <MapPin className="size-[18px]" strokeWidth={2.4} aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14.5px] font-bold text-white">Como chegar</span>
            <span className="block truncate text-[13px] text-[#A9A9A9]">{STORE_ADDRESS}</span>
          </span>
        </a>
      </div>
    </section>
  );
}

/** Fotos reais da loja: rolagem lateral, a primeira em destaque. */
function StorePhotos({ photos }: { photos: StorePhoto[] }) {
  return (
    <div className="flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] lg:h-full">
      {photos.map((p, i) => (
        <figure
          key={p.id}
          className="relative aspect-[4/3] w-full shrink-0 snap-start lg:aspect-auto lg:h-full lg:min-h-[360px]"
        >
          <img
            src={i === 0 ? p.main : p.card}
            alt={p.caption ?? "Loja Orium Perfumes em Itaguaí"}
            width={p.width ?? undefined}
            height={p.height ?? undefined}
            loading={i === 0 ? "eager" : "lazy"}
            decoding="async"
            className="size-full object-cover"
          />
          {p.caption || photos.length > 1 ? (
            <figcaption className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 bg-gradient-to-t from-black/65 to-transparent px-4 pt-10 pb-3 text-[13px] font-semibold text-white">
              <span className="min-w-0 truncate">{p.caption ?? ""}</span>
              {photos.length > 1 ? (
                <span className="shrink-0 rounded-full bg-black/55 px-2 py-0.5 text-[11.5px] tabular-nums">
                  {i + 1}/{photos.length}
                </span>
              ) : null}
            </figcaption>
          ) : null}
        </figure>
      ))}
    </div>
  );
}
