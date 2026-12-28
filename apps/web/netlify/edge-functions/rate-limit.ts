/**
 * Used on Netlify only. The routes count requests in the memory of one server, and Netlify can run several. This limit
 * is Netlify's own, for each address, in front of all of them.
 */
export const config = {
  path: ['/api/bundler', '/api/rpc'],
  rateLimit: { windowLimit: 300, windowSize: 60, aggregateBy: ['ip', 'domain'] },
}

/** Passes the request on to the route. */
export default function pass() {}
