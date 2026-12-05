import { ChevronRight, MapPin } from "lucide-react";
import { STORE_MAPS_URL } from "@/components/orium/HomeStore";

/**
 * Página do perfume: uma linha só, no mesmo desenho de "Quer ajuda para
 * escolher?". Lembra que dá para sentir o perfume na loja física.
 */
export function StoreTrust({ decant }: { decant: boolean }) {
  return (
    <a
      href={STORE_MAPS_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="press mt-3 flex w-full items-center gap-3 rounded-[22px] bg-[#1A1A1A] px-4 py-3.5 text-left transition-colors hover:bg-[#1F1F1F]"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#232323] text-[#FFD599]">
        <MapPin className="size-[18px]" strokeWidth={2.2} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold text-white">Quer sentir antes?</span>
        <span className="block text-[13px] text-[#A9A9A9]">
          {decant
            ? "Prove na nossa loja em Itaguaí ou leve um decant de 2 ml"
            : "Prove na nossa loja em Itaguaí"}
        </span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-[#8C8C8C]" strokeWidth={2.2} aria-hidden />
    </a>
  );
}
