import { useRef, useState, type KeyboardEvent } from "react";
import { CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDayMonthYear, parseDayMonthYear } from "@/lib/trip-dates";

/*
 * Date and time fields that always read day/month/year and 24h. A native date or
 * datetime-local input draws its value in the *browser's* language, not the page's: on an
 * English Chrome, 16 Feb showed as 02/16/2027, and no CSS or `lang` changes that. So the text
 * is ours and the native input only supplies the device's calendar.
 */

const FIELD =
  "h-12 w-full rounded-2xl border border-input bg-card text-[15px] text-foreground transition placeholder:text-muted-foreground/70";
// The field is LTR (digits), so its "start" is the physical left, where the calendar icon sits in this RTL app.
// Two dates side by side inside a card on a 320px phone leave no room for it: the date comes first.
const FIELD_PAD = "ps-3 pe-3 text-end @[8.5rem]:ps-10";
const ICON_FITS = "hidden @[8.5rem]:grid";
const PLACEHOLDER = "יום/חודש/שנה";

const isTouch = () => window.matchMedia?.("(pointer: coarse)").matches === true;

/**
 * A calendar day. `value` / `onChange` use "YYYY-MM-DD" ("" = none), like a native date input.
 * Phones: a tap anywhere opens the device's own date picker. Mouse: type the date or press the
 * calendar icon. A typed date reaches `onChange` only once it is a real one; leaving the field
 * with anything else puts the last good date back and says why, so what shows is what gets saved.
 */
export function DateInput({
  label,
  value,
  min,
  onChange,
  className,
}: {
  /** Read by screen readers; the visible label is the surrounding Field's. */
  label: string;
  value: string;
  min?: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const [touch] = useState(isTouch);
  // What is being typed; null = not editing, show `value`.
  const [draft, setDraft] = useState<string | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const emit = (next: string) => {
    if (next !== value) onChange(next);
  };

  const commit = () => {
    if (draft === null) return;
    const typed = draft.trim();
    const iso = typed ? parseDayMonthYear(typed, { shortYear: true }) : "";
    setDraft(null);
    setRejected(iso === null ? typed : null);
    if (iso !== null) emit(iso);
  };

  const native = (
    <input
      ref={picker}
      type="date"
      value={value}
      min={min}
      onChange={(e) => {
        setDraft(null);
        setRejected(null);
        onChange(e.target.value);
      }}
      className={cn(
        "absolute inset-0 size-full appearance-none opacity-0",
        touch
          ? // Some touch browsers open the picker only from its icon: stretch it over the whole field.
            "cursor-pointer [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:size-full"
          : "pointer-events-none",
      )}
      {...(touch ? { "aria-label": label } : { "aria-hidden": true, tabIndex: -1 })}
    />
  );

  const shown = formatDayMonthYear(value);
  const problem = rejected
    ? `"${rejected}" הוא לא תאריך תקין. כתבו יום/חודש/שנה.`
    : value && min && value < min
      ? `מוקדם מ-${formatDayMonthYear(min)}`
      : null;

  return (
    <div className={className}>
      <div className={cn("@container relative rounded-2xl", touch && "focus-within:ring-2 focus-within:ring-ring/40")}>
        {touch ? (
          <>
            <div
              aria-hidden
              dir="ltr"
              className={cn(FIELD, FIELD_PAD, "flex items-center justify-end", !shown && "text-muted-foreground/70")}
            >
              {shown || PLACEHOLDER}
            </div>
            <span aria-hidden className={cn("pointer-events-none absolute end-0 top-0 h-12 w-10 place-items-center text-muted-foreground", ICON_FITS)}>
              <CalendarDays className="size-5" />
            </span>
            {native}
          </>
        ) : (
          <>
            {native}
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              dir="ltr"
              aria-label={label}
              aria-invalid={problem ? true : undefined}
              placeholder={PLACEHOLDER}
              value={draft ?? shown}
              onFocus={() => setRejected(null)}
              onChange={(e) => {
                setDraft(e.target.value);
                const iso = parseDayMonthYear(e.target.value);
                if (iso) emit(iso);
              }}
              onBlur={commit}
              onKeyDown={(e: KeyboardEvent) => {
                if (e.key === "Enter") commit();
              }}
              className={cn(
                FIELD,
                FIELD_PAD,
                "relative focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/40",
              )}
            />
            <button
              type="button"
              aria-label={`פתיחת לוח שנה: ${label}`}
              onClick={() => {
                try {
                  picker.current?.showPicker();
                } catch {
                  // No picker in this browser: typing still works.
                }
              }}
              className={cn(
                "absolute end-0 top-0 h-12 w-10 place-items-center rounded-2xl text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                ICON_FITS,
              )}
            >
              <CalendarDays className="size-5" />
            </button>
          </>
        )}
      </div>
      {problem && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

/** 24-hour hour:minute pickers: a native time input follows the browser's locale (AM/PM). */
export function TimeSelect({
  hour,
  minute,
  onChange,
}: {
  hour: string;
  minute: string;
  onChange: (hour: string, minute: string) => void;
}) {
  const cls = "h-12 min-w-0 flex-1 rounded-2xl border border-input bg-card px-1 text-center text-sm";
  return (
    // A clock reads hour:minute from left to right in Hebrew too; in the page's RTL flow 12:15 showed as 15:12.
    <div dir="ltr" className="flex items-center gap-1">
      <select value={hour} onChange={(e) => onChange(e.target.value, minute)} className={cls} aria-label="שעה">
        <option value="">--</option>
        {HOURS.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span className="font-bold text-muted-foreground">:</span>
      <select value={minute} onChange={(e) => onChange(hour, e.target.value)} className={cls} aria-label="דקות">
        <option value="">--</option>
        {MINUTES.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
    </div>
  );
}

/** A clock time as "HH:MM" ("" = none; "HH:MM:SS" from the database is fine), like a native time input. */
export function TimeInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const hour = value.slice(0, 2);
  const minute = value.slice(3, 5);
  return (
    <TimeSelect
      hour={hour}
      minute={minute}
      // "--" as the hour clears the time; minutes picked first start from 00.
      onChange={(h, m) => onChange(h || (!hour && m) ? `${h || "00"}:${m || "00"}` : "")}
    />
  );
}

/** A wall-clock moment as "YYYY-MM-DDTHH:MM" ("" = none), like a native datetime-local input. */
export function DateTimeInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  // An hour picked before the date has nowhere to live in `value` yet.
  const [pending, setPending] = useState({ hour: "", minute: "" });
  const date = value.slice(0, 10);
  const hour = value ? value.slice(11, 13) : pending.hour;
  const minute = value ? value.slice(14, 16) : pending.minute;
  const set = (d: string, h: string, m: string) => {
    // Once there is a date the time lives in `value`: a copy left here would leak into the next
    // row when a wizard row is removed and this instance is reused for it.
    setPending(d ? { hour: "", minute: "" } : { hour: h, minute: m });
    onChange(d ? `${d}T${h || "00"}:${m || "00"}` : "");
  };
  return (
    <div className="flex flex-wrap gap-2">
      <DateInput label={label} value={date} onChange={(d) => set(d, hour, minute)} className="min-w-[140px] flex-1" />
      <div className="min-w-[130px] flex-1">
        <TimeSelect hour={hour} minute={minute} onChange={(h, m) => set(date, h, m)} />
      </div>
    </div>
  );
}
