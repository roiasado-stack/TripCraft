import { useShareEnglish } from "@/hooks/use-share-english";
import { cn } from "@/lib/utils";

/**
 * The large agency banner (migration 035): the agency's full logo and its slogan across the top of
 * the public trip page. Also the preview in Settings, and TripAgencyBanner inside the app. It stays light in dark mode, because most
 * logos are drawn for a light background. The agency's colour is a stripe, never a text background.
 */
export function AgencyBanner({
  logo,
  name,
  slogan,
  color,
  compact,
  className,
}: {
  /** Ready-to-use logo URL; the caller builds it (never a URL that came from the server). */
  logo: string;
  name: string | null;
  slogan: string | null;
  /** Already checked with safeAgencyColor. */
  color?: string;
  /** A lower banner for a screen people open every day. */
  compact?: boolean;
  className?: string;
}) {
  const en = useShareEnglish();
  return (
    <div
      className={cn(
        "rounded-3xl border-b-4 border-primary bg-banner px-4 text-center shadow-soft print:break-inside-avoid",
        compact ? "py-3" : "pb-4 pt-5",
        className,
      )}
      style={color ? { borderBottomColor: color } : undefined}
    >
      <img
        src={logo}
        alt={en?.agencyLogo(name) ?? (name ? `הלוגו של ${name}` : "הלוגו של הסוכנות")}
        className={cn("mx-auto w-full object-contain text-banner-foreground", compact ? "h-20 max-w-48" : "h-36 max-w-72")}
      />
      {slogan && (
        <p dir="auto" className={cn(
            "text-balance font-medium text-banner-foreground [overflow-wrap:anywhere]",
            compact ? "type-footnote mt-1.5" : "type-body mt-2.5",
          )}>
          {slogan}
        </p>
      )}
    </div>
  );
}
