import { defineSearchTools } from "@upstash/agentkit-eve";
import { s } from "@upstash/redis";

// Single definition of the document search that agent/tools/agentkit__search*.ts
// export, one member each. The three files must agree on this schema and
// index name, so they share this one call.
//
// Minimal placeholder index: replace the schema and indexName with your
// domain documents. The index is created reactively on first use. It is
// shared by every caller, anonymous ones included.
export const documentSearch = defineSearchTools({
  schema: s.object({
    title: s.string(),
    content: s.string(),
  }),
  indexName: "documents",
});
