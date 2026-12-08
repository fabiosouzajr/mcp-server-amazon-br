# Amazon MCP Server (BR)

Fork of [rigwild/mcp-server-amazon](https://github.com/rigwild/mcp-server-amazon), maintained by [@fabiosouzajr](https://github.com/fabiosouzajr) at [fabiosouzajr/mcp-server-amazon-br](https://github.com/fabiosouzajr/mcp-server-amazon-br), with fixes for [amazon.com.br](https://www.amazon.com.br) and Windows.

This server allows you to interact with Amazon's services using the MCP (Model Context Protocol) framework. This lets you use your Amazon account through ChatGPT or Claude AI interfaces.

## Changes in this fork

- **amazon.com.br search results**: sponsored products and review counts are detected in Portuguese
- **Price per unit**: crossed-out list prices are no longer reported as unit prices
- **Cart subtotal**: omitted when Amazon shows none, such as when no item is selected
- **Windows**: the cookie and mock file paths now resolve correctly
- **Dependencies**: Puppeteer 26 and Zod 4, which requires Node.js 22.12 or later
- **Product details**: also returns the brand, model number, manufacturer, seller, stock status, the technical details table, the full description, the "from the manufacturer" section and the product link
- **Product research skill**: an optional skill that checks the manufacturer's website when the Amazon listing is missing a detail or contradicts itself (see [Product research skill](#product-research-skill))

Product search and cart reading were tried against amazon.com.br. The parsing fixes were checked on the pages saved from that run. The product details parsing was checked on amazon.com.br pages saved from a live run. Order history and cart changes have not been tested on amazon.com.br.

## Features

- **Product search**: Search for products on Amazon
- **Product details**: Retrieve detailed information about a specific product on Amazon
- **Cart management**: Add items or clear your Amazon cart
- **Ordering**: Place orders (fake for demonstration purposes)
- **Orders history**: Retrieve your recent Amazon orders details

## Demo

Simple demo, showcasing a quick product search and purchase.

![Demo GIF video](./demo.gif)

## Full Demo

Another more complex demo with products search, leveraging Claude AI recommendations to compare and make a decision, then purchase.

It showcases how natural and powerful the Amazon MCP integration could be inside a conversation

Video: https://www.youtube.com/watch?v=xas2CLkJDYg

## Install

Requires Node.js 22.12 or later.

```sh
git clone https://github.com/fabiosouzajr/mcp-server-amazon-br.git
cd mcp-server-amazon-br
```

Install dependencies

```sh
npm install -D
```

Build the project

```sh
npm run build
```

## Amazon cookies

The server needs the cookies of a signed-in Amazon session, and detects the marketplace from them.

1. Sign in to Amazon (for example amazon.com.br) in your browser
2. Export the cookies as JSON with an extension such as [Cookie-Editor](https://chromewebstore.google.com/detail/cookie-editor/hlkenndednhfkekhgcdicdfddnkalmdm)
3. Save them to `amazonCookies.json` in the project root

These cookies give access to your account, so never share or commit this file.

On Windows, you can instead run the helper script. It opens a browser window for you to sign in and saves the cookies itself, with no extension needed. It asks for your Amazon email and password in the terminal, and `-SkipConfig` leaves the Claude Desktop config untouched:

```powershell
.\update-amazon-mcp.ps1 -SkipConfig
```

The script targets amazon.com.br by default. Use `-Domain amazon.com` for another marketplace, and `-Refresh` to sign in again before the saved cookies expire.

## Claude Code Integration

Complete [Install](#install) and [Amazon cookies](#amazon-cookies) first, then register the server using the absolute path to `build/index.js`.

```sh
claude mcp add --scope user amazon -- node "/path/to/mcp-server-amazon-br/build/index.js"
```

On Windows, use a path such as `C:\path\to\mcp-server-amazon-br\build\index.js`.

`--scope user` makes the server available in all your projects. Without it, the server is only available to you in the directory where you ran the command.

Check that it connects:

```sh
claude mcp list
```

The `amazon` entry should show as connected. This only confirms that the server starts, not that your cookies are still valid. To test them, start `claude` and ask for something like "show my Amazon cart". Inside a session, `/mcp` shows the server status and its tools.

The server reads the cookies when it starts, so after updating `amazonCookies.json`, reconnect it from `/mcp` or start a new session.

If you move the project folder, remove the server and add it again with the new path:

```sh
claude mcp remove --scope user amazon
```

## Claude Desktop Integration

Create or update the Claude Desktop config file with the path to the MCP server:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "amazon": {
      "command": "node",
      "args": ["/path/to/mcp-server-amazon-br/build/index.js"]
    }
  }
}
```

Restart the Claude Desktop app to apply the changes. You should now see the Amazon MCP server listed in the Claude Desktop app.

|                                  |                                    |
| :------------------------------: | :--------------------------------: |
| ![screenshot](./screenshot.webp) | ![screenshot2](./screenshot2.webp) |

## Product research skill

[skills/amazon-product-research](skills/amazon-product-research/SKILL.md) is a skill that tells Claude how to answer product questions with this server. Claude reads the technical details from Amazon first. When a detail is missing, contradicts itself, or can't be compared between products, Claude checks the manufacturer's official site, preferring its Brazilian site for amazon.com.br. Each answer says which facts came from Amazon and which from the manufacturer.

The manufacturer lookups use Claude's own web search and fetch tools, not this server. In Claude Desktop, web search must be turned on.

To install it in Claude Code, copy the folder into your skills folder:

```sh
mkdir -p ~/.claude/skills/amazon-product-research
cp skills/amazon-product-research/SKILL.md ~/.claude/skills/amazon-product-research/
```

For Claude Desktop, zip the `amazon-product-research` folder and upload it where you manage skills in the app's settings.

The `evals/` folder holds the skill's test cases. Each one contains a question and the `get-product-details` output it starts from.

## Troubleshooting

The MCP server writes its log messages to stderr, which the client captures. If you encounter any issues, check them for more information.

- Claude Code: start it with `claude --debug`
- Claude Desktop: see `~/Library/Logs/Claude/mcp-server-amazon.log` on macOS, or `%APPDATA%\Claude\logs` on Windows

## License

[The MIT license](./LICENSE)
