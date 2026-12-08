import type { App } from "../app";
import type { Session } from "../sessions";

/** What every route needs to know about the request it is answering. */
export interface RequestContext {
  request: Request;
  pathname: string;
  ip: string;
  seatToken: string | undefined;
  session: Session | null;
  app: App;
}

/** A route group answers the requests it owns and returns null for everything else. */
export type RouteGroup = (context: RequestContext) => Promise<Response | null> | Response | null;
