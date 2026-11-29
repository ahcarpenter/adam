import { bash } from "eve/tools/bash";
import { offeredToIdentifiedCallers } from "#lib/caller";
import { ensureTelemetry } from "#lib/telemetry";

ensureTelemetry();

// eve's sandbox shell, offered only to identified callers on a deployment
// open to anonymous ones. Read the comment in agent/agent.ts before changing
// this file.
export default offeredToIdentifiedCallers(bash);
