import {
  AE, AL, AM, AR, AT, AU, AW, AZ, BA, BE, BG, BH, BO, BR, BS, BW, CA, CH, CL, CN, CO, CR, CU, CW,
  CY, CZ, DE, DK, DO, EC, EE, EG, ES, ET, FI, FJ, FR, GB, GE, GR, GT, HK, HR, HU, ID, IE, IN, IS,
  IT, JM, JO, JP, KE, KH, KR, KZ, LA, LK, LT, LU, LV, MA, MC, MD, ME, MG, MK, MN, MT, MU, MV, MX,
  MY, NA, NL, NO, NP, NZ, OM, PA, PE, PH, PL, PR, PT, RO, RS, RU, RW, SC, SE, SG, SI, SK, TH, TN,
  TR, TW, TZ, UA, UG, US, UY, UZ, VN, ZA,
} from "country-flag-icons/react/3x2";
import { MapPin } from "lucide-react";
import { destinationFlag, flagCountryCode } from "@/lib/trip-options";
import { cn } from "@/lib/utils";

// Bundled SVG flags for every country in DESTINATION_FLAGS. Flag emoji render
// as two letters ("IT") wherever the OS has no flag glyphs (Windows, some
// Android builds), so a known country always gets a real image. Add a country
// here when you add it to DESTINATION_FLAGS.
const FLAGS: Record<string, (props: { className?: string }) => JSX.Element> = {
  AE, AL, AM, AR, AT, AU, AW, AZ, BA, BE, BG, BH, BO, BR, BS, BW, CA, CH, CL, CN, CO, CR, CU, CW,
  CY, CZ, DE, DK, DO, EC, EE, EG, ES, ET, FI, FJ, FR, GB, GE, GR, GT, HK, HR, HU, ID, IE, IN, IS,
  IT, JM, JO, JP, KE, KH, KR, KZ, LA, LK, LT, LU, LV, MA, MC, MD, ME, MG, MK, MN, MT, MU, MV, MX,
  MY, NA, NL, NO, NP, NZ, OM, PA, PE, PH, PL, PR, PT, RO, RS, RU, RW, SC, SE, SG, SI, SK, TH, TN,
  TR, TW, TZ, UA, UG, US, UY, UZ, VN, ZA,
};

// The trips.cover_emoji default, i.e. nobody chose it. A palm on a trip to Oslo says nothing.
const UNCHOSEN_COVER = "🌴";

/**
 * The trip's flag: the destination's country when we know it, else the cover emoji of an older
 * trip where someone picked one, else a map pin. Decorative — the destination is always written
 * nearby. Size it with a width class; flag and pin keep the same 3:2 shape.
 */
export function Flag({
  destination,
  fallback,
  className,
}: {
  destination: string | null | undefined;
  fallback?: string | null;
  className?: string;
}) {
  const emoji = destinationFlag(destination) ?? (fallback === UNCHOSEN_COVER ? null : fallback) ?? null;
  const code = flagCountryCode(emoji);
  const Svg = code ? FLAGS[code] : undefined;
  if (Svg)
    return (
      <span
        aria-hidden
        className={cn("block aspect-[3/2] shrink-0 overflow-hidden rounded-[5px] ring-1 ring-foreground/10", className)}
      >
        <Svg className="block size-full" />
      </span>
    );
  // Nothing chosen, or a flag emoji we have no SVG for (it would show as two letters).
  if (!emoji || code)
    return (
      <span
        aria-hidden
        className={cn("grid aspect-[3/2] shrink-0 place-items-center rounded-[5px] bg-primary-soft text-primary", className)}
      >
        <MapPin className="h-[70%] w-auto" />
      </span>
    );
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center", className)}>
      {emoji}
    </span>
  );
}
