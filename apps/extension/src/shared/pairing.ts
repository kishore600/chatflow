// UI bundles import the pairing-code helpers from here. The messaging package's only export
// is its barrel (which pulls in zod), so reach pairing.ts by relative path; it has no imports.
export {
  PAIRING_CODE_LENGTH,
  formatPairingCode,
  isValidPairingCode,
  normalizePairingCode,
} from "../../../../packages/messaging/src/pairing";
