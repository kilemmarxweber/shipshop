/**
 * Ligne de section : « # … » sous-titre, « • … » puce,
 * « | intitulé | valeur… » rangée de tableau, sinon paragraphe.
 */
export function LegalBodyLine({ line }: { line: string }) {
  if (line.startsWith("# ")) {
    return (
      <h3 className="pt-1 font-heading text-sm font-bold text-foreground">
        {line.slice(2)}
      </h3>
    );
  }
  if (line.startsWith("• ")) {
    return (
      <p className="flex gap-2 text-sm leading-relaxed text-foreground/90">
        <span aria-hidden className="font-bold text-trust">
          •
        </span>
        <span>{line.slice(2)}</span>
      </p>
    );
  }
  if (line.startsWith("| ")) {
    const [label, ...values] = line.slice(2).split(" | ");
    return (
      <div className="border-t border-border pt-2 text-sm leading-relaxed">
        <p className="font-semibold text-foreground">{label}</p>
        {values.map((value) => (
          <p key={value} className="text-foreground/80">
            {value}
          </p>
        ))}
      </div>
    );
  }
  return <p className="text-sm leading-relaxed text-foreground/90">{line}</p>;
}
