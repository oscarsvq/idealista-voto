// Compartido por bridge.js (content script) y popup.js.
// eslint-disable-next-line no-unused-vars
const IV_DEFAULTS = {
  enabled: true,
  cat: "generales", // "generales" | "autonomicas" | "municipales" | "europeas"
  election: null, // id concreto dentro de la categoría; null = la más reciente (autonómicas: la última de cada comunidad)
  mode: "winner", // "winner" | "party" | "wins"
  party: "PP", // siglas, tal como aparecen en meta.json
  opacity: 0.55,
};
