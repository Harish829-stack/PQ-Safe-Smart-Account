import { installSnap } from '@metamask/snaps-jest'

const SITE = 'http://localhost:8000'

test('refuses an unknown method', async () => {
  const { request } = await installSnap()
  const response = await request({ origin: SITE, method: 'pq_exportSecretKey' })
  expect(response).toRespondWithError(expect.objectContaining({ code: -32601 }))
})
