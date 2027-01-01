import { defineEvalConfig } from "eve/evals";
import { braintrustReporter } from "eve/evals/reporters";
import { AGENT_NAME } from "#lib/agent-name";

// Every eval in this tree is deterministic (no t.judge.* assertions), so no
// judge model is configured. Experiments ship to their own Braintrust
// project, separate from the ones the running agent logs to, so an eval run
// never shows up in a project someone is reading during an incident.
// Requires BRAINTRUST_API_KEY; use `pnpm eval --skip-report` to iterate
// locally without uploading an experiment.
export default defineEvalConfig({
  reporters: [braintrustReporter({ projectName: `${AGENT_NAME}-evals` })],
});
