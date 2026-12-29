import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Briefcase, ChevronRight, Clock, Gauge, LogOut, Moon, Sun, Trash2, Users } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useTheme } from "@/hooks/use-theme";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/lib/supabase";
import { AGENT_PRICE, AGENT_PRICE_VAT, PILOT_DAYS, PILOT_END_TERMS } from "@/lib/agent-offer";
import { Button, Field, GroupedList, Input, ListRow, Modal, Switch } from "@/components/ui";
import { DOCS_BUCKET } from "@/lib/documents";
import { deleteAccountAndTripFiles } from "@/lib/delete-trip";
import { AGENCY_LOGO_BUCKET, SLOGAN_MAX, cleanSlogan, isAgencyLogoUrl, isAgencySlogan, safeAgencyColor } from "@/lib/agency-brand";
import { AgencyBanner } from "@/components/AgencyBanner";
import { AgencyLogoField, agencyLogoPrefix } from "@/components/AgencyLogoField";
import { NotificationSettings } from "@/components/NotificationSettings";
import { LegalLinks } from "@/components/LegalLinks";
import type { AgentAccount } from "@/lib/types";

const DELETE_CONFIRM_WORD = "מחיקה";

export default function SettingsPage() {
  const { user, profile, roles, rolesReady, isAgent, isAdmin, isAnonymous, refreshProfile, signOut } = useAuth();
  const { theme, toggle } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [agencyColor, setAgencyColor] = useState(profile?.agency_color ?? "#12b3b0");
  const [agencyBanner, setAgencyBanner] = useState(profile?.agency_banner ?? false);
  const [agencySlogan, setAgencySlogan] = useState(profile?.agency_slogan ?? "");
  // The brochure shows the name the admin approved (agent_accounts, migration 023), read-only here.
  const [approvedAgency, setApprovedAgency] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // On a reload the profile arrives after the first render: fill the fields once it
  // (or another user's profile) is there, or saving would wipe what's stored.
  useEffect(() => {
    if (!profile) return;
    setFullName(profile.full_name ?? "");
    setAgencyColor(profile.agency_color ?? "#12b3b0");
    setAgencyBanner(profile.agency_banner ?? false);
    setAgencySlogan(profile.agency_slogan ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  useEffect(() => {
    if (!user || !isAgent) return;
    let cancelled = false;
    supabase
      .from("agent_accounts")
      .select("agency_name")
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setApprovedAgency((data as { agency_name: string } | null)?.agency_name ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [user, isAgent]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);

  // Right to erasure. Files go first: storage can't be cleared from SQL, and
  // once delete_my_account() runs there's no session left to do it with. It
  // deletes trips (cascading to everything under them), usage rows, roles,
  // profile and the auth user.
  const deleteAccount = async () => {
    if (!user) return;
    setDeleting(true);
    try {
      const bucket = supabase.storage.from(DOCS_BUCKET);
      const paths: string[] = [];
      const { data: top, error: listErr } = await bucket.list(user.id, { limit: 1000 });
      if (listErr) throw listErr;
      for (const entry of top ?? []) {
        const path = `${user.id}/${entry.name}`;
        if (entry.id) {
          paths.push(path);
          continue;
        }
        // Folders (one per trip) come back with a null id.
        const { data: files, error } = await bucket.list(path, { limit: 1000 });
        if (error) throw error;
        for (const f of files ?? []) paths.push(`${path}/${f.name}`);
      }
      for (let i = 0; i < paths.length; i += 100) {
        const { error } = await bucket.remove(paths.slice(i, i + 100));
        if (error) throw error;
      }
      // An agent's logos (public bucket, migration 023) sit under <uid>/ as well.
      const logos = supabase.storage.from(AGENCY_LOGO_BUCKET);
      const { data: logoFiles, error: logoErr } = await logos.list(user.id, { limit: 1000 });
      // Before migration 023 the bucket doesn't exist yet: nothing to delete, not a failure.
      if (logoErr && !/not found/i.test(logoErr.message)) throw logoErr;
      if (logoFiles?.length) {
        const { error: rmErr } = await logos.remove(logoFiles.map((f) => `${user.id}/${f.name}`));
        if (rmErr) throw rmErr;
      }
      // Members' files on the trips this account owns sit in their folders, so the
      // function removes those and then runs delete_my_account() (migration 013).
      await deleteAccountAndTripFiles();
      await signOut();
      toast.success("החשבון וכל המידע נמחקו. להתראות 👋");
      navigate("/auth", { replace: true });
    } catch {
      toast.error("המחיקה נכשלה. נסו שוב או פנו אלינו.");
      setDeleting(false);
    }
  };

  const saveProfile = async () => {
    // Until the profile has loaded the fields hold defaults, not what's stored.
    if (!user || !rolesReady || !profile) return;
    const slogan = cleanSlogan(agencySlogan);
    const sloganOk = !slogan || isAgencySlogan(slogan);
    // With the banner off the field is hidden, so a bad slogan is left unsaved instead of blocking the rest.
    if (isAgent && agencyBanner && !sloganOk) {
      toast.error(`הסלוגן יכול להכיל עד ${SLOGAN_MAX} תווים, בלי קישור, מייל או מספר טלפון`);
      return;
    }
    setSaving(true);
    // Only the fields this form edits. agency_name isn't one: the brochure uses the approved name.
    const { error } = await supabase
      .from("profiles")
      .update(
        isAgent
          ? { full_name: fullName.trim() || null, agency_color: agencyColor, agency_banner: agencyBanner, ...(sloganOk && { agency_slogan: slogan }) }
          : { full_name: fullName.trim() || null },
      )
      .eq("id", user.id);
    if (error) {
      setSaving(false);
      toast.error("השמירה נכשלה");
      return;
    }
    await refreshProfile();
    if (isAgent && sloganOk) setAgencySlogan(slogan ?? "");
    setSaving(false);
    toast.success("נשמר ✓");
  };

  const roleLabel = roles.includes("admin") ? "מנהל" : roles.includes("agent") ? "סוכן נסיעות" : "מטייל";

  const bannerLogo = isAgencyLogoUrl(profile?.agency_logo_url, agencyLogoPrefix()) ? profile?.agency_logo_url : null;

  const fieldRow = "flex min-h-12 items-center gap-3 px-4";
  const fieldInput = "type-body min-w-0 flex-1 bg-transparent py-3 outline-none placeholder:text-muted-foreground";

  return (
    <div className="mx-auto min-h-screen max-w-lg px-4 pb-16 pt-5">
      <header className="mb-5">
        <button
          onClick={() => navigate("/")}
          className="-ms-2 grid size-11 place-items-center rounded-full text-primary transition-colors active:bg-muted/70"
          aria-label="חזרה"
        >
          <ChevronRight className="size-6" />
        </button>
        <h1 className="type-large-title mt-1">הגדרות</h1>
      </header>

      <div className="flex flex-col gap-6">
        {/* account */}
        <GroupedList>
          <div className="flex items-center gap-3 px-4 py-3">
            <div className="grid size-14 shrink-0 place-items-center rounded-full bg-gradient-sunset text-2xl font-bold text-white">
              {(Array.from((fullName || user?.email || "?").trim())[0] ?? "?").toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="type-headline truncate">
                <bdi>{fullName || "משתמש"}</bdi>
              </div>
              <div className="type-footnote truncate text-muted-foreground" dir="ltr">
                {user?.email}
              </div>
              <span className="type-footnote mt-0.5 inline-block font-semibold text-primary">{roleLabel}</span>
            </div>
          </div>
          <label className={fieldRow}>
            <span className="type-body w-24 shrink-0">שם מלא</span>
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="השם שלך" className={fieldInput} />
          </label>
        </GroupedList>

        {/* agent branding */}
        {isAgent && (
          <GroupedList title="מיתוג סוכנות">
            <div className={fieldRow}>
              <span className="type-body w-24 shrink-0">שם הסוכנות</span>
              <div className="min-w-0 flex-1 py-2.5">
                <div className="type-body truncate">
                  <bdi>{approvedAgency ?? "—"}</bdi>
                </div>
                <div className="type-footnote text-muted-foreground">השם שאושר. לשינוי השם פנו אלינו</div>
              </div>
            </div>
            <label className={fieldRow}>
              <span className="type-body w-24 shrink-0">צבע מותג</span>
              <span dir="ltr" className="type-footnote min-w-0 flex-1 text-end font-mono text-muted-foreground">
                {agencyColor}
              </span>
              <input
                type="color"
                value={agencyColor}
                onChange={(e) => setAgencyColor(e.target.value)}
                className="size-9 shrink-0 cursor-pointer rounded-lg border border-border"
              />
            </label>
            <AgencyLogoField />
            <div className={fieldRow}>
              <div className="min-w-0 flex-1 py-2.5">
                <div className="type-body">באנר גדול ללקוחות</div>
                <div className="type-footnote text-muted-foreground">
                  {bannerLogo
                    ? "יופיע בדף השיתוף, במסך ההצטרפות ובמסך הבית של הטיול. מתאים ללוגו שכולל את שם הסוכנות, כי השם לא מופיע בנפרד"
                    : "הבאנר יופיע אחרי שתעלו לוגו"}
                </div>
              </div>
              <Switch checked={agencyBanner} onChange={() => setAgencyBanner((on) => !on)} label="באנר גדול ללקוחות" />
            </div>
            {agencyBanner && (
              <label className={fieldRow}>
                <span className="type-body w-24 shrink-0">סלוגן</span>
                <input
                  value={agencySlogan}
                  onChange={(e) => setAgencySlogan(e.target.value)}
                  maxLength={SLOGAN_MAX}
                  dir="auto"
                  placeholder="משפט קצר מתחת ללוגו"
                  className={fieldInput}
                />
              </label>
            )}
          </GroupedList>
        )}
        {isAgent && agencyBanner && bannerLogo && (
          <div className="-mt-2">
            <p className="type-footnote mb-2 px-4 text-muted-foreground">כך זה ייראה אצל הלקוח</p>
            <AgencyBanner
              logo={bannerLogo}
              name={approvedAgency}
              slogan={cleanSlogan(agencySlogan)}
              color={safeAgencyColor(agencyColor) ?? undefined}
            />
          </div>
        )}
        {isAgent && (
          <p className="type-footnote -mt-2 px-4 text-muted-foreground">השם, הצבע, הלוגו והסלוגן יופיעו בדף הטיול הציבורי שתשלחו ללקוחות, וכל מי שמחזיק בקישור יראה אותם. הלוגו נשמר מיד. הצבע, הבאנר והסלוגן נשמרים בכפתור "שמירת פרופיל".</p>
        )}

        <Button className="w-full" size="lg" loading={saving} disabled={!rolesReady || !profile} onClick={saveProfile}>
          שמירת פרופיל
        </Button>

        {/* appearance */}
        <GroupedList title="תצוגה">
          <div className={fieldRow}>
            {theme === "dark" ? <Moon className="size-5 shrink-0 text-primary" /> : <Sun className="size-5 shrink-0 text-primary" />}
            <div className="min-w-0 flex-1 py-2.5">
              <div className="type-body">מצב כהה</div>
              <div className="type-footnote text-muted-foreground">נוח יותר לעיניים בלילה</div>
            </div>
            <Switch checked={theme === "dark"} onChange={toggle} label="מצב כהה" />
          </div>
        </GroupedList>

        {/* push notifications — demo users can't subscribe (migration 026) */}
        {!isAnonymous && <NotificationSettings />}

        {isAgent ? (
          <GroupedList>
            <ListRow to="/agency" leading={<Briefcase className="size-5 text-primary" />} title="סביבת הסוכן" />
          </GroupedList>
        ) : (
          !isAnonymous && <AgentAccess />
        )}

        {isAdmin && (
          <GroupedList>
            <ListRow to="/admin/monitoring" leading={<Gauge className="size-5 text-primary" />} title="מוניטורינג" />
            <ListRow to="/admin/agents" leading={<Users className="size-5 text-primary" />} title="סוכנים" />
          </GroupedList>
        )}

        <GroupedList>
          <button
            type="button"
            onClick={async () => {
              await signOut();
              navigate("/auth", { replace: true });
            }}
            className="type-body flex min-h-12 w-full items-center gap-3 px-4 text-start text-destructive transition-colors active:bg-muted/70"
          >
            <LogOut className="size-5" />
            התנתקות
          </button>
          <button
            type="button"
            onClick={() => {
              setDeleteConfirm("");
              setDeleteOpen(true);
            }}
            className="type-body flex min-h-12 w-full items-center gap-3 px-4 text-start text-destructive transition-colors active:bg-muted/70"
          >
            <Trash2 className="size-5" />
            מחיקת החשבון
          </button>
        </GroupedList>
      </div>

      <LegalLinks className="mt-8" />
      <p className="type-footnote mt-3 text-center text-muted-foreground">TripCraft · גרסה 0.1</p>

      <Modal
        open={deleteOpen}
        onClose={() => !deleting && setDeleteOpen(false)}
        title="מחיקת החשבון"
        footer={
          <>
            <Button variant="ghost" className="flex-1" disabled={deleting} onClick={() => setDeleteOpen(false)}>
              ביטול
            </Button>
            <Button
              variant="destructive"
              className="flex-1"
              loading={deleting}
              disabled={deleteConfirm.trim() !== DELETE_CONFIRM_WORD}
              onClick={deleteAccount}
            >
              מחיקה לצמיתות
            </Button>
          </>
        }
      >
        <p className="type-footnote mb-3 text-muted-foreground">
          כל הטיולים, המשתתפים, המסמכים שהועלו, הצ'אטים וקישורי השיתוף יימחקו לצמיתות. אי אפשר לבטל את הפעולה.
        </p>
        <Field label={`כדי לאשר, הקלידו "${DELETE_CONFIRM_WORD}"`}>
          <Input value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} />
        </Field>
      </Modal>
    </div>
  );
}

/**
 * "I'm a travel agent": a signed-up user asks for agent access with their agency
 * name and phone (request_agent_access, migration 022). The request waits for
 * an admin; until then this shows its status. Never grants anything by itself.
 */
function AgentAccess() {
  const { user, refreshProfile } = useAuth();
  const toast = useToast();
  const [account, setAccount] = useState<Pick<AgentAccount, "status" | "agency_name" | "phone"> | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [agency, setAgency] = useState("");
  const [phone, setPhone] = useState("");
  const [sending, setSending] = useState(false);

  const load = async () => {
    if (!user) return;
    const { data } = await supabase
      .from("agent_accounts")
      .select("status, agency_name, phone")
      .eq("user_id", user.id)
      .maybeSingle();
    setAccount((data as Pick<AgentAccount, "status" | "agency_name" | "phone"> | null) ?? null);
    setLoaded(true);
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const openForm = () => {
    setAgency(account?.agency_name ?? "");
    setPhone(account?.phone ?? "");
    setOpen(true);
  };

  const submit = async () => {
    if (!agency.trim()) {
      toast.error("צריך שם סוכנות");
      return;
    }
    setSending(true);
    const { error } = await supabase.rpc("request_agent_access", { p_agency_name: agency.trim(), p_phone: phone.trim() });
    setSending(false);
    if (error) {
      const m = error.message ?? "";
      toast.error(
        m.includes("invalid_details")
          ? "בדקו את שם הסוכנות (עד 120 תווים) ואת הטלפון."
          : m.includes("not_allowed")
            ? "בחשבון דמו אי אפשר לבקש גישת סוכן."
            : "הבקשה לא נשלחה. נסו שוב.",
      );
      return;
    }
    setOpen(false);
    toast.success(account ? "הפרטים עודכנו ✓" : "הבקשה נשלחה. נעדכן כשהיא תאושר.");
    load();
  };

  if (!loaded) return null;

  const rowBtn =
    "type-body flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-start transition-colors active:bg-muted/70";

  return (
    <>
      <GroupedList title="סוכני נסיעות">
        {!account ? (
          <button type="button" onClick={openForm} className={rowBtn}>
            <Briefcase className="size-5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1">
              <span className="block text-primary">אני סוכן/ת נסיעות</span>
              <span className="type-footnote block text-muted-foreground">בקשת גישה לסביבת הסוכן: טיול מהמסמכים ושליחה ללקוח</span>
            </span>
          </button>
        ) : account.status === "pending" ? (
          <>
            <div className="flex min-h-12 items-center gap-3 px-4 py-2.5">
              <Clock className="size-5 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <div className="type-body">הבקשה בבדיקה</div>
                <div className="type-footnote truncate text-muted-foreground">
                  <bdi>{account.agency_name}</bdi>
                </div>
              </div>
            </div>
            <button type="button" onClick={openForm} className={`${rowBtn} text-primary`}>
              עריכת הפרטים
            </button>
          </>
        ) : account.status === "suspended" ? (
          <div className="flex min-h-12 items-center gap-3 px-4 py-2.5">
            <Briefcase className="size-5 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="type-body">גישת הסוכן מושעית</div>
              <div className="type-footnote text-muted-foreground">לפרטים אפשר לפנות אלינו.</div>
            </div>
          </div>
        ) : (
          // Approved after this session loaded its roles.
          <button type="button" onClick={() => refreshProfile()} className={rowBtn}>
            <Briefcase className="size-5 shrink-0 text-primary" />
            <span className="min-w-0 flex-1">
              <span className="block text-primary">הגישה אושרה — לפתיחת סביבת הסוכן</span>
            </span>
          </button>
        )}
      </GroupedList>

      <Modal
        open={open}
        onClose={() => !sending && setOpen(false)}
        title={account ? "פרטי הבקשה" : "גישת סוכן נסיעות"}
        footer={
          <>
            <Button variant="ghost" className="flex-1" disabled={sending} onClick={() => setOpen(false)}>
              ביטול
            </Button>
            <Button className="flex-1" loading={sending} disabled={!agency.trim()} onClick={submit}>
              {account ? "שמירה" : "שליחת בקשה"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="type-footnote text-muted-foreground">
            נבדוק את הבקשה ונפתח לך את סביבת הסוכן. בינתיים החשבון ממשיך לעבוד כרגיל.
          </p>
          {/* Before asking: what the pilot is and what happens when it ends. Changing details of a request already sent doesn't repeat it. */}
          {!account && (
            <div className="type-footnote rounded-2xl bg-muted px-4 py-3">
              <p className="font-semibold">
                פיילוט של {PILOT_DAYS} יום מיום האישור, בלי תשלום ובלי חיוב אוטומטי. אחריו: {AGENT_PRICE}, {AGENT_PRICE_VAT}.
              </p>
              {PILOT_END_TERMS.map((t) => (
                <p key={t} className="mt-1">
                  {t}
                </p>
              ))}
            </div>
          )}
          <Field label="שם הסוכנות">
            <Input value={agency} onChange={(e) => setAgency(e.target.value)} maxLength={120} placeholder="לדוגמה: טיולי גשר" />
          </Field>
          <Field label="טלפון">
            <Input
              type="tel"
              dir="ltr"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={40}
              placeholder="050-1234567"
            />
          </Field>
        </div>
      </Modal>
    </>
  );
}
