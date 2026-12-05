import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Droplets, MapPin, MessageCircle, ShieldCheck, Store } from "lucide-react";
import { useRevealOnce } from "@/components/orium/Reveal";
import type { StorePhoto } from "@/lib/store-photos.functions";
import { cn } from "@/lib/utils";

/**
 * "Nossa loja": a Orium é uma loja física em Itaguaí e o site é o mesmo
 * atendimento no celular. Fotos reais vêm do Admin (Configurações › Loja
 * física); sem foto, mostra o cartão com endereço — nunca imagem inventada.
 * Todo texto aqui é fato da loja (endereço, decants, retirada, WhatsApp).
 */
export const STORE_ADDRESS = "R. Nilo Peçanha, 156 · Centro · Itaguaí, RJ";
export const STORE_MAPS_URL = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
  "Orium Perfumes, R. Nilo Peçanha, 156, Centro, Itaguaí - RJ",
)}`;
const WHATSAPP = "5521977174508";
const WHATSAPP_URL = `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(
  "Oi! Vi a loja de vocês no site e queria uma indicação de perfume.",
)}`;

const PILLARS = [
  {
    icon: Droplets,
    title: "Prove antes de levar",
    text: "Decants de 2, 5 e 10 ml para usar uns dias, sentir na sua pele e só depois decidir o frasco.",
  },
  {
    icon: MessageCircle,
    title: "Gente de verdade no WhatsApp",
    text: "Quem responde é a equipe da loja. Conta o que você gosta e a gente indica com calma.",
  },
  {
    icon: Store,
    title: "Retire na loja ou receba",
    text: "Retirada grátis em Itaguaí. Entrega combinada com você pelo WhatsApp.",
  },
  {
    icon: ShieldCheck,
    title: "Original e lacrado",
    text: "Frascos originais e lacrados. O mesmo produto que você pega na mão no nosso balcão.",
  },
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
  return (
    <section
      ref={ref}
      id="nossa-loja"
      aria-labelledby="nossa-loja-title"
      className={cn("scroll-mt-20 tab:scroll-mt-24", seen ? "home-cards-in" : "home-cards-pre")}
    >
      <div className="lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-12">
        <div className="home-card" style={{ "--card-d": "0ms" } as React.CSSProperties}>
          <p className="text-[13px] font-semibold tracking-[0.02em] text-[#FFD599] tab:text-[14px]">
            Nossa loja
          </p>
          <h2
            id="nossa-loja-title"
            className="mt-2 text-[30px] leading-[1.1] font-bold tracking-[-0.03em] text-balance text-white tab:text-[40px] lg:text-[46px]"
          >
            A Orium começou no balcão. E continua lá.
          </h2>
          <p className="mt-3 max-w-[38ch] text-[16px] leading-[1.5] text-[#A8A8A8] tab:text-[17px]">
            Em Itaguaí, você chega, a gente borrifa, você sente e a gente conversa até achar o seu.
            O site é a mesma loja, com o mesmo cuidado, agora no seu bolso.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <a
              href={STORE_MAPS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="press inline-flex h-11 items-center gap-2 rounded-full bg-white px-5 text-[14.5px] font-bold text-[#15130F] transition-colors hover:bg-[#EDEDED]"
            >
              <MapPin className="size-4" strokeWidth={2.3} aria-hidden />
              Como chegar
            </a>
            <a
              href={WHATSAPP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="press inline-flex h-11 items-center rounded-full bg-[#232323] px-5 text-[14.5px] font-bold text-white transition-colors hover:bg-[#2A2A2A]"
            >
              Pedir uma indicação
            </a>
          </div>
          {photos.length ? (
            <p className="mt-3 text-[13px] text-[#8C8C8C]">{STORE_ADDRESS}</p>
          ) : null}
        </div>

        <div
          className="home-card mt-7 lg:mt-0"
          style={{ "--card-d": "80ms" } as React.CSSProperties}
        >
          {photos.length ? <StoreGallery photos={photos} /> : <StoreCard />}
        </div>
      </div>

      <ul className="mt-7 divide-y divide-white/[0.06] rounded-[24px] bg-[#1A1A1A] lg:mt-10 lg:grid lg:grid-cols-4 lg:gap-4 lg:divide-y-0 lg:rounded-none lg:bg-transparent">
        {PILLARS.map((p, i) => (
          <li
            key={p.title}
            className="home-card flex gap-3.5 px-4 py-4 lg:block lg:rounded-[24px] lg:bg-[#1A1A1A] lg:p-5"
            style={{ "--card-d": `${140 + i * 50}ms` } as React.CSSProperties}
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#232323] text-[#FFD599]">
              <p.icon className="size-[18px]" strokeWidth={2.2} aria-hidden />
            </span>
            <span className="min-w-0">
              <h3 className="text-[15.5px] font-bold tracking-[-0.01em] text-white lg:mt-3 lg:text-[16.5px]">
                {p.title}
              </h3>
              <p className="mt-0.5 text-[14px] leading-snug text-[#A8A8A8] lg:mt-1 lg:text-[14.5px]">
                {p.text}
              </p>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Fotos reais da loja: rolagem lateral no celular, mosaico no computador. */
function StoreGallery({ photos }: { photos: StorePhoto[] }) {
  const [first, ...rest] = photos;
  return (
    <>
      <div className="-mx-[var(--page-gutter)] flex snap-x snap-mandatory gap-3 overflow-x-auto px-[var(--page-gutter)] pb-1 [scrollbar-width:none] lg:hidden">
        {photos.map((p) => (
          <Figure
            key={p.id}
            photo={p}
            className="aspect-[4/5] w-[78%] shrink-0 snap-start sm:w-[46%]"
            src={p.card}
          />
        ))}
      </div>
      <div className="hidden gap-3 lg:grid lg:grid-cols-2 lg:grid-rows-2">
        {first ? (
          <Figure photo={first} src={first.main} className="row-span-2 aspect-[4/5]" eager />
        ) : null}
        {rest.slice(0, 2).map((p) => (
          <Figure key={p.id} photo={p} src={p.card} className="aspect-[5/4]" />
        ))}
      </div>
    </>
  );
}

function Figure({
  photo,
  src,
  className,
  eager,
}: {
  photo: StorePhoto;
  src: string;
  className?: string;
  eager?: boolean;
}) {
  return (
    <figure className={cn("relative overflow-hidden rounded-[24px] bg-[#1A1A1A]", className)}>
      <img
        src={src}
        alt={photo.caption ?? "Loja Orium Perfumes em Itaguaí"}
        width={photo.width ?? undefined}
        height={photo.height ?? undefined}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className="size-full object-cover"
      />
      {photo.caption ? (
        <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-4 pt-8 pb-3 text-[13px] font-semibold text-white">
          {photo.caption}
        </figcaption>
      ) : null}
    </figure>
  );
}

/** Sem foto ainda: cartão da loja com endereço (nada de imagem inventada). */
function StoreCard() {
  return (
    <a
      href={STORE_MAPS_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="press group flex min-h-[190px] flex-col justify-between gap-6 rounded-[28px] bg-[#1A1A1A] p-6 transition-colors hover:bg-[#1F1F1F] tab:min-h-[320px] tab:p-8"
    >
      <img
        src="/brand/orium-symbol-light.png"
        alt=""
        aria-hidden
        width={44}
        height={44}
        className="size-11 opacity-90"
      />
      <div>
        <p className="text-[13px] font-semibold text-[#8C8C8C]">Venha conhecer</p>
        <p className="mt-1 text-[24px] leading-tight font-bold tracking-[-0.02em] text-white tab:text-[30px]">
          Orium Perfumes
        </p>
        <p className="mt-1 text-[15px] text-[#A8A8A8]">{STORE_ADDRESS}</p>
        <span className="mt-4 inline-flex items-center gap-1.5 text-[14px] font-bold text-[#FFD599]">
          <MapPin className="size-4" strokeWidth={2.3} aria-hidden />
          Abrir no mapa
        </span>
      </div>
    </a>
  );
}
