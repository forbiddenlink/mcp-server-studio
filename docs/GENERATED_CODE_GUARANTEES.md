# Generated code guarantees

Snapshot as of 2026-12-25, written with the change that added `exportRuns.test.ts`. If `main` has moved, re-check the file and test references below before you rely on them.

This page tells you what a server exported from MCP Server Studio does and does not guarantee. Each statement comes from reading the generators in `lib/generators/`, the sanitizers in `lib/utils/sanitize.ts`, and their tests. Where a test covers a statement, the test file is named.

## How to read the tests

Most generator tests check the generated text: they call a generator, then assert that the output string contains an expected fragment, or that parsed JSON has an expected field. For those, "a test covers it" means "the generator emits this text".

`exportRuns.test.ts` goes further. For stdio and for HTTP it writes the Docker export to disk, runs `npm install` and `npm run build`, starts the server, and connects the MCP SDK client to it. It needs access to the npm registry.

## Guaranteed: a test covers it

Paths are relative to `lib/generators/__tests__/` unless stated.

| # | What the generator emits | Test file |
|---|---|---|
| 1 | A stdio server imports `StdioServerTransport` and starts it in `main()`. | `mcpServerGenerator.test.ts` |
| 2 | An HTTP server serves Streamable HTTP on `/mcp` with one server per client session, and a `/health` endpoint, on the configured port. | `mcpServerGenerator.test.ts`, `exportRuns.test.ts` |
| 3 | Each tool is registered with `server.registerTool(...)` under a unique snake_case id, with its description and a Zod schema built from its parameters. Parameters with a default get `.default(...)`; other optional parameters get `.optional()`. | `mcpServerGenerator.test.ts`, `exportRuns.test.ts` |
| 4 | Parameter constraints become Zod calls in the exported source: `z.enum`, `.email()`, `.url()`, `.uuid()`, `.min()`/`.max()` for numbers and strings, `.regex`, and array bounds. | `constraints.test.ts` |
| 5 | Each tool handler wraps its body in `try/catch` and returns `isError: true` on a thrown error. | `mcpServerGenerator.test.ts` |
| 6 | Resources and prompts are registered with `server.registerResource(...)` and `server.registerPrompt(...)`, and the matching `resources` and `prompts` capabilities appear. | `mcpServerGenerator.test.ts`, `exportRuns.test.ts` |
| 7 | A tool with sampling enabled gets a `createMessage` call. A tool with elicitation enabled gets an `elicitInput` call (form and URL modes). Each request reaches the client that called the tool. | `mcpServerGenerator.test.ts`, `exportRuns.test.ts` |
| 8 | The generated manifest carries the same constraints as JSON Schema (enum, format, bounds, pattern, array limits, default). | `constraints.test.ts`, `manifestGenerator.test.ts` |
| 9 | A double quote inside a parameter description is escaped in the generated source. The sanitizer helpers (`escapeTemplateLiteral`, `escapeDoubleQuoted`, `sanitizeIdentifier`, `escapeMarkdown`) behave as their unit tests state. | `mcpServerGenerator.test.ts`, `lib/utils/__tests__/sanitize.test.ts` |
| 10 | The `typescript` export is one file, `index.ts`. The `docker` export includes `Dockerfile`, `.dockerignore`, `docker-compose.yml` and `src/index.ts`. The `railway` export includes `railway.json`, `railway.toml`, `.env.railway`, `DEPLOY.md` and `src/index.ts`. Both include `package.json` and `tsconfig.json`. | `exportBundler.test.ts` |
| 11 | The Docker and Railway exports include a `claude_desktop_config.json` that contains `mcpServers`. | `constraints.test.ts` |
| 12 | The Dockerfile is multi-stage, creates a non-root `mcpuser` and switches to it, and sets `NODE_ENV=production`. It adds `EXPOSE` and `HEALTHCHECK` for HTTP transport only. | `dockerGenerator.test.ts` |
| 13 | The generated `package.json` lists the MCP SDK, Zod and TypeScript. It adds Express and CORS for HTTP transport only, sets a minimum Node version, and has a `bin` entry. The `tsconfig.json` uses `NodeNext` module resolution. | `readmeGenerator.test.ts` |
| 14 | The Railway config sets the build and start commands and, for HTTP transport, a `/health` health check. | `railwayGenerator.test.ts` |
| 15 | The ZIP builder returns a non-empty `application/zip` blob for flat and nested file paths. | `zipCreator.test.ts` |
| 16 | The generated README documents enum values, format, number range, string length and default values. | `constraints.test.ts` |
| 17 | The Docker export installs, compiles, starts and answers an MCP client, for stdio and HTTP. The test configuration includes quotes, `*/` and newlines in text, parameter names that are not valid variables, and two tools with the same name. | `exportRuns.test.ts` |
| 18 | An exported HTTP server refuses an `Origin` that is not allowed and, on its default address, a `Host` that is not local. | `exportRuns.test.ts` |
| 19 | An exported HTTP server with `MCP_AUTH_TOKEN` set refuses a missing or wrong token, and one that listens beyond the local machine does not start without a token. | `exportRuns.test.ts` |

