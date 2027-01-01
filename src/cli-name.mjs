export const cliCommand = (env = process.env) => env.npm_command === 'exec' ? 'npx optbrew' : 'optbrew';
