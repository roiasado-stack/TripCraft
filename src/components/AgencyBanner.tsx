import { useShareEnglish } from "@/hooks/use-share-english";
import { cn } from "@/lib/utils";

/**
 * The large agency banner (migration 035): the agency's full logo and its slogan across the top of
 * the public trip page. Also the preview in Settings. It stays light in dark mode, because most
 * logos are drawn for a light background. The agency's colour is a stripe, never a text background.
 */
export function AgencyBanner({
  logo,
  name,
  slogan,
  color,
  className,
}: {
  /** Ready-to-use logo URL; the caller builds it (never a URL that came from the server). */
  logo: string;
  name: string | null;
  slogan: string | null;
  /** Already checked with safeAgencyColor. */
  color?: string;
  className?: string;
}) {
  const en = useShareEnglish();
  return (
    <div
      className={cn(
        "rounded-3xl border-b-4 border-primary bg-banner px-4 pb-4 pt-5 text-center shadow-soft print:break-inside-avoid",
        className,
      )}
      style={color ? { borderBottomColor: color } : undefined}
    >
      <img
        src={logo}
        alt={en?.agencyLogo(name) ?? (name ? `הלוגו של ${name}` : "הלוגו של הסוכנות")}
        className="mx-auto h-36 w-full max-w-72 object-contain text-banner-foreground"
      />
      {slogan && (
        <p dir="auto" className="type-body mt-2.5 text-balance font-medium text-banner-foreground [overflow-wrap:anywhere]">
          {slogan}
        </p>
      )}
    </div>
  );
}
