// Which browser extensions may connect to the desktop app.
//
// The extension manifest carries a fixed public `key`, so the unpacked extension and the release
// zip always get this id. The desktop refuses any other chrome-extension:// origin at the
// WebSocket upgrade. A Chrome Web Store listing gets its own id: add it here before release.

/** Public key from apps/extension/manifest/manifest.json (base64 DER). */
export const EXTENSION_MANIFEST_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnwasYn87GyuAE2j1mliUUiAXYuPr4+jzJI5NjKhs8TeiWXoxmDaLSsoFDd5L38SLR1jCo7bqqLszTmciaQiwgWFxWVGd2prn8viPdWrdsBMuVWu/JBVzeelZXOPebVWqqodbXp3mWuVRZjeZfBzBiMuKOUMY2IOoBB4KJsqDeKkFPyLufGkgLy6BzlTdXhSvmu/LQaedBibKEZIk2lOkgXbt0mNHLAvL6Px2xKanfIDMxWykoRmdxZE7ubKa+hWssk21eekK2CxrsQgQPLQweIvzlY809uQlQz+gCFeIhongi53EisKj9cy5uLiH5kAHIJ2rCM/QZqmPd4CvEp8cvwIDAQAB";

export const ALLOWED_EXTENSION_IDS: readonly string[] = ["ommmehbihjnmmpinlplaelmjcnlhpiod"];

export function isAllowedExtensionId(id: string | null, extra: readonly string[] = []): boolean {
  return id !== null && (ALLOWED_EXTENSION_IDS.includes(id) || extra.includes(id));
}
