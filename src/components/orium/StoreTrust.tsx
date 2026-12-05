import { Droplets, MapPin, ShieldCheck } from "lucide-react";
import { STORE_MAPS_URL } from "@/components/orium/HomeStore";

/**
 * Página do perfume: o que a loja física oferece para decidir com segurança.
 * Só fatos (endereço, decant de 2 ml, original e lacrado).
 */
export function StoreTrust({ decant }: { decant: boolean }) {
  return (
    <ul className="mt-4 divide-y divide-white/[0.06] rounded-[22px] bg-[#1A1A1A] text-[14px]">
      <li>
        <a
          href={STORE_MAPS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="press flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-[#1F1F1F]"
        >
          <MapPin className="size-[18px] shrink-0 text-[#FFD599]" strokeWidth={2.2} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-white">Quer sentir antes? Venha à loja</span>
            <span className="block text-[13px] text-[#A9A9A9]">
              R. Nilo Peçanha, 156 · Itaguaí · Como chegar
            </span>
          </span>
        </a>
      </li>
      {decant ? (
        <li className="flex items-center gap-3 px-4 py-3.5">
          <Droplets className="size-[18px] shrink-0 text-[#FFD599]" strokeWidth={2.2} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-white">Ou prove em casa</span>
            <span className="block text-[13px] text-[#A9A9A9]">
              Um decant de 2 ml dá para usar alguns dias antes do frasco.
            </span>
          </span>
        </li>
      ) : null}
      <li className="flex items-center gap-3 px-4 py-3.5">
        <ShieldCheck
          className="size-[18px] shrink-0 text-[#FFD599]"
          strokeWidth={2.2}
          aria-hidden
        />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-white">Original e lacrado</span>
          <span className="block text-[13px] text-[#A9A9A9]">
            O mesmo frasco que você pega na mão no nosso balcão.
          </span>
        </span>
      </li>
    </ul>
  );
}
