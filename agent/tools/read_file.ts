import { readFile } from "eve/tools/read_file";
import { offeredToIdentifiedCallers } from "#lib/caller";
import { ensureTelemetry } from "#lib/telemetry";

ensureTelemetry();

// eve's sandbox file reader, offered only to identified callers on a
// deployment open to anonymous ones. Read the comment in agent/agent.ts
// before changing this file.
export default offeredToIdentifiedCallers(readFile);
