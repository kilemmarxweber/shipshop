/**
 * Copie dans le presse-papiers, partout :
 * - API Clipboard (HTTPS, Chrome / Firefox / Safari récents) ;
 * - repli `execCommand("copy")` (HTTP en réseau local, vieux Android, iOS < 13.4).
 * Renvoie `false` si rien n'a pu être copié (jamais d'exception).
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Safari refuse hors geste utilisateur, Firefox sans permission : repli.
  }
  return legacyCopy(text);
}

function legacyCopy(text: string) {
  if (typeof document === "undefined") return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  // 16 px : pas de zoom automatique sur iOS ; hors écran mais sélectionnable.
  area.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0;font-size:16px;";
  document.body.appendChild(area);
  const selection = document.getSelection();
  const previous = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  area.select();
  area.setSelectionRange(0, text.length); // iOS ignore select() seul
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  if (previous && selection) {
    selection.removeAllRanges();
    selection.addRange(previous);
  }
  return ok;
}
