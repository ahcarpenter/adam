import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** A JSON document the fake database holds. */
type Document = Record<string, unknown>;

/** A search filter, or one clause of one, as AgentKit sends it. */
type Filter = Record<string, unknown>;

/** One search the fake database answered. */
export interface Search {
  index: string;
  filter: Filter;
  limit: number;
}

/** What the REST API answers one request with. */
interface Answer {
  status: number;
  body: unknown;
}

const words = (text: unknown): string[] =>
  typeof text === "string"
    ? (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    : [];

/**
 * How well a document matches a filter, or `null` when it does not match.
 * A keyword (`$smart`) clause scores the number of the query's words the
 * field contains; every other clause only decides whether it matches. A
 * semantic (`$ann`) retriever matches whatever its own filter does, since
 * nearest neighbours are found whatever the query means.
 */
function scoreOf(document: Document, filter: Filter): number | null {
  let score = 0;
  for (const [field, condition] of Object.entries(filter)) {
    const clause = condition as Filter;
    const value = document[field];
    if (field === "$rrf") {
      const scores = (clause.retrievers as Filter[])
        .map((retriever) => scoreOf(document, retriever))
        .filter((found) => found !== null);
      if (scores.length === 0) return null;
      score += Math.max(...scores);
    } else if (field === "$ann") {
      if (scoreOf(document, (clause.filter ?? {}) as Filter) === null) {
        return null;
      }
    } else if (field === "$mustNot") {
      const excluded = (condition as Filter[]).some(
        (not) => scoreOf(document, not) !== null,
      );
      if (excluded) return null;
    } else if ("$eq" in clause) {
      if (value !== clause.$eq) return null;
    } else if ("$regex" in clause) {
      const pattern = new RegExp(String(clause.$regex));
      if (typeof value !== "string" || !pattern.test(value)) return null;
    } else if ("$smart" in clause) {
      const text = new Set(words(value));
      const found = words(clause.$smart).filter((word) => text.has(word));
      if (found.length === 0) return null;
      score += found.length;
    } else {
      throw new Error(`the fake Upstash has no filter like ${field}`);
    }
  }
  return score;
}

/**
 * A stand-in for an Upstash Redis database behind its REST API, for tests
 * that check whether a saved memory can be recalled. It keeps what is
 * written to it and answers searches by evaluating their filters, so a
 * search finds a document only when its user and its words match.
 *
 * It models only what adam's memory slot and the document search send: JSON
 * documents, strings, sets, expiries (accepted and not enforced) and the
 * search commands. Any
 * other command, and any filter operator it does not know, fails the
 * request rather than answering something plausible. Two things differ from
 * Upstash, neither of which changes what a search finds: a document is
 * searchable as soon as it is written, where Upstash's index lags by
 * seconds, and a keyword match scores the number of the query's words the
 * text contains, where Upstash scores with BM25.
 */
export function createUpstash() {
  const documents = new Map<string, Document>();
  const sets = new Map<string, Set<string>>();
  const strings = new Map<string, string>();
  /** Each index's key prefixes, from the command that created it. */
  const indexes = new Map<string, string[]>();
  const searches: Search[] = [];

  /** The documents an index covers that a filter matches, best first. */
  function matches(prefixes: string[], filter: Filter) {
    return [...documents]
      .filter(([key]) => prefixes.some((prefix) => key.startsWith(prefix)))
      .flatMap(([key, document]) => {
        const score = scoreOf(document, filter);
        return score === null ? [] : [{ key, document, score }];
      })
      .sort((a, b) => b.score - a.score);
  }

  function search(index: string, filter: Filter, options: string[]) {
    const prefixes = indexes.get(index);
    // Upstash answers a search of an index that does not exist with null.
    if (!prefixes) return null;
    const at = options.indexOf("LIMIT");
    const limit = at === -1 ? 10 : Number(options[at + 1]);
    searches.push({ index, filter, limit });
    return matches(prefixes, filter)
      .slice(0, limit)
      .map(({ key, document, score }) => [
        key,
        String(score),
        [["$", JSON.stringify(document)]],
      ]);
  }

  function run(command: unknown[]): unknown {
    const [name = "", ...args] = command.map(String);
    const [key = "", ...rest] = args;
    switch (name.toUpperCase()) {
      case "JSON.SET":
        documents.set(key, JSON.parse(String(rest[1])) as Document);
        return "OK";
      case "JSON.GET": {
        const document = documents.get(key);
        if (!document) return null;
        return JSON.stringify(rest[0] === "$" ? [document] : document);
      }
      case "SADD": {
        const members = sets.get(key) ?? new Set();
        const before = members.size;
        for (const member of rest) members.add(member);
        sets.set(key, members);
        return members.size - before;
      }
      case "SMEMBERS":
        return [...(sets.get(key) ?? [])];
      case "GET":
        return strings.get(key) ?? null;
      case "SET":
        // An EX expiry is accepted and not enforced, like EXPIRE.
        strings.set(key, String(rest[0]));
        return "OK";
      case "SEARCH.COUNT": {
        const prefixes = indexes.get(key);
        if (!prefixes) return null;
        return matches(prefixes, JSON.parse(String(rest[0])) as Filter).length;
      }
      case "SEARCH.DESCRIBE": {
        const prefixes = indexes.get(key);
        if (!prefixes) return null;
        return [
          "name",
          key,
          "type",
          "JSON",
          "prefixes",
          prefixes,
          "language",
          "english",
          "schema",
          [],
        ];
      }
      // The fake index is current as soon as a document is written.
      case "SEARCH.WAITINDEXING":
        return "OK";
      case "EXPIRE":
        return documents.has(key) || sets.has(key) ? 1 : 0;
      case "SEARCH.CREATE": {
        const at = rest.indexOf("PREFIX");
        const count = Number(rest[at + 1]);
        indexes.set(key, rest.slice(at + 2, at + 2 + count));
        return "OK";
      }
      case "SEARCH.QUERY":
        return search(
          key,
          JSON.parse(String(rest[0])) as Filter,
          rest.slice(1),
        );
      default:
        throw new Error(`the fake Upstash does not run ${name}`);
    }
  }

  /**
   * Answers one REST request: a single command at `/`, or a list of them at
   * `/pipeline` or `/multi-exec`. Like Upstash, it answers in base64 only
   * when the request asks for it with `Upstash-Encoding: base64`.
   */
  function answer(path: string, body: unknown, base64: boolean): Answer {
    const encode = (value: unknown): unknown =>
      typeof value === "string" && base64
        ? Buffer.from(value).toString("base64")
        : Array.isArray(value)
          ? value.map(encode)
          : value;
    const one = (command: unknown[]) => {
      try {
        return { result: encode(run(command)) };
      } catch (error) {
        return { error: `ERR ${(error as Error).message}` };
      }
    };
    if (path === "/pipeline" || path === "/multi-exec") {
      return { status: 200, body: (body as unknown[][]).map(one) };
    }
    const result = one(body as unknown[]);
    return { status: "error" in result ? 400 : 200, body: result };
  }

  return {
    /** Every document written, by key. */
    documents,
    /** The name of every search index created. */
    indexNames: () => [...indexes.keys()],
    /** Every search answered, oldest first. */
    searches,

    /** The REST API as a `fetch`, for a test that stubs the global one. */
    async fetch(url: string | URL | Request, init?: RequestInit) {
      const request = new Request(url, init);
      const { status, body } = answer(
        new URL(request.url).pathname,
        await request.json(),
        request.headers.get("Upstash-Encoding") === "base64",
      );
      return Response.json(body, { status });
    },

    /** The REST API on a local port, for a process the test starts. */
    async listen() {
      const server = createServer(async (request, response) => {
        let raw = "";
        for await (const chunk of request) raw += String(chunk);
        const { status, body } = answer(
          new URL(request.url ?? "/", "http://localhost").pathname,
          JSON.parse(raw),
          request.headers["upstash-encoding"] === "base64",
        );
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      });
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      const { port } = server.address() as AddressInfo;
      return {
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
          }),
      };
    },
  };
}
