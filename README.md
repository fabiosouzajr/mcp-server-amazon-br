# Amazon MCP Server (BR)

Fork of [rigwild/mcp-server-amazon](https://github.com/rigwild/mcp-server-amazon), maintained by [@fabiosouzajr](https://github.com/fabiosouzajr) at [fabiosouzajr/mcp-server-amazon-br](https://github.com/fabiosouzajr/mcp-server-amazon-br), with fixes for [amazon.com.br](https://www.amazon.com.br) and Windows.

This server allows you to interact with Amazon's services using the MCP (Model Context Protocol) framework. This lets you use your Amazon account through ChatGPT or Claude AI interfaces.

## Changes in this fork

- **amazon.com.br search results**: sponsored products and review counts are detected in Portuguese
- **Price per unit**: crossed-out list prices are no longer reported as unit prices
- **Cart subtotal**: omitted when Amazon shows none, such as when no item is selected
- **Windows**: the cookie and mock file paths now resolve correctly
- **Dependencies**: Puppeteer 26 and Zod 4, which requires Node.js 22.12 or later

Product search and cart reading were tried against amazon.com.br. The parsing fixes were checked on the pages saved from that run. Order history, product details and cart changes have not been tested on amazon.com.br.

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

## Troubleshooting

The MCP server logs its output to a file. If you encounter any issues, you can check the log file for more information.

See `~/Library/Logs/Claude/mcp-server-amazon.log` on macOS, or `%APPDATA%\Claude\logs` on Windows.

## License

[The MIT license](./LICENSE)
