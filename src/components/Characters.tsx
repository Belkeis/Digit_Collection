import type { AnimalId } from "../types/game";

type CharacterProps = { kind: AnimalId; className?: string; celebrate?: boolean };

const face = (
  <>
    <ellipse cx="91" cy="92" rx="6" ry="8" fill="#433A55" />
    <ellipse cx="129" cy="92" rx="6" ry="8" fill="#433A55" />
    <circle cx="89" cy="89" r="2" fill="white" />
    <circle cx="127" cy="89" r="2" fill="white" />
    <path d="M102 109q8 8 16 0" fill="none" stroke="#433A55" strokeWidth="4" strokeLinecap="round" />
    <ellipse cx="82" cy="105" rx="10" ry="5" fill="#F49AAE" opacity=".55" />
    <ellipse cx="138" cy="105" rx="10" ry="5" fill="#F49AAE" opacity=".55" />
  </>
);

export function Character({ kind, className = "", celebrate = false }: CharacterProps) {
  const common = { viewBox: "0 0 220 250", className, role: "img", "aria-label": `شخصية ${kind}` };
  if (kind === "bear") return (
    <svg {...common}>
      <g className={celebrate ? "celebrate" : "character-breathe"}>
        <circle cx="66" cy="55" r="29" fill="#B97958" /><circle cx="154" cy="55" r="29" fill="#B97958" />
        <circle cx="66" cy="55" r="15" fill="#E4AD8D" /><circle cx="154" cy="55" r="15" fill="#E4AD8D" />
        <path d="M58 96q0-62 52-62t52 62q0 48-52 53-52-5-52-53" fill="#C98764" />
        <ellipse cx="110" cy="111" rx="28" ry="24" fill="#EDC1A4" /><ellipse cx="110" cy="103" rx="8" ry="6" fill="#433A55" />{face}
        <path d="M73 151q37-16 74 0l12 78H61z" fill="#9BCFD0" />
        <path d="M94 171h32v29H94z" fill="#FFF8E6" /><path d="M101 180h18M101 188h12" stroke="#D08BB3" strokeWidth="3" strokeLinecap="round" />
        <path d="M65 166 39 193M155 166l26 27" stroke="#C98764" strokeWidth="18" strokeLinecap="round" />
      </g>
    </svg>
  );
  if (kind === "fox") return (
    <svg {...common}>
      <g className={celebrate ? "celebrate" : "character-breathe"}>
        <path d="m54 45 37 20-45 36zM166 45l-37 20 45 36z" fill="#E98658" /><path d="m59 57 19 11-23 18zM161 57l-19 11 23 18z" fill="#F4C1AF" />
        <path d="M52 95q8-58 58-58t58 58q-3 48-58 57-55-9-58-57" fill="#ED8B57" />
        <path d="M70 91q24 7 40 38 16-31 40-38-6 50-40 53-34-3-40-53" fill="#FFF3E8" />
        <ellipse cx="110" cy="120" rx="8" ry="6" fill="#433A55" />{face}
        <path d="M72 152q38-14 76 0l9 77H63z" fill="#9E91D8" /><path d="M95 157q15 16 30 0v30H95z" fill="#FFF3E8" />
        <path d="M66 169 40 191M154 169l25 22" stroke="#ED8B57" strokeWidth="17" strokeLinecap="round" />
      </g>
    </svg>
  );
  if (kind === "bunny") return (
    <svg {...common}>
      <g className={celebrate ? "celebrate" : "character-breathe"}>
        <ellipse cx="78" cy="49" rx="23" ry="51" transform="rotate(-10 78 49)" fill="#E9E2F5" /><ellipse cx="142" cy="49" rx="23" ry="51" transform="rotate(10 142 49)" fill="#E9E2F5" />
        <ellipse cx="79" cy="48" rx="10" ry="35" transform="rotate(-10 79 48)" fill="#F4B8CE" /><ellipse cx="141" cy="48" rx="10" ry="35" transform="rotate(10 141 48)" fill="#F4B8CE" />
        <ellipse cx="110" cy="101" rx="58" ry="54" fill="#F0EAF8" /><ellipse cx="110" cy="108" rx="8" ry="6" fill="#D88AA8" />{face}
        <path d="M72 151q38-15 76 0l10 78H62z" fill="#F1B75D" /><path d="M87 152q23 27 46 0" fill="#FFF4D8" />
        <path d="M66 169 40 195M154 169l26 26" stroke="#E9E2F5" strokeWidth="18" strokeLinecap="round" />
      </g>
    </svg>
  );
  return (
    <svg {...common}>
      <g className={celebrate ? "celebrate" : "character-breathe"}>
        <path d="m55 72 9-48 39 30M165 72l-9-48-39 30" fill="#7C6C9D" /><path d="m64 56 5-22 20 16M156 56l-5-22-20 16" fill="#E9A9BD" />
        <ellipse cx="110" cy="99" rx="59" ry="54" fill="#8877AA" /><path d="M101 113h18l-9 9z" fill="#F5B6C8" />{face}
        <path d="M73 151q37-15 74 0l11 78H62z" fill="#E7A9C3" /><path d="M91 151q19 22 38 0" fill="#FFF3E8" />
        <path d="M66 170 39 194M154 170l27 24" stroke="#8877AA" strokeWidth="18" strokeLinecap="round" />
        <path d="M56 110 21 104M57 119l-34 8M164 110l35-6M163 119l34 8" stroke="#66567F" strokeWidth="2.5" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function Robot({ className = "", celebrate = false }: { className?: string; celebrate?: boolean }) {
  return (
    <svg viewBox="0 0 300 300" className={className} role="img" aria-label="الروبوت رقمون">
      <g className={celebrate ? "celebrate" : "robot-float"}>
        <path d="M150 35V16" stroke="#66548F" strokeWidth="7" strokeLinecap="round" /><circle cx="150" cy="12" r="9" fill="#F3B850" />
        <rect x="70" y="39" width="160" height="135" rx="52" fill="#F7F2FF" stroke="#66548F" strokeWidth="7" />
        <rect x="88" y="59" width="124" height="80" rx="34" fill="#94DBE3" />
        <ellipse cx="122" cy="95" rx="10" ry="15" fill="#554477" /><ellipse cx="178" cy="95" rx="10" ry="15" fill="#554477" />
        <circle cx="119" cy="91" r="3" fill="white" /><circle cx="175" cy="91" r="3" fill="white" />
        <path d="M130 118q20 17 40 0" fill="none" stroke="#554477" strokeWidth="5" strokeLinecap="round" />
        <circle cx="91" cy="123" r="10" fill="#F4AEC7" opacity=".75" /><circle cx="209" cy="123" r="10" fill="#F4AEC7" opacity=".75" />
        <path d="M100 173h100l18 92H82z" fill="#F0E9FA" stroke="#66548F" strokeWidth="7" />
        <rect x="114" y="190" width="72" height="49" rx="15" fill="#F6C75B" /><path d="M136 204h28M141 218h18" stroke="#765C3A" strokeWidth="5" strokeLinecap="round" />
        <path d="M82 193 45 226M218 193l37 33" stroke="#66548F" strokeWidth="16" strokeLinecap="round" />
        <circle cx="42" cy="229" r="13" fill="#F7F2FF" stroke="#66548F" strokeWidth="6" /><circle cx="258" cy="229" r="13" fill="#F7F2FF" stroke="#66548F" strokeWidth="6" />
        <path d="M111 265v20M189 265v20" stroke="#66548F" strokeWidth="15" strokeLinecap="round" />
      </g>
    </svg>
  );
}
