#!/usr/bin/env node
// PolyInterior command line: run "polyinterior help".
const { main } = await import('../src/node/cli.js')
await main()
