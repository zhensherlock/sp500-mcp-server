import { DefaultSandbox, defineSandbox } from 'eve/sandbox'
import { JustBashSandbox } from 'eve/sandbox/just-bash'

export const environment = process.env.VERCEL ? DefaultSandbox.environment() : JustBashSandbox.environment()

export default defineSandbox(() => environment.open())
