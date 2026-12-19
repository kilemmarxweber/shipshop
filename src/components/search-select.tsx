"use client";

import { Combobox } from "@base-ui/react/combobox";
import { Check, ChevronDown } from "lucide-react";
import { searchKey } from "@/components/city-select";
import { cn } from "@/lib/utils";

export type SearchOption = { id: string; label: string; hint?: string };

type Props = {
  id?: string;
  options: SearchOption[];
  value: string | null;
  onChange: (id: string) => void;
  placeholder: string;
  /** Message quand la recherche ne donne rien. */
  empty: React.ReactNode;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  onSearch?: (text: string) => void;
};

/** Liste déroulante avec recherche, sans tenir compte des accents. */
export function SearchSelect({
  id,
  options,
  value,
  onChange,
  placeholder,
  empty,
  disabled,
  invalid,
  describedBy,
  onSearch,
}: Props) {
  const selected = options.find((o) => o.id === value) ?? null;
  return (
    <Combobox.Root
      items={options}
      value={selected}
      onValueChange={(next: SearchOption | null) => next && onChange(next.id)}
      // Fermer la liste vide le champ : seul le texte tapé compte comme recherche.
      onInputValueChange={(text, details) => {
        if (details.reason === "input-change") onSearch?.(text);
      }}
      itemToStringLabel={(o: SearchOption) => o.label}
      isItemEqualToValue={(a: SearchOption, b: SearchOption) => a.id === b.id}
      filter={(o: SearchOption, query) => searchKey(`${o.label} ${o.hint ?? ""}`).includes(searchKey(query))}
      autoHighlight
      disabled={disabled}
    >
      <Combobox.InputGroup
        className={cn(
          "flex h-12 w-full min-w-0 items-center rounded-xl border border-input bg-surface-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
          invalid && "border-destructive",
          disabled && "opacity-50",
        )}
      >
        <Combobox.Input
          id={id}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          autoComplete="off"
          // Un clic sélectionne le nom : taper remplace le choix au lieu de s'y ajouter.
          onFocus={(e) => e.currentTarget.select()}
          className="h-full min-w-0 flex-1 bg-transparent pl-3.5 text-base outline-none placeholder:text-muted-foreground sm:text-sm"
        />
        <Combobox.Trigger aria-label="Ouvrir la liste" className="grid h-full w-11 shrink-0 place-items-center text-muted-foreground">
          <ChevronDown className="size-4" />
        </Combobox.Trigger>
      </Combobox.InputGroup>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={6} className="isolate z-[70] w-(--anchor-width)">
          <Combobox.Popup className="max-h-[min(20rem,var(--available-height))] overflow-y-auto overscroll-contain rounded-xl bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10">
            <Combobox.Empty className="px-3 py-4 text-sm text-muted-foreground empty:p-0">{empty}</Combobox.Empty>
            <Combobox.List>
              {(o: SearchOption) => (
                <Combobox.Item
                  key={o.id}
                  value={o}
                  className="flex min-h-11 cursor-default items-center gap-2 rounded-lg px-3 py-1.5 text-sm outline-none select-none data-highlighted:bg-surface-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{o.label}</span>
                    {o.hint ? <span className="block truncate text-[11px] text-muted-foreground">{o.hint}</span> : null}
                  </span>
                  <Combobox.ItemIndicator>
                    <Check className="size-4 text-primary" />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
