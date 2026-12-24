/**
 * Double appui « J'aime » sur le mur (port de `LikeHearts` mobile) : un grand
 * cœur sous le doigt, puis une volée de petits cœurs vers le bouton J'aime.
 * Purement visuel : l'action « J'aime » est faite par le mur.
 */
const HEART =
  '<svg viewBox="0 0 24 24" width="100%" height="100%" fill="currentColor"><path d="M12 21s-7.5-4.6-10-9.3C.2 8.3 2 4 6 4c2.4 0 4 1.3 6 3.6C14 5.3 15.6 4 18 4c4 0 5.800 4.3 4 7.700C19.500 16.4 12 21 12 21z"/></svg>';
const COLORS = ["#ff2d78", "#FF3B5C", "#FF7A45", "#ff2d78", "#FF2D87", "#FFB020", "#FF3B5C"];
const BIG = 96;

function heart(x: number, y: number, size: number, color: string) {
  const el = document.createElement("span");
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = HEART;
  el.style.cssText = `position:fixed;left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;color:${color};pointer-events:none;z-index:60;opacity:0;filter:drop-shadow(0 2px 6px rgba(0,0,0,.28))`;
  document.body.appendChild(el);
  return el;
}

function play(el: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
  const animation = el.animate(frames, { fill: "both", ...options });
  animation.onfinish = animation.oncancel = () => el.remove();
}

export function launchHearts(x: number, y: number, target: Element | null) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tilt = Math.random() * 36 - 18;
  const pose = (lift: number, scale: number) =>
    `translateY(${lift}px) rotate(${tilt}deg) scale(${still ? 1 : scale})`;
  play(
    heart(x, y, BIG, COLORS[0]),
    [
      { opacity: 1, transform: pose(0, 0.3), offset: 0 },
      { opacity: 1, transform: pose(0, 1.18), offset: 0.2 },
      { opacity: 1, transform: pose(0, 1), offset: 0.45 },
      { opacity: 0, transform: pose(still ? 0 : -70, 1), offset: 1 },
    ],
    { duration: 900, easing: "ease-out" },
  );
  if (still || !target) return;

  const box = target.getBoundingClientRect();
  const tx = box.left + box.width / 2;
  const ty = box.top + box.height / 2;
  COLORS.forEach((color, i) => {
    const size = 16 + Math.round(Math.random() * 10);
    const fx = x + Math.random() * 36 - 18;
    const fy = y + Math.random() * 18 - 9;
    // Courbe alternée à gauche / à droite, qui se resserre sur le bouton.
    const bend = (i % 2 ? 1 : -1) * (40 + Math.random() * 110);
    const length = Math.max(1, Math.hypot(tx - fx, ty - fy));
    const cx = (fx + tx) / 2 + (-(ty - fy) / length) * bend;
    const cy = (fy + ty) / 2 + ((tx - fx) / length) * bend - 60;
    const frames = Array.from({ length: 9 }, (_, step) => {
      const p = step / 8;
      const q = 1 - p;
      const dx = q * q * fx + 2 * q * p * cx + p * p * tx - fx;
      const dy = q * q * fy + 2 * q * p * cy + p * p * ty - fy;
      const scale = p < 0.25 ? 0.3 + p * 3.4 : 1.15 - (p - 0.25) * 0.93;
      return {
        opacity: step === 0 || step === 8 ? 0 : 1,
        transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
      };
    });
    play(heart(fx, fy, size, color), frames, {
      duration: 470,
      delay: 90 + i * 55,
      easing: "cubic-bezier(.65,0,.35,1)",
    });
  });

  // Le bouton bat quand les premiers cœurs arrivent.
  target.animate(
    [{ transform: "scale(1)" }, { transform: "scale(1.28)" }, { transform: "scale(1)" }],
    { duration: 320, delay: 560 },
  );
}
