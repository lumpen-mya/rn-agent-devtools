#!/usr/bin/env node
import { main } from './cli.js';

// `| head` closes the pipe early; that is not an error.
process.stdout.on('error', (e: NodeJS.ErrnoException) => {
  if (e.code === 'EPIPE') process.exit(0);
  throw e;
});

main().catch((e) => {
  console.error(`error: ${e.message}`);
  process.exit(1);
});
