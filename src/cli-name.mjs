// How the person started optbrew: a command printed for them to paste must start the same way.
// npm sets npm_command=exec for `npx optbrew`; a plain `optbrew` without a global install is "command not found".
export const cliCommand = (env = process.env) => env.npm_command === 'exec' ? 'npx optbrew' : 'optbrew';
