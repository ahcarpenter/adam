import { editFile } from "eve/tools/edit_file";
import { offeredToIdentifiedCallers } from "#lib/caller";
import { ensureTelemetry } from "#lib/telemetry";

ensureTelemetry();

// eve's sandbox file editor, offered only to identified callers on a
// deployment open to anonymous ones. It changes files as write_file does, so
// it follows the same rule. Read the comment in agent/agent.ts before
// changing this file.
export default offeredToIdentifiedCallers(editFile);
