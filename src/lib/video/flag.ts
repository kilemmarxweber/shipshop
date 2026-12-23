/**
 * Interrupteur du traitement vidéo (variable VIDEO_PIPELINE) :
 * - off (défaut) : rien ne change, aucune version n'est fabriquée ;
 * - shadow : les versions sont fabriquées mais jamais servies (mesures) ;
 * - on : les lecteurs reçoivent les versions prêtes.
 * Les URL d'origine ne changent dans aucun cas.
 */
export type VideoPipelineMode = "off" | "shadow" | "on";

export function videoPipelineMode(): VideoPipelineMode {
  const raw = (process.env.VIDEO_PIPELINE ?? "").trim().toLowerCase();
  return raw === "on" || raw === "shadow" ? raw : "off";
}

/** À augmenter quand les réglages d'encodage changent (nouvelles empreintes). */
export const VIDEO_SETTINGS_VERSION = 1;
