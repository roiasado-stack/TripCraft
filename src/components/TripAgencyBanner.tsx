import type { SharedTripPayload } from "@/lib/types";
import { AgencyBanner } from "@/components/AgencyBanner";
import { AGENCY_LOGO_BUCKET, isAgencyLogoPath, safeAgencyColor } from "@/lib/agency-brand";
import { supabase } from "@/lib/supabase";

/**
 * The agency's banner inside the app: the join page and the trip's home screen (migration 036).
 * Renders nothing unless the agent turned the banner on and uploaded a logo.
 */
export function TripAgencyBanner({
  agency,
  compact,
  className,
}: {
  agency: SharedTripPayload["agency"] | undefined;
  compact?: boolean;
  className?: string;
}) {
  // Only a path comes from the server; the URL is always our own project's.
  if (!agency?.banner || !isAgencyLogoPath(agency.logo_path)) return null;
  return (
    <AgencyBanner
      logo={supabase.storage.from(AGENCY_LOGO_BUCKET).getPublicUrl(agency.logo_path).data.publicUrl}
      name={agency.name?.trim() || null}
      slogan={agency.slogan ?? null}
      color={safeAgencyColor(agency.color) ?? undefined}
      compact={compact}
      className={className}
    />
  );
}
