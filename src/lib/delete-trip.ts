import { supabase } from "./supabase";

/**
 * Deleting a trip goes through the delete-trip Edge Function so that its files
 * in trip-docs go too. Never delete a trip that may hold documents with a plain
 * `.from("trips").delete()`: that leaves passports behind in storage.
 */
async function invoke(body: { tripId: string } | { account: true }): Promise<void> {
  const { data, error } = await supabase.functions.invoke("delete-trip", { body });
  if (error) throw error;
  if (!data?.ok) throw new Error("delete_failed");
}

/** Owner only: the trip, everything under it and its files. Throws on failure. */
export const deleteTripWithFiles = (tripId: string) => invoke({ tripId });

/** Before delete_my_account(): the files on every trip the caller owns. Throws on failure. */
export const deleteOwnedTripFiles = () => invoke({ account: true });
