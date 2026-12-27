"use client";

/** Clavier du code PIN : chiffres masqués ; le clavier de l'ordinateur marche aussi. */
import { cn } from "@/lib/utils";
import { Delete } from "lucide-react";
import { useEffect, useRef } from "react";

export const PIN_LENGTH = 4;
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"];

export function PinPad({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  // Écouteur posé une fois : il lit toujours la valeur à jour.
  const latest = useRef({ value, onChange, disabled });
  useEffect(() => {
    latest.current = { value, onChange, disabled };
  });

  function press(key: string) {
    const { value: now, onChange: change, disabled: off } = latest.current;
    if (off) return;
    const next = key === "del" ? now.slice(0, -1) : now.length < PIN_LENGTH ? now + key : now;
    if (next === now) return;
    latest.current.value = next;
    change(next);
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (/^\d$/.test(event.key)) press(event.key);
      else if (event.key === "Backspace") press("del");
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex h-5 items-center gap-4" role="status" aria-label={`${value.length} chiffre(s) sur ${PIN_LENGTH}`}>
        {Array.from({ length: PIN_LENGTH }, (_, index) => (
          <span
            key={index}
            className={cn(
              "size-3.5 rounded-full border-2",
              index < value.length ? "border-foreground bg-foreground" : "border-muted-foreground",
            )}
          />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-3">
        {KEYS.map((key, index) =>
          key === "" ? (
            <span key={index} />
          ) : (
            <button
              key={index}
              type="button"
              disabled={disabled}
              aria-label={key === "del" ? "Effacer" : key}
              onClick={() => press(key)}
              className={cn(
                "grid size-16 place-items-center rounded-full text-2xl font-bold transition-opacity active:opacity-50 disabled:opacity-35",
                key === "del" ? "" : "border border-field-border bg-field",
              )}
            >
              {key === "del" ? <Delete className="size-6" aria-hidden /> : key}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
