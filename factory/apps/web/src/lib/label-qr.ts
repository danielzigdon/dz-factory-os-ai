import QRCode from "../../vendor/qr-code/index.js";

/** Only an opaque, locally resolved identifier is encoded. Four modules of quiet space. */
export function labelQrPath(label: string) {
  if (!/^[A-Z0-9-]{3,60}$/.test(label)) throw new Error("Invalid label");
  const qr = new QRCode(-1, 0);
  qr.addData(label); qr.make();
  const size = qr.getModuleCount();
  let path = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (qr.modules[y]?.[x]) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  }
  return { size: size + 8, path };
}
