import createQrCode from "qrcode-generator";

/** Octets UTF-8 en chaîne binaire (la lib lit chaque caractère comme un octet). */
function utf8Binary(value: string) {
  return encodeURIComponent(value).replace(/%([0-9A-F]{2})/gi, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

/**
 * QR dessiné dans le navigateur : le jeton d'un colis ou d'une remise n'est
 * envoyé à aucun service tiers. `path` : modules foncés, unité = 1 module.
 */
export function qrMatrix(data: string) {
  const qr = createQrCode(0, "M");
  qr.addData(utf8Binary(data), "Byte");
  qr.make();
  const count = qr.getModuleCount();
  let path = "";
  for (let row = 0; row < count; row += 1) {
    let col = 0;
    while (col < count) {
      if (!qr.isDark(row, col)) {
        col += 1;
        continue;
      }
      let run = 1;
      while (col + run < count && qr.isDark(row, col + run)) run += 1;
      path += `M${col} ${row}h${run}v1h-${run}z`;
      col += run;
    }
  }
  return { count, path };
}

/** Balise <svg> autonome, marge blanche comprise. */
export function qrSvgMarkup(data: string, size: string, margin = 2) {
  const { count, path } = qrMatrix(data);
  const total = count + margin * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path transform="translate(${margin} ${margin})" fill="#000" d="${path}"/></svg>`;
}
