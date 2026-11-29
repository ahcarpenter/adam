import { webFetch } from "eve/tools/web_fetch";
import { offeredToIdentifiedCallers } from "#lib/caller";
import { ensureTelemetry } from "#lib/telemetry";

ensureTelemetry();

// eve's web fetch, offered only to identified callers on a deployment open
// to anonymous ones. Read the comment in agent/agent.ts before changing this
// file.
export default offeredToIdentifiedCallers(webFetch);
