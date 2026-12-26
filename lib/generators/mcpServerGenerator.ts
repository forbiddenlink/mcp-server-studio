import type {
  ElicitationConfig,
  MCPParameter,
  MCPPrompt,
  MCPResource,
  MCPServerConfig,
  MCPTool,
  SamplingConfig,
  TransportType,
} from '../types'
import {
  escapeComment,
  escapeDoubleQuoted,
  escapeTemplateLiteral,
  sanitizeIdentifier,
} from '../utils/sanitize'

/**
 * Converts a name to snake_case for MCP tool identifiers
 */
function toSnakeCase(name: string): string {
  return sanitizeIdentifier(name)
}

/**
 * Gives every entry a distinct snake_case id: the SDK throws when two tools share a name.
 */
function uniqueIds(entries: { name: string }[]): string[] {
  const used = new Set<string>()
  return entries.map((entry) => {
    const base = toSnakeCase(entry.name)
    let id = base
    for (let n = 2; used.has(id); n++) id = `${base}_${n}`
    used.add(id)
    return id
  })
}

function schemaNameFor(id: string, suffix: string): string {
  return `${id.charAt(0).toUpperCase() + id.slice(1).replace(/_([a-z])/g, (_, c) => c.toUpperCase())}${suffix}`
}

function quote(value: string): string {
  return `"${escapeDoubleQuoted(value)}"`
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

// Names a handler parameter cannot take: reserved words, plus what the handler body uses.
const RESERVED = new Set(
  (
    'arguments await break case catch class const continue debugger default delete do else enum ' +
    'eval export extends false finally for function if implements import in instanceof interface ' +
    'let new null package private protected public return static super switch this throw true try ' +
    'typeof var void while with yield server console randomUUID String Error'
  ).split(' ')
)

function propertyKey(name: string): string {
  return IDENTIFIER.test(name) ? name : quote(name)
}

/**
 * Builds the handler's destructured argument, renaming parameters that are not valid variables
 */
function destructureParams(params: MCPParameter[]): string {
  if (params.length === 0) return '_args'

  const used = new Set(params.map((p) => p.name))
  const bindings = params.map((p) => {
    if (IDENTIFIER.test(p.name) && !RESERVED.has(p.name)) return p.name
    const base = `_${p.name.replace(/[^A-Za-z0-9_$]/g, '_')}`
    let binding = base
    for (let n = 2; used.has(binding); n++) binding = `${base}_${n}`
    used.add(binding)
    return `${propertyKey(p.name)}: ${binding}`
  })
  return `{ ${bindings.join(', ')} }`
}

/**
 * Converts a ParameterType to Zod schema method with constraints
 */
function typeToZodSchema(param: MCPParameter): string {
  const baseSchema = (() => {
    switch (param.type) {
      case 'string':
        return buildStringSchema(param)
      case 'number':
        return buildNumberSchema(param)
      case 'boolean':
        return 'z.boolean()'
      case 'array':
        return buildArraySchema(param)
      case 'object':
        return 'z.record(z.string(), z.unknown())'
      default:
        return 'z.unknown()'
    }
  })()

  const withDescription = `${baseSchema}.describe("${escapeDoubleQuoted(param.description)}")`

  // Add default value if specified
  const withDefault =
    param.default !== undefined
      ? `${withDescription}.default(${formatDefaultValue(param.default)})`
      : withDescription

  // .default() already accepts a missing value; .optional() after it would skip the default
  return param.required || param.default !== undefined ? withDefault : `${withDefault}.optional()`
}

/**
 * Formats a default value for Zod schema generation
 */
function formatDefaultValue(
  value: string | number | boolean | unknown[] | Record<string, unknown>
): string {
  if (typeof value === 'string') {
    return `"${escapeDoubleQuoted(value)}"`
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  // Arrays and objects
  return JSON.stringify(value)
}

/**
 * Builds a Zod string schema with enum, format, and length/pattern constraints
 */
function buildStringSchema(param: MCPParameter): string {
  // Handle enum constraint - use z.enum() for multiple values, z.literal() for single
  if (param.enum && param.enum.length > 0) {
    if (param.enum.length === 1) {
      return `z.literal("${escapeDoubleQuoted(param.enum[0])}")`
    }
    const enumValues = param.enum.map((v) => `"${escapeDoubleQuoted(v)}"`).join(', ')
    return `z.enum([${enumValues}])`
  }

  const constraints: string[] = []

  // Handle format constraint
  if (param.format) {
    switch (param.format) {
      case 'email':
        constraints.push('.email()')
        break
      case 'uri':
        constraints.push('.url()')
        break
      case 'uuid':
        constraints.push('.uuid()')
        break
      case 'date-time':
        constraints.push('.datetime()')
        break
      case 'date':
        constraints.push('.regex(/^\\d{4}-\\d{2}-\\d{2}$/)')
        break
    }
  }

  // Handle length constraints
  if (param.minLength !== undefined) {
    constraints.push(`.min(${param.minLength})`)
  }

  if (param.maxLength !== undefined) {
    constraints.push(`.max(${param.maxLength})`)
  }

  // Handle pattern constraint
  if (param.pattern) {
    constraints.push(`.regex(new RegExp(${quote(param.pattern)}))`)
  }

  return `z.string()${constraints.join('')}`
}

/**
 * Builds a Zod number schema with min/max constraints
 */
function buildNumberSchema(param: MCPParameter): string {
  const constraints: string[] = []

  if (param.minimum !== undefined) {
    constraints.push(`.min(${param.minimum})`)
  }

  if (param.maximum !== undefined) {
    constraints.push(`.max(${param.maximum})`)
  }

  return `z.number()${constraints.join('')}`
}

/**
 * Builds a Zod array schema with minItems, maxItems, and uniqueItems constraints
 */
function buildArraySchema(param: MCPParameter): string {
  const constraints: string[] = []

  if (param.minItems !== undefined) {
    constraints.push(`.min(${param.minItems})`)
  }

  if (param.maxItems !== undefined) {
    constraints.push(`.max(${param.maxItems})`)
  }

  if (param.uniqueItems) {
    constraints.push(
      `.refine((arr) => new Set(arr).size === arr.length, { message: 'Items must be unique' })`
    )
  }

  return `z.array(z.unknown())${constraints.join('')}`
}

/**
 * Generates Zod schema definition for a tool's parameters
 */
function generateZodSchema(tool: MCPTool, toolId: string): string {
  const schemaName = schemaNameFor(toolId, 'Schema')

  if (tool.parameters.length === 0) {
    return `const ${schemaName} = z.object({});`
  }

  const properties = tool.parameters
    .map((p) => `  ${propertyKey(p.name)}: ${typeToZodSchema(p)}`)
    .join(',\n')

  return `const ${schemaName} = z.object({\n${properties}\n});`
}

// The SDK takes model preferences as priorities from 0 to 1
const MODEL_PREFERENCES: Record<NonNullable<SamplingConfig['modelHint']>, string> = {
  fastest: '{ speedPriority: 1 }',
  balanced: '{ speedPriority: 0.5, intelligencePriority: 0.5 }',
  smartest: '{ intelligencePriority: 1 }',
}

/**
 * Generates sampling code for a tool
 */
function generateSamplingCode(config: SamplingConfig): string {
  const options: string[] = [`maxTokens: ${config.maxTokens}`]

  if (config.temperature !== undefined) {
    options.push(`temperature: ${config.temperature}`)
  }

  const modelPreferences = config.modelHint && MODEL_PREFERENCES[config.modelHint]
  if (modelPreferences) {
    options.push(`modelPreferences: ${modelPreferences}`)
  }

  if (config.systemPrompt) {
    options.push(`systemPrompt: "${escapeDoubleQuoted(config.systemPrompt)}"`)
  }

  return `
      // Request LLM sampling from client
      const samplingResult = await server.server.createMessage({
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: "Your prompt here", // TODO: Customize the prompt
            },
          },
        ],
        ${options.join(',\n        ')},
      });

      // Handle sampling result
      const sampledContent = samplingResult.content;
`
}

/**
 * Generates elicitation code for a tool
 */
function generateElicitationCode(config: ElicitationConfig): string {
  if (config.mode === 'url') {
    return `
      // Request user input via URL
      const elicitResult = await server.server.elicitInput({
        mode: "url",
        message: "${escapeDoubleQuoted(config.message)}",
        url: "${escapeDoubleQuoted(config.url || '')}",
        elicitationId: randomUUID(),
      });

      // Handle elicitation result
      if (elicitResult.action !== "accept") {
        return {
          content: [{ type: "text", text: "User declined or cancelled the operation" }],
          isError: true,
        };
      }
`
  }

  // Form mode
  const schemaProperties: string[] = (config.formFields || []).map((field) => {
    const prop: string[] = [`type: ${quote(field.type)}`]
    if (field.description) {
      prop.push(`description: "${escapeDoubleQuoted(field.description)}"`)
    }
    return `${propertyKey(field.name)}: { ${prop.join(', ')} }`
  })

  const requiredFields = (config.formFields || [])
    .filter((f) => f.required)
    .map((f) => quote(f.name))

  return `
      // Request user input via form
      const elicitResult = await server.server.elicitInput({
        mode: "form",
        message: "${escapeDoubleQuoted(config.message)}",
        requestedSchema: {
          type: "object",
          properties: {
            ${schemaProperties.join(',\n            ')}
          },
          ${requiredFields.length > 0 ? `required: [${requiredFields.join(', ')}],` : ''}
        },
      });

      // Handle elicitation result
      if (elicitResult.action !== "accept") {
        return {
          content: [{ type: "text", text: "User declined or cancelled the operation" }],
          isError: true,
        };
      }

      const userInput = elicitResult.content;
`
}

/**
 * Generates the tool registration code using server.registerTool()
 */
function generateToolRegistration(tool: MCPTool, toolId: string): string {
  const schemaName = schemaNameFor(toolId, 'Schema')
  const handlerParams = destructureParams(tool.parameters)

  // Generate capability code blocks
  const samplingCode = tool.sampling?.enabled ? generateSamplingCode(tool.sampling) : ''
  const elicitationCode = tool.elicitation?.enabled ? generateElicitationCode(tool.elicitation) : ''

  // Build capability comments
  const capabilities: string[] = []
  if (tool.sampling?.enabled) capabilities.push('Sampling')
  if (tool.elicitation?.enabled) capabilities.push('Elicitation')
  if (tool.tasks?.enabled) capabilities.push('Tasks (async)')
  const capabilitiesComment =
    capabilities.length > 0 ? `\n * Capabilities: ${capabilities.join(', ')}` : ''

  return `/**
 * ${escapeComment(`${tool.icon} ${tool.name}`)}
 * ${escapeComment(tool.description)}${capabilitiesComment}
 */
server.registerTool(
  "${toolId}",
  {
    description: ${quote(tool.description)},
    inputSchema: ${schemaName}.shape,
  },
  async (${handlerParams}) => {
    try {
      console.error(\`[${toolId}] Tool invoked\`);
${elicitationCode}${samplingCode}
      // TODO: Implement ${escapeComment(tool.name)} logic here

      return {
        content: [
          {
            type: "text",
            text: ${quote(`${tool.name} executed successfully`)},
          },
        ],
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(\`[${toolId}] Error:\`, error);
      return {
        content: [
          {
            type: "text",
            text: ${quote(`Error executing ${tool.name}: `)} + errorMessage,
          },
        ],
        isError: true,
      };
    }
  }
);`
}

/**
 * Generates resource registration code
 */
function generateResourceRegistration(resource: MCPResource, resourceId: string): string {
  return `/**
 * Resource: ${escapeComment(resource.name)}
 * ${escapeComment(resource.description)}
 * URI: ${escapeComment(resource.uri)}
 */
server.registerResource(
  "${resourceId}",
  ${quote(resource.uri)},
  {
    description: ${quote(resource.description)},
    mimeType: ${quote(resource.mimeType)},
  },
  async () => {
    try {
      console.error(\`[resource:${resourceId}] Fetching resource\`);

      // TODO: Implement resource fetching logic

      return {
        contents: [
          {
            uri: ${quote(resource.uri)},
            mimeType: ${quote(resource.mimeType)},
            text: "Resource content goes here",
          },
        ],
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(\`[resource:${resourceId}] Error:\`, error);
      throw new Error(\`Failed to fetch resource: \${errorMessage}\`);
    }
  }
);`
}

/**
 * MCP clients send every prompt argument as a string, so other types are parsed first
 */
function promptArgumentSchema(param: MCPParameter): string {
  const schema = typeToZodSchema(param)
  return param.type === 'string' ? schema : `z.preprocess(parsePromptArgument, ${schema})`
}

const PARSE_PROMPT_ARGUMENT = `// Prompt arguments arrive as strings
function parsePromptArgument(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

`

/**
 * Generates Zod schema for a prompt's arguments
 */
function generatePromptSchema(prompt: MCPPrompt, promptId: string): string {
  const schemaName = schemaNameFor(promptId, 'PromptSchema')

  if (prompt.arguments.length === 0) {
    return `const ${schemaName} = z.object({});`
  }

  const properties = prompt.arguments
    .map((p) => `  ${propertyKey(p.name)}: ${promptArgumentSchema(p)}`)
    .join(',\n')

  return `const ${schemaName} = z.object({\n${properties}\n});`
}

/**
 * Generates prompt registration code
 */
function generatePromptRegistration(prompt: MCPPrompt, promptId: string): string {
  const schemaName = schemaNameFor(promptId, 'PromptSchema')
  const handlerParams = destructureParams(prompt.arguments)

  return `/**
 * Prompt: ${escapeComment(prompt.name)}
 * ${escapeComment(prompt.description)}
 */
server.registerPrompt(
  "${promptId}",
  {
    description: ${quote(prompt.description)},
    argsSchema: ${schemaName}.shape,
  },
  async (${handlerParams}) => {
    try {
      console.error(\`[prompt:${promptId}] Generating prompt\`);

      // TODO: Implement prompt template logic

      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: ${quote(prompt.description)},
            },
          },
        ],
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(\`[prompt:${promptId}] Error:\`, error);
      throw new Error(\`Failed to generate prompt: \${errorMessage}\`);
    }
  }
);`
}

/**
 * Generates imports based on transport type
 */
function generateImports(transport: TransportType, usesRandomUUID: boolean): string {
  if (transport === 'http') {
    return `import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { localhostHostValidation } from "@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import { z } from "zod";`
  }

  const cryptoImport = usesRandomUUID ? 'import { randomUUID } from "node:crypto";\n' : ''
  return `${cryptoImport}import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";`
}

/**
 * Generates server startup code based on transport type
 */
function generateServerStartup(config: MCPServerConfig): string {
  const port = config.httpPort || 3000
  const safeName = escapeTemplateLiteral(config.name)
  const safeNameDQ = escapeDoubleQuoted(config.name)
  const safeVersionDQ = escapeDoubleQuoted(config.version)

  if (config.transport === 'http') {
    return `// ============================================================================
// HTTP Server Setup
// ============================================================================

const app = express();
// Only this machine can connect unless HOST says otherwise
const HOST = process.env.HOST || "127.0.0.1";
const isLocalOnly = ["127.0.0.1", "localhost", "::1"].includes(HOST);

// Clients send this token as "Authorization: Bearer <token>"
const AUTH_TOKEN = process.env.MCP_AUTH_TOKEN || "";
if (!isLocalOnly && !AUTH_TOKEN) {
  console.error("Set MCP_AUTH_TOKEN: this server accepts connections from other machines.");
  process.exit(1);
}

// Web pages allowed to call this server, for example "https://app.example.com" (comma-separated)
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

// Without these checks, any website open in a browser could call a local server
if (isLocalOnly) app.use(localhostHostValidation());
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.header("origin");
  if (origin && !allowedOrigins.includes(origin)) {
    rejectRequest(res, 403, "Origin not allowed");
    return;
  }
  next();
});
app.use(cors({ origin: allowedOrigins, exposedHeaders: ["mcp-session-id"] }));

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

app.use("/mcp", (req: Request, res: Response, next: NextFunction) => {
  const expected = sha256(\`Bearer \${AUTH_TOKEN}\`);
  if (AUTH_TOKEN && !timingSafeEqual(sha256(req.header("authorization") || ""), expected)) {
    res.setHeader("WWW-Authenticate", "Bearer");
    rejectRequest(res, 401, "Missing or wrong access token");
    return;
  }
  next();
});
app.use(express.json());

// Health check endpoint
app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", server: "${safeNameDQ}", version: "${safeVersionDQ}" });
});

// Each client session gets its own transport and server
const transports = new Map<string, StreamableHTTPServerTransport>();

function rejectRequest(res: Response, status: number, message: string): void {
  res.status(status).json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null });
}

app.post("/mcp", async (req: Request, res: Response) => {
  const sessionId = req.header("mcp-session-id");
  const existing = sessionId ? transports.get(sessionId) : undefined;
  if (existing) {
    await existing.handleRequest(req, res, req.body);
    return;
  }
  if (sessionId) {
    rejectRequest(res, 404, "Session not found");
    return;
  }
  if (!isInitializeRequest(req.body)) {
    rejectRequest(res, 400, "Missing mcp-session-id header");
    return;
  }

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    onsessioninitialized: (id) => {
      transports.set(id, transport);
    },
  });
  transport.onclose = () => {
    if (transport.sessionId) transports.delete(transport.sessionId);
  };
  await createServer().connect(transport);
  await transport.handleRequest(req, res, req.body);
});

// GET opens the server-to-client stream, DELETE ends the session
async function handleSessionRequest(req: Request, res: Response): Promise<void> {
  const sessionId = req.header("mcp-session-id");
  const transport = sessionId ? transports.get(sessionId) : undefined;
  if (!transport) {
    rejectRequest(res, sessionId ? 404 : 400, "Session not found");
    return;
  }
  await transport.handleRequest(req, res);
}

app.get("/mcp", handleSessionRequest);
app.delete("/mcp", handleSessionRequest);

/**
 * Main entry point - starts the MCP server with Streamable HTTP transport
 */
async function main(): Promise<void> {
  const PORT = Number(process.env.PORT) || ${port};

  app.listen(PORT, HOST, (error?: Error) => {
    if (error) {
      console.error("[${safeNameDQ}] Failed to start:", error);
      process.exit(1);
    }
    console.error(\`[${safeName}] MCP endpoint: http://localhost:\${PORT}/mcp\`);
    console.error(\`[${safeName}] Health check: http://localhost:\${PORT}/health\`);
  });
}

main().catch((error) => {
  console.error("[${safeNameDQ}] Fatal error:", error);
  process.exit(1);
});`
  }

  return `// ============================================================================
// Server Startup
// ============================================================================

/**
 * Main entry point - starts the MCP server with stdio transport
 */
async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await createServer().connect(transport);
  console.error(\`[${safeName}] MCP server running on stdio\`);
}

main().catch((error) => {
  console.error("[${safeNameDQ}] Fatal error:", error);
  process.exit(1);
});`
}

function indent(code: string): string {
  return code.replace(/^(?=.)/gm, '  ')
}

/**
 * Generates a complete MCP server from the configuration
 */
export function generateMCPServer(config: MCPServerConfig): string {
  const transport = config.transport || 'stdio'

  // Generate Zod schemas
  const toolIds = uniqueIds(config.tools)
  const promptIds = uniqueIds(config.prompts || [])
  const resourceIds = uniqueIds(config.resources || [])
  const toolSchemas = config.tools.map((t, i) => generateZodSchema(t, toolIds[i])).join('\n\n')
  const promptSchemas = (config.prompts || [])
    .map((p, i) => generatePromptSchema(p, promptIds[i]))
    .join('\n\n')
  const needsPromptParser = (config.prompts || []).some((p) =>
    p.arguments.some((a) => a.type !== 'string')
  )

  // Generate registrations
  const registrations = [
    ...config.tools.map((t, i) => generateToolRegistration(t, toolIds[i])),
    ...(config.resources || []).map((r, i) => generateResourceRegistration(r, resourceIds[i])),
    ...(config.prompts || []).map((p, i) => generatePromptRegistration(p, promptIds[i])),
  ].join('\n\n')

  // Determine capabilities based on what's configured
  const capabilities: string[] = []
  if (config.tools.length > 0) capabilities.push('tools: {}')
  if ((config.resources || []).length > 0) capabilities.push('resources: {}')
  if ((config.prompts || []).length > 0) capabilities.push('prompts: {}')
  const capabilitiesStr = capabilities.length > 0 ? `{ ${capabilities.join(', ')} }` : '{}'
  const usesRandomUUID = config.tools.some(
    (t) => t.elicitation?.enabled && t.elicitation.mode === 'url'
  )

  return `#!/usr/bin/env node
${generateImports(transport, usesRandomUUID)}

/**
 * ${escapeComment(config.name)}
 * Version: ${escapeComment(config.version)}
 * Transport: ${transport}
 *
 * Generated by MCP Server Studio
 * https://mcp-server-studio.vercel.app
 */

// ============================================================================
// Tool Schemas
// ============================================================================

${toolSchemas || '// No tools defined'}

${
  promptSchemas
    ? `// ============================================================================
// Prompt Schemas
// ============================================================================

${needsPromptParser ? PARSE_PROMPT_ARGUMENT : ''}${promptSchemas}

`
    : ''
}// ============================================================================
// MCP Server
// ============================================================================

function createServer(): McpServer {
  const server = new McpServer(
    { name: ${quote(config.name)}, version: ${quote(config.version)} },
    { capabilities: ${capabilitiesStr} }
  );

${indent(registrations || '// No tools registered')}

  return server;
}

${generateServerStartup(config)}
`
}
