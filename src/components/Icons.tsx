import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

const Base = ({ children, ...props }: IconProps) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    {children}
  </svg>
);

export const ArrowLeft = (p: IconProps) => <Base {...p}><path d="M19 12H5m6-6-6 6 6 6" /></Base>;
export const ArrowRight = (p: IconProps) => <Base {...p}><path d="M5 12h14m-6-6 6 6-6 6" /></Base>;
export const Camera = (p: IconProps) => <Base {...p}><path d="M4 7h3l1.4-2h7.2L17 7h3v12H4z" /><circle cx="12" cy="13" r="4" /></Base>;
export const Pencil = (p: IconProps) => <Base {...p}><path d="m4 20 4.2-1 10.6-10.6-3.2-3.2L5 15.8zM14.5 6.3l3.2 3.2" /></Base>;
export const Refresh = (p: IconProps) => <Base {...p}><path d="M20 7v5h-5M4 17v-5h5" /><path d="M18.2 9A7 7 0 0 0 6.4 6.4L4 9m2 6a7 7 0 0 0 11.6 2.6L20 15" /></Base>;
export const Sparkle = (p: IconProps) => <Base {...p}><path d="m12 3 1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5zM5 16l.7 2.3L8 19l-2.3.7L5 22l-.7-2.3L2 19l2.3-.7z" /></Base>;
export const Check = (p: IconProps) => <Base {...p}><path d="m5 12 4 4L19 6" /></Base>;
export const Shield = (p: IconProps) => <Base {...p}><path d="M12 3 5 6v5c0 4.5 2.9 8.3 7 10 4.1-1.7 7-5.5 7-10V6z" /><path d="m9 12 2 2 4-4" /></Base>;
export const Download = (p: IconProps) => <Base {...p}><path d="M12 3v12m-4-4 4 4 4-4M5 20h14" /></Base>;
export const Grid = (p: IconProps) => <Base {...p}><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></Base>;
export const ImageIcon = (p: IconProps) => <Base {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 15-5-5L5 20" /></Base>;
