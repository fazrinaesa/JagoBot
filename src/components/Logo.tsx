import { cn } from "../lib/utils";

interface LogoProps {
  className?: string;
  iconSize?: number;
  // Dipertahankan demi kompatibilitas pemanggil lama; logo gambar tidak merender teks.
  textSize?: string;
  variant?: 'box' | 'flat';
}

export const Logo = ({ 
  className, 
  iconSize = 32,
  variant = 'box'
}: LogoProps) => {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <div className={cn(
        "flex items-center justify-center transition-all p-0 bg-transparent"
      )}>
        <img
          src="/logo-jagobot.png"
          alt="JagoBot"
          style={{ height: iconSize, width: "auto", maxWidth: iconSize * 4 }}
          className="object-contain bg-transparent"
        />
      </div>

    </div>
  );
};
