import type { HubServices } from "../hub/index.js";
import { createTurnInputs } from "../runs/index.js";
import { createQuotaWall } from "../threads/index.js";
import { createBaton } from "./baton.js";
import { createBatonHops } from "./batonHops.js";
import { createCodingTurn } from "./codingTurn.js";
import { createTurnContext } from "./context.js";
import { createExecution } from "./execution.js";
import { createFinalize } from "./finalize.js";
import { createGrokTurns } from "./grok.js";
import { createPersonaTurns } from "./personas.js";
import { createResearchTurns } from "./research.js";
import { createTurnState } from "./state.js";
import type { TurnEngine } from "./types.js";

/**
 * The turn engine (ADR 0070 A8): the hub's services plus every turn helper, built in one object.
 * Each factory calls the others through it when a turn runs. A factory that reads a member when it
 * is built (the A7 input and quota-wall factories, research's drop poller) comes after the one that
 * adds it, and each is merged before the next is built.
 */
export function createTurnEngine(hub: HubServices): TurnEngine {
  const t = { ...hub } as TurnEngine;
  const factories = [
    createExecution, createTurnContext, createTurnState, createFinalize, (e: TurnEngine) => createTurnInputs(hub.routeInfra, e),
    createPersonaTurns, createBaton, createBatonHops, createCodingTurn, createGrokTurns, createResearchTurns, createQuotaWall
  ];
  for (const create of factories) Object.assign(t, create(t));
  return t;
}
