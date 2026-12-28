import { CalendarClock, Lock } from "lucide-react";
import type { AgentPlan } from "@/lib/types";
import { planNotice } from "@/lib/agent-plan";
import { LEGAL } from "@/lib/legal";
import { cn } from "@/lib/utils";

/** The pilot's end date and what follows it, at the top of the agency workspace from the first day. */
export function AgentPlanNotice({ plan }: { plan: AgentPlan | null }) {
  const notice = planNotice(plan);
  if (!notice) return null;
  const Icon = notice.blocked ? Lock : CalendarClock;
  return (
    <div className="mx-auto max-w-lg px-4 pt-4 lg:max-w-6xl lg:px-8 lg:pt-6">
      <section className={cn("flex items-start gap-3 rounded-2xl px-4 py-3", notice.blocked ? "bg-accent-soft" : "bg-card")}>
        <Icon className={cn("mt-0.5 size-5 shrink-0", notice.blocked ? "text-accent" : "text-primary")} aria-hidden />
        <div className="min-w-0">
          <h2 className="type-headline">{notice.title}</h2>
          {notice.lines.map((line) => (
            <p key={line} className="type-footnote mt-1">
              {line}
            </p>
          ))}
          {notice.blocked && (
            <a href={`mailto:${LEGAL.contactEmail}`} className="type-footnote mt-1 inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-2">
              להמשך במנוי, כתבו לנו
            </a>
          )}
        </div>
      </section>
    </div>
  );
}
