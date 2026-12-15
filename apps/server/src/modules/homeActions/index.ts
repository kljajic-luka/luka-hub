/** Home's one-tap answer and retry, and the menu bar's answer (ADR 0067 slice 10c, ADR 0048 B3). */
export { homeOffers, registerHomeActionRoutes, type HomeActionDeps } from "./routes.js";
export { homeAnswerOffer, homeRetryOffer } from "./eligibility.js";
export { createHomeActionDeps } from "./deps.js";
