import { createServer } from "node:http";

const port = Number(process.env.FIXTURE_PORT ?? 4312);
const revision = {
  revision: 1,
  status: "live",
  activePool: "fixture-pool",
  evidenceHash: "fixture-evidence",
  signature: null,
};
const server = createServer((request, response) => {
  response.setHeader("content-type", "application/json; charset=utf-8");
  const path = new URL(request.url ?? "/", `http://127.0.0.1:${port}`).pathname;
  if (path === "/health")
    return response.end(JSON.stringify({ ok: true, fixtureOnly: true }));
  if (path.endsWith("/events")) {
    response.statusCode = 200;
    response.setHeader("content-type", "text/event-stream");
    response.setHeader("cache-control", "no-cache");
    response.end(`event: revision\ndata: ${JSON.stringify(revision)}\n\n`);
    return;
  }
  if (path.startsWith("/feed/") && path.endsWith("/history"))
    return response.end(
      JSON.stringify({ revisions: [revision], decisions: [] }),
    );
  if (path.startsWith("/feed/")) return response.end(JSON.stringify(revision));
  if (path.startsWith("/receipt/"))
    return response.end(
      JSON.stringify({
        id: path.slice(9),
        evidenceHash: revision.evidenceHash,
        memo: { status: "not-checked" },
      }),
    );
  response.statusCode = 404;
  response.end(JSON.stringify({ error: "fixture route not found" }));
});
server.listen(port, "127.0.0.1", () =>
  console.log(`Fixture server listening on http://127.0.0.1:${port}`),
);
