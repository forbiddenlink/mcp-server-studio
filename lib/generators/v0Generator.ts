/**
 * v0 API MCP Server Configuration Generator
 *
 * Generates configuration for deploying MCP servers to Vercel v0 API
 * (v0 API added MCP support on March 6, 2026)
 */

import type { MCPServerConfig } from '../types'
import { escapeDoubleQuoted } from '../utils/sanitize'

export interface V0Config {
  name: string
  url: string
  description?: string
  auth?: {
    type: 'bearer' | 'basic' | 'none'
    token?: string
  }
}

/**
 * Generate v0 API MCP server configuration
 */
export function generateV0Config(config: MCPServerConfig): V0Config {
  const serverName = config.name || 'my-mcp-server'
  const description = `MCP server with ${config.tools.length} tools, ${config.resources.length} resources, and ${config.prompts.length} prompts`

  return {
    name: serverName,
    url: 'https://your-server.example.com/mcp', // Placeholder: the deployed address is not known here
    description,
    auth: {
      type: 'bearer',
      token: 'YOUR_MCP_AUTH_TOKEN', // Placeholder: must match MCP_AUTH_TOKEN on the server
    },
  }
}

/**
 * Generate v0 TypeScript integration code
 */
export function generateV0IntegrationCode(config: MCPServerConfig): string {
  const serverName = config.name || 'my-mcp-server'
  const v0Config = generateV0Config(config)

  return `import { v0 } from "v0-sdk";

// Replace the URL with your deployed server's address
const server = await v0.mcpServers.create({
  name: "${escapeDoubleQuoted(v0Config.name)}",
  url: "${v0Config.url}",
  // The same token the server was started with
  auth: { type: "bearer", token: process.env.MCP_AUTH_TOKEN ?? "" },
});

// Use in a v0 chat session
await v0.chats.create({
  message: "Build a ${escapeDoubleQuoted(serverName)} integration",
  mcpServerIds: [server.id],
});`
}

/**
 * Generate v0 deployment README section
 */
export function generateV0DeploymentDocs(config: MCPServerConfig): string {
  const serverName = config.name || 'my-mcp-server'
  const integrationCode = generateV0IntegrationCode(config)

  return `## Deploy to Vercel v0

This MCP server is compatible with [Vercel v0 API](https://v0.app/docs/api/platform/reference/mcp-servers/create) (added March 6, 2026).

### Quick Start

1. **Deploy your MCP server** (choose one). Set \`MCP_AUTH_TOKEN\` on the server to a long random value, such as the output of \`openssl rand -hex 32\`. Set the same value where you run the code below.
   \`\`\`bash
   # Deploy to Railway
   railway up

   # Or deploy to any HTTP-accessible endpoint
   docker-compose up -d
   \`\`\`

2. **Register with v0 API**:
   \`\`\`typescript
   ${integrationCode}
   \`\`\`

3. **Use in v0 Chat**:
   Once registered, your MCP server will be available in v0 chat sessions. The AI can call your tools to:
${config.tools.map((tool) => `   - **${tool.name}**: ${tool.description}`).join('\n')}

### Configuration

Your server config:
- **Name**: ${serverName}
- **Transport**: ${config.transport || 'stdio'}
- **Tools**: ${config.tools.length}
- **Resources**: ${config.resources.length}
- **Prompts**: ${config.prompts.length}

### Next Steps

- Read [v0 MCP documentation](https://v0.app/docs/api/platform/reference/mcp-servers)
- Explore [MCP protocol spec](https://modelcontextprotocol.io)
- Join [MCP Discord community](https://discord.gg/mcp)
`
}

/**
 * Generate complete v0 bundle (config + docs)
 */
export interface V0Bundle {
  config: V0Config
  integrationCode: string
  readme: string
  quickstart: string
}

export function generateV0Bundle(config: MCPServerConfig): V0Bundle {
  const v0Config = generateV0Config(config)
  const integrationCode = generateV0IntegrationCode(config)
  const readme = generateV0DeploymentDocs(config)

  const quickstart = `# Quick Start: Deploy to v0

## 1. Deploy Your Server

Set \`MCP_AUTH_TOKEN\` on the server to a long random value, such as the output of \`openssl rand -hex 32\`. Set the same value where you run the code below.

Choose your deployment method:

### Option A: Railway (Recommended)
\`\`\`bash
railway up
\`\`\`

### Option B: Docker
\`\`\`bash
docker-compose up -d
\`\`\`

### Option C: Node.js
\`\`\`bash
pnpm install
pnpm build
pnpm start
\`\`\`

## 2. Register with v0

\`\`\`typescript
${integrationCode}
\`\`\`

## 3. Test in v0 Chat

Your MCP server is now available! Try:
\`\`\`
${config.tools.length > 0 ? `Use ${config.tools[0].name} to ${config.tools[0].description}` : 'Test your MCP server'}
\`\`\`

---

**Server Details:**
- Name: ${config.name || 'my-mcp-server'}
- Tools: ${config.tools.length}
- Resources: ${config.resources.length}
- Prompts: ${config.prompts.length}

**Documentation:** See README.md for full details
`

  return {
    config: v0Config,
    integrationCode,
    readme,
    quickstart,
  }
}