That is 19 statements, each with a named test file.

## Generated but not tested

The generators produce these, and no test asserts them.

- **Handlers return placeholder results.** Each tool handler contains `// TODO: Implement ... logic here` and returns a fixed "executed successfully" message. Resources return the literal text "Resource content goes here" and prompts return the prompt description. You write the real behavior.
- **Tasks configuration.** A tool with tasks enabled adds a "Tasks (async)" line to its doc comment. The generator emits no task-handling code.
- **Sampling prompt text.** The generated `createMessage` call sends the placeholder text "Your prompt here".
- **Docker build.** No test builds the image. Both transports were built and started by hand on 2026-12-25. The Dockerfile runs `npm install`, because the export has no `package-lock.json`.
- **Railway and v0 exports.** Railway config is asserted as text only. The v0 export has its own tests in `v0Generator.test.ts`, which this page does not cover.
- **Generated `npm test` script.** `package.json` sets `test` to `node --test`, and the bundle contains no test files.
- **Validation inside the exported server matches the simulator.** The "Runtime Validation" tests in `constraints.test.ts` call `validateParameters` from `lib/simulators/mcpTestSimulator.ts`. They test the in-app simulator, not the Zod code in an export.

## Not guaranteed

These follow from the generated code as written. None is covered by a test.

- **Generated code still needs a review.** User-supplied text is escaped in comments, strings and object keys, and row 17 tests a set of hostile values. That is not proof for every input. Read generated code before you run it, above all when someone else wrote the configuration.
- **HTTP sessions live in memory.** They end when the process stops, and idle sessions are not expired. Running several instances needs sticky routing.
- **Authentication is one shared token.** When `MCP_AUTH_TOKEN` is set, `/mcp` requires it as a bearer token. The server refuses to start without it unless `HOST` is a local address, which is the default. Docker and Railway exports set `HOST=0.0.0.0`, so they always need it. There are no user accounts, permissions or token expiry: anyone with the token can call every tool. On the default local address the token is optional, so other programs on the machine can connect without one.
- **No rate limiting, input size limits or timeouts** beyond what the MCP SDK and Express apply by default.
- **Container hardening is limited to what is listed above.** The non-root user is the only hardening feature tested. The base image tag `node:20-alpine` is not pinned to a digest, and no vulnerability scan covers the output.
- **Dependency versions float within the ranges in `package.json`.** You get whatever version satisfies `^1.32.0` for the SDK at install time.
- **No MCP specification version is declared or checked.** The README lists an explicit compatibility policy as a "next candidate".
- **No support, uptime, compliance or security certification.** Studio generates source text. It makes no commitment about how you operate the result.

## Related

- [Getting started](GETTING_STARTED.md)
- Run `pnpm test:run` to see the current test suite. Do not rely on a test count in any document.
