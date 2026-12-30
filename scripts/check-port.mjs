// Stops before a build when the app already runs. The build would replace the files that the running app still points to,
// and its pages would lose their styles.
import { createServer } from 'node:net'

const port = Number(process.argv[2])
createServer()
  .once('error', (error) => {
    if (error.code !== 'EADDRINUSE') throw error
    console.error(`Port ${port} is taken. Most likely the app still runs in another window: stop it there with Ctrl+C.
If you can't find it, this stops it: kill $(lsof -ti tcp:${port})`)
    process.exit(1)
  })
  .listen(port, '127.0.0.1', function () {
    this.close()
  })
