// Alto listens on every network interface and has no option for it. Loaded with `node --import`, this limits it to this
// machine, so that nobody else on the network can use the bundler. Alto itself is not changed.
import { Server } from 'node:net'

const listen = Server.prototype.listen
Server.prototype.listen = function (options, ...rest) {
  if (options?.host === '0.0.0.0') options = { ...options, host: '127.0.0.1' }
  return listen.call(this, options, ...rest)
}
