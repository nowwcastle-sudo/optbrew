#!/usr/bin/env node
import { main } from '../lib/cli.mjs';

process.exitCode = await main(process.argv.slice(2));
// Every command has finished its work when main returns. If something the operating system left behind (for example a
// browser helper process) still holds a handle, say what it was and end the run instead of waiting forever.
setTimeout(() => {
  const held = process.getActiveResourcesInfo().filter(name => name !== 'Timeout');
  process.stderr.write('optbrew finished, but ' + (held.join(', ') || 'an open handle') + ' kept the process open; exiting.\n');
  process.exit();
}, 5_000).unref();
